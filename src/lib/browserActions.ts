export type MediaAction = 'play' | 'pause' | 'mute' | 'unmute' | 'volume_up' | 'volume_down' | 'volume';

export type BrowserAction =
  | { action: 'readTab' }
  | { action: 'click'; text: string }
  | { action: 'type'; text: string; field?: string; submit?: boolean }
  | { action: 'key'; key: 'Enter' | 'Escape' | 'Tab' }
  | { action: 'scroll'; direction: 'up' | 'down' }
  | { action: 'media'; media: MediaAction; level?: number }
  | { action: 'clickVideo'; text?: string }
  | { action: 'openTab'; url: string }
  | { action: 'back' }
  | { action: 'forward' }
  | { action: 'reload' }
  | { action: 'listTabs' }
  | { action: 'nextTab' }
  | { action: 'prevTab' }
  | { action: 'switchTab'; index: number }
  | { action: 'closeTab' };

export interface BrowserTabInfo {
  index: number;
  title: string;
  url: string;
  active: boolean;
}

export interface BrowserResult {
  ok: boolean;
  error?: string;
  title?: string;
  url?: string;
  text?: string;
  clicked?: string;
  field?: string;
  key?: string;
  tabTitle?: string;
  tabs?: BrowserTabInfo[];
  playing?: boolean;
  playError?: string;
  volume?: number;
  muted?: boolean;
  short?: boolean;
}

const KEY_WORDS: Record<string, 'Enter' | 'Escape' | 'Tab'> = {
  enter: 'Enter',
  return: 'Enter',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
};

const FIELD_WORDS =
  /\b(?:box|field|bar|input|area|search|email|e-mail|name|subject|message|comment|password|username|query|form|textbox|note|title|body|url|address|phone)\b/i;

