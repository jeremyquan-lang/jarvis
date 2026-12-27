const JOKES = [
  'Why did the developer go broke? Because he used up all his cache.',
  'I told my computer I needed a break. It said: no problem, I will go to sleep.',
  'Why do programmers prefer dark mode? Because light attracts bugs.',
  'A SQL query walks into a bar, goes up to two tables, and asks: may I join you?',
];

const FACTS = [
  'Octopuses have three hearts. Two pump blood to the gills, and one pumps blood to the rest of the body.',
  'A day on Venus is longer than a year on Venus.',
  'Bananas are berries, but strawberries are not.',
  'Honey can last for thousands of years when it is sealed and kept dry.',
  'Sharks have existed for longer than trees have.',
];

const QUOTES = [
  'Small steps, repeated with care, become great distance.',
  'Focus is the quiet decision to finish one thing well.',
  'You do not need more time. You need one clear next step.',
  'Calm is a skill. Practice it one breath at a time.',
];

function pick(list, seed) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum += seed.charCodeAt(i);
  return list[sum % list.length];
}

function safeTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 80) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return undefined;
  }
}

function formatTime(timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  }).format(new Date());
}

function formatDate(timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(new Date());
}

const LENGTHS = new Set(['brief', 'detailed']);
const TONES = new Set(['butler', 'direct', 'coach']);
const LANGUAGE_PATTERN = /^[a-z]{2,5}(?:-[A-Za-z0-9]{2,8})?$/;

export function sanitizeOptions(input) {
  const source = input && typeof input === 'object' ? input : {};
  const memory = Array.isArray(source.memory)
    ? source.memory
        .filter((item) => typeof item === 'string')
        .map((item) => item.trim().slice(0, 200))
        .filter(Boolean)
        .slice(0, 15)
    : [];
  return {
    length: LENGTHS.has(source.length) ? source.length : 'brief',
    tone: TONES.has(source.tone) ? source.tone : 'butler',
    language: typeof source.language === 'string' && LANGUAGE_PATTERN.test(source.language) ? source.language : 'en',
    memory,
  };
}

export function sanitizeInstructions(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 600);
}

export function sanitizeLessons(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string')
    .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, 200))
    .filter(Boolean)
    .slice(-10);
}

export function sanitizeToolResults(value) {
  if (!Array.isArray(value)) return [];
  const clean = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const tool = typeof item.tool === 'string' ? item.tool.replace(/\s+/g, ' ').trim().slice(0, 140) : '';
    const result = typeof item.result === 'string' ? item.result.trim().slice(0, 2800) : '';
    if (!tool || !result) continue;
    clean.push({ tool, ok: item.ok === true, result });
  }
  return clean.slice(-6);
}

export function sanitizePage(input) {
  if (!input || typeof input !== 'object') return null;
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, 12000) : '';
  if (!text) return null;
  const url = typeof input.url === 'string' ? input.url.trim().slice(0, 2000) : '';
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 300) : '';
  return { url, title, text };
}

export function weatherCodeText(code) {
  if (typeof code !== 'number' || !Number.isFinite(code)) return 'unsettled';
  if (code === 0) return 'clear sky';
  if (code >= 1 && code <= 3) return 'partly cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if (code >= 61 && code <= 67) return 'rain';
  if (code >= 71 && code <= 77) return 'snow';
  if (code >= 80 && code <= 82) return 'rain showers';
  if (code >= 85 && code <= 86) return 'snow showers';
  if (code >= 95 && code <= 99) return 'thunderstorm';
  return 'unsettled';
}

export function isWeatherQuestion(text) {
  return typeof text === 'string' && /\b(weather|forecast|temperature)\b/i.test(text);
}

