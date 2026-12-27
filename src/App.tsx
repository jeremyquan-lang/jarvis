import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { MessageBubble } from './components/MessageBubble';
import { Reactor } from './components/Reactor';
import { SettingsDialog } from './components/SettingsDialog';
import { WelcomeDialog } from './components/WelcomeDialog';
import { BrowserLinkDialog } from './components/BrowserLinkDialog';
import {
  BoltIcon,
  BookIcon,
  CommandIcon,
  GearIcon,
  LogoMark,
  MicIcon,
  RotateIcon,
  SendIcon,
  ShieldIcon,
  SparkIcon,
  StopIcon,
} from './components/Icons';
import type {
  AssistantState,
  ChatMessage,
  LinkMode,
  MicPermission,
  PageContext,
  Preferences,
  ServerStatus,
  SpeechRecognitionConstructor,
  SpeechRecognitionEventLike,
  SpeechRecognitionLike,
  StoredChat,
} from './types';
import { cleanForSpeech, takeSpeechChunks } from './lib/speech';
import {
  extractWeatherPlace,
  formatClockReply,
  isClosePageCommand,
  isSelfReviewCommand,
  parseClockQuestion,
  parseFeedback,
  parseForget,
  parseMediaCommand,
  parseRemember,
  parseReminder,
} from './lib/commands';
import { findUrl, parseAppCommand } from './lib/apps';
import {
  browserStatusReply,
  describeBrowserResult,
  isBrowserStatusQuery,
  isExtensionOutdated,
  parseBrowserAction,
} from './lib/browserActions';
import { parseWakeSpeech, stripCommandEnding } from './lib/wake';
import type { BrowserAction, BrowserResult } from './lib/browserActions';
import {
  AGENT_MAX_STEPS,
  describeToolStep,
  formatToolResult,
  parseAgentPlan,
  parseCorrection,
  readChatStream,
  toolCallToAction,
} from './lib/agent';
import type { AgentToolResult } from './lib/agent';
import type { ParsedReminder } from './lib/commands';
import {
  chatTitle,
  loadLessons,
  loadMemory,
  loadPreferences,
  loadStoredData,
  loadWelcomeSeen,
  saveLessons,
  saveMemory,
  savePreferences,
  saveStoredData,
  saveWelcomeSeen,
  toStoredMessages,
} from './lib/storage';
import { playChime } from './lib/sound';

type ChatEvent =
  | { type: 'meta'; mode?: LinkMode; model?: string }
  | { type: 'delta'; value: string }
  | { type: 'error'; message?: string }
  | { type: 'done' };

const UNLOCK_KEY = 'jarvis.unlock';
const COMMAND_SILENCE_MS = 5000;
const WAKE_ARM_MS = 8000;

const QUICK_COMMANDS = [
  { name: 'Humor protocol', prompt: 'Tell me a joke.', Icon: SparkIcon },
  { name: 'Capabilities', prompt: 'What can you do?', Icon: CommandIcon },
  { name: 'Random knowledge', prompt: 'Teach me a surprising fact.', Icon: BookIcon },
  { name: 'Focus boost', prompt: 'Give me a line to stay focused.', Icon: BoltIcon },
];

const STATE_COPY: Record<AssistantState, { eyebrow: string; title: string; hint: string; cta: string }> = {
  idle: {
    eyebrow: 'SYSTEM STATE // STANDBY',
    title: 'Awaiting your command.',
    hint: 'Tap the core, press the mic, or hold Space to speak.',
    cta: 'Tap to speak',
  },
  listening: {
    eyebrow: 'SYSTEM STATE // LISTENING',
    title: 'I am listening.',
    hint: 'Speak naturally. Tap again, or release Space, to send.',
    cta: 'Listening — tap to send',
  },
  thinking: {
    eyebrow: 'SYSTEM STATE // PROCESSING',
    title: 'Working on it.',
    hint: 'The neural core is composing a reply.',
    cta: 'Processing…',
  },
  speaking: {
    eyebrow: 'SYSTEM STATE // VOICE OUTPUT',
    title: 'Responding.',
    hint: 'Tap the core to interrupt and speak.',
    cta: 'Interrupt & speak',
  },
};

function formatMessageTime(date = new Date()) {
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

function formatHeaderClock(date: Date) {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function formatHeaderDate(date: Date) {
  return date
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    .toUpperCase();
}

function greetingFor(mode: LinkMode | null) {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  if (mode === 'ai') {
    return `Good ${part}, sir. All systems are online. How may I assist you?`;
  }
  return `Good ${part}, sir. The local interface is online, but my AI core is offline. Add a Baseten API key for full conversation. For now, ask me for the time, the date, a joke, or a fact.`;
}

function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function speechErrorMessage(code: string) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow the microphone in your browser and try again.';
    case 'no-speech':
      return 'I did not hear anything. Tap the core, or type your message, to try again.';
    case 'audio-capture':
      return 'No microphone was found. Check your audio input device.';
    case 'network':
      return 'Voice recognition needs a network connection. Check your connection, or type your message instead.';
    case 'language-not-supported':
      return 'Voice recognition does not support this language. Pick another language in Settings.';
    default:
      return 'Voice input stopped unexpectedly. Please try again, or type your message.';
  }
}

function createGreeting(mode: LinkMode | null): ChatMessage {
  return {
    id: 'greeting',
    role: 'assistant',
    content: mode === null ? 'Initializing neural interface…' : greetingFor(mode),
    time: formatMessageTime(),
  };
}

function pickVoice(synth: SpeechSynthesis, language: string) {
  const voices = synth.getVoices();
  const base = language.split('-')[0].toLowerCase();
  const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(base));
  if (base === 'en') {
    const preferredNames = ['daniel', 'google uk english male', 'microsoft ryan', 'microsoft guy', 'alex'];
    const preferred = preferredNames
      .map((name) => matching.find((voice) => voice.name.toLowerCase().includes(name)))
      .find(Boolean);
    const named = preferred ?? matching.find((item) => /male|david|mark|george|james/i.test(item.name));
    if (named) return named;
  }
  return matching[0];
}

function notify(title: string, body: string) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body });
  } catch {
    // Notifications are optional.
  }
}

