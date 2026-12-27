import type { BrowserAction, BrowserResult } from './browserActions';

export interface AgentToolResult {
  tool: string;
  ok: boolean;
  result: string;
}

export type AgentPlan =
  | { kind: 'tool'; tool: string; args: Record<string, unknown> }
  | { kind: 'answer'; text: string };

/** Maximum browser actions Jarvis may run for one request. */
export const AGENT_MAX_STEPS = 6;
export const MAX_LESSONS = 10;

function stripFence(raw: string) {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function firstJsonObject(text: string) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Parse one model reply. Tool requests are JSON objects; anything else is a normal answer. */
export function parseAgentPlan(raw: string): AgentPlan {
  const cleaned = stripFence(raw);
  const objectText = firstJsonObject(cleaned);
  if (objectText) {
    try {
      const data = JSON.parse(objectText) as Record<string, unknown> | null;
      if (data && typeof data === 'object' && typeof data.tool === 'string') {
        const tool = data.tool.trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (tool === 'answer' || tool === 'done' || tool === 'reply') {
          const text =
            typeof data.text === 'string'
              ? data.text.trim()
              : typeof data.answer === 'string'
                ? data.answer.trim()
                : '';
          return { kind: 'answer', text: text || cleaned };
        }
        return { kind: 'tool', tool, args: data };
      }
    } catch {
      // Not a tool request. Use the text as the answer.
    }
  }
  return { kind: 'answer', text: cleaned };
}

function shortString(value: unknown, max: number) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Convert a model tool request into a browser action. Only safe actions are allowed. */
export function toolCallToAction(tool: string, args: Record<string, unknown>): BrowserAction | null {
  const name = tool.trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (name) {
    case 'click': {
      const text = shortString(args.text ?? args.target ?? args.element, 200);
      return text ? { action: 'click', text } : null;
    }
    case 'type': {
      const text = typeof args.text === 'string' ? args.text.slice(0, 1000) : '';
      if (!text.trim()) return null;
      const field = shortString(args.field ?? args.into, 100);
      return {
        action: 'type',
        text,
        ...(field ? { field } : {}),
        ...(args.submit === true ? { submit: true } : {}),
      };
    }
    case 'read_tab':
    case 'readtab':
    case 'read':
      return { action: 'readTab' };
    case 'scroll':
      return { action: 'scroll', direction: shortString(args.direction, 10).toLowerCase() === 'up' ? 'up' : 'down' };
    case 'media': {
      const media = shortString(args.media ?? args.command, 20).toLowerCase().replace(/[\s-]+/g, '_');
      if (media === 'play' || media === 'pause' || media === 'mute' || media === 'unmute') {
        return { action: 'media', media };
      }
      if (['volume_up', 'up', 'louder', 'increase', 'increase_volume', 'turn_it_up'].includes(media)) {
        return { action: 'media', media: 'volume_up' };
      }
      if (['volume_down', 'down', 'quieter', 'lower', 'decrease', 'decrease_volume', 'turn_it_down'].includes(media)) {
        return { action: 'media', media: 'volume_down' };
      }
      if (['volume', 'set_volume', 'volume_to'].includes(media)) {
        const raw = args.level ?? args.value ?? args.volume ?? args.percent;
        const level = typeof raw === 'string' ? Number(raw.replace(/%/g, '')) : Number(raw);
        if (Number.isFinite(level)) {
          return { action: 'media', media: 'volume', level: Math.min(100, Math.max(0, Math.round(level))) };
        }
      }
      return null;
    }
    case 'volume_up':
    case 'louder':
      return { action: 'media', media: 'volume_up' };
    case 'volume_down':
    case 'quieter':
      return { action: 'media', media: 'volume_down' };
    case 'volume':
    case 'set_volume': {
      const raw = args.level ?? args.value ?? args.volume ?? args.percent;
      const level = typeof raw === 'string' ? Number(raw.replace(/%/g, '')) : Number(raw);
      if (Number.isFinite(level)) {
        return { action: 'media', media: 'volume', level: Math.min(100, Math.max(0, Math.round(level))) };
      }
      return null;
    }
    case 'click_video':
    case 'clickvideo':
    case 'play_video':
    case 'watch_video': {
      const text = shortString(args.text ?? args.title ?? args.query, 120);
      return text ? { action: 'clickVideo', text } : { action: 'clickVideo' };
    }
    case 'open':
    case 'open_tab': {
      const raw = shortString(args.url, 2000);
      try {
        const parsed = new URL(raw);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return { action: 'openTab', url: parsed.href };
        }
      } catch {
        // Not a valid link.
      }
      return null;
    }
    case 'list_tabs':
      return { action: 'listTabs' };
    case 'switch_tab': {
      const index = Number(args.index ?? args.tab);
      if (Number.isInteger(index) && index >= 1 && index <= 20) return { action: 'switchTab', index };
      return null;
    }
    case 'next_tab':
      return { action: 'nextTab' };
    case 'prev_tab':
    case 'previous_tab':
      return { action: 'prevTab' };
    case 'reload':
      return { action: 'reload' };
    case 'go_back':
    case 'back':
      return { action: 'back' };
    default:
      return null;
  }
}