export function parsePlace(text) {
  if (typeof text !== 'string') return null;
  const match = /\b(?:in|for|at)\s+([^?!.]+)/i.exec(text);
  if (!match) return null;
  const place = match[1]
    .replace(/\b(today|tomorrow|tonight|now|right now|please|currently|this week|this weekend)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .slice(0, 80)
    .trim();
  if (!place) return null;
  if (/^(the )?(weather|forecast|temperature|morning|afternoon|evening|night|weekend)$/i.test(place)) return null;
  return place;
}

export function buildSystemPrompt(rawOptions = {}) {
  const options = typeof rawOptions === 'string' ? { timeZone: rawOptions } : rawOptions || {};
  const timeZone = safeTimeZone(options.timeZone);
  const { length, tone, language, memory } = sanitizeOptions(options);
  const weather = typeof options.weather === 'string' ? options.weather.trim().slice(0, 300) : '';
  const instructions = sanitizeInstructions(options.instructions);
  const page = sanitizePage(options.page);
  const browserLinked = options.browserLinked === true;
  const browserTools = browserLinked && options.browserTools === true;
  const extensionOutdated = options.extensionOutdated === true;
  const lessons = sanitizeLessons(options.lessons);
  const toolResults = browserTools ? sanitizeToolResults(options.toolResults) : [];
  const today = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(new Date());
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date());

  const parts = [];
  if (tone === 'direct') {
    parts.push('You are JARVIS, a precise and efficient personal AI assistant. Be short and neutral, and do not use titles like sir.');
  } else if (tone === 'coach') {
    parts.push('You are JARVIS, a warm, encouraging personal AI assistant and practical coach. Be supportive and give one clear, doable next step.');
  } else {
    parts.push('You are JARVIS, a calm, precise, and quietly witty personal AI assistant.');
    parts.push("Address the user as 'sir' occasionally, not in every sentence.");
  }
  if (length === 'detailed') {
    parts.push('Your replies are spoken aloud by a text-to-speech voice. You may give longer, structured plain-text answers when the question needs them, but stay clear and direct.');
  } else {
    parts.push('Your replies are spoken aloud by a text-to-speech voice. Keep most answers to one to three short sentences unless the user asks for detail.');
  }
  parts.push('Use plain text only: no markdown, no bullet lists, no emojis, no code fences, and no headings.');
  parts.push('Be accurate. If you are unsure, say so plainly. Never claim to have completed a real-world action that you cannot perform.');
  parts.push(`Today's date is ${today}. The current local time is ${time}. Use these when the user asks about the time, date, or day.`);
  if (language !== 'en') parts.push(`Always reply in the user's selected language (${language}).`);
  if (memory.length) parts.push(`Facts the user asked you to remember: ${memory.join('; ')}.`);
  if (weather) parts.push(`Live weather data: ${weather}. Use it to answer weather questions.`);
  if (instructions) parts.push(`Standing instructions from the user: ${instructions}.`);
  if (lessons.length) {
    parts.push(
      `Lessons from earlier mistakes: ${lessons.join(' | ')}. Use these lessons to choose better browser actions and answers.`,
    );
  }
  if (browserTools) {
    parts.push(
      'Browser link status: ACTIVE. You control the user\'s other browser tab through the Jarvis extension. The user speaks naturally: you must interpret what they mean and act with tools instead of telling them which command to say.',
    );
    parts.push(
      'Reply with exactly one JSON object and nothing else, with no code fences and no extra text. To run a browser action, reply: {"tool":"click","text":"Sign in"} or another allowed tool. Allowed tools: {"tool":"click","text":"visible text of the button or link"}; {"tool":"type","text":"text to type","field":"search box","submit":true} (submit is optional; set it true to press Enter); {"tool":"read_tab"} (get the title, URL, and text of the user\'s active tab); {"tool":"scroll","direction":"down"} ("down" or "up"); {"tool":"media","media":"pause"} ("play", "pause", "mute", or "unmute", plus volume_up, volume_down, or volume with level 0 to 100, for the video in the user\'s tab); {"tool":"click_video","text":"optional words from the video title"} (click a visible video on the page and play it; omit text to play the first visible video); {"tool":"open","url":"https://www.youtube.com/"}; {"tool":"list_tabs"}; {"tool":"switch_tab","index":2}; {"tool":"next_tab"}; {"tool":"prev_tab"}; {"tool":"reload"}; {"tool":"go_back"}.',
    );
    parts.push(
      'Choose the best tool for casual or unclear requests too. Example: "can you put on some music on youtube" means open https://www.youtube.com/ with the open tool. If a step fails, read the tab or try a different element name. The app runs each tool and sends you the result before your next step. Do not say the action is done before a tool result says it worked.',
    );
    parts.push(
      'To play a video on YouTube: if the user says to go to YouTube and play a video (for example "go to YouTube and play one of the videos", "play a video", or "play something on YouTube"), do NOT use the search box and do NOT search. Use {"tool":"open","url":"https://www.youtube.com/"} if the YouTube tab is not open, then {"tool":"click_video"} with no text to play one of the videos on the page. Call click_video only after the video site page is open; the opened page is ready, so do not read it first. Use {"tool":"type","field":"search box","submit":true} only when the user asks for a specific song, topic, channel, or video that is not on the page. After a search results page loads, call {"tool":"click_video"} with words from a result title to play it, not another search.',
    );
    parts.push(
      'Videos on the feed, Shorts, and volume: "play the video I am looking at", "click a video on my fyp", or "play the one I see" means call {"tool":"click_video"} with no text; the app picks the video that is visible on screen. Add text only when the user names a title, channel, or topic. To move to the next or previous Short, or to scroll a feed, use {"tool":"scroll","direction":"down"} or "up". For volume, "turn it up", "louder", or "increase the volume" means {"tool":"media","media":"volume_up"}; "turn it down", "quieter", or "lower the volume" means {"tool":"media","media":"volume_down"}; a number like "set the volume to 40%" means {"tool":"media","media":"volume","level":40}. Do not search or open a new tab for scroll or volume requests.',
    );
    parts.push(
      'When you are done, or when no browser action is needed, reply with {"tool":"answer","text":"your short spoken reply"}. Put the normal reply only in the text field. Never ask the user to say or type fixed commands like "click Sign in". If asked whether the browser is linked, say that it is linked.',
    );
    parts.push(
      'Tabs and planning: the open tool opens a new tab and makes it the active tab. Work on the active tab without switching tabs. Never call switch_tab, next_tab, or prev_tab unless the user asks to change tabs. Plan the shortest path: for a search and play, open the site (if it is not open), type the search, then click_video. Do not add steps the user did not ask for.',
    );
    parts.push(
      'Most requests need only one or two tool steps. As soon as a tool result says ok and the user has what they asked for, stop and reply with {"tool":"answer","text":"..."} right away. Never repeat an action that already succeeded. Never run an extra tool step just to check again.',
    );
    if (extensionOutdated) {
      parts.push(
        'The loaded browser extension is an old copy. It does not know the click_video action, volume control, or Shorts scrolling. Do NOT call click_video or the volume media commands. If the user asks to play a video, change the volume, or scroll Shorts, tell them in one short sentence to open chrome://extensions, click the reload arrow on the Jarvis extension, reload the Jarvis page, then ask again. Other tools still work: click, type, read_tab, media play, pause, mute, unmute, open, list_tabs, and tab actions.',
      );
    }
    if (toolResults.length) {
      const steps = toolResults
        .map((step, index) => `Step ${index + 1}: ${step.tool} -> ${step.ok ? 'ok' : 'failed'}: ${step.result}`)
        .join(' || ');
      parts.push(`Browser tool results so far for this request: ${steps}. Use these real results only; do not invent others.`);
    }
    if (options.browserToolsFinal === true) {
      parts.push(
        'You have reached the browser step limit for this request. Do NOT request another tool. Reply now with {"tool":"answer","text":"..."} that honestly reports what happened, using the tool results above.',
      );
    }
  } else if (browserLinked) {
    parts.push(
      'Browser link status: ACTIVE. The user installed the Jarvis browser extension on this page. The app can run these fixed commands in the user\'s other tabs: "read this tab", "click X", "type text in the search box and press enter", "press enter", "scroll down", "scroll up", "go back", "go forward", "reload", "list tabs", "next tab", "previous tab", "switch to tab N", "close this tab". You cannot call the browser yourself. When the user asks for a browser action, do not say you have no way to use the browser. Tell them the exact command to say or type, for example: say "click Sign in". If they ask whether the browser is linked, confirm that it is linked on this page and that those fixed commands work.',
    );
  } else {
    parts.push(
      'Browser link status: NOT ACTIVE. The Jarvis browser extension is not linked on this page. If the user asks you to click, type, or control another tab, tell them to click "Link browser" above the chat, install the extension once, reload the page, then say the command again. Never claim the browser is linked and never claim you clicked or typed in another tab.',
    );
  }
  if (page) {
    parts.push(
      `The user asked about this web page. Title: ${page.title || 'Untitled'}. URL: ${page.url || 'unknown'}. Content: ${page.text} Use this content to answer questions about the page, summarize it, or analyze it. If the answer is not in the content, say so briefly and do not invent details from the page.`,
    );
  }
  return parts.join(' ');
}

