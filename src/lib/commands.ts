import type { Preferences } from '../types';

export const LANGUAGE_OPTIONS = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es-ES', label: 'Spanish' },
  { value: 'fr-FR', label: 'French' },
  { value: 'de-DE', label: 'German' },
  { value: 'it-IT', label: 'Italian' },
  { value: 'pt-BR', label: 'Portuguese (Brazil)' },
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'ja-JP', label: 'Japanese' },
  { value: 'zh-CN', label: 'Chinese (Mandarin)' },
  { value: 'ar-SA', label: 'Arabic' },
  { value: 'ko-KR', label: 'Korean' },
  { value: 'ru-RU', label: 'Russian' },
];

export interface ParsedReminder {
  delayMs: number;
  confirm: string;
  done: string;
}

const UNIT_MS: Record<string, number> = {
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
};

function formatDuration(amount: number, unit: string) {
  const shown = Number.isInteger(amount) ? String(amount) : amount.toFixed(1).replace(/\.0$/, '');
  const base = unit.startsWith('s') ? 'second' : unit.startsWith('h') ? 'hour' : 'minute';
  return `${shown} ${base}${amount === 1 ? '' : 's'}`;
}

export function parseReminder(text: string, now: Date): ParsedReminder | null {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  if (!/\b(timer|remind me|reminder|wake me)\b/.test(lower)) return null;

  const taskMatch = /^remind me to\s+(.+?)\s+(?:in|at)\s+/i.exec(trimmed);
  const task = taskMatch ? taskMatch[1].trim() : '';

  const duration = /\b(?:in|for)\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/.exec(lower);
  if (duration) {
    const amount = Number(duration[1]);
    const ms = amount * (UNIT_MS[duration[2]] ?? 0);
    if (!Number.isFinite(ms) || ms < 1000 || ms > 86_400_000) return null;
    const when = formatDuration(amount, duration[2]);
    return {
      delayMs: Math.round(ms),
      confirm: task ? `I will remind you to ${task} in ${when}.` : `Timer set for ${when}.`,
      done: task ? `Reminder: ${task}.` : 'Your timer is done.',
    };
  }

  const at = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(lower);
  if (at) {
    let hour = Number(at[1]);
    const minute = at[2] ? Number(at[2]) : 0;
    const meridiem = at[3];
    if (hour > 23 || minute > 59) return null;
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    const target = new Date(now);
    target.setHours(hour, minute, 0, 0);
    if (target.getTime() <= now.getTime() + 1000) target.setDate(target.getDate() + 1);
    const delayMs = target.getTime() - now.getTime();
    if (delayMs > 86_400_000) return null;
    const timeLabel = target.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    return {
      delayMs,
      confirm: task ? `I will remind you to ${task} at ${timeLabel}.` : `Timer set for ${timeLabel}.`,
      done: task ? `Reminder: ${task}.` : `It is ${timeLabel}.`,
    };
  }

  return null;
}

export function parseRemember(text: string): string | null {
  const match = /^(?:please\s+)?remember(?:\s+that)?\s+(.+)$/i.exec(text.trim());
  if (!match) return null;
  const fact = match[1].trim();
  if (fact.length < 3 || fact.endsWith('?')) return null;
  return fact.slice(0, 200);
}

export function parseForget(text: string): boolean {
  return /^(?:please\s+)?forget\s+(?:everything|all(?:\s+that)?|it all|my memory|that|what i (?:said|told you))\b/i.test(
    text.trim(),
  );
}

export type MediaCommand = 'pause' | 'play' | 'mute' | 'unmute';

export function parseMediaCommand(input: string): MediaCommand | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)/, '')
    .replace(/[.!?]+$/, '')
    .replace(/^please\s+/, '')
    .replace(/^press\s+(?:the\s+)?/, '')
    .replace(/\s+button$/, '')
    .replace(/\s+(?:please|thanks|thank you)$/, '')
    .replace(/[\s,.!?]+$/, '')
    .trim();
  if (/^(?:pause|hold)(?: (?:the )?(?:video|music|playback|it))?$/.test(text)) return 'pause';
  if (/^(?:resume|continue|unpause|play)(?: (?:the )?(?:video|music|playback|it))?$/.test(text)) return 'play';
  if (/^mute(?: (?:the )?(?:video|music|sound|it))?$/.test(text)) return 'mute';
  if (/^unmute(?: (?:the )?(?:video|music|sound|it))?$/.test(text)) return 'unmute';
  return null;
}

