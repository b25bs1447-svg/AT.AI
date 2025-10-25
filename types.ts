import type { ComponentType } from 'react';
import type { PersonalityData } from './data/personalities';
import type { Chat } from '@google/genai';

export type Role = 'user' | 'model';

export type Gesture = 'nod' | 'shake_head' | 'thinking' | 'greeting' | 'explaining' | 'idle';

export interface Source {
  url: string;
  title: string;
  type: 'web' | 'map';
  reviewSnippets?: { publisher: string; text: string; }[];
  placeDetails?: { name: string; address: string };
}

export type FileAttachment = {
  mimeType: string;
  data: string; // base64
};

export interface Message {
  id: string;
  role: Role;
  content: string;
  image?: FileAttachment;
  videoPreview?: string; // data URL for video preview
  generatedImage?: string; // data:image/...;base64,...
  generatedVideo?: string; // URL for the video
  sources?: Source[];
  timestamp: Date;
  isGenerating?: boolean;
}

export type TaskType = 'chat' | 'image-generation' | 'video-generation' | 'image-edit' | 'video-analysis';

export interface Persona {
  id: string;
  name: string;
  description: string;
  systemInstruction: string;
  model: string;
  avatar: ComponentType<{ className?: string }>;
  taskType?: TaskType;
  tools?: (('googleSearch' | 'googleMaps') | object)[];
  thinkingBudget?: number;
  isPremium?: boolean;
  price?: string;
}

export interface ChatSession {
  id: string;
  persona: Persona;
  messages: Message[];
  createdAt: Date;
  activeAvatar?: PersonalityData;
  currentGesture?: Gesture;
  chat?: Chat;
}

export interface Settings {
    theme: 'light' | 'dark';
    voice: 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
}

export interface Transcription {
  input: string;
  output: string;
  isFinal: boolean;
}