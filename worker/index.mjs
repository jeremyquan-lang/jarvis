/*
 * Jarvis web host entry (Cloudflare Worker).
 * Serves the built site from env.ASSETS and the /api routes with the same rules as server/index.mjs.
 * Secrets come from env: BASETEN_API_KEY (or BASTENAPIKEYS), BASETEN_MODEL, BASETEN_API_URL, APP_PASSWORD.
 */
import {
  buildFallbackReply,
  buildSystemPrompt,
  createRateLimiter,
  isWeatherQuestion,
  parsePlace,
  sanitizeOptions,
  weatherCodeText,
} from '../server/assistant.mjs';
import { readPage } from '../server/reader-core.mjs';

const WEATHER_TIMEOUT = 6000;
const REQUEST_TIMEOUT = 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chatLimiter = createRateLimiter({ limit: 30, windowMs: 5 * 60_000 });
const weatherLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
const readLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

function readConfig(env) {
  return {
    key: String(env.BASETEN_API_KEY || env.BASTENAPIKEYS || '').trim(),
    model: String(env.BASETEN_MODEL || env.BASETEN_MODEL_ID || 'zai-org/GLM-5.3').trim(),
    apiUrl: String(env.BASETEN_API_URL || 'https://inference.baseten.co/v1/chat/completions').trim(),
    password: String(env.APP_PASSWORD || '').trim(),
  };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) return [];
  const clean = [];
  for (const item of input) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue;
    if (typeof item.content !== 'string') continue;
    const content = item.content.trim();
    if (!content) continue;
    clean.push({ role: item.role, content: content.slice(0, 4000) });
  }
  return clean.slice(-20);
}

function friendlyUpstreamError(status) {
  if (status === 401 || status === 403) return 'My AI core rejected the API key. Check BASETEN_API_KEY.';
  if (status === 404) return 'The AI model was not found. Check BASETEN_MODEL.';
  if (status === 429) return 'My AI core is receiving too many requests. Please try again shortly.';
  if (status >= 500) return 'My AI core is temporarily unavailable. Please try again shortly.';
  return 'I could not complete that request. Please try again.';
}

function extractText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

async function lookupWeather(city) {
  const place = typeof city === 'string' ? city.trim().slice(0, 80) : '';
  if (!place) return { error: 'not_found' };
  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1`;
    const geoResponse = await fetch(geoUrl, { signal: AbortSignal.timeout(WEATHER_TIMEOUT) });
    if (!geoResponse.ok) return { error: 'unavailable' };
    const geo = await geoResponse.json();
    const spot = geo?.results?.[0];
    if (!spot) return { error: 'not_found' };

    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${spot.latitude}&longitude=${spot.longitude}` +
      '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m';
    const forecastResponse = await fetch(forecastUrl, { signal: AbortSignal.timeout(WEATHER_TIMEOUT) });
    if (!forecastResponse.ok) return { error: 'unavailable' };
    const data = await forecastResponse.json();
    const current = data?.current;
    if (!current) return { error: 'unavailable' };

    const temp = Math.round(current.temperature_2m);
    const feels = Math.round(current.apparent_temperature);
    const wind = Math.round(current.wind_speed_10m);
    if (![temp, feels, wind].every(Number.isFinite)) return { error: 'unavailable' };

    const name = [spot.name, spot.country_code].filter(Boolean).join(', ');
    const summary = `${name}: ${temp}°C, ${weatherCodeText(current.weather_code)}, feels like ${feels}°C, wind ${wind} km/h`;
    return { summary };
  } catch {
    return { error: 'unavailable' };
  }
}

async function weatherForQuestion(text) {
  if (!isWeatherQuestion(text)) return '';
  const place = parsePlace(text);
  if (!place) return '';
  const result = await lookupWeather(place);
  return result.summary ?? '';
}