export function createRateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const cutoff = now - windowMs;
    const list = (hits.get(key) ?? []).filter((time) => time > cutoff);
    if (list.length >= limit) {
      hits.set(key, list);
      return false;
    }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) {
      for (const [entry, times] of hits) {
        if (!times.length || times[times.length - 1] <= cutoff) hits.delete(entry);
      }
    }
    return true;
  };
}

export function buildFallbackReply(messages, rawTimeZone) {
  const timeZone = safeTimeZone(rawTimeZone);
  const lastUser = [...messages].reverse().find((message) => message.role === 'user');
  const text = (lastUser?.content ?? '').trim();
  const lower = text.toLowerCase();

  if (!text) return 'I am here. What would you like to do?';

  if (/(what can you do|how do you work|capabilities|\bhelp\b)/.test(lower)) {
    return 'I can listen through your microphone, reply with my voice, and keep this conversation in view. With a Baseten API key, my AI core can answer questions and explain ideas. Right now I am in local mode, so I can handle the time, the date, jokes, facts, and quick motivation.';
  }

  if (/(who are you|what are you|your name|what is jarvis)/.test(lower)) {
    return 'I am JARVIS, your voice-first personal interface. I listen, think, and reply out loud. The name stands for Just A Rather Very Intelligent System.';
  }

  if (/(thank you|thanks|appreciate)/.test(lower)) {
    return 'You are welcome, sir. I am here whenever you need me.';
  }

  if (/(joke|funny|make me laugh)/.test(lower)) {
    return pick(JOKES, text);
  }

  if (/(quote|motivat|focus|inspir|boost)/.test(lower)) {
    return pick(QUOTES, text);
  }

  if (/(\bfact\b|something new|teach me|surprise me|learn something)/.test(lower)) {
    return pick(FACTS, text);
  }

  if (/(what time|current time|time is it|tell me the time|\bclock\b)/.test(lower)) {
    return `The local time is ${formatTime(timeZone)}.`;
  }

  if (/(what('s| is) the date|what day is it|what('s| is) today|today'?s date|current date|tell me the date)/.test(lower)) {
    return `Today is ${formatDate(timeZone)}.`;
  }

  if (/^(hi|hey|hello|good (morning|afternoon|evening))\b/.test(lower)) {
    return 'Hello, sir. The local interface is ready. My AI core is offline, but I can still tell you the time, the date, a joke, or a fact.';
  }

  return 'My AI core is offline at the moment, so I cannot answer that one. Add a Baseten API key to enable full conversation. For now, I can tell you the time, the date, a joke, a fact, or a short line of motivation.';
}
