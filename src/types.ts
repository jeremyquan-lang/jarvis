export type Role = 'user' | 'assistant';

export type AssistantState = 'idle' | 'listening' | 'thinking' | 'speaking';

export type LinkMode = 'ai' | 'local';

export type MicPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export type AnswerLength = 'brief' | 'detailed';

export type Tone = 'butler' | 'direct' | 'coach';

export interface Preferences {
  length: AnswerLength;
  tone: Tone;
  language: string;
  voiceReplies: boolean;
  autoListen: boolean;
  soundCues: boolean;
  bargeIn: boolean;
  wakeWord: boolean;
  alwaysListen: boolean;
  customInstructions: string;
}

export interface PageContext {
  url: string;
  title: string;
  text: string;
  source: 'web' | 'youtube';
  truncated?: boolean;
  hasTranscript?: boolean;
  videoId?: string;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  time: string;
  pending?: boolean;
  failed?: boolean;
}

export interface StoredChat {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface StoredData {
  activeId: string;
  chats: StoredChat[];
}

export interface ServerStatus {
  ai: boolean;
  model: string;
  locked?: boolean;
}

export interface SpeechAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechAlternativeLike;
}

export interface SpeechResultListLike {
  readonly length: number;
  [index: number]: SpeechResultLike;
}

export interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechResultListLike;
}

export interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message: string;
}

export interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
