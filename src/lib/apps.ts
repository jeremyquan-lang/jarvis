interface AppLink {
  name: string;
  aliases: string[];
  url: string;
}

const APPS: AppLink[] = [
  { name: 'YouTube', aliases: ['youtube', 'you tube'], url: 'https://www.youtube.com' },
  { name: 'Spotify', aliases: ['spotify'], url: 'https://open.spotify.com' },
  { name: 'Gmail', aliases: ['gmail', 'mail', 'email'], url: 'https://mail.google.com' },
  { name: 'Google', aliases: ['google'], url: 'https://www.google.com' },
  { name: 'Google Maps', aliases: ['maps', 'google maps'], url: 'https://www.google.com/maps' },
  { name: 'Google Calendar', aliases: ['calendar', 'google calendar'], url: 'https://calendar.google.com' },
  { name: 'WhatsApp', aliases: ['whatsapp', 'whats app'], url: 'https://web.whatsapp.com' },
  { name: 'Netflix', aliases: ['netflix'], url: 'https://www.netflix.com' },
  { name: 'X', aliases: ['x', 'twitter'], url: 'https://x.com' },
  { name: 'Instagram', aliases: ['instagram', 'insta'], url: 'https://www.instagram.com' },
  { name: 'Reddit', aliases: ['reddit'], url: 'https://www.reddit.com' },
  { name: 'GitHub', aliases: ['github', 'git hub'], url: 'https://github.com' },
  { name: 'Amazon', aliases: ['amazon'], url: 'https://www.amazon.com' },
  { name: 'Wikipedia', aliases: ['wikipedia'], url: 'https://www.wikipedia.org' },
];

export interface AppCommand {
  url: string;
  label: string;
}

function cleanQuery(raw: string) {
  return raw
    .replace(/[?!.,;:]+$/g, '')
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// "play a video", "play one of the videos", "play something": no search words.
function isGenericPlayQuery(query: string) {
  const clean = query
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(?:something|anything)$/.test(clean)) return true;
  return /^(?:(?:a|an|any|some|one|the|random|just)\s+)*(?:of\s+)?(?:the\s+)?(?:youtube\s+)?(?:videos?|vids?|clips?|movies?)$/.test(
    clean,
  );
}

function playCommand(target: 'youtube' | 'spotify', rawQuery: string): AppCommand | null {
  const query = cleanQuery(rawQuery);
  if (!query) return null;
  const asApp = APPS.find((item) => item.aliases.includes(query.toLowerCase()));
  if (asApp) return { url: asApp.url, label: asApp.name };
  if (target === 'youtube') {
    // Let the AI open YouTube and click a video instead of searching for these words.
    if (isGenericPlayQuery(query)) return null;
    return {
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      label: `YouTube for "${query}"`,
    };
  }
  return {
    url: `https://open.spotify.com/search/${encodeURIComponent(query)}`,
    label: `Spotify for "${query}"`,
  };
}

const URL_PATTERN =
  /(?:https?:\/\/|www\.)[^\s<>"'`)\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|co|uk|ai|app|me|tv|edu|gov|info|news|xyz|online|store|gg|to|be|fr|de|es|ca|au|in|jp)(?:\/[^\s<>"'`)\]]*)?/i;

export function findUrl(input: string): string | null {
  const match = URL_PATTERN.exec(input);
  if (!match) return null;
  const raw = match[0].replace(/[.,;:!?]+$/g, '').replace(/\)+$/g, '');
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/\//, '')}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return withScheme;
  } catch {
    return null;
  }
}

export function parseAppCommand(input: string): AppCommand | null {
  const text = input
    .trim()
    .replace(/^(?:hey\s+jarvis[, ]+|jarvis[, ]+)/i, '')
    .replace(/^(?:(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?)/i, '')
    .replace(/[?!.]+$/, '')
    .trim();

  const combined = /^(?:open|launch|go\s+to)\s+(spotify|youtube)\s+and\s+(?:play|search(?:\s+for)?)\s+(.+)$/i.exec(text);
  if (combined) return playCommand(combined[1].toLowerCase() as 'spotify' | 'youtube', combined[2]);

  const playOn = /^(?:play|put on)\s+(.+?)\s+(?:on|in)\s+(spotify|youtube)\s*$/i.exec(text);
  if (playOn) return playCommand(playOn[2].toLowerCase() as 'spotify' | 'youtube', playOn[1]);

  const targetFirst = /^(?:play|put on|search(?:\s+for)?)\s+(spotify|youtube)\s+(?:for\s+)?(.+)$/i.exec(text);
  if (targetFirst) return playCommand(targetFirst[1].toLowerCase() as 'spotify' | 'youtube', targetFirst[2]);

  const platformFirst = /^(spotify|youtube)\s*,?\s+(?:play|search(?:\s+for)?)\s+(.+)$/i.exec(text);
  if (platformFirst) return playCommand(platformFirst[1].toLowerCase() as 'spotify' | 'youtube', platformFirst[2]);

  const searchOn = /^search\s+(?:for\s+)?(.+?)\s+(?:on|in)\s+(spotify|youtube)\s*$/i.exec(text);
  if (searchOn) return playCommand(searchOn[2].toLowerCase() as 'spotify' | 'youtube', searchOn[1]);

  const plainPlay = /^(?:play|put on)\s+(.+)$/i.exec(text);
  if (plainPlay) return playCommand('youtube', plainPlay[1]);

  const open = /^(?:open|launch|go to|start)\s+(.+)$/i.exec(text);
  if (open) {
    const raw = open[1]
      .replace(/\s+(?:app|website|site|page|for me|please)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const wanted = raw.toLowerCase().replace(/^the\s+/, '');
    const app = APPS.find((item) => item.aliases.includes(wanted));
    if (app) return { url: app.url, label: app.name };
    if (/^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(raw)) {
      const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      return { url, label: raw.replace(/^https?:\/\//i, '') };
    }
  }

  return null;
}