export default function App() {
  const [boot] = useState(() => ({ data: loadStoredData(), welcomeSeen: loadWelcomeSeen() }));
  const [prefs, setPrefs] = useState<Preferences>(() => loadPreferences());
  const [memory, setMemory] = useState<string[]>(() => loadMemory());
  const [lessons, setLessons] = useState<string[]>(() => loadLessons());
  const initialChat = boot.data.chats.find((chat) => chat.id === boot.data.activeId);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    createGreeting(null),
    ...(initialChat?.messages ?? []),
  ]);
  const [chats, setChats] = useState<StoredChat[]>(boot.data.chats);
  const [activeChatId, setActiveChatId] = useState(() => boot.data.activeId || crypto.randomUUID());
  const [mode, setMode] = useState<LinkMode | null>(null);
  const [model, setModel] = useState('');
  const [micPermission, setMicPermission] = useState<MicPermission>('unknown');
  const [locked, setLocked] = useState(false);
  const [unlocked, setUnlocked] = useState(() => {
    try {
      return Boolean(window.sessionStorage.getItem(UNLOCK_KEY));
    } catch {
      return false;
    }
  });
  const [showWelcome, setShowWelcome] = useState(() => !boot.welcomeSeen);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [browserLinked, setBrowserLinked] = useState(false);
  const [extensionOutdated, setExtensionOutdated] = useState(false);
  const [browserHelpOpen, setBrowserHelpOpen] = useState(false);
  const [appState, setAppState] = useState<AssistantState>('idle');
  const [input, setInput] = useState('');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [pageContext, setPageContext] = useState<PageContext | null>(null);
  const [video, setVideo] = useState<{ id: string; title: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportNote, setExportNote] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [voiceSupported] = useState(() => Boolean(getSpeechRecognition()));
  const [synthSupported] = useState(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined',
  );

  const messagesRef = useRef(messages);
  const modeRef = useRef<LinkMode | null>(mode);
  const appStateRef = useRef<AssistantState>('idle');
  const prefsRef = useRef(prefs);
  const passwordRef = useRef('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const heardRef = useRef('');
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speechQueueRef = useRef<string[]>([]);
  const pendingSpeechRef = useRef('');
  const streamOpenRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const sessionRef = useRef(0);
  const autoListenTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sendRef = useRef<(text: string) => void>(() => {});
  const startListenRef = useRef<() => void>(() => {});
  const finishListenRef = useRef<() => void>(() => {});
  const pushToTalkRef = useRef(false);
  const pageContextRef = useRef<PageContext | null>(null);
  const videoRef = useRef<{ id: string; title: string } | null>(null);
  const playerRef = useRef<HTMLIFrameElement | null>(null);
  const browserLinkedRef = useRef(false);
  const extensionOutdatedRef = useRef(false);
  const lessonsRef = useRef<string[]>(lessons);
  const browserPendingRef = useRef(new Map<string, { resolve: (result: BrowserResult) => void; timer: number }>());
  const pingBrowserRef = useRef<() => void>(() => {});
  const timersRef = useRef<Set<number>>(new Set());
  const wakeRecRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeTimerRef = useRef<number | null>(null);
  const wakeCommandTimerRef = useRef<number | null>(null);
  const wakeArmTimerRef = useRef<number | null>(null);
  const listenSilenceTimerRef = useRef<number | null>(null);
  const wakeHeardRef = useRef('');
  const bargeRecRef = useRef<SpeechRecognitionLike | null>(null);
  const bargeTimerRef = useRef<number | null>(null);
  const modalOpenRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const exportTimerRef = useRef<number | null>(null);

  function changeState(next: AssistantState) {
    appStateRef.current = next;
    setAppState(next);
  }

  function updatePrefs(patch: Partial<Preferences>) {
    setPrefs((previous) => {
      const next = { ...previous, ...patch };
      prefsRef.current = next;
      return next;
    });
  }

  function clearAutoListenTimer() {
    if (autoListenTimerRef.current !== null) {
      window.clearTimeout(autoListenTimerRef.current);
      autoListenTimerRef.current = null;
    }
  }

  function setLinkMode(next: LinkMode) {
    modeRef.current = next;
    setMode(next);
  }

  function apiFetch(inputUrl: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (passwordRef.current) headers.set('x-jarvis-password', passwordRef.current);
    return fetch(inputUrl, { ...init, headers });
  }

  function unlock(password: string) {
    passwordRef.current = password;
    try {
      window.sessionStorage.setItem(UNLOCK_KEY, password);
    } catch {
      // The tab still works until it is closed.
    }
    setUnlocked(true);
  }

  function lockAgain() {
    passwordRef.current = '';
    try {
      window.sessionStorage.removeItem(UNLOCK_KEY);
    } catch {
      // Ignore storage errors.
    }
    setUnlocked(false);
    setLocked(true);
  }

  async function requestMicrophone(): Promise<string | null> {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!voiceSupported) {
      setMicPermission('unavailable');
      return 'Voice input is not supported in this browser. Use Chrome, Edge, or Safari, or type below.';
    }
    if (!media?.getUserMedia) return null;

    try {
      const stream = await media.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      setMicPermission('granted');
      setError(null);
      return null;
    } catch (caught) {
      let next: MicPermission = 'unknown';
      let message = 'I could not access the microphone. Please try again.';
      if (caught instanceof DOMException && (caught.name === 'NotAllowedError' || caught.name === 'SecurityError')) {
        next = 'denied';
        message = 'Microphone access was blocked. Allow the microphone in your browser and try again.';
      } else if (caught instanceof DOMException && (caught.name === 'NotFoundError' || caught.name === 'DevicesNotFoundError')) {
        next = 'unavailable';
        message = 'No microphone was found. Check your audio input device.';
      }
      setMicPermission(next);
      setError(message);
      return message;
    }
  }

  function applyPage(next: PageContext | null) {
    pageContextRef.current = next;
    setPageContext(next);
  }

  function applyVideo(next: { id: string; title: string } | null) {
    videoRef.current = next;
    setVideo(next);
  }

  function closePageContext(clearVideo: boolean) {
    applyPage(null);
    if (clearVideo) applyVideo(null);
  }

  function sendVideoCommand(command: 'pause' | 'play' | 'mute' | 'unmute') {
    const func = command === 'pause' ? 'pauseVideo' : command === 'play' ? 'playVideo' : command;
    playerRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
  }

  function sendBrowserCommand(command: BrowserAction) {
    return new Promise<BrowserResult>((resolve) => {
      const id = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        browserPendingRef.current.delete(id);
        resolve({ ok: false, error: 'The browser link did not answer. Reload this page, then try again.' });
      }, 20000);
      browserPendingRef.current.set(id, { resolve, timer });
      window.postMessage({ source: 'jarvis-app', type: 'jarvis:command', id, command }, '*');
    });
  }

  async function openAppWithExtension(userText: string, appCommand: { url: string; label: string }) {
    abortRef.current?.abort();
    abortRef.current = null;
    stopListening();
    cancelSpeech();
    clearAutoListenTimer();
    setError(null);
    setInterim('');
    setInput('');
    changeState('thinking');
    const result = await sendBrowserCommand({ action: 'openTab', url: appCommand.url });
    localCommandReply(
      userText,
      result.ok
        ? `Opening ${appCommand.label} in a new tab, sir.`
        : `I could not open a new tab. You can open ${appCommand.label} with this link: ${appCommand.url}`,
    );
  }

  async function runBrowserAction(userText: string, command: BrowserAction) {
    if (!browserLinkedRef.current) {
      localCommandReply(
        userText,
        command.action === 'media'
          ? 'To control a video in another tab, I need the browser link first. Click "Link browser" above the chat, install the Jarvis extension once, then reload this page.'
          : 'I need the browser link first. Click "Link browser" above the chat, install the Jarvis extension once, then reload this page.',
      );
      return;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    stopListening();
    cancelSpeech();
    clearAutoListenTimer();
    setError(null);
    setInterim('');
    setInput('');
    if (command.action !== 'readTab') changeState('thinking');
    const result = await sendBrowserCommand(command);
    if (command.action === 'readTab' && result.ok && typeof result.text === 'string') {
      const rawText = result.text.trim();
      if (!rawText) {
        localCommandReply(userText, `I opened the tab "${result.title || 'Current tab'}" but did not find readable text on it.`);
        return;
      }
      applyPage({
        url: result.url || '',
        title: result.title || 'Current tab',
        text: rawText.slice(0, 12000),
        source: 'web',
        truncated: rawText.length > 12000,
      });
      void requestReply(userText, messagesRef.current);
      return;
    }
    localCommandReply(userText, describeBrowserResult(command, result));
  }

  function addLesson(lesson: string) {
    const clean = lesson.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!clean) return;
    const current = lessonsRef.current;
    if (current.some((item) => item.toLowerCase() === clean.toLowerCase())) return;
    const next = [...current, clean].slice(-10);
    lessonsRef.current = next;
    setLessons(next);
  }

  function addMemoryFact(fact: string) {
    const clean = fact.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!clean) return;
    setMemory((previous) => {
      if (previous.some((item) => item.toLowerCase() === clean.toLowerCase())) return previous;
      return [...previous, clean].slice(-15);
    });
  }

  /* ---------- Listening ---------- */

  function stopListening() {
    const recognition = recognitionRef.current;
    pushToTalkRef.current = false;
    transcriptRef.current = '';
    heardRef.current = '';
    if (listenSilenceTimerRef.current !== null) {
      window.clearTimeout(listenSilenceTimerRef.current);
      listenSilenceTimerRef.current = null;
    }
    if (!recognition) return;
    recognitionRef.current = null;
    try {
      recognition.abort();
    } catch {
      // The recognition session was already closed.
    }
    if (appStateRef.current === 'listening') changeState('idle');
  }

  function finishListening() {
    const recognition = recognitionRef.current;
    if (!recognition) {
      if (appStateRef.current === 'listening' && wakeRecRef.current) {
        stopWakeRec();
        scheduleWakeRestart(250);
      }
      return;
    }
    try {
      recognition.stop();
    } catch {
      stopListening();
    }
  }

  function startListening() {
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      setError('Voice input is not supported in this browser. Use Chrome, Edge, or Safari, or type below.');
      return;
    }
    if (appStateRef.current === 'thinking' || appStateRef.current === 'listening') return;

    clearAutoListenTimer();
    cancelSpeech();
    stopWakeRec();

    const recognition = new Recognition();
    recognition.lang = prefsRef.current.language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;
    transcriptRef.current = '';
    heardRef.current = '';

    setError(null);
    setInterim('');
    changeState('listening');

    recognition.onstart = () => {
      if (recognitionRef.current !== recognition) return;
      changeState('listening');
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (recognitionRef.current !== recognition) return;
      let finalText = '';
      let interimText = '';
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result || !result.length) continue;
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) finalText += text;
        else interimText += text;
      }
      transcriptRef.current = finalText.trim();
      heardRef.current = `${finalText}${interimText}`.trim();
      const shown = `${finalText}${interimText}`.trim();
      if (shown) {
        setError(null);
        setInterim(shown);
        // "please", "thanks", or "thank you" at the end sends the request at once.
        const polite = stripCommandEnding(shown);
        if (polite.ended && polite.text) {
          recognitionRef.current = null;
          transcriptRef.current = '';
          heardRef.current = '';
          setInterim('');
          try {
            recognition.abort();
          } catch {
            // The recognition session was already closed.
          }
          sendRef.current(polite.text);
          scheduleWakeRestart(400);
          return;
        }
        // Otherwise send the request after 5 seconds of quiet.
        if (listenSilenceTimerRef.current !== null) window.clearTimeout(listenSilenceTimerRef.current);
        listenSilenceTimerRef.current = window.setTimeout(() => {
          listenSilenceTimerRef.current = null;
          if (recognitionRef.current !== recognition) return;
          recognitionRef.current = null;
          const pendingText = (transcriptRef.current || heardRef.current).trim();
          transcriptRef.current = '';
          heardRef.current = '';
          setInterim('');
          try {
            recognition.abort();
          } catch {
            // The recognition session was already closed.
          }
          const command = stripCommandEnding(pendingText).text;
          if (command) {
            sendRef.current(command);
            scheduleWakeRestart(400);
          } else {
            if (appStateRef.current === 'listening') changeState('idle');
            scheduleWakeRestart(300);
          }
        }, COMMAND_SILENCE_MS);
      }
    };

    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      if (listenSilenceTimerRef.current !== null) {
        window.clearTimeout(listenSilenceTimerRef.current);
        listenSilenceTimerRef.current = null;
      }
      const text = (transcriptRef.current || heardRef.current).trim();
      transcriptRef.current = '';
      heardRef.current = '';
      setInterim('');
      if (event.error === 'aborted') return;
      if (text && event.error === 'no-speech') {
        const command = stripCommandEnding(text).text;
        if (command) {
          sendRef.current(command);
          scheduleWakeRestart(400);
        } else {
          if (appStateRef.current === 'listening') changeState('idle');
          scheduleWakeRestart(300);
        }
        return;
      }
      const quiet = prefsRef.current.alwaysListen && ['no-speech', 'network', 'aborted'].includes(event.error);
      if (!quiet) setError(speechErrorMessage(event.error));
      if (appStateRef.current === 'listening') changeState('idle');
      scheduleWakeRestart(quiet ? 500 : 300);
    };

    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      if (listenSilenceTimerRef.current !== null) {
        window.clearTimeout(listenSilenceTimerRef.current);
        listenSilenceTimerRef.current = null;
      }
      const text = (transcriptRef.current || heardRef.current).trim();
      transcriptRef.current = '';
      heardRef.current = '';
      setInterim('');
      if (text) {
        const command = stripCommandEnding(text).text;
        if (command) {
          sendRef.current(command);
          scheduleWakeRestart(400);
          return;
        }
      }
      if (appStateRef.current === 'listening') changeState('idle');
      scheduleWakeRestart(350);
    };

    try {
      recognition.start();
      if (prefsRef.current.soundCues) playChime('open');
    } catch {
      recognitionRef.current = null;
      transcriptRef.current = '';
      heardRef.current = '';
      setInterim('');
      changeState('idle');
      if (!prefsRef.current.alwaysListen) setError('Voice input could not start. Please try again.');
      scheduleWakeRestart(900);
    }
  }

  /* ---------- Speaking ---------- */

  function cancelSpeech() {
    streamOpenRef.current = false;
    speechQueueRef.current = [];
    pendingSpeechRef.current = '';
    utteranceRef.current = null;
    setCaption('');
    if (synthSupported) window.speechSynthesis.cancel();
  }

  function finishSpeaking() {
    if (appStateRef.current === 'speaking' || appStateRef.current === 'thinking') changeState('idle');
    setCaption('');
    if (prefsRef.current.autoListen) {
      clearAutoListenTimer();
      autoListenTimerRef.current = window.setTimeout(() => {
        autoListenTimerRef.current = null;
        if (prefsRef.current.autoListen && appStateRef.current === 'idle') startListenRef.current();
      }, 350);
    }
  }

  function createUtterance(text: string) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = prefsRef.current.language;
    utterance.rate = 1.02;
    utterance.pitch = 0.86;
    const voice = pickVoice(window.speechSynthesis, utterance.lang);
    if (voice) utterance.voice = voice;
    return utterance;
  }

  function pumpSpeech() {
    if (!synthSupported || utteranceRef.current) return;

    const next = speechQueueRef.current.shift();
    if (next === undefined) {
      if (!streamOpenRef.current) finishSpeaking();
      return;
    }

    const synth = window.speechSynthesis;
    const utterance = createUtterance(next);
    utteranceRef.current = utterance;
    utterance.onend = () => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      pumpSpeech();
    };
    utterance.onerror = () => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      pumpSpeech();
    };

    setCaption(next);
    changeState('speaking');
    synth.speak(utterance);
  }

  function queueSpeechChunks(text: string, flush: boolean) {
    const { chunks, rest } = takeSpeechChunks(text, flush);
    pendingSpeechRef.current = flush ? '' : rest;
    let queued = false;
    for (const chunk of chunks) {
      const spoken = cleanForSpeech(chunk);
      if (spoken) {
        speechQueueRef.current.push(spoken);
        queued = true;
      }
    }
    return queued;
  }

  function stopSpeaking() {
    cancelSpeech();
    if (appStateRef.current === 'speaking') changeState('idle');
  }

  /* ---------- Timers and local commands ---------- */

  function fireTimer(doneText: string) {
    if (prefsRef.current.soundCues) playChime('timer');
    const body = `Time is up, sir. ${doneText}`;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: body,
      time: formatMessageTime(),
    };
    setMessages((previous) => [...previous, message]);
    notify('J.A.R.V.I.S.', body);
    if (
      prefsRef.current.voiceReplies &&
      synthSupported &&
      appStateRef.current !== 'thinking' &&
      appStateRef.current !== 'listening'
    ) {
      queueSpeechChunks(body, true);
      pumpSpeech();
    }
  }

  function openInNewTab(url: string) {
    try {
      const opened = window.open(url, '_blank');
      if (!opened) return false;
      try {
        opened.opener = null;
      } catch {
        // The new page may already be cross-origin.
      }
      return true;
    } catch {
      return false;
    }
  }

  function scheduleTimer(reminder: ParsedReminder) {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fireTimer(reminder.done);
    }, reminder.delayMs);
    timersRef.current.add(id);
    try {
      if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    } catch {
      // Notifications are optional.
    }
  }

  function localCommandReply(userText: string, answer: string) {
    abortRef.current?.abort();
    abortRef.current = null;
    stopListening();
    cancelSpeech();
    clearAutoListenTimer();
    setError(null);
    setInterim('');
    setInput('');
    changeState('idle');
    stopWakeRec();
    scheduleWakeRestart(400);
    const time = formatMessageTime();
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: userText,
      time,
    };
    const assistantMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: answer,
      time,
    };
    setMessages((previous) => [...previous, userMessage, assistantMessage]);
    if (prefsRef.current.voiceReplies && synthSupported) {
      queueSpeechChunks(answer, true);
      pumpSpeech();
    }
  }

  async function localWeatherReply(text: string, place: string) {
    try {
      const response = await apiFetch(`/api/weather?q=${encodeURIComponent(place)}`);
      const data = (await response.json().catch(() => null)) as { summary?: string; error?: string } | null;
      if (response.status === 401) {
        lockAgain();
        localCommandReply(text, data?.error ?? 'Access password required.');
        return;
      }
      if (!response.ok || !data?.summary) throw new Error(data?.error ?? 'Weather data is unavailable right now.');
      localCommandReply(text, `Here is the weather. ${data.summary}.`);
    } catch (caught) {
      localCommandReply(text, caught instanceof Error ? caught.message : 'Weather data is unavailable right now.');
    }
  }

  /* ---------- Chat ---------- */

  async function requestReply(text: string, base: ChatMessage[]) {
    stopListening();
    cancelSpeech();
    setError(null);
    setInterim('');
    setInput('');
    setCopiedId(null);
    let activePage = pageContextRef.current;

    const sessionId = sessionRef.current;
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      time: formatMessageTime(),
    };
    const assistantId = crypto.randomUUID();
    const history = [...base, userMessage]
      .filter(
        (message) =>
          message.id !== 'greeting' && message.content.trim().length > 0 && !message.pending && !message.failed,
      )
      .slice(-16)
      .map(({ role, content }) => ({ role, content }));

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    streamOpenRef.current = prefsRef.current.voiceReplies && synthSupported;
    changeState('thinking');
    setMessages([
      ...base,
      userMessage,
      { id: assistantId, role: 'assistant', content: '', time: formatMessageTime(), pending: true },
    ]);
    if (prefsRef.current.soundCues) playChime('sent');

    try {
      const url = findUrl(text);
      if (url) {
        const pageResponse = await apiFetch(`/api/read?url=${encodeURIComponent(url)}`);
        const pageData = (await pageResponse.json().catch(() => null)) as
          | (Partial<PageContext> & { error?: string })
          | null;
        if (!pageResponse.ok || !pageData?.text) {
          if (pageResponse.status === 401) lockAgain();
          throw new Error(pageData?.error || 'I could not read that page right now.');
        }
        activePage = {
          url: pageData.url || url,
          title: pageData.title || url,
          text: pageData.text,
          source: pageData.source === 'youtube' ? 'youtube' : 'web',
          truncated: Boolean(pageData.truncated),
          hasTranscript: Boolean(pageData.hasTranscript),
          videoId: typeof pageData.videoId === 'string' ? pageData.videoId : undefined,
        };
        applyPage(activePage);
        if (activePage.videoId) applyVideo({ id: activePage.videoId, title: activePage.title });
      }

      if (modeRef.current === 'local' && activePage) {
        const words = activePage.text.split(/\s+/).filter(Boolean).length;
        const answer =
          activePage.source === 'youtube'
            ? `I read the YouTube page "${activePage.title}". ${activePage.hasTranscript ? 'I have the captions.' : 'I only found the title and description; YouTube did not give me the captions.'} My AI core is offline, so I cannot summarize it. Add an API key for full analysis.`
            : `I read the page "${activePage.title}" (${words} words). My AI core is offline, so I cannot summarize it. Add an API key for full analysis.`;
        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantId ? { ...message, content: answer, pending: false } : message,
          ),
        );
        abortRef.current = null;
        if (streamOpenRef.current) {
          streamOpenRef.current = false;
          queueSpeechChunks(answer, true);
          pumpSpeech();
        } else if (appStateRef.current !== 'listening') {
          changeState('idle');
        }
        return;
      }

      // With the browser link active, the AI picks the browser actions itself and sees each result.
      if (browserLinkedRef.current && modeRef.current !== 'local') {
        // Tool steps run before the reply, so do not stream speech yet.
        streamOpenRef.current = false;
        const toolResults: AgentToolResult[] = [];
        const doneSteps = new Map<string, string>();
        let finalReply = '';
        let lastSummary = '';
        let lastOk = true;
        for (let step = 0; step <= AGENT_MAX_STEPS; step += 1) {
          if (sessionRef.current !== sessionId) return;
          const response = await apiFetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages: history,
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              length: prefsRef.current.length,
              tone: prefsRef.current.tone,
              language: prefsRef.current.language.split('-')[0],
              memory,
              instructions: prefsRef.current.customInstructions,
              browserLinked: true,
              browserTools: true,
              extensionOutdated: extensionOutdatedRef.current,
              toolResults,
              lessons: lessonsRef.current,
              page: activePage ? { url: activePage.url, title: activePage.title, text: activePage.text } : undefined,
            }),
            signal: controller.signal,
          });
          if (!response.ok || !response.body) {
            let message = 'I could not reach my AI core. Please try again.';
            const data = (await response.json().catch(() => null)) as { error?: string } | null;
            if (data?.error) message = data.error;
            if (response.status === 401) lockAgain();
            throw new Error(message);
          }
          const result = await readChatStream(
            response,
            () => sessionRef.current === sessionId && abortRef.current === controller,
          );
          if (result.mode) setLinkMode(result.mode as LinkMode);
          if (result.model) setModel(result.model);
          if (result.cancelled || sessionRef.current !== sessionId || abortRef.current !== controller) return;

          const plan = parseAgentPlan(result.text);
          if (plan.kind === 'answer') {
            finalReply = plan.text;
            break;
          }
          const action = toolCallToAction(plan.tool, plan.args);
          if (!action) {
            toolResults.push({ tool: plan.tool.slice(0, 40), ok: false, result: 'Unknown tool or invalid arguments.' });
            continue;
          }
          const stepLabel = describeToolStep(action);
          const actionKey = JSON.stringify(action);
          const done = doneSteps.get(actionKey);
          if (done !== undefined) {
            // The AI asked for a step that already worked. Do not run it twice.
            const note = `Skipped: this exact step already ran in this request. Result: ${done}`;
            toolResults.push({ tool: stepLabel, ok: true, result: note });
            lastSummary = note;
            lastOk = true;
            continue;
          }
          if (step === AGENT_MAX_STEPS) break;
          setMessages((previous) =>
            previous.map((message) =>
              message.id === assistantId ? { ...message, content: `Working in the browser: ${stepLabel}` } : message,
            ),
          );
          let outcome = await sendBrowserCommand(action);
          if (sessionRef.current !== sessionId || abortRef.current !== controller) return;
          // An old extension copy does not know the clickVideo action. Say how to update it.
          if (
            action.action === 'clickVideo' &&
            !outcome.ok &&
            /do not know that browser action|unknown browser action/i.test(outcome.error || '')
          ) {
            extensionOutdatedRef.current = true;
            setExtensionOutdated(true);
            outcome = {
              ok: false,
              error:
                'The loaded browser extension is an old copy and cannot play videos yet. Tell the user to open chrome://extensions, click the reload arrow on the Jarvis extension, reload this page, then ask again.',
            };
          }
          if (
            action.action === 'media' &&
            (action.media === 'volume' || action.media === 'volume_up' || action.media === 'volume_down') &&
            !outcome.ok &&
            /do not know that media command/i.test(outcome.error || '')
          ) {
            extensionOutdatedRef.current = true;
            setExtensionOutdated(true);
            outcome = {
              ok: false,
              error:
                'The loaded browser extension is an old copy and cannot change the volume yet. Tell the user to open chrome://extensions, click the reload arrow on the Jarvis extension, reload this page, then ask again.',
            };
          }
          const summary = formatToolResult(action, outcome);
          if (outcome.ok) doneSteps.set(actionKey, summary);
          toolResults.push({ tool: stepLabel, ok: outcome.ok, result: summary });
          lastSummary = summary;
          lastOk = outcome.ok;
          if (!outcome.ok) {
            addLesson(`"${text.slice(0, 90)}" -> ${stepLabel} failed: ${(outcome.error || 'unknown error').slice(0, 140)}`);
          }
        }
        if (sessionRef.current !== sessionId || abortRef.current !== controller) return;
        if (!finalReply && toolResults.length > 0) {
          // Step limit reached: ask for the final answer only, with no more browser actions.
          const response = await apiFetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages: history,
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              length: prefsRef.current.length,
              tone: prefsRef.current.tone,
              language: prefsRef.current.language.split('-')[0],
              memory,
              instructions: prefsRef.current.customInstructions,
              browserLinked: true,
              browserTools: true,
              browserToolsFinal: true,
              extensionOutdated: extensionOutdatedRef.current,
              toolResults,
              lessons: lessonsRef.current,
              page: activePage ? { url: activePage.url, title: activePage.title, text: activePage.text } : undefined,
            }),
            signal: controller.signal,
          });
          if (response.ok && response.body) {
            const result = await readChatStream(
              response,
              () => sessionRef.current === sessionId && abortRef.current === controller,
            );
            if (result.mode) setLinkMode(result.mode as LinkMode);
            if (result.model) setModel(result.model);
            if (result.cancelled || sessionRef.current !== sessionId || abortRef.current !== controller) return;
            const plan = parseAgentPlan(result.text);
            if (plan.kind === 'answer') finalReply = plan.text;
          }
        }
        if (sessionRef.current !== sessionId || abortRef.current !== controller) return;
        if (!finalReply) {
          finalReply = lastSummary
            ? `${lastOk ? 'I did the browser steps, sir. Last result: ' : 'I could not finish that in the browser. Last result: '}${lastSummary}`
            : 'I could not finish that in the browser. Please tell me a little more.';
        }
        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantId ? { ...message, content: finalReply, pending: false } : message,
          ),
        );
        abortRef.current = null;
        if (prefsRef.current.voiceReplies && synthSupported) {
          queueSpeechChunks(finalReply, true);
          pumpSpeech();
        } else if (appStateRef.current !== 'listening') {
          changeState('idle');
        }
        return;
      }

      const response = await apiFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          length: prefsRef.current.length,
          tone: prefsRef.current.tone,
          language: prefsRef.current.language.split('-')[0],
          memory,
          instructions: prefsRef.current.customInstructions,
          browserLinked: browserLinkedRef.current,
          page: activePage ? { url: activePage.url, title: activePage.title, text: activePage.text } : undefined,
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        let message = 'I could not reach my AI core. Please try again.';
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        if (data?.error) message = data.error;
        if (response.status === 401) lockAgain();
        throw new Error(message);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let reply = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (sessionRef.current !== sessionId) return;

        buffer += decoder.decode(value, { stream: true });
        let separator = buffer.indexOf('\n\n');
        while (separator !== -1) {
          const block = buffer.slice(0, separator);
          buffer = buffer.slice(separator + 2);
          separator = buffer.indexOf('\n\n');

          const dataLine = block.split('\n').find((line) => line.startsWith('data:'));
          if (!dataLine) continue;

          let event: ChatEvent;
          try {
            event = JSON.parse(dataLine.slice(5).trim()) as ChatEvent;
          } catch {
            continue;
          }

          if (event.type === 'meta') {
            if (event.mode) setLinkMode(event.mode);
            if (event.model) setModel(event.model);
          } else if (event.type === 'delta') {
            reply += event.value;
            setMessages((previous) =>
              previous.map((message) => (message.id === assistantId ? { ...message, content: reply } : message)),
            );
            if (streamOpenRef.current) {
              const queued = queueSpeechChunks(pendingSpeechRef.current + event.value, false);
              if (queued) pumpSpeech();
            }
          } else if (event.type === 'error') {
            throw new Error(event.message || 'I could not complete that request. Please try again.');
          }
        }
      }

      if (sessionRef.current !== sessionId || abortRef.current !== controller) return;
      const finalReply = reply.trim();
      if (!finalReply) throw new Error('My AI core returned an empty reply. Please try again.');

      setMessages((previous) =>
        previous.map((message) =>
          message.id === assistantId ? { ...message, content: finalReply, pending: false } : message,
        ),
      );
      abortRef.current = null;

      if (streamOpenRef.current) {
        const queued = queueSpeechChunks(pendingSpeechRef.current, true);
        streamOpenRef.current = false;
        if (queued || utteranceRef.current) pumpSpeech();
        else finishSpeaking();
      } else if (appStateRef.current !== 'listening') {
        changeState('idle');
      }
    } catch (caught) {
      if (sessionRef.current !== sessionId) return;
      const isAbort = caught instanceof Error && caught.name === 'AbortError';
      if (isAbort) {
        if (abortRef.current === controller) {
          abortRef.current = null;
          changeState('idle');
        }
        return;
      }
      if (abortRef.current !== controller) return;

      let message = 'I could not reach my AI core. Please try again.';
      if (caught instanceof Error) {
        message =
          caught.name === 'TypeError'
            ? 'I could not reach the server. Check your connection and try again.'
            : caught.message;
      }
      cancelSpeech();
      setMessages((previous) =>
        previous.map((item) =>
          item.id === assistantId ? { ...item, content: message, pending: false, failed: true } : item,
        ),
      );
      abortRef.current = null;
      changeState('idle');
    }
  }

  function runSelfImprovement(userText: string) {
    const recent: string[] = [];
    const activeSaved = chats.some((chat) => chat.id === activeChatId);
    for (const chat of [...chats].reverse()) {
      const source = chat.id === activeChatId ? messagesRef.current : chat.messages;
      for (const message of source) if (message.role === 'user') recent.push(message.content);
    }
    if (!activeSaved) {
      for (const message of messagesRef.current) if (message.role === 'user') recent.push(message.content);
    }

    const patches: Partial<Preferences> = {};
    for (const entry of recent) {
      const feedback = parseFeedback(entry);
      if (feedback) Object.assign(patches, feedback.patch);
    }

    const changes: Partial<Preferences> = {};
    const applied: string[] = [];
    if (patches.length && prefsRef.current.length !== patches.length) {
      changes.length = patches.length;
      applied.push(patches.length === 'brief' ? 'shorter answers' : 'more detailed answers');
    }
    if (patches.tone && prefsRef.current.tone !== patches.tone) {
      changes.tone = patches.tone;
      applied.push(`${patches.tone} tone`);
    }
    if (Object.keys(changes).length > 0) updatePrefs(changes);

    const summary = applied.length
      ? `I reviewed ${recent.length} of your recent messages and tuned my style: ${applied.join(', ')}.`
      : `I reviewed ${recent.length} of your recent messages and found no style changes to apply.`;
    const lessonCount = lessonsRef.current.length;
    const learning = `When the browser is linked, I now choose browser actions myself, read the results, retry after a failure, and keep ${lessonCount} lesson${lessonCount === 1 ? '' : 's'} from failed steps and your corrections. Say "clear browser lessons" to reset them.`;
    const tip = prefsRef.current.customInstructions.trim()
      ? 'You can edit custom instructions in Settings any time.'
      : 'You can also add custom instructions in Settings for more control.';
    localCommandReply(
      userText,
      `${summary} ${learning} ${tip} I cannot rewrite my own code from the browser; my code changes come from you or your developer. I can tune my settings, memory, instructions, and browser lessons.`,
    );
  }

  function sendMessage(raw: string) {
    const text = raw.trim();
    if (!text || appStateRef.current === 'thinking') return;

    if (
      /^(?:hey\s+jarvis[, ]+|jarvis[, ]+)?(?:please\s+)?(?:clear|forget|reset)\s+(?:my\s+|the\s+|your\s+)?(?:browser\s+)?lessons\b/i.test(
        text,
      )
    ) {
      lessonsRef.current = [];
      setLessons([]);
      localCommandReply(text, 'Okay, sir. I have cleared my browser lessons.');
      return;
    }
    const clock = parseClockQuestion(text);
    if (clock) {
      localCommandReply(text, formatClockReply(clock, new Date()));
      return;
    }
    const fact = parseRemember(text);
    if (fact) {
      addMemoryFact(fact);
      localCommandReply(text, 'I will remember that, sir.');
      return;
    }
    if (parseForget(text)) {
      setMemory([]);
      localCommandReply(text, 'Done, sir. I have cleared everything I was asked to remember.');
      return;
    }
    if (isSelfReviewCommand(text)) {
      runSelfImprovement(text);
      return;
    }
    const feedback = parseFeedback(text);
    if (feedback) {
      updatePrefs(feedback.patch);
      localCommandReply(text, feedback.reply);
      return;
    }
    const correction = parseCorrection(text);
    if (correction) addLesson(`User corrected me: ${correction}`);
    if (videoRef.current) {
      if (/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)?(?:please\s+)?(?:close|hide|turn off|stop)\s+(?:the\s+)?(?:video|player|youtube|playback)\b/i.test(text)) {
        applyVideo(null);
        localCommandReply(text, 'I closed the video player.');
        return;
      }
      const embeddedMedia = parseMediaCommand(text);
      if (embeddedMedia) {
        sendVideoCommand(embeddedMedia);
        localCommandReply(
          text,
          embeddedMedia === 'pause' ? 'Paused.' : embeddedMedia === 'play' ? 'Playing.' : embeddedMedia === 'mute' ? 'Muted.' : 'Sound on.',
        );
        return;
      }
    }
    const tabMedia = parseMediaCommand(text);
    if (tabMedia) {
      void runBrowserAction(text, { action: 'media', media: tabMedia });
      return;
    }
    if (isBrowserStatusQuery(text)) {
      localCommandReply(text, browserStatusReply(browserLinkedRef.current));
      return;
    }
    const browserAction = parseBrowserAction(text);
    if (browserAction) {
      void runBrowserAction(text, browserAction);
      return;
    }
    if (pageContextRef.current && isClosePageCommand(text)) {
      closePageContext(true);
      localCommandReply(text, 'Okay, sir. I have closed the page.');
      return;
    }
    const reminder = parseReminder(text, new Date());
    if (reminder) {
      scheduleTimer(reminder);
      localCommandReply(text, reminder.confirm);
      return;
    }
    const url = findUrl(text);
    const openVerb = /^(?:hey\s+jarvis[, ]+|jarvis[, ]+)?(?:please\s+)?(?:open|launch|go to|start|play|put on)\b/i.test(text);
    if (url && !openVerb) {
      void requestReply(text, messagesRef.current);
      return;
    }
    const appCommand = parseAppCommand(text);
    if (appCommand) {
      if (browserLinkedRef.current) {
        void openAppWithExtension(text, appCommand);
        return;
      }
      const opened = openInNewTab(appCommand.url);
      localCommandReply(
        text,
        opened
          ? `Opening ${appCommand.label} in a new tab, sir.`
          : `I could not open a new tab. You can open ${appCommand.label} with this link: ${appCommand.url}`,
      );
      return;
    }
    if (modeRef.current === 'local' && /\b(weather|forecast|temperature)\b/i.test(text)) {
      const place = extractWeatherPlace(text);
      if (place) {
        void localWeatherReply(text, place);
        return;
      }
    }
    void requestReply(text, messagesRef.current);
  }

  function regenerateLast() {
    if (appStateRef.current === 'thinking') return;
    const current = messagesRef.current;
    let assistantIndex = -1;
    for (let index = current.length - 1; index >= 0; index -= 1) {
      const message = current[index];
      if (message.role === 'assistant' && message.id !== 'greeting' && !message.pending) {
        assistantIndex = index;
        break;
      }
    }
    if (assistantIndex < 0) return;
    let userIndex = -1;
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (current[index].role === 'user') {
        userIndex = index;
        break;
      }
    }
    if (userIndex < 0) return;
    const text = current[userIndex].content;
    if (!text.trim()) return;
    void requestReply(text, current.slice(0, userIndex));
  }

  function beginEdit(index: number) {
    if (appStateRef.current === 'thinking') return;
    const current = messagesRef.current;
    const target = current[index];
    if (!target || target.role !== 'user') return;
    abortRef.current?.abort();
    abortRef.current = null;
    stopListening();
    cancelSpeech();
    setError(null);
    setInterim('');
    setCopiedId(null);
    stopWakeRec();
    changeState('idle');
    scheduleWakeRestart(350);
    const next = current.slice(0, index);
    messagesRef.current = next;
    setMessages(next);
    setInput(target.content);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (appStateRef.current === 'thinking') return;
    const text = input.trim();
    if (!text) return;
    sendMessage(text);
  }

  function handleMicClick() {
    if (appStateRef.current === 'listening') {
      finishListening();
      return;
    }
    if (appStateRef.current === 'thinking') return;
    startListening();
  }

  function handleVoiceToggle() {
    const next = !prefsRef.current.voiceReplies;
    updatePrefs({ voiceReplies: next });
    if (!next) {
      cancelSpeech();
      if (appStateRef.current === 'speaking') changeState('idle');
      if (prefsRef.current.autoListen) {
        clearAutoListenTimer();
        updatePrefs({ autoListen: false });
      }
    }
  }

  function handleAutoListenToggle() {
    if (!prefs.voiceReplies || !voiceSupported || !synthSupported) return;
    const next = !prefs.autoListen;
    if (!next) clearAutoListenTimer();
    updatePrefs(next ? { autoListen: true, wakeWord: false, alwaysListen: false } : { autoListen: false });
  }

  function handleAlwaysListenToggle() {
    if (!voiceSupported) return;
    const next = !prefsRef.current.alwaysListen;
    if (next) updatePrefs({ alwaysListen: true, autoListen: false, wakeWord: false });
    else updatePrefs({ alwaysListen: false });
  }

  /* ---------- Chats and export ---------- */

  function stopCurrentActivity() {
    sessionRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    stopListening();
    clearAutoListenTimer();
    cancelSpeech();
    setError(null);
    setInterim('');
    setInput('');
    stopWakeRec();
    changeState('idle');
    scheduleWakeRestart(350);
  }

  function startNewChat() {
    stopCurrentActivity();
    const greeting = createGreeting(modeRef.current);
    setActiveChatId(crypto.randomUUID());
    messagesRef.current = [greeting];
    setMessages([greeting]);
  }

  function selectChat(id: string) {
    if (id === activeChatId) return;
    stopCurrentActivity();
    const chat = chats.find((item) => item.id === id);
    const next = [createGreeting(modeRef.current), ...(chat?.messages ?? [])];
    setActiveChatId(id);
    messagesRef.current = next;
    setMessages(next);
  }

  function deleteChat(id: string) {
    if (id === activeChatId) {
      stopCurrentActivity();
      setChats((previous) => previous.filter((chat) => chat.id !== id));
      const greeting = createGreeting(modeRef.current);
      setActiveChatId(crypto.randomUUID());
      messagesRef.current = [greeting];
      setMessages([greeting]);
      return;
    }
    setChats((previous) => previous.filter((chat) => chat.id !== id));
  }

  function copyMessage(message: ChatMessage) {
    const clipboard = navigator.clipboard;
    if (!clipboard) return;
    void clipboard
      .writeText(message.content)
      .then(() => {
        setCopiedId(message.id);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedId(null);
        }, 1600);
      })
      .catch(() => {
        // Copy can fail without permission. The text is still on screen.
      });
  }

  function exportChat(kind: 'copy' | 'download') {
    const list = messages.filter((message) => message.content.trim().length > 0);
    if (!list.length) {
      setExportNote('Nothing to export yet.');
      return;
    }
    const text = [
      'J.A.R.V.I.S. conversation',
      '',
      ...list.map(
        (message) => `${message.role === 'user' ? 'You' : 'Jarvis'} (${message.time}): ${message.content}`,
      ),
    ].join('\n');

    if (kind === 'copy') {
      const clipboard = navigator.clipboard;
      if (!clipboard) {
        setExportNote('Copy failed. Select the text and copy it.');
      } else {
        void clipboard
          .writeText(text)
          .then(() => setExportNote('Chat copied.'))
          .catch(() => setExportNote('Copy failed. Select the text and copy it.'));
      }
    } else {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jarvis-chat-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportNote('Chat downloaded.');
    }

    if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
    exportTimerRef.current = window.setTimeout(() => {
      exportTimerRef.current = null;
      setExportNote('');
    }, 4000);
  }

  /* ---------- Wake word and voice interruption ---------- */

  function clearWakeTimers() {
    if (wakeTimerRef.current !== null) {
      window.clearTimeout(wakeTimerRef.current);
      wakeTimerRef.current = null;
    }
    if (wakeCommandTimerRef.current !== null) {
      window.clearTimeout(wakeCommandTimerRef.current);
      wakeCommandTimerRef.current = null;
    }
    if (wakeArmTimerRef.current !== null) {
      window.clearTimeout(wakeArmTimerRef.current);
      wakeArmTimerRef.current = null;
    }
  }

  function stopWakeRec() {
    clearWakeTimers();
    wakeHeardRef.current = '';
    const recognition = wakeRecRef.current;
    wakeRecRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
    }
    if (appStateRef.current === 'listening' && !recognitionRef.current) {
      setInterim('');
      changeState('idle');
    }
  }

  function wakeListenAllowed() {
    if (prefsRef.current.alwaysListen) {
      if (prefsRef.current.autoListen) return false;
      const state = appStateRef.current;
      if (state === 'idle' || state === 'speaking') return true;
      return state === 'listening' && !recognitionRef.current;
    }
    return prefsRef.current.wakeWord && !prefsRef.current.autoListen && appStateRef.current === 'idle';
  }

  function scheduleWakeRestart(delay = 500) {
    if (wakeTimerRef.current !== null) window.clearTimeout(wakeTimerRef.current);
    wakeTimerRef.current = window.setTimeout(() => {
      wakeTimerRef.current = null;
      if (wakeRecRef.current || !wakeListenAllowed()) return;
      startWakeRec();
    }, delay);
  }

  function startWakeRec() {
    const Recognition = getSpeechRecognition();
    if (!Recognition || wakeRecRef.current) return;
    const recognition = new Recognition();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    wakeRecRef.current = recognition;
    wakeHeardRef.current = '';

    function finishWake(command: string) {
      clearWakeTimers();
      wakeRecRef.current = null;
      wakeHeardRef.current = '';
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
      setInterim('');
      if (appStateRef.current === 'speaking') stopSpeaking();
      if (command) {
        if (appStateRef.current === 'listening' && !recognitionRef.current) changeState('idle');
        sendRef.current(command);
        scheduleWakeRestart(700);
      } else {
        // Only "Hey Jarvis" was heard in the wake-word-while-idle mode: open the one-time mic.
        if (appStateRef.current === 'listening') changeState('idle');
        startListenRef.current();
      }
    }

    function resetWakeSession() {
      clearWakeTimers();
      wakeRecRef.current = null;
      wakeHeardRef.current = '';
      setInterim('');
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
      if (appStateRef.current === 'listening' && !recognitionRef.current) changeState('idle');
      scheduleWakeRestart(250);
    }

    function startArmTimer() {
      if (wakeArmTimerRef.current !== null) window.clearTimeout(wakeArmTimerRef.current);
      wakeArmTimerRef.current = window.setTimeout(() => {
        wakeArmTimerRef.current = null;
        if (wakeRecRef.current !== recognition) return;
        if (wakeCommandTimerRef.current !== null || wakeHeardRef.current) return;
        // "Hey Jarvis" with no request: go back to standby and start a clean session.
        resetWakeSession();
      }, WAKE_ARM_MS);
    }

    function startCommandTimer() {
      if (wakeCommandTimerRef.current !== null) window.clearTimeout(wakeCommandTimerRef.current);
      wakeCommandTimerRef.current = window.setTimeout(() => {
        wakeCommandTimerRef.current = null;
        if (wakeRecRef.current !== recognition) return;
        const command = stripCommandEnding(wakeHeardRef.current).text;
        if (!command) return;
        finishWake(command);
      }, COMMAND_SILENCE_MS);
    }

    recognition.onresult = (event) => {
      if (wakeRecRef.current !== recognition) return;
      if (appStateRef.current === 'thinking') return;
      let fullText = '';
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result?.[0]) continue;
        fullText += ` ${result[0].transcript ?? ''}`;
      }
      const parsed = parseWakeSpeech(fullText);
      if (parsed.kind === 'none') return;
      setError(null);

      if (parsed.kind === 'wake') {
        if (!prefsRef.current.alwaysListen) {
          finishWake('');
          return;
        }
        wakeHeardRef.current = '';
        setInterim('');
        if (wakeCommandTimerRef.current !== null) {
          window.clearTimeout(wakeCommandTimerRef.current);
          wakeCommandTimerRef.current = null;
        }
        if (appStateRef.current === 'speaking') stopSpeaking();
        if (appStateRef.current === 'idle') changeState('listening');
        startArmTimer();
        return;
      }

      // "Hey Jarvis" plus a request. A polite ending sends it at once; otherwise it waits for 5 seconds of quiet.
      wakeHeardRef.current = parsed.command;
      if (parsed.polite) {
        finishWake(parsed.command);
        return;
      }
      setInterim(parsed.command);
      if (wakeArmTimerRef.current !== null) {
        window.clearTimeout(wakeArmTimerRef.current);
        wakeArmTimerRef.current = null;
      }
      if (prefsRef.current.alwaysListen) {
        if (appStateRef.current === 'speaking') stopSpeaking();
        if (appStateRef.current === 'idle') changeState('listening');
      } else if (appStateRef.current === 'speaking') {
        stopSpeaking();
      }
      startCommandTimer();
    };

    recognition.onerror = (event) => {
      if (wakeRecRef.current !== recognition) return;
      wakeRecRef.current = null;
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
      clearWakeTimers();
      wakeHeardRef.current = '';
      setInterim('');
      if (appStateRef.current === 'listening' && !recognitionRef.current) changeState('idle');
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Always-on mic needs microphone access. Allow the microphone in your browser, then reload this page.');
        if (!prefsRef.current.alwaysListen) updatePrefs({ wakeWord: false });
        return;
      }
      // Quietly restart: browsers often end or pause the speech service after silence or a network blip.
      scheduleWakeRestart(700);
    };

    recognition.onend = () => {
      if (wakeRecRef.current !== recognition) return;
      wakeRecRef.current = null;
      clearWakeTimers();
      const pendingRest = stripCommandEnding(wakeHeardRef.current).text;
      wakeHeardRef.current = '';
      setInterim('');
      if (appStateRef.current === 'listening' && !recognitionRef.current) changeState('idle');
      if (pendingRest && appStateRef.current !== 'thinking') {
        if (appStateRef.current === 'speaking') stopSpeaking();
        sendRef.current(pendingRest);
      }
      scheduleWakeRestart(450);
    };

    try {
      recognition.start();
    } catch {
      wakeRecRef.current = null;
      wakeHeardRef.current = '';
      setInterim('');
      if (appStateRef.current === 'listening' && !recognitionRef.current) changeState('idle');
      scheduleWakeRestart(1200);
    }
  }

  function stopBargeRec() {
    if (bargeTimerRef.current !== null) {
      window.clearTimeout(bargeTimerRef.current);
      bargeTimerRef.current = null;
    }
    const recognition = bargeRecRef.current;
    bargeRecRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
    }
  }

  function startBargeRec() {
    const Recognition = getSpeechRecognition();
    if (!Recognition || bargeRecRef.current) return;
    const recognition = new Recognition();
    recognition.lang = prefsRef.current.language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    bargeRecRef.current = recognition;

    recognition.onresult = (event) => {
      if (bargeRecRef.current !== recognition) return;
      let finalText = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) finalText += result[0]?.transcript ?? '';
      }
      const text = finalText.trim();
      if (!text) return;
      bargeRecRef.current = null;
      try {
        recognition.abort();
      } catch {
        // The recognition session was already closed.
      }
      stopSpeaking();
      sendRef.current(text);
    };

    recognition.onerror = (event) => {
      if (bargeRecRef.current !== recognition) return;
      bargeRecRef.current = null;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Voice interruption needs microphone access. Allow the microphone and turn it on again.');
        updatePrefs({ bargeIn: false });
      }
    };

    recognition.onend = () => {
      if (bargeRecRef.current !== recognition) return;
      bargeRecRef.current = null;
      if (bargeTimerRef.current !== null) window.clearTimeout(bargeTimerRef.current);
      bargeTimerRef.current = window.setTimeout(() => {
        bargeTimerRef.current = null;
        if (prefsRef.current.bargeIn && appStateRef.current === 'speaking') startBargeRec();
      }, 400);
    };

    try {
      recognition.start();
    } catch {
      bargeRecRef.current = null;
    }
  }

  sendRef.current = (text: string) => {
    sendMessage(text);
  };
  startListenRef.current = startListening;
  finishListenRef.current = finishListening;

  /* ---------- Effects ---------- */

  useEffect(() => {
    prefsRef.current = prefs;
    savePreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    let cancelled = false;
    const permissions = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
    if (!permissions?.query) return;
    let status: PermissionStatus | null = null;
    const apply = (state: PermissionState) => {
      if (cancelled) return;
      setMicPermission(state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');
    };
    permissions
      .query({ name: 'microphone' as PermissionName })
      .then((result) => {
        if (cancelled) return;
        status = result;
        apply(result.state);
        result.onchange = () => apply(result.state);
      })
      .catch(() => {
        // Some browsers do not report microphone permission state.
      });
    return () => {
      cancelled = true;
      if (status) status.onchange = null;
    };
  }, []);

  useEffect(() => {
    saveMemory(memory);
  }, [memory]);

  useEffect(() => {
    lessonsRef.current = lessons;
    saveLessons(lessons);
  }, [lessons]);

  useEffect(() => {
    if (unlocked && !passwordRef.current) {
      try {
        passwordRef.current = window.sessionStorage.getItem(UNLOCK_KEY) ?? '';
      } catch {
        // Ignore storage errors.
      }
    }
  }, [unlocked]);

  useEffect(() => {
    modalOpenRef.current = settingsOpen || showWelcome || browserHelpOpen || (locked && !unlocked);
  }, [settingsOpen, showWelcome, browserHelpOpen, locked, unlocked]);

  useEffect(() => {
    function handleBrowserMessage(event: MessageEvent) {
      if (event.source !== window) return;
      const data = event.data as {
        source?: string;
        type?: string;
        id?: string;
        result?: BrowserResult;
        version?: string;
      } | null;
      if (!data || data.source !== 'jarvis-extension') return;
      if (data.type === 'jarvis:pong') {
        browserLinkedRef.current = true;
        setBrowserLinked(true);
        const outdated = isExtensionOutdated(typeof data.version === 'string' ? data.version : undefined);
        extensionOutdatedRef.current = outdated;
        setExtensionOutdated(outdated);
        return;
      }
      if (data.type === 'jarvis:result' && typeof data.id === 'string') {
        const pending = browserPendingRef.current.get(data.id);
        if (!pending) return;
        window.clearTimeout(pending.timer);
        browserPendingRef.current.delete(data.id);
        pending.resolve(
          data.result && typeof data.result === 'object' ? data.result : { ok: false, error: 'The browser link gave no answer.' },
        );
      }
    }
    window.addEventListener('message', handleBrowserMessage);
    const ping = () => window.postMessage({ source: 'jarvis-app', type: 'jarvis:ping' }, '*');
    pingBrowserRef.current = ping;
    ping();
    const interval = window.setInterval(ping, 1200);
    const stop = window.setTimeout(() => window.clearInterval(interval), 15000);
    return () => {
      window.removeEventListener('message', handleBrowserMessage);
      window.clearInterval(interval);
      window.clearTimeout(stop);
      pingBrowserRef.current = () => {};
      for (const [, pending] of browserPendingRef.current) window.clearTimeout(pending.timer);
      browserPendingRef.current.clear();
    };
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
    if (messages.some((message) => message.pending)) return;
    const stored = toStoredMessages(messages);
    setChats((previous) => {
      const existing = previous.find((chat) => chat.id === activeChatId);
      const others = previous.filter((chat) => chat.id !== activeChatId);
      if (stored.length === 0) return existing ? others : previous;
      const title = chatTitle(stored);
      if (existing && existing.title === title && JSON.stringify(existing.messages) === JSON.stringify(stored)) {
        return previous;
      }
      return [{ id: activeChatId, title, updatedAt: Date.now(), messages: stored }, ...others];
    });
  }, [messages, activeChatId]);

  useEffect(() => {
    saveStoredData(activeChatId, chats);
  }, [activeChatId, chats]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadStatus() {
      try {
        const response = await fetch('/api/status');
        if (!response.ok) throw new Error('Status request failed.');
        const data = (await response.json()) as Partial<ServerStatus>;
        if (cancelled) return;
        const nextMode: LinkMode = data.ai ? 'ai' : 'local';
        setLinkMode(nextMode);
        setModel(typeof data.model === 'string' ? data.model : '');
        setLocked(Boolean(data.locked));
      } catch {
        if (cancelled) return;
        setLinkMode('local');
      }
      if (cancelled) return;
      setMessages((previous) =>
        previous[0]?.id === 'greeting'
          ? previous.map((message, index) =>
              index === 0 ? { ...message, content: greetingFor(modeRef.current) } : message,
            )
          : previous,
      );
    }

    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const alwaysOnActive =
    prefs.alwaysListen && voiceSupported && !prefs.autoListen && micPermission !== 'denied' && micPermission !== 'unavailable';
  const thinkingNow = appState === 'thinking';

  // Always-on mic: one continuous listener for the wake word and the request.
  // It pauses only while Jarvis thinks, so saying "Hey Jarvis" during a reply can interrupt it.
  useEffect(() => {
    if (!alwaysOnActive || thinkingNow) return;
    startWakeRec();
    return stopWakeRec;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alwaysOnActive, thinkingNow]);

  // Optional wake-word-while-idle mode (used only when Always-on mic and Hands-free are off).
  useEffect(() => {
    if (alwaysOnActive || !prefs.wakeWord || prefs.autoListen || !voiceSupported || appState !== 'idle') return;
    startWakeRec();
    return stopWakeRec;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alwaysOnActive, prefs.wakeWord, prefs.autoListen, voiceSupported, appState]);

  useEffect(() => {
    stopBargeRec();
    if (!prefs.bargeIn || prefs.alwaysListen || !voiceSupported || appState !== 'speaking') return;
    startBargeRec();
    return stopBargeRec;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.bargeIn, prefs.alwaysListen, appState, voiceSupported]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      recognitionRef.current?.abort();
      if (listenSilenceTimerRef.current !== null) window.clearTimeout(listenSilenceTimerRef.current);
      if (autoListenTimerRef.current !== null) window.clearTimeout(autoListenTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current.clear();
      stopWakeRec();
      stopBargeRec();
      cancelSpeech();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    function isTypingTarget(target: EventTarget | null) {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      if (target.closest('a, [role="switch"]')) return true;
      return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.code !== 'Space' || event.repeat) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (modalOpenRef.current || isTypingTarget(event.target)) return;
      event.preventDefault();
      pushToTalkRef.current = true;
      if (appStateRef.current === 'idle' || appStateRef.current === 'speaking') startListenRef.current();
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (event.code !== 'Space' || !pushToTalkRef.current) return;
      pushToTalkRef.current = false;
      finishListenRef.current();
    }

    function handleWindowBlur() {
      if (!pushToTalkRef.current) return;
      pushToTalkRef.current = false;
      finishListenRef.current();
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, interim, error]);

  const turns = messages.filter((message) => message.role === 'user').length;
  const isThinking = appState === 'thinking';
  const stateCopy = STATE_COPY[appState];
  const alwaysOnReady = prefs.alwaysListen && voiceSupported && micPermission !== 'denied' && micPermission !== 'unavailable';
  const stateHint =
    !voiceSupported && appState === 'idle'
      ? 'Voice input needs Chrome, Edge, or Safari. Type your message instead.'
      : appState === 'idle' && alwaysOnReady
        ? 'Mic is on. Say "Hey Jarvis", then your request.'
        : stateCopy.hint;
  const modeLabel =
    mode === 'ai'
      ? 'Neural link online'
      : mode === 'local'
        ? locked && !unlocked
          ? 'Locked'
          : 'Local mode'
        : 'Connecting';
  const modeDot = mode === 'ai' ? 'ai' : mode === 'local' ? 'local' : 'loading';
  const systemTitle = mode === 'ai' ? 'All systems nominal' : mode === 'local' ? 'Local mode active' : 'Establishing link';
  const systemDesc =
    mode === 'ai'
      ? 'Voice link ready. Neural core is online.'
      : mode === 'local'
        ? 'AI core is offline. Add a Baseten API key.'
        : 'Checking the neural core…';
  const coreValue = mode === 'ai' ? 98 : mode === 'local' ? 32 : 12;
  const coreText = mode === 'ai' ? 'Online' : mode === 'local' ? 'Offline' : 'Linking';
  const coreTone = mode === 'ai' ? 'cyan' : 'amber';
  const memoryValue = Math.min(100, 8 + turns * 9);
  const modelName =
    mode === 'ai' && model ? (model.split('/').pop() ?? model) : mode === 'ai' ? 'Baseten' : 'Awaiting key';
  const voiceCtaLabel = !voiceSupported ? 'Voice unavailable' : stateCopy.cta;
  const voiceCtaDisabled = isThinking || !voiceSupported;
  const autoListenAvailable = prefs.voiceReplies && voiceSupported && synthSupported;
  const voiceExtrasAvailable = voiceSupported && synthSupported;
  const placeholder = appState === 'listening' ? 'Listening…' : 'Type a command, or ask anything…';
  const lastMessage = messages[messages.length - 1];

  return (
    <div className="app" data-state={appState}>
      <div className="ambient" aria-hidden="true" />
      <div className="vignette" aria-hidden="true" />
      <div className="scanline" aria-hidden="true" />

      <header className="topbar">
        <div className="brand">
          <LogoMark className="brand-mark" size={42} />
          <div className="brand-copy">
            <div className="brand-name">
              J.A.R.V.I.S<span>.</span>
            </div>
            <div className="brand-sub">PERSONAL INTELLIGENCE INTERFACE</div>
          </div>
        </div>

        <div className="top-status" data-mode={modeDot} role="status">
          <span className="status-dot" data-mode={modeDot} />
          <span>{modeLabel}</span>
        </div>

        <div className="top-right">
          <div className="clock" aria-label="Current time">
            <div className="clock-time">{formatHeaderClock(now)}</div>
            <div className="clock-date">{formatHeaderDate(now)}</div>
          </div>
          <button
            type="button"
            className="reset-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <GearIcon size={15} />
            <span>Settings</span>
          </button>
          <button type="button" className="reset-btn" onClick={startNewChat} aria-label="Start a new session">
            <RotateIcon size={15} />
            <span>New session</span>
          </button>
        </div>
      </header>

      <main className="workspace">
        <aside className="sidebar" aria-label="System controls">
          <section className="panel panel-pad system-panel">
            <div className="panel-head">
              <div className="panel-label">
                <span className="panel-index">01</span> System status
              </div>
              <span className="panel-chip">LIVE</span>
            </div>

            <div className="system-summary">
              <div className="system-orb" data-mode={mode === null ? 'loading' : mode} aria-hidden="true" />
              <div>
                <div className="system-title">{systemTitle}</div>
                <p className="system-desc">{systemDesc}</p>
              </div>
            </div>

            <div className="meters">
              <div className="meter">
                <span className="meter-label">Neural core</span>
                <span className="meter-value">{coreText}</span>
                <div className="meter-track">
                  <div className="meter-fill" data-tone={coreTone} style={{ width: `${coreValue}%` }} />
                </div>
              </div>
              <div className="meter">
                <span className="meter-label">Voice interface</span>
                <span className="meter-value">{voiceSupported ? 'Ready' : 'Text only'}</span>
                <div className="meter-track">
                  <div className="meter-fill" data-tone="green" style={{ width: `${voiceSupported ? 100 : 0}%` }} />
                </div>
              </div>
              <div className="meter">
                <span className="meter-label">Session memory</span>
                <span className="meter-value">
                  {turns} {turns === 1 ? 'turn' : 'turns'}
                </span>
                <div className="meter-track">
                  <div className="meter-fill" data-tone="violet" style={{ width: `${memoryValue}%` }} />
                </div>
              </div>
            </div>

            <div className="system-model">
              <span>AI model</span>
              <strong title={mode === 'ai' ? model : undefined}>{modelName}</strong>
            </div>
          </section>

          <section className="panel panel-pad quick-panel">
            <div className="panel-head">
              <div className="panel-label">
                <span className="panel-index">02</span> Quick commands
              </div>
              <span className="panel-chip">TAP TO RUN</span>
            </div>
            <div className="quick-list">
              {QUICK_COMMANDS.map(({ name, prompt, Icon }) => (
                <button
                  key={name}
                  type="button"
                  className="quick-btn"
                  onClick={() => sendMessage(prompt)}
                  disabled={isThinking}
                >
                  <span className="quick-icon">
                    <Icon size={14} />
                  </span>
                  <span className="quick-text">
                    <span className="quick-name">{name}</span>
                    <span className="quick-prompt">{prompt}</span>
                  </span>
                  <span className="quick-arrow" aria-hidden="true">
                    &rarr;
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="panel panel-pad chats-panel">
            <div className="panel-head">
              <div className="panel-label">
                <span className="panel-index">03</span> Conversations
              </div>
              <span className="panel-chip">{chats.length} SAVED</span>
            </div>
            {chats.length === 0 ? (
              <p className="chats-empty">No saved conversations yet.</p>
            ) : (
              <ul className="chat-list">
                {chats.map((chat) => (
                  <li key={chat.id} className={`chat-item ${chat.id === activeChatId ? 'is-active' : ''}`}>
                    <button
                      type="button"
                      className="chat-select"
                      onClick={() => selectChat(chat.id)}
                      aria-current={chat.id === activeChatId ? 'true' : undefined}
                      title={chat.title}
                    >
                      <span className="chat-title">{chat.title}</span>
                      <span className="chat-meta">
                        {chat.messages.filter((message) => message.role === 'user').length} turns
                      </span>
                    </button>
                    <button
                      type="button"
                      className="chat-delete"
                      onClick={() => deleteChat(chat.id)}
                      aria-label={`Delete conversation ${chat.title}`}
                    >
                      &times;
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel panel-pad settings-panel">
            <div className="panel-head">
              <div className="panel-label">
                <span className="panel-index">04</span> Voice settings
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Voice replies</div>
                <p className="setting-desc">JARVIS reads replies aloud.</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={prefs.voiceReplies}
                aria-label="Voice replies"
                disabled={!synthSupported}
                onClick={handleVoiceToggle}
              >
                <span className="sr-only">{prefs.voiceReplies ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Always-on mic</div>
                <p className="setting-desc">
                  {voiceSupported
                    ? 'Mic stays on. Jarvis replies only after "Hey Jarvis".'
                    : 'Needs Chrome, Edge, or Safari with microphone access.'}
                </p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={prefs.alwaysListen}
                aria-label="Always-on microphone"
                disabled={!voiceSupported}
                onClick={handleAlwaysListenToggle}
              >
                <span className="sr-only">{prefs.alwaysListen ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Hands-free</div>
                <p className="setting-desc">
                  {prefs.alwaysListen
                    ? 'Off while Always-on mic is on.'
                    : autoListenAvailable
                      ? 'Reopen the mic after each reply.'
                      : 'Needs voice replies and a supported browser.'}
                </p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={prefs.autoListen}
                aria-label="Hands-free mode"
                disabled={!autoListenAvailable}
                onClick={handleAutoListenToggle}
              >
                <span className="sr-only">{prefs.autoListen ? 'On' : 'Off'}</span>
              </button>
            </div>

            {!voiceSupported && (
              <p className="settings-note">Voice input needs Chrome, Edge, or Safari. You can still type messages.</p>
            )}

            {voiceSupported && micPermission !== 'granted' && (
              <div className="settings-note mic-permission">
                {micPermission === 'denied' ? (
                  <p>Microphone is blocked. Allow it in your browser's site settings, then reload the page.</p>
                ) : (
                  <>
                    <p>Jarvis needs microphone access for voice input.</p>
                    <button type="button" className="small-btn" onClick={() => void requestMicrophone()}>
                      Allow microphone
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        </aside>

        <section className="console" aria-label="Jarvis console">
          <div className="reactor-zone">
            <div className="reactor-topline">MARK VII // NEURAL CORE</div>

            <Reactor state={appState} onClick={handleMicClick} />

            <div className="state-copy" aria-live="polite">
              <div className="state-eyebrow">{stateCopy.eyebrow}</div>
              <h1 className="state-title">{stateCopy.title}</h1>
              <p className={`state-sub ${interim ? 'is-interim' : ''}`}>{interim ? `“${interim}”` : stateHint}</p>
            </div>

            {caption && (
              <p className="caption" aria-live="off">
                {caption}
              </p>
            )}

            <div className="state-actions">
              {appState === 'speaking' ? (
                <>
                  <button type="button" className="voice-cta" onClick={startListening}>
                    <MicIcon size={15} />
                    {voiceCtaLabel}
                  </button>
                  <button type="button" className="voice-cta is-ghost" onClick={stopSpeaking}>
                    <StopIcon size={13} />
                    Stop voice
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="voice-cta"
                  onClick={appState === 'listening' ? finishListening : startListening}
                  disabled={voiceCtaDisabled}
                >
                  {appState === 'listening' ? <StopIcon size={13} /> : <MicIcon size={15} />}
                  {voiceCtaLabel}
                </button>
              )}
            </div>
          </div>

          <section className="panel chat-panel" aria-label="Conversation">
            <header className="chat-head">
              <div className="panel-label">
                <span className="panel-index">05</span> Live transcript
              </div>
              <div className="chat-head-right">
                <button
                  type="button"
                  className={`browser-link ${browserLinked ? 'is-linked' : ''}`}
                  onClick={() => {
                    setBrowserHelpOpen(true);
                    pingBrowserRef.current();
                  }}
                  title={
                    browserLinked && extensionOutdated
                      ? 'The Jarvis extension is old. Open chrome://extensions and reload it to get Shorts scrolling, volume control, and video picking.'
                      : 'Let Jarvis read, click, and type in other tabs'
                  }
                >
                  <span className="browser-dot" aria-hidden="true" />
                  {browserLinked ? (extensionOutdated ? 'Update extension' : 'Browser linked') : 'Link browser'}
                </button>
                <span className="secure-badge">
                  <ShieldIcon size={12} />
                  Secure
                </span>
                <span className="turn-count">
                  {turns} {turns === 1 ? 'exchange' : 'exchanges'}
                </span>
              </div>
            </header>

            {mode === 'local' && (
              <div className="local-notice" role="note">
                <span className="local-notice-icon" aria-hidden="true">
                  <SparkIcon size={14} />
                </span>
                <p>
                  <strong>Local mode.</strong> Add <code>BASETEN_API_KEY</code> on the server to wake the AI core.
                </p>
              </div>
            )}

            {pageContext && (
              <div className="page-chip" role="status">
                <span className="page-chip-icon" aria-hidden="true">
                  <BookIcon size={13} />
                </span>
                <span className="page-chip-text">
                  {pageContext.source === 'youtube' ? 'Video' : 'Page'}: <strong>{pageContext.title}</strong>
                  {pageContext.source === 'youtube' && !pageContext.hasTranscript ? ' (title and description only)' : ''}
                </span>
                <button
                  type="button"
                  className="page-chip-close"
                  onClick={() => closePageContext(false)}
                  aria-label="Stop using this page"
                >
                  &times;
                </button>
              </div>
            )}

            {video && (
              <div className="video-panel">
                <div className="video-head">
                  <span className="video-title">{video.title}</span>
                  <div className="video-actions">
                    <button type="button" className="msg-action" onClick={() => sendVideoCommand('pause')}>
                      Pause
                    </button>
                    <button type="button" className="msg-action" onClick={() => sendVideoCommand('play')}>
                      Play
                    </button>
                    <button type="button" className="msg-action" onClick={() => sendVideoCommand('mute')}>
                      Mute
                    </button>
                    <button type="button" className="msg-action" onClick={() => applyVideo(null)}>
                      Close
                    </button>
                  </div>
                </div>
                <div className="video-frame">
                  <iframe
                    ref={playerRef}
                    src={`https://www.youtube-nocookie.com/embed/${video.id}?enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(window.location.origin)}`}
                    title={video.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                </div>
              </div>
            )}

            <div className="messages" ref={scrollRef} role="log" aria-live="polite" aria-label="Conversation transcript">
              {messages.map((message, index) => {
                const isGreeting = message.id === 'greeting';
                let actions = null;
                if (!isGreeting && message.role === 'assistant' && index === messages.length - 1 && !message.pending) {
                  actions = message.failed ? (
                    <button type="button" className="msg-action" onClick={regenerateLast}>
                      Retry
                    </button>
                  ) : (
                    <>
                      <button type="button" className="msg-action" onClick={() => copyMessage(message)}>
                        {copiedId === message.id ? 'Copied' : 'Copy'}
                      </button>
                      <button type="button" className="msg-action" onClick={regenerateLast}>
                        Regenerate
                      </button>
                    </>
                  );
                } else if (
                  !isGreeting &&
                  message.role === 'user' &&
                  index === messages.length - 2 &&
                  lastMessage?.role === 'assistant' &&
                  !lastMessage.failed &&
                  !lastMessage.pending
                ) {
                  actions = (
                    <button type="button" className="msg-action" onClick={() => beginEdit(index)} disabled={isThinking}>
                      Edit
                    </button>
                  );
                }
                return <MessageBubble key={message.id} message={message} actions={actions} />;
              })}
            </div>

            {error && (
              <div className="alert" role="alert">
                <span>{error}</span>
                <button type="button" onClick={() => setError(null)} aria-label="Dismiss message">
                  &times;
                </button>
              </div>
            )}

            <form className="composer" onSubmit={handleSubmit}>
              <div className="composer-field">
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder={placeholder}
                  aria-label="Message Jarvis"
                  autoComplete="off"
                  spellCheck
                />
                <button
                  type="button"
                  className={`icon-button mic-button ${appState === 'listening' ? 'is-listening' : ''}`}
                  onClick={handleMicClick}
                  disabled={isThinking || !voiceSupported}
                  aria-label={appState === 'listening' ? 'Stop listening and send' : 'Start voice input'}
                  title={
                    !voiceSupported
                      ? 'Voice input is not supported in this browser'
                      : appState === 'listening'
                        ? 'Stop listening and send'
                        : 'Start voice input (hold Space)'
                  }
                >
                  {appState === 'listening' ? <StopIcon size={15} /> : <MicIcon size={18} />}
                </button>
                <button
                  type="submit"
                  className="icon-button send-button"
                  disabled={isThinking || !input.trim()}
                  aria-label="Send message"
                  title="Send message"
                >
                  <SendIcon size={17} />
                </button>
              </div>
              <div className="composer-hint">
                <span>Enter to send</span>
                <span className="hint-dot" aria-hidden="true">
                  •
                </span>
                <span>{voiceSupported ? 'Mic or hold Space to talk' : 'Keyboard input only'}</span>
                <span className="hint-spacer" />
                <span>{mode === 'ai' ? 'AI link active' : mode === 'local' ? 'Local fallback' : 'Linking…'}</span>
              </div>
            </form>
          </section>
        </section>
      </main>

      {settingsOpen && (
        <SettingsDialog
          preferences={prefs}
          voiceAvailable={voiceExtrasAvailable}
          memory={memory}
          locked={locked}
          unlocked={unlocked}
          exportNote={exportNote}
          onChange={updatePrefs}
          onAddMemory={addMemoryFact}
          onRemoveMemory={(index) => setMemory((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}
          onUnlock={unlock}
          onExport={exportChat}
          onClose={() => {
            setSettingsOpen(false);
            setExportNote('');
          }}
        />
      )}

      {browserHelpOpen && (
                  <BrowserLinkDialog
            linked={browserLinked}
            outdated={extensionOutdated}
          onCheck={() => {
            if (browserLinkedRef.current) setBrowserHelpOpen(false);
            else pingBrowserRef.current();
          }}
          onClose={() => setBrowserHelpOpen(false)}
        />
      )}

      {showWelcome && (
        <WelcomeDialog
          voiceSupported={voiceSupported}
          micPermission={micPermission}
          onRequestMic={requestMicrophone}
          onClose={() => {
            saveWelcomeSeen();
            setShowWelcome(false);
          }}
        />
      )}

      {locked && !unlocked && !showWelcome && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog dialog-narrow" role="dialog" aria-modal="true" aria-label="Access password">
            <header className="dialog-head">
              <div>
                <div className="dialog-eyebrow">ACCESS CONTROL</div>
                <h2 className="dialog-title">Enter password</h2>
              </div>
            </header>
            <div className="dialog-body">
              <p className="welcome-text">This Jarvis server is locked. Enter the access password to continue.</p>
              <form
                className="memory-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!passwordInput) return;
                  unlock(passwordInput);
                  setPasswordInput('');
                }}
              >
                <input
                  type="password"
                  className="text-field"
                  value={passwordInput}
                  placeholder="Access password"
                  aria-label="Access password"
                  autoComplete="current-password"
                  onChange={(event) => setPasswordInput(event.target.value)}
                />
                <button type="submit" className="small-btn is-primary" disabled={!passwordInput}>
                  Unlock
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