async function handleChat(request, env) {
  const cfg = readConfig(env);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'A user message is required.' }, 400);
  }
  const messages = sanitizeMessages(body?.messages);
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return json({ error: 'A user message is required.' }, 400);
  }
  const options = sanitizeOptions(body);
  const weather = cfg.key ? await weatherForQuestion(messages[messages.length - 1].content) : '';

  const encoder = new TextEncoder();
  const signal = request.signal;
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (event) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const onAbort = () => {
        closed = true;
      };
      signal.addEventListener('abort', onAbort);
      try {
        if (!cfg.key) {
          send({ type: 'meta', mode: 'local' });
          const reply = buildFallbackReply(messages, body?.timeZone);
          const tokens = reply.match(/\S+\s*/g) ?? [reply];
          for (const token of tokens) {
            if (closed || signal.aborted) return;
            send({ type: 'delta', value: token });
            await sleep(16);
          }
          send({ type: 'done' });
          return;
        }

        const systemPrompt = buildSystemPrompt({
          ...options,
          timeZone: body?.timeZone,
          weather,
          page: body?.page,
          instructions: body?.instructions,
          browserLinked: body?.browserLinked === true,
          browserTools: body?.browserTools === true,
          browserToolsFinal: body?.browserToolsFinal === true,
          extensionOutdated: body?.extensionOutdated === true,
          lessons: body?.lessons,
          toolResults: body?.toolResults,
        });
        const payload = {
          model: cfg.model,
          messages: [{ role: 'system', content: systemPrompt }, ...messages],
          stream: true,
          max_tokens: 700,
          temperature: 0.65,
        };

        const abort = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          abort.abort();
        }, REQUEST_TIMEOUT);
        const onRequestAbort = () => abort.abort();
        signal.addEventListener('abort', onRequestAbort);

        try {
          const upstream = await fetch(cfg.apiUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
              Authorization: `Bearer ${cfg.key}`,
            },
            body: JSON.stringify(payload),
            signal: abort.signal,
          });
          if (!upstream.ok) {
            const raw = await upstream.text().catch(() => '');
            console.error(`[jarvis] Baseten returned ${upstream.status}: ${raw.slice(0, 300)}`);
            send({ type: 'error', message: friendlyUpstreamError(upstream.status) });
            return;
          }

          send({ type: 'meta', mode: 'ai', model: cfg.model });

          const contentType = upstream.headers.get('content-type') ?? '';
          if (!contentType.includes('text/event-stream')) {
            const data = await upstream.json();
            const content = extractText(data?.choices?.[0]?.message?.content);
            if (content) send({ type: 'delta', value: content });
            send({ type: 'done' });
            return;
          }
          if (!upstream.body) {
            send({ type: 'error', message: 'My AI core returned an error. Please try again.' });
            return;
          }

          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let finished = false;
          let failed = false;
          while (!finished && !closed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let newline;
            while ((newline = buffer.indexOf('\n')) !== -1) {
              const line = buffer.slice(0, newline).trim();
              buffer = buffer.slice(newline + 1);
              if (!line.startsWith('data:')) continue;
              const part = line.slice(5).trim();
              if (!part) continue;
              if (part === '[DONE]') {
                finished = true;
                break;
              }
              let event;
              try {
                event = JSON.parse(part);
              } catch {
                continue;
              }
              if (event?.error) {
                console.error(`[jarvis] Baseten stream error: ${String(event.error?.message ?? event.error).slice(0, 300)}`);
                send({ type: 'error', message: 'My AI core returned an error. Please try again.' });
                failed = true;
                finished = true;
                break;
              }
              const delta = extractText(event?.choices?.[0]?.delta?.content);
              if (delta) send({ type: 'delta', value: delta });
            }
          }
          if (!failed) send({ type: 'done' });
        } catch (error) {
          if (closed || signal.aborted) return;
          console.error('[jarvis] request failed:', error?.message ?? error);
          send({
            type: 'error',
            message: timedOut
              ? 'My AI core took too long to respond. Please try again.'
              : 'I could not reach my AI core. Please try again.',
          });
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', onRequestAbort);
        }
      } catch (error) {
        console.error('[jarvis] chat handler failed:', error?.message ?? error);
        if (!closed) send({ type: 'error', message: 'I could not reach my AI core. Please try again.' });
      } finally {
        signal.removeEventListener('abort', onAbort);
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // The stream is already closed.
          }
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const cfg = readConfig(env);

  if (url.pathname === '/api/status' && request.method === 'GET') {
    return json({ ai: Boolean(cfg.key), model: cfg.key ? cfg.model : '', locked: Boolean(cfg.password) });
  }
  if (!url.pathname.startsWith('/api/') || !['/api/chat', '/api/weather', '/api/read'].includes(url.pathname)) {
    return json({ error: 'Not found.' }, 404);
  }
  if (cfg.password && request.headers.get('x-jarvis-password') !== cfg.password) {
    return json({ error: 'Access password required.' }, 401);
  }
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const tooMany = () => json({ error: 'Too many requests. Please wait a moment and try again.' }, 429);

  if (url.pathname === '/api/chat') {
    if (request.method !== 'POST') return json({ error: 'Not found.' }, 404);
    if (!chatLimiter(ip)) return tooMany();
    return handleChat(request, env);
  }

  if (url.pathname === '/api/weather') {
    if (request.method !== 'GET') return json({ error: 'Not found.' }, 404);
    if (!weatherLimiter(ip)) return tooMany();
    const q = typeof url.searchParams.get('q') === 'string' ? url.searchParams.get('q').trim() : '';
    if (!q || q.length > 80) return json({ error: 'A place is required.' }, 400);
    const result = await lookupWeather(q);
    if (result.summary) return json({ summary: result.summary });
    if (result.error === 'not_found') return json({ error: 'I could not find that place.' }, 404);
    return json({ error: 'Weather data is unavailable right now.' }, 502);
  }

  // /api/read
  if (request.method !== 'GET') return json({ error: 'Not found.' }, 404);
  if (!readLimiter(ip)) return tooMany();
  const link = typeof url.searchParams.get('url') === 'string' ? url.searchParams.get('url').trim() : '';
  if (!link || link.length > 2000) return json({ error: 'A link is required.' }, 400);
  const result = await readPage(link);
  if (!result.ok) return json({ error: result.error }, result.status);
  return json(result.page);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const response = await handleApi(request, env);
      const headers = new Headers(response.headers);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set('Permissions-Policy', 'microphone=(self), camera=()');
      return new Response(response.body, { status: response.status, headers });
    }
    if (!env.ASSETS) return new Response('Not found', { status: 404 });
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    // Single-page app: send page routes back to index.html.
    if (request.method === 'GET' && !/\.[a-z0-9]+$/i.test(url.pathname)) {
      const fallback = await env.ASSETS.fetch(new Request(new URL('/', url), request));
      if (fallback.status !== 404) return fallback;
    }
    return asset;
  },
};
