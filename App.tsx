
import React, { useState, useEffect, useCallback } from 'react';
import { GoogleGenAI, Modality, type Chat } from '@google/genai';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { useLiveChat } from './hooks/useLiveChat';
import { PERSONAS } from './constants';
import type { Persona, ChatSession, Message, Settings, FileAttachment, Source, Gesture } from './types';
import type { PersonalityData } from './data/personalities';
import { PERSONALITIES as AVATAR_PERSONALITIES } from './data/personalities';

// Audio decoding utilities
function decode(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}


const App: React.FC = () => {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activePersona, setActivePersona] = useState<Persona>(PERSONAS[0]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isIncognito, setIsIncognito] = useState(false);
  const [settings, setSettings] = useState<Settings>({ theme: 'dark', voice: 'Zephyr' });
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [isVeoKeyInvalid, setIsVeoKeyInvalid] = useState(false);
  const [currentGesture, setCurrentGesture] = useState<Gesture>('idle');
  
  const [ttsAudioContext] = useState(new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 }));
  const [ttsAudioSource, setTtsAudioSource] = useState<AudioBufferSourceNode | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [aiInstance, setAiInstance] = useState<GoogleGenAI | null>(null);

  const {
    isLive,
    isMuted,
    transcription,
    error: liveChatError,
    startLiveSession,
    closeLiveSession,
    toggleMute,
  } = useLiveChat(settings.voice, setCurrentGesture);

  useEffect(() => {
    if (process.env.API_KEY) {
      setAiInstance(new GoogleGenAI({ apiKey: process.env.API_KEY }));
    } else {
      console.error("API_KEY environment variable not set");
    }
  }, []);

  useEffect(() => {
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.theme]);

  const getActiveSession = useCallback((): ChatSession | undefined => {
    return sessions.find(s => s.id === activeSessionId);
  }, [sessions, activeSessionId]);

  const updateActiveSession = (updater: (session: ChatSession) => ChatSession) => {
    setSessions(prevSessions =>
      prevSessions.map(s => (s.id === activeSessionId ? updater(s) : s))
    );
  };
  
  const updateMessageInSession = (messageId: string, updater: (message: Message) => Message) => {
    updateActiveSession(s => ({
        ...s,
        messages: s.messages.map(m => m.id === messageId ? updater(m) : m)
    }));
  };

  const handleNewChat = useCallback((persona: Persona) => {
    if (!aiInstance) return;

    const newSession: ChatSession = {
      id: `session-${Date.now()}`,
      persona: persona,
      messages: [],
      createdAt: new Date(),
      chat: persona.taskType !== 'image-generation' && persona.taskType !== 'video-generation' ? aiInstance.chats.create({
          model: persona.model,
          config: { 
            systemInstruction: persona.systemInstruction,
            tools: persona.tools,
            thinkingBudget: persona.thinkingBudget,
          }
      }) : undefined,
    };
    setSessions(s => [newSession, ...s]);
    setActiveSessionId(newSession.id);
    setActivePersona(persona);
  }, [aiInstance]);

  useEffect(() => {
    if (sessions.length === 0 && !activeSessionId && aiInstance) {
      handleNewChat(PERSONAS[0]);
    }
  }, [sessions, activeSessionId, aiInstance, handleNewChat]);

  const handleSelectSession = (sessionId: string) => {
    const session = sessions.find(s => s.id === sessionId);
    if (session) {
      setActiveSessionId(sessionId);
      setActivePersona(session.persona);
    }
  };

  const handlePersonaSwitch = (personaId: string) => {
    const persona = PERSONAS.find(p => p.id === personaId);
    if (persona) {
      handleNewChat(persona);
    }
  };
  
  const handleStartAvatarSession = (avatar: PersonalityData) => {
     if (!aiInstance) return;
     const avatarPersona = PERSONAS.find(p => p.id === 'avatar-hub');
     if(avatarPersona) {
        const systemInstruction = `You are ${avatar.name}. Emulate their personality, tone, and language style, which is described as: "${avatar.style}". Respond to the user's message as this character, staying true to their personality. Do not break character. You can also use the 'performGesture' tool to perform a visual gesture to make the conversation more expressive. Use gestures sparingly and only when they make sense.`;
        
        const newSession: ChatSession = {
            id: `session-${Date.now()}`,
            persona: avatarPersona,
            messages: [],
            createdAt: new Date(),
            activeAvatar: avatar,
            chat: aiInstance.chats.create({
                model: avatarPersona.model,
                config: {
                    systemInstruction,
                    tools: avatarPersona.tools
                }
            })
        };
        setSessions(s => [newSession, ...s]);
        setActiveSessionId(newSession.id);
        setActivePersona(avatarPersona);
     }
  };

  const handleSendMessage = async (
    input: string,
    file?: { type: 'image' | 'video'; mimeType: string; data: string; preview: string },
    aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4'
  ) => {
    if (!input.trim() && !file) return;

    const session = getActiveSession();
    if (!session) return;
    
    // Placeholder for non-chat personas
    if (activePersona.taskType === 'image-generation' || activePersona.taskType === 'video-generation') {
        const userMessage: Message = { id: `msg-${Date.now()}`, role: 'user', content: input, timestamp: new Date() };
        const aiMessage: Message = { id: `msg-${Date.now() + 1}`, role: 'model', content: "Sorry, this feature is under development.", timestamp: new Date() };
        updateActiveSession(s => ({ ...s, messages: [...s.messages, userMessage, aiMessage] }));
        return;
    }

    if (!session.chat) {
        console.error("Chat session not initialized.");
        const aiMessage: Message = { id: `msg-${Date.now() + 1}`, role: 'model', content: "Error: Chat session not initialized. Please start a new chat.", timestamp: new Date() };
        updateActiveSession(s => ({ ...s, messages: [...s.messages, aiMessage] }));
        return;
    }

    setIsLoading(true);

    const userMessage: Message = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: input,
      timestamp: new Date(),
      ...(file?.type === 'image' && { image: { mimeType: file.mimeType, data: file.data } }),
      ...(file?.type === 'video' && { videoPreview: file.preview }),
    };
    
    const aiMessage: Message = {
      id: `msg-${Date.now() + 1}`,
      role: 'model',
      content: '',
      timestamp: new Date(),
      isGenerating: true,
      sources: [],
    };
    
    updateActiveSession(s => ({ ...s, messages: [...s.messages, userMessage, aiMessage] }));

    try {
      const { chat } = session;
      const promptParts: any[] = [];
      if (input) promptParts.push({ text: input });
      if (file?.type === 'image') {
        promptParts.push({ inlineData: { mimeType: file.mimeType, data: file.data } });
      }

      const result = await chat.sendMessageStream({ message: promptParts });

      let finalContent = '';
      let collectedFunctionCalls: any[] = [];
      
      for await (const chunk of result) {
        if (chunk.text) {
          finalContent += chunk.text;
        }
        
        const currentSources = m => m.sources || [];
        if (chunk.candidates?.[0]?.groundingMetadata?.groundingChunks) {
          const newSources: Source[] = chunk.candidates[0].groundingMetadata.groundingChunks.map((c: any) => {
            const sourceData = c.web || c.maps;
            return sourceData ? {
              url: sourceData.uri,
              title: sourceData.title,
              type: c.web ? 'web' : 'map'
            } : null;
          }).filter(Boolean);
          
          updateMessageInSession(aiMessage.id, m => ({ 
              ...m, 
              content: finalContent,
              sources: [...currentSources(m), ...newSources].filter((v,i,a)=>a.findIndex(t=>(t.url === v.url))===i)
          }));
        } else {
           updateMessageInSession(aiMessage.id, m => ({ ...m, content: finalContent }));
        }

        if (chunk.functionCalls) {
            collectedFunctionCalls.push(...chunk.functionCalls);
        }
      }

      if (collectedFunctionCalls.length > 0) {
        const functionResponses = [];
        for (const fc of collectedFunctionCalls) {
            if (fc.name === 'performGesture') {
                const gesture = fc.args.gestureName as Gesture;
                setCurrentGesture(gesture);
                updateActiveSession(s => ({...s, currentGesture: gesture}));
                setTimeout(() => {
                   setCurrentGesture('idle');
                   updateActiveSession(s => ({...s, currentGesture: 'idle'}));
                }, 2500);
            }
            functionResponses.push({
                functionResponse: {
                    id: fc.id,
                    name: fc.name,
                    response: { result: "ok" },
                }
            });
        }
        
        const followUpResult = await chat.sendMessageStream({ message: functionResponses });
        for await (const chunk of followUpResult) {
            if (chunk.text) {
                finalContent += chunk.text;
                updateMessageInSession(aiMessage.id, m => ({ ...m, content: finalContent }));
            }
        }
      }

      updateMessageInSession(aiMessage.id, m => ({ ...m, isGenerating: false }));

    } catch (error) {
      console.error("Error sending message:", error);
      updateMessageInSession(aiMessage.id, m => ({ ...m, content: `Error: ${error instanceof Error ? error.message : String(error)}`, isGenerating: false }));
    } finally {
      setIsLoading(false);
    }
  };
  
    const handleEditMessage = async (messageId: string, newContent: string) => {
        if (!newContent.trim()) return;
        setIsLoading(true);
    
        const session = getActiveSession();
        if (!session) {
          setIsLoading(false);
          return;
        }
    
        const messageIndex = session.messages.findIndex(m => m.id === messageId);
        if (messageIndex === -1 || session.messages[messageIndex].role !== 'user') {
          setIsLoading(false);
          return;
        }
        
        const truncatedMessages = session.messages.slice(0, messageIndex + 1);
        truncatedMessages[messageIndex] = { ...truncatedMessages[messageIndex], content: newContent, timestamp: new Date() };
        
        const aiMessage: Message = { id: `msg-${Date.now() + 1}`, role: 'model', content: '', timestamp: new Date(), isGenerating: true };
        const messagesForGeneration = [...truncatedMessages, aiMessage];
        
        updateActiveSession(s => ({ ...s, messages: messagesForGeneration }));
    
        try {
          if (!process.env.API_KEY) throw new Error("API_KEY environment variable not set");
          const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
          const activeAvatar = session.activeAvatar;
          
          const systemInstruction = activeAvatar
            ? `You are ${activeAvatar.name}. Emulate their personality, tone, and language style, which is described as: "${activeAvatar.style}". Respond to the user's message as this character, staying true to their personality. Do not break character. You can also use the 'performGesture' tool to perform a visual gesture to make the conversation more expressive. Use gestures sparingly and only when they make sense.`
            : activePersona.systemInstruction;
    
          const chat = ai.chats.create({ model: activePersona.model, config: { systemInstruction } });
          const promptParts = [{ text: newContent }];
          
          const tools: any[] = activePersona.tools ? activePersona.tools.map(t => (typeof t === 'string' ? { [t]: {} } : t)) : [];
          const toolConfig = activePersona.tools?.includes('googleMaps') && userLocation ? { retrievalConfig: { latLng: userLocation } } : {};
          
          const result = await chat.sendMessageStream({ message: promptParts, config: { tools, toolConfig: Object.keys(toolConfig).length > 0 ? toolConfig : undefined } });
          
          let finalContent = '';
          for await (const chunk of result) {
            finalContent += chunk.text;
            updateMessageInSession(aiMessage.id, m => ({ ...m, content: finalContent }));
          }
          updateMessageInSession(aiMessage.id, m => ({ ...m, isGenerating: false }));
    
        } catch (error) {
            console.error("Error editing message:", error);
            updateMessageInSession(aiMessage.id, m => ({ ...m, content: `Error: ${error instanceof Error ? error.message : String(error)}`, isGenerating: false }));
        } finally {
            setIsLoading(false);
        }
      };
      
    const handleStopTextToSpeech = useCallback(() => {
      if (ttsAudioSource) {
        ttsAudioSource.onended = null;
        ttsAudioSource.stop();
        setTtsAudioSource(null);
        setSpeakingMessageId(null);
      }
    }, [ttsAudioSource]);

    const handleTextToSpeech = async (messageId: string, text: string) => {
        if (speakingMessageId === messageId) {
          handleStopTextToSpeech();
          return;
        }
        handleStopTextToSpeech();
        setSpeakingMessageId(messageId);
    
        try {
          if (!process.env.API_KEY) throw new Error("API_KEY environment variable not set");
          const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
          const activeSession = getActiveSession();
          const voiceToUse = activeSession?.activeAvatar?.voice || settings.voice;
    
          const response = await ai.models.generateContent({
            model: "gemini-2.5-flash-preview-tts",
            contents: [{ parts: [{ text }] }],
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voiceToUse },
                },
              },
            },
          });
          
          const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          
          if (base64Audio) {
            const audioBuffer = await decodeAudioData(decode(base64Audio), ttsAudioContext, 24000, 1);
            const source = ttsAudioContext.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(ttsAudioContext.destination);
            
            source.onended = () => {
              setSpeakingMessageId(null);
              setTtsAudioSource(null);
            };
            
            source.start();
            setTtsAudioSource(source);
          } else {
            throw new Error("No audio data received from API.");
          }
        } catch (error) {
          console.error("TTS Error:", error);
          setSpeakingMessageId(null);
        }
      };

  return (
    <div className="flex h-screen font-sans bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100">
      <Sidebar
        isOpen={isSidebarOpen}
        setIsOpen={setIsSidebarOpen}
        personas={PERSONAS}
        activePersona={activePersona}
        onSelectPersona={(persona) => {
            setActivePersona(persona);
            handleNewChat(persona);
        }}
        chatSessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        isIncognito={isIncognito}
        setIsIncognito={setIsIncognito}
        settings={settings}
        setSettings={setSettings}
      />
      <main className="flex-1 flex flex-col">
        <ChatView
          persona={activePersona}
          session={getActiveSession()}
          isLoading={isLoading}
          onSendMessage={handleSendMessage}
          isLive={isLive}
          startLiveSession={() => startLiveSession(activePersona)}
          closeLiveSession={closeLiveSession}
          isMuted={isMuted}
          toggleMute={toggleMute}
          transcription={transcription}
          error={liveChatError}
          onTextToSpeech={handleTextToSpeech}
          onStopTextToSpeech={handleStopTextToSpeech}
          speakingMessageId={speakingMessageId}
          isVeoKeyInvalid={isVeoKeyInvalid}
          onVeoKeyAction={() => setIsVeoKeyInvalid(false)}
          onPersonaSwitch={handlePersonaSwitch}
          onEditMessage={handleEditMessage}
          onStartAvatarSession={handleStartAvatarSession}
          onToggleSidebar={() => setIsSidebarOpen(o => !o)}
        />
      </main>
    </div>
  );
};

export default App;