/** Short text for the UI status line and for lessons. */
export function describeToolStep(action: BrowserAction): string {
  switch (action.action) {
    case 'click':
      return `click "${action.text}"`;
    case 'type':
      return `type "${action.text.slice(0, 40)}"${action.field ? ` in ${action.field}` : ''}${action.submit ? ' and press Enter' : ''}`;
    case 'readTab':
      return 'read the tab';
    case 'scroll':
      return `scroll ${action.direction}`;
    case 'media':
      if (action.media === 'volume_up') return 'turn the volume up';
      if (action.media === 'volume_down') return 'turn the volume down';
      if (action.media === 'volume') return `set the volume to ${action.level ?? 50}%`;
      return `${action.media} the video`;
    case 'clickVideo':
      return action.text ? `play video "${action.text}"` : 'play a video';
    case 'openTab':
      return `open ${action.url}`;
    case 'listTabs':
      return 'list tabs';
    case 'switchTab':
      return `switch to tab ${action.index}`;
    case 'nextTab':
    case 'prevTab':
      return 'switch tab';
    case 'reload':
      return 'reload the tab';
    case 'back':
    case 'forward':
      return 'go back';
    case 'key':
      return `press ${action.key}`;
    case 'closeTab':
      return 'close the tab';
    default:
      return 'use the browser';
  }
}

