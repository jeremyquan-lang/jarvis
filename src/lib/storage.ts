import type { ChatMessage, Preferences, StoredChat, StoredData } from '../types';
import { LANGUAGE_OPTIONS } from './commands';

const PREF_KEY = 'jarvis.preferences.v1';
const CHAT_KEY = 'jarvis.chats.v2';
const LEGACY_KEY = 'jarvis.conversation.v1';
const MEMORY_KEY = 'jarvis.memory.v1';
const LESSONS_KEY = 'jarvis.lessons.v1';
const WELCOME_KEY = 'jarvis.welcome.v1';

export const DEFAULT_PREFERENCES: Preferences = {
  length: 'brief',
  tone: 'butler',
  language: 'en-US',
  voiceReplies: true,
  autoListen: false,
  soundCues: true,
  bargeIn: false,
  wakeWord: false,
  alwaysListen: true,
  customInstructions: '',
};

function readJson(key: string): unknown {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is full or disabled. The app still works for this page load.
  }
}

function isStoredMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === 'string' &&
    item.id.length > 0 &&
    (item.role === 'user' || item.role === 'assistant') &&
    typeof item.content === 'string' &&
    typeof item.time === 'string'
  );
}

function cleanMessages(input: unknown): ChatMessage[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter(isStoredMessage)
    .filter((message) => message.content.trim().length > 0)
    .map(({ id, role, content, time }) => ({ id, role, content, time }));
}

export function loadPreferences(): Preferences {
  const raw = readJson(PREF_KEY) as Partial<Preferences> | null;
  if (!raw || typeof raw !== 'object') return DEFAULT_PREFERENCES;
  return {
    length: raw.length === 'detailed' ? 'detailed' : 'brief',
    tone: raw.tone === 'direct' || raw.tone === 'coach' ? raw.tone : 'butler',
    language: LANGUAGE_OPTIONS.some((item) => item.value === raw.language) ? (raw.language as string) : 'en-US',
    voiceReplies: typeof raw.voiceReplies === 'boolean' ? raw.voiceReplies : DEFAULT_PREFERENCES.voiceReplies,
    autoListen: typeof raw.autoListen === 'boolean' ? raw.autoListen : DEFAULT_PREFERENCES.autoListen,
    soundCues: typeof raw.soundCues === 'boolean' ? raw.soundCues : DEFAULT_PREFERENCES.soundCues,
    bargeIn: typeof raw.bargeIn === 'boolean' ? raw.bargeIn : DEFAULT_PREFERENCES.bargeIn,
    wakeWord: typeof raw.wakeWord === 'boolean' ? raw.wakeWord : DEFAULT_PREFERENCES.wakeWord,
    alwaysListen: typeof raw.alwaysListen === 'boolean' ? raw.alwaysListen : DEFAULT_PREFERENCES.alwaysListen,
    customInstructions:
      typeof raw.customInstructions === 'string' ? raw.customInstructions.slice(0, 600) : '',
  };
}

export function savePreferences(preferences: Preferences) {
  writeJson(PREF_KEY, preferences);
}

export function loadMemory(): string[] {
  const raw = readJson(MEMORY_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 15);
}

export function saveMemory(memory: string[]) {
  writeJson(MEMORY_KEY, memory.length ? memory : null);
}

export function loadLessons(): string[] {
  const raw = readJson(LESSONS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 200))
    .filter(Boolean)
    .slice(-10);
}

export function saveLessons(lessons: string[]) {
  writeJson(LESSONS_KEY, lessons.length ? lessons.slice(-10) : null);
}

export function toStoredMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages
    .filter((message) => message.id !== 'greeting' && !message.pending && !message.failed)
    .filter((message) => message.content.trim().length > 0)
    .map(({ id, role, content, time }) => ({ id, role, content, time }));
}

export function chatTitle(messages: ChatMessage[]) {
  const first = messages.find((message) => message.role === 'user')?.content.replace(/\s+/g, ' ').trim();
  return first ? first.slice(0, 42) : 'Conversation';
}

export function loadStoredData(): StoredData {
  const raw = readJson(CHAT_KEY) as Partial<StoredData> | null;
  if (raw && Array.isArray(raw.chats)) {
    const chats: StoredChat[] = raw.chats
      .filter((item): item is StoredChat => Boolean(item && typeof item.id === 'string' && typeof item.title === 'string'))
      .map((item) => ({
        id: item.id,
        title: typeof item.title === 'string' && item.title ? item.title : 'Conversation',
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
        messages: cleanMessages(item.messages),
      }))
      .filter((item) => item.messages.length > 0);
    const activeId = typeof raw.activeId === 'string' && chats.some((chat) => chat.id === raw.activeId) ? raw.activeId : '';
    return { activeId, chats };
  }

  const legacy = readJson(LEGACY_KEY) as { messages?: unknown } | null;
  const messages = cleanMessages(legacy?.messages);
  if (messages.length > 0) {
    const chat: StoredChat = {
      id: crypto.randomUUID(),
      title: chatTitle(messages),
      updatedAt: Date.now(),
      messages,
    };
    const data: StoredData = { activeId: chat.id, chats: [chat] };
    saveStoredData(data.activeId, data.chats);
    return data;
  }
  return { activeId: '', chats: [] };
}

export function saveStoredData(activeId: string, chats: StoredChat[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    // Storage is disabled.
  }
  writeJson(CHAT_KEY, { activeId, chats });
}

export function loadWelcomeSeen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(WELCOME_KEY) === 'seen';
  } catch {
    return true;
  }
}

export function saveWelcomeSeen() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WELCOME_KEY, 'seen');
  } catch {
    // Storage is disabled.
  }
}