export function isClosePageCommand(input: string): boolean {
  return /^(?:hey\s+jarvis[, ]+|jarvis[, ]+)?(?:please\s+)?(?:close|clear|forget|stop reading|stop using)\s+(?:the\s+|this\s+)?(?:page|website|site|article|link|webpage)\b/i.test(
    input.trim(),
  );
}

export function isSelfReviewCommand(input: string): boolean {
  return /^(?:hey\s+jarvis[, ]+|jarvis[, ]+)?(?:please\s+)?(?:improve yourself|self[- ]?improve|review yourself|make yourself better|optimize yourself|upgrade yourself)\b/i.test(
    input.trim(),
  );
}

export interface FeedbackResult {
  patch: Partial<Preferences>;
  reply: string;
}

export function parseFeedback(input: string): FeedbackResult | null {
  const text = input.trim().toLowerCase();
  if (!text || text.includes('?')) return null;
  if (/\b(too long|shorter (?:answers|replies|responses)|keep (?:it|answers|replies|responses) (?:short|brief)|be (?:more )?(?:brief|concise)|less detail)\b/.test(text)) {
    return { patch: { length: 'brief' }, reply: 'Understood, sir. I will keep my answers shorter.' };
  }
  if (/\b(too short|more detail|longer (?:answers|replies|responses)|be (?:more )?detailed|explain more)\b/.test(text)) {
    return { patch: { length: 'detailed' }, reply: 'Understood, sir. I will give fuller answers.' };
  }
  if (/\b(be (?:more )?direct|drop the (?:sir|formality)|skip the sir|no (?:more )?sir|too formal)\b/.test(text)) {
    return { patch: { tone: 'direct' }, reply: 'Understood. I will keep it direct.' };
  }
  if (/\b(be (?:more )?(?:kind|encouraging|warm)|coach me|be my coach|more encouraging)\b/.test(text)) {
    return { patch: { tone: 'coach' }, reply: 'Of course. I will be more encouraging.' };
  }
  if (/\b(go back to (?:the )?butler|act like jarvis|be my butler|back to butler)\b/.test(text)) {
    return { patch: { tone: 'butler' }, reply: 'As you wish, sir. The butler is back.' };
  }
  return null;
}

export type ClockQuestion = 'time' | 'date';

/** Plain "what time is it" / "what's the date" questions, answered from the real clock. */
export function parseClockQuestion(input: string): ClockQuestion | null {
  let text = input
    .trim()
    .replace(/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)/i, '')
    .toLowerCase();
  const trimTail = () => {
    text = text
      .replace(/[?!.,;:\s]+$/g, '')
      .replace(/\s+(?:please|thanks|thank you|right now|now|sir|for me)$/i, '')
      .replace(/[?!.,;:\s]+$/g, '')
      .trim();
  };
  trimTail();
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text.replace(/^(?:please\s+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|do you know\s+|tell me\s+)/i, '').trim();
    if (next === text) break;
    text = next;
    trimTail();
  }
  if (/^(?:what(?:'s| is) the time|what time is it|what time do you have|got the time|the time|current time)$/.test(text)) {
    return 'time';
  }
  if (
    /^(?:what(?:'s| is) (?:the|today(?:'s)?) date(?: today)?|what day is it(?: today)?|what(?:'s| is) today|today(?:'s)? date|the date|what(?:'s| is) the day(?: today)?)$/.test(
      text,
    )
  ) {
    return 'date';
  }
  return null;
}

export function formatClockReply(kind: ClockQuestion, now: Date): string {
  if (kind === 'time') {
    return `It is ${now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}, sir.`;
  }
  return `Today is ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}, sir.`;
}

export function extractWeatherPlace(text: string): string | null {
  const match = /\b(?:weather|forecast|temperature)\b[\s\S]*?\b(?:in|for|at)\s+([^?!.]+)/i.exec(text);
  if (!match) return null;
  const place = match[1]
    .replace(/\b(?:right now|now|today|tomorrow|please|currently|this week|this weekend)\b/gi, ' ')
    .replace(/^the\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.,!?;:]+$/, '')
    .trim();
  if (!place || place.length > 80) return null;
  return place;
}