/** Compact text that goes back to the AI after a tool step. */
export function formatToolResult(action: BrowserAction, result: BrowserResult): string {
  if (!result.ok) return `Failed: ${(result.error || 'the browser could not do that.').slice(0, 300)}`;
  if (action.action === 'readTab') {
    const text = (result.text || '').replace(/\s+/g, ' ').trim();
    const shortened = text.length > 2600 ? `${text.slice(0, 2600)} (shortened)` : text;
    return `Title: ${result.title || 'Untitled'}. URL: ${result.url || 'unknown'}. Text: ${shortened || '(no text found)'}`;
  }
  if (action.action === 'listTabs') {
    const tabs = (result.tabs || []).map(
      (tab) => `${tab.index}. ${tab.title || 'Untitled'} (${tab.url})${tab.active ? ' [active]' : ''}`,
    );
    return tabs.join('; ').slice(0, 1500) || 'No tabs found.';
  }
  if (action.action === 'openTab') return `Opened ${result.tabTitle || result.url || action.url}.`;
  if (action.action === 'clickVideo') {
    const playing = result.playing === true;
    return `Playing "${result.clicked || action.text || 'the video'}"${playing ? '' : ' (the video did not start automatically)'}. URL: ${result.url || 'unknown'}.`;
  }
  switch (action.action) {
    case 'click':
      return `Clicked "${result.clicked || action.text}".`;
    case 'type':
      return `Typed "${action.text.slice(0, 60)}"${action.field ? ` in ${action.field}` : ''}${action.submit ? ' and pressed Enter' : ''}.`;
    case 'scroll':
      return `Scrolled ${action.direction}.`;
    case 'media':
      if (action.media === 'volume' || action.media === 'volume_up' || action.media === 'volume_down') {
        if (typeof result.volume === 'number') {
          return action.media === 'volume' ? `Volume set to ${result.volume}%.` : `Volume is at ${result.volume}%.`;
        }
        return action.media === 'volume' ? 'Volume changed.' : action.media === 'volume_up' ? 'Volume up.' : 'Volume down.';
      }
      return action.media === 'pause'
        ? 'Paused the video.'
        : action.media === 'play'
          ? 'Playing the video.'
          : action.media === 'mute'
            ? 'Muted the video.'
            : 'Sound is on.';
    case 'switchTab':
      return `Switched to tab ${action.index}.`;
    case 'nextTab':
    case 'prevTab':
      return `Switched to ${result.tabTitle || 'the next tab'}.`;
    case 'reload':
      return 'Reloaded the tab.';
    case 'back':
    case 'forward':
      return 'Moved through history.';
    default:
      return 'Done.';
  }
}

/** User corrections like "no, I meant pause the video" become lessons. */
export function parseCorrection(text: string): string | null {
  const clean = text
    .trim()
    .replace(/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)/i, '')
    .replace(/^(?:please\s+)/i, '')
    .trim();
  const patterns = [
    /^(?:no|nah|nope)[,.! ]+(?:i\s+(?:meant|said|wanted|asked for)\s+)?(.+)$/i,
    /^(?:that(?:'s| is| was) (?:wrong|not right|not what i (?:meant|asked(?: for)?))|not what i (?:meant|asked(?: for)?)|i (?:meant|said))[,:. ]+(.+)$/i,
  ];
  for (const pattern of patterns) {
    const match = clean.match(pattern);
    if (!match) continue;
    const detail = match[1]
      .replace(/\s+/g, ' ')
      .replace(/[.!?]+$/, '')
      .trim();
    if (detail.length < 3) return null;
    if (/^(?:wrong|not right|thanks?|thank you|please|sorry)$/i.test(detail)) return null;
    return detail.slice(0, 180);
  }
  return null;
}

export interface ChatStreamResult {
  text: string;
  mode?: string;
  model?: string;
  cancelled: boolean;
}

/** Read a /api/chat event stream and collect the text without showing it. */
export async function readChatStream(response: Response, isCurrent: () => boolean): Promise<ChatStreamResult> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('My AI core returned an empty reply. Please try again.');
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let mode: string | undefined;
  let model: string | undefined;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!isCurrent()) {
      try {
        await reader.cancel();
      } catch {
        // The stream is already closed.
      }
      return { text, mode, model, cancelled: true };
    }
    buffer += decoder.decode(value, { stream: true });
    let separator = buffer.indexOf('\n\n');
    while (separator !== -1) {
      const block = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);
      separator = buffer.indexOf('\n\n');
      const dataLine = block.split('\n').find((line) => line.startsWith('data:'));
      if (!dataLine) continue;
      let event: { type?: string; value?: string; mode?: string; model?: string; message?: string };
      try {
        event = JSON.parse(dataLine.slice(5).trim());
      } catch {
        continue;
      }
      if (event.type === 'meta') {
        if (typeof event.mode === 'string') mode = event.mode;
        if (typeof event.model === 'string') model = event.model;
      } else if (event.type === 'delta' && typeof event.value === 'string') {
        text += event.value;
      } else if (event.type === 'error') {
        throw new Error(event.message || 'I could not complete that request. Please try again.');
      }
    }
  }
  return { text, mode, model, cancelled: !isCurrent() };
}
