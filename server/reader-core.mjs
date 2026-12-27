/* Shared page reader. It has no Node imports, so both the Node server and the web host can use it. */

const INVALID_LINK = 'That link is not valid.';
const BLOCKED_LINK = 'I cannot read local or private addresses.';
const UNREADABLE_PAGE = 'I could not find readable text on that page.';
const CANNOT_OPEN = 'I could not open that page right now.';

const MAX_URL_LENGTH = 2000;
const MAX_BODY_BYTES = 1.5 * 1024 * 1024;
const MAX_TEXT_CHARS = 12000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_SIZE = 30;
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

class ReadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cache = new Map();

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.page;
}

function cacheSet(key, page) {
  if (cache.size >= CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { time: Date.now(), page });
}

/* ---------- Pure helpers ---------- */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      return whole;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? whole;
  });
}

function normalizeLines(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function metaTitle(html) {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const attrs = {};
    const attrPattern = /([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match;
    while ((match = attrPattern.exec(tag)) !== null) {
      attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? '';
    }
    const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
    if (key === 'og:title' && attrs.content?.trim()) return attrs.content.trim();
  }
  return '';
}

export function extractReadableText(html) {
  const source = typeof html === 'string' ? html : '';
  let title = '';
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  if (titleMatch) title = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!title) title = decodeEntities(metaTitle(source)).replace(/\s+/g, ' ').trim();

  let body = source.replace(/<!--[\s\S]*?-->/g, ' ');
  const skipBlock = /<(script|style|noscript|svg|template|iframe|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = body.replace(skipBlock, '\n');
    if (next === body) break;
    body = next;
  }
  body = body
    .replace(/<(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|article|blockquote|pre|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  body = normalizeLines(decodeEntities(body));
  return { title: title.slice(0, 300), text: body };
}

export function isPrivateIPv4(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return true;
  const octets = parts.map((part) => Number(part));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 0 && octets[2] === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast and reserved
  return false;
}

export function isPrivateAddress(input) {
  if (typeof input !== 'string') return true;
  let ip = input.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  if (!ip) return true;

  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return isPrivateIPv4(mapped[1]);

  if (ip.includes(':')) {
    const compat = /^::(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
    if (compat) return isPrivateIPv4(compat[1]);
    if (ip === '::' || ip === '::1') return true;
    const firstGroup = ip.split(':')[0] || '0';
    const value = parseInt(firstGroup, 16);
    if (Number.isNaN(value)) return true;
    if ((value & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((value & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((value & 0xff00) === 0xff00) return true; // multicast
    // IPv4-mapped in hex form, e.g. ::ffff:7f00:1
    const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (hexMapped) {
      const high = parseInt(hexMapped[1], 16);
      const low = parseInt(hexMapped[2], 16);
      return isPrivateIPv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    return false;
  }

  return isPrivateIPv4(ip);
}

export function parseYouTubeId(input) {
  if (typeof input !== 'string') return null;
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
  const valid = (id) => (typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return valid(id);
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') return valid(url.searchParams.get('v'));
    const match = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?]|$)/.exec(url.pathname);
    return match ? valid(match[1]) : null;
  }
  return null;
}

export function formatTranscript(body) {
  if (typeof body !== 'string' || !body.trim()) return '';
  const trimmed = body.trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed);
      if (Array.isArray(data?.events)) {
        const text = data.events
          .map((event) => (Array.isArray(event?.segs) ? event.segs.map((seg) => seg?.utf8 ?? '').join('') : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (text) return text;
      }
    } catch {
      // Not JSON. Fall through to XML.
    }
  }
  const parts = [];
  const textPattern = /<text\b[^>]*>([\s\S]*?)<\/text>/gi;
  let match;
  while ((match = textPattern.exec(body)) !== null) {
    const piece = decodeEntities(match[1].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (piece) parts.push(piece);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/* ---------- Network reading ---------- */

function isIpLiteral(host) {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(':');
}

/** DNS over HTTPS lookup. Works on the web host, which has no Node DNS module. */
async function dohLookupAll(host) {
  const records = [];
  for (const type of ['A', 'AAAA']) {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
      { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok) continue;
    const data = await response.json().catch(() => null);
    for (const answer of data?.Answer ?? []) {
      if (answer && (answer.type === 1 || answer.type === 28) && typeof answer.data === 'string') {
        records.push({ address: answer.data });
      }
    }
  }
  return records;
}

let lookupHost = dohLookupAll;

/** Node uses its own DNS lookup. The web host keeps the DNS over HTTPS lookup. */
export function setHostLookup(fn) {
  lookupHost = typeof fn === 'function' ? fn : dohLookupAll;
}

async function assertSafeUrl(raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new ReadError(400, INVALID_LINK);
  if (parsed.username || parsed.password) throw new ReadError(400, BLOCKED_LINK);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw new ReadError(400, INVALID_LINK);
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new ReadError(400, BLOCKED_LINK);
  }
  const literal = isIpLiteral(host);
  if (literal) {
    if (isPrivateAddress(host)) throw new ReadError(400, BLOCKED_LINK);
    return parsed;
  }
  let records;
  try {
    records = await lookupHost(host);
  } catch {
    throw new ReadError(502, CANNOT_OPEN);
  }
  if (!records.length) throw new ReadError(502, CANNOT_OPEN);
  if (records.some((record) => isPrivateAddress(record.address))) throw new ReadError(400, BLOCKED_LINK);
  return parsed;
}

async function fetchFollowing(rawUrl, accept) {
  let current = await assertSafeUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.8',
      },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) throw new ReadError(502, CANNOT_OPEN);
      current = await assertSafeUrl(new URL(location, current).toString());
      continue;
    }
    return { response, finalUrl: current.toString() };
  }
  throw new ReadError(502, CANNOT_OPEN);
}

async function readLimited(response, maxBytes) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel().catch(() => {});
        break;
      }
      const piece = value.length > remaining ? value.subarray(0, remaining) : value;
      chunks.push(piece);
      total += piece.length;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock?.();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder('utf-8').decode(merged);
}

function capPage(page) {
  let text = page.text;
  let truncated = page.truncated;
  if (text.length > MAX_TEXT_CHARS) {
    text = text.slice(0, MAX_TEXT_CHARS).trim();
    truncated = true;
  }
  return { ...page, text, truncated };
}

function youtubeTitle(html) {
  let title = '';
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (match) title = decodeEntities(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  if (!title) {
    const meta = /<meta\b[^>]*name=["']title["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(html);
    if (meta) title = decodeEntities(meta[1]).trim();
  }
  return title.replace(/\s*-\s*YouTube\s*$/i, '').trim().slice(0, 300);
}

function youtubeDescription(html) {
  const match = /"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (!match) return '';
  try {
    return String(JSON.parse(`"${match[1]}"`)).trim();
  } catch {
    return '';
  }
}

function extractJsonArray(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

async function youtubeTranscript(html) {
  const marker = '"captionTracks":';
  const markerIndex = html.indexOf(marker);
  if (markerIndex === -1) return '';
  const start = html.indexOf('[', markerIndex + marker.length);
  if (start === -1) return '';
  const rawArray = extractJsonArray(html, start);
  if (!rawArray) return '';
  let tracks;
  try {
    tracks = JSON.parse(rawArray);
  } catch {
    return '';
  }
  if (!Array.isArray(tracks) || !tracks.length) return '';
  const track =
    tracks.find((item) => typeof item?.languageCode === 'string' && item.languageCode.toLowerCase().startsWith('en')) ??
    tracks[0];
  if (!track || typeof track.baseUrl !== 'string') return '';
  try {
    const timedUrl = new URL(track.baseUrl);
    if (!timedUrl.searchParams.has('fmt')) timedUrl.searchParams.set('fmt', 'json3');
    const response = await fetch(timedUrl, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!response.ok) return '';
    const body = await readLimited(response, MAX_BODY_BYTES);
    return formatTranscript(body);
  } catch {
    return '';
  }
}

async function readYouTube(rawUrl, videoId) {
  const { response } = await fetchFollowing(
    `https://www.youtube.com/watch?v=${videoId}`,
    'text/html,application/xhtml+xml,*/*;q=0.8',
  );
  if (!response.ok) throw new ReadError(502, CANNOT_OPEN);
  const html = await readLimited(response, MAX_BODY_BYTES);
  const title = youtubeTitle(html);
  const description = youtubeDescription(html).slice(0, 4000);
  const transcript = await youtubeTranscript(html);
  const hasTranscript = transcript.length > 0;
  const pieces = [];
  if (title) pieces.push(title);
  if (description) pieces.push(description);
  if (hasTranscript) pieces.push(`Transcript: ${transcript}`);
  const text = normalizeLines(pieces.join('\n\n'));
  if (!text) throw new ReadError(422, UNREADABLE_PAGE);
  return capPage({
    url: rawUrl,
    title: title || 'YouTube video',
    text,
    source: 'youtube',
    hasTranscript,
    videoId,
    truncated: false,
  });
}

async function readWeb(rawUrl) {
  const { response, finalUrl } = await fetchFollowing(rawUrl, 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5');
  if (!response.ok) throw new ReadError(502, CANNOT_OPEN);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType && !/text\/html|application\/xhtml\+xml|text\/plain/.test(contentType)) {
    throw new ReadError(422, UNREADABLE_PAGE);
  }
  const body = await readLimited(response, MAX_BODY_BYTES);
  const { title, text } = extractReadableText(body);
  if (text.length < 40) throw new ReadError(422, UNREADABLE_PAGE);
  return capPage({
    url: finalUrl,
    title: title || finalUrl,
    text,
    source: 'web',
    truncated: false,
  });
}

export async function readPage(urlString) {
  if (typeof urlString !== 'string') return { ok: false, status: 400, error: INVALID_LINK };
  const raw = urlString.trim();
  if (!raw || raw.length > MAX_URL_LENGTH) return { ok: false, status: 400, error: INVALID_LINK };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, status: 400, error: INVALID_LINK };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 400, error: INVALID_LINK };
  }

  const cached = cacheGet(raw);
  if (cached) return { ok: true, page: cached };

  try {
    const videoId = parseYouTubeId(raw);
    const page = videoId ? await readYouTube(raw, videoId) : await readWeb(raw);
    cacheSet(raw, page);
    return { ok: true, page };
  } catch (error) {
    if (error instanceof ReadError) return { ok: false, status: error.status, error: error.message };
    return { ok: false, status: 502, error: CANNOT_OPEN };
  }
}