function cleanInput(input: string) {
  return input
    .trim()
    .replace(/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)/i, '')
    .replace(/^(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|please\s+)/i, '')
    .replace(/[?!.]+$/g, '')
    .replace(/\s+(?:please|thanks|thank you)$/i, '')
    .replace(/[,;:]+$/g, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

function trimClickTarget(raw: string) {
  return raw
    .replace(/\s+(?:button|link|tab|option|item|icon|menu item|checkbox|toggle)\s*$/i, '')
    .replace(/^["'`]|["'`]$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBrowserAction(input: string): BrowserAction | null {
  const text = cleanInput(input);
  if (!text) return null;

  if (
    /^(?:read|summari[sz]e|analy[sz]e|explain)\s+(?:(?:this|the|my)\s+)?(?:current\s+|open\s+)?tab(?:\s+(?:for me|please|out loud|aloud))*$/i.test(
      text,
    ) ||
    /^what(?:'s| is) on (?:this|the current|my current|the open) tab$/i.test(text)
  ) {
    return { action: 'readTab' };
  }

  const keyMatch = /^(?:press|hit)\s+(?:the\s+)?(enter|return|escape|esc|tab)(?:\s+key)?$/i.exec(text);
  if (keyMatch) {
    const key = KEY_WORDS[keyMatch[1].toLowerCase()];
    if (key) return { action: 'key', key };
  }

  const clickMatch = /^(?:click|tap|hit|press)\s+(?:on\s+)?(?:the\s+)?(.+)$/i.exec(text);
  if (clickMatch) {
    const rawTarget = clickMatch[1].trim();
    const target = trimClickTarget(rawTarget);
    // "click a video on my fyp" and similar go to the AI, which picks a visible video.
    const controlWord = /\b(?:button|link|tab|option|item|icon|menu item|checkbox|toggle)\s*$/i.test(rawTarget);
    const videoPhrase = !controlWord && /\b(?:video|videos|short|shorts|reel|reels|fyp|feed|clip|clips)\b/i.test(target);
    if (target && target.length <= 80 && !target.includes('?') && !videoPhrase) {
      return { action: 'click', text: target };
    }
    return null;
  }

  // "type hello in the search box and press enter"
  let typeBody = text;
  let submit = false;
  if (/\s+and\s+(?:then\s+)?(?:press|hit)\s+(?:enter|return)$/i.test(typeBody)) {
    submit = true;
    typeBody = typeBody.replace(/\s+and\s+(?:then\s+)?(?:press|hit)\s+(?:enter|return)$/i, '').trim();
  }
  const typeWithField = /^(?:type|write|enter|put)\s+["\u201c']?(.+?)["\u201d']?\s+(?:in(?:to)?|inside)\s+(?:the\s+)?(.+)$/i.exec(
    typeBody,
  );
  if (typeWithField) {
    const typed = typeWithField[1].trim();
    const field = typeWithField[2].trim();
    if (typed && typed.length <= 200 && FIELD_WORDS.test(field) && field.length <= 60) {
      return { action: 'type', text: typed, field, ...(submit ? { submit: true } : {}) };
    }
  }
  if (!typeWithField) {
    const plainType = /^type\s+["\u201c']?(.+?)["\u201d']?$/i.exec(typeBody);
    if (plainType) {
      const typed = plainType[1].trim();
      if (typed && typed.length <= 200 && !/\sin\s+\S+$/i.test(typed)) {
        return { action: 'type', text: typed, ...(submit ? { submit: true } : {}) };
      }
    }
  }

  const volumeSet = /^(?:set|turn|put|change)\s+(?:the\s+)?(?:volume|sound)\s+(?:to|at)\s+(\d{1,3})(?:\s*(?:%|percent))?$/i.exec(text) ||
    /^volume\s+(?:to\s+|at\s+)?(\d{1,3})(?:\s*(?:%|percent))?$/i.exec(text);
  if (volumeSet) {
    const level = Math.min(100, Math.max(0, Number(volumeSet[1])));
    return { action: 'media', media: 'volume', level };
  }
  const volumeUp = /^(?:turn\s+(?:the\s+)?(?:volume|sound|it)\s+up|turn\s+up\s+(?:the\s+)?(?:volume|sound)|(?:volume|sound)\s+up|louder|increase\s+(?:the\s+)?(?:volume|sound)|volume\s+higher)(?:\s+(?:a bit|a little|a little bit|please|by\s+\d{1,3}\s*(?:%|percent)?))?$/i;
  if (volumeUp.test(text)) return { action: 'media', media: 'volume_up' };
  const volumeDown = /^(?:turn\s+(?:the\s+)?(?:volume|sound|it)\s+down|turn\s+down\s+(?:the\s+)?(?:volume|sound)|(?:volume|sound)\s+down|quieter|lower\s+(?:the\s+)?(?:volume|sound)|decrease\s+(?:the\s+)?(?:volume|sound)|volume\s+lower)(?:\s+(?:a bit|a little|a little bit|please|by\s+\d{1,3}\s*(?:%|percent)?))?$/i;
  if (volumeDown.test(text)) return { action: 'media', media: 'volume_down' };

  const scrollMatch = /^scroll\s+(down|up)(?:\s+(?:a bit|a little|the page|a page|one page|please))?$/i.exec(text);
  if (scrollMatch) return { action: 'scroll', direction: scrollMatch[1].toLowerCase() as 'up' | 'down' };

  if (/^(?:go\s+back|browser\s+back)(?:\s+(?:one|a)\s+page)?$/i.test(text)) return { action: 'back' };
  if (/^(?:go\s+forward|browser\s+forward)(?:\s+(?:one|a)\s+page)?$/i.test(text)) return { action: 'forward' };
  if (
    /^(?:reload|refresh)(?:\s+(?:this|the|the current|this current)\s+(?:tab|page|website|site))?$/i.test(text) ||
    /^(?:reload|refresh)\s+it$/i.test(text)
  ) {
    return { action: 'reload' };
  }

  if (
    /^(?:list|show)(?:\s+(?:me\s+)?)?(?:my\s+|the\s+)?(?:open\s+)?tabs$/i.test(text) ||
    /^what\s+tabs\s+(?:are\s+open|do\s+i\s+have(?:\s+open)?|are\s+there)$/i.test(text)
  ) {
    return { action: 'listTabs' };
  }

  const switchTab = /^(?:go\s+to|switch\s+to|open)\s+tab\s+(\d{1,2})$/i.exec(text);
  if (switchTab) {
    const index = Number(switchTab[1]);
    if (index >= 1) return { action: 'switchTab', index };
  }

  if (/^(?:(?:go|switch|move)\s+to\s+(?:the\s+)?)?next\s+tab$/i.test(text)) return { action: 'nextTab' };
  if (/^(?:(?:go|switch|move)\s+to\s+(?:the\s+)?)?(?:previous|prev|last)\s+tab$/i.test(text)) {
    return { action: 'prevTab' };
  }

  if (
    /^close\s+(?:this|the|current|the current|this current|the active)\s+tab$/i.test(text) ||
    /^close\s+tab$/i.test(text)
  ) {
    return { action: 'closeTab' };
  }

  return null;
}

export function isBrowserStatusQuery(input: string): boolean {
  const text = cleanInput(input).toLowerCase();
  if (!text) return false;
  return (
    /^(?:is|are)\s+(?:the\s+|your\s+)?(?:browser(?:\s+link)?|extension)\s+(?:linked|connected|active|working|installed|on)\b/.test(text) ||
    /^(?:are\s+you\s+)?(?:linked|connected)\s+to\s+(?:my\s+|the\s+)?browser\b/.test(text) ||
    /^(?:do\s+you\s+have)\s+(?:access\s+to\s+)?(?:my\s+|the\s+)?browser(?:\s+access)?\b/.test(text) ||
    /^(?:see|use|control|access|click|type|act)\s+(?:in\s+|on\s+)?(?:my\s+|the\s+)?browser\b/.test(text)
  );
}

export function browserStatusReply(linked: boolean): string {
  if (linked) {
    return 'Yes. The browser link is active. I can act in the tab you used last. Ask in your own words, for example "go to YouTube and play one of the videos" or "find the settings button and click it", and I choose the steps. Fixed commands also work: "read this tab", "click Sign in", "type hello in the search box and press enter", "scroll down", "turn the volume up", "set the volume to 40%", "list tabs", or "switch to tab 2".';
  }
  return 'Not yet. The browser link is off on this page. Click "Link browser" above the chat, install the Jarvis extension once, reload this page, then ask again. Until then I cannot click or type in other tabs.';
}

/** Oldest extension version that can play videos, scroll Shorts, and change volume. */
export const EXTENSION_MIN_VERSION = '1.2.0';

/** True when the linked extension is older than this app expects. */
export function isExtensionOutdated(version: string | undefined): boolean {
  if (!version) return true;
  const parse = (value: string) => value.split('.').map((part) => parseInt(part, 10) || 0);
  const have = parse(version);
  const need = parse(EXTENSION_MIN_VERSION);
  for (let index = 0; index < Math.max(have.length, need.length); index += 1) {
    const a = have[index] || 0;
    const b = need[index] || 0;
    if (a !== b) return a < b;
  }
  return false;
}

export function describeBrowserResult(command: BrowserAction, result: BrowserResult): string {
  if (!result.ok) {
    return result.error || 'That browser action did not work.';
  }
  switch (command.action) {
    case 'readTab':
      return result.title ? `I read the tab "${result.title}". Ask me to summarize it or ask a question about it.` : 'I read the tab.';
    case 'click':
      return `Clicked "${result.clicked || command.text}".`;
    case 'type':
      return `Typed into ${result.field || command.field || 'the text box'}${command.submit ? ' and pressed Enter' : ''}.`;
    case 'key':
      return `Pressed ${result.key || command.key}.`;
    case 'scroll':
      return command.direction === 'down' ? 'Scrolled down.' : 'Scrolled up.';
    case 'openTab':
      return 'Opened a new tab.';
    case 'media': {
      if (command.media === 'volume' || command.media === 'volume_up' || command.media === 'volume_down') {
        if (typeof result.volume === 'number') {
          return command.media === 'volume' ? `Volume set to ${result.volume}%.` : `Volume is at ${result.volume}%.`;
        }
        return command.media === 'volume_up' ? 'Volume up.' : command.media === 'volume_down' ? 'Volume down.' : 'Volume changed.';
      }
      return command.media === 'pause'
        ? 'Paused the video.'
        : command.media === 'play'
          ? 'Playing the video.'
          : command.media === 'mute'
            ? 'Muted the video.'
            : 'Sound is on.';
    }
    case 'clickVideo':
      return result.playing === true
        ? `Playing "${result.clicked || command.text || 'the video'}".`
        : `Opened "${result.clicked || command.text || 'the video'}", but I could not start it. ` +
            (result.playError || 'Click play in the tab once, then ask me again.');
    case 'back':
      return 'Went back one page.';
    case 'forward':
      return 'Went forward one page.';
    case 'reload':
      return 'Reloaded the tab.';
    case 'listTabs': {
      const tabs = result.tabs || [];
      if (!tabs.length) return 'I did not find other open tabs. Open a website in another tab first.';
      const shown = tabs.slice(0, 8).map((tab) => `${tab.index}. ${tab.title || tab.url}`);
      return `Open tabs: ${shown.join('; ')}${tabs.length > 8 ? '; and more' : ''}.`;
    }
    case 'nextTab':
    case 'prevTab':
    case 'switchTab':
      return `Switched to "${result.tabTitle || 'the tab'}".`;
    case 'closeTab':
      return `Closed "${result.tabTitle || 'the tab'}".`;
    default:
      return 'Done.';
  }
}
