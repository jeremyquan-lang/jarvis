import path from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import {
  buildFallbackReply,
  buildSystemPrompt,
  createRateLimiter,
  isWeatherQuestion,
  parsePlace,
  sanitizeOptions,
  weatherCodeText,
} from './assistant.mjs';
import { readPage } from './reader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({
  path: [path.join(root, '.env.local'), path.join(root, '.env')],
  quiet: true,
});

const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3001);
const MODEL = process.env.BASETEN_MODEL || process.env.BASETEN_MODEL_ID || 'zai-org/GLM-5.3';
const API_URL = process.env.BASETEN_API_URL || 'https://inference.baseten.co/v1/chat/completions';
// BASTENAPIKEYS is a known typo for the secret name, so accept it too.
const API_KEY = (process.env.BASETEN_API_KEY || process.env.BASTENAPIKEYS || '').trim();
const OLLAMA_URL = (process.env.OLLAMA_URL || '').trim();
const OLLAMA_MODEL = (process.env.OLLAMA_MODEL || 'llama3.2').trim();
const PASSWORD = (process.env.APP_PASSWORD || '').trim();

const PROVIDERS = [];
if (API_KEY) PROVIDERS.push({ kind: 'baseten', name: 'Baseten', url: API_URL, key: API_KEY, model: MODEL });
if (OLLAMA_URL) {
  PROVIDERS.push({
    kind: 'ollama',
    name: 'Ollama',
    url: `${OLLAMA_URL.replace(/\/+$/, '')}/v1/chat/completions`,
    key: '',
    model: OLLAMA_MODEL,
  });
}

const WEATHER_TIMEOUT = 6000;

const app = express();
const httpServer = createHttpServer(app);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
  next();
});
app.use(express.json({ limit: '256kb' }));

const chatLimiter = createRateLimiter({ limit: 30, windowMs: 5 * 60_000 });
const weatherLimiter = createRateLimiter({ limit: 60, windowMs: 60_000 });
const readLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

function requirePassword(req, res, next) {
  if (!PASSWORD || req.get('x-jarvis-password') === PASSWORD) {
    next();
    return;
  }
  res.status(401).json({ error: 'Access password required.' });
}

function rateLimited(limiter) {
  return (req, res, next) => {
    if (limiter(req.ip ?? 'unknown')) {
      next();
      return;
    }
    res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
  };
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

async function getWeather(city) {
  const result = await lookupWeather(city);
  return result.summary ?? null;
}

async function weatherForQuestion(text) {
  if (!isWeatherQuestion(text)) return '';
  const place = parsePlace(text);
  if (!place) return '';
  return (await getWeather(place)) ?? '';
}

function providerBody(provider, messages, systemPrompt) {
  const chat = [{ role: 'system', content: systemPrompt }, ...messages];
  if (provider.kind === 'ollama') {
    return {
      model: provider.model,
      messages: chat,
      stream: true,
      options: { num_predict: 700, temperature: 0.65 },
    };
  }
  return {
    model: provider.model,
    messages: chat,
    stream: true,
    max_tokens: 700,
    temperature: 0.65,
  };
}

async function requestProvider(provider, body, signal, send, state) {
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (provider.key) headers.Authorization = `Bearer ${provider.key}`;

  const upstream = await fetch(provider.url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!upstream.ok) {
    const raw = await upstream.text().catch(() => '');
    console.error(`[jarvis] ${provider.name} returned ${upstream.status}: ${raw.slice(0, 300)}`);
    return { ok: false, committed: false, status: upstream.status };
  }

  state.committed = true;
  send({ type: 'meta', mode: 'ai', model: provider.model });

  const contentType = upstream.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    const payload = await upstream.json();
    const content = extractText(payload?.choices?.[0]?.message?.content);
    if (content) send({ type: 'delta', value: content });
    return { ok: true };
  }

  if (!upstream.body) return { ok: false, committed: true, message: 'My AI core returned an error. Please try again.' };

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  while (!finished) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data:')) continue;

      const payload = line.slice(5).trim();
      if (!payload) continue;
      if (payload === '[DONE]') {
        finished = true;
        break;
      }

      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }

      if (json?.error) {
        console.error(`[jarvis] ${provider.name} stream error:`, String(json.error?.message ?? json.error).slice(0, 300));
        return { ok: false, committed: true, message: 'My AI core returned an error. Please try again.' };
      }

      const delta = extractText(json?.choices?.[0]?.delta?.content);
      if (delta) send({ type: 'delta', value: delta });
    }
  }

  return { ok: true };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.get('/api/status', (_req, res) => {
  res.json({
    ai: PROVIDERS.length > 0,
    model: PROVIDERS[0]?.model ?? '',
    locked: Boolean(PASSWORD),
  });
});

app.post('/api/chat', requirePassword, rateLimited(chatLimiter), async (req, res) => {
  const messages = sanitizeMessages(req.body?.messages);
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    res.status(400).json({ error: 'A user message is required.' });
    return;
  }
  const options = sanitizeOptions(req.body);
  const weather = PROVIDERS.length ? await weatherForQuestion(messages[messages.length - 1].content) : '';

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (event) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  let clientClosed = false;
  let controller;
  res.on('close', () => {
    clientClosed = true;
    controller?.abort();
  });

  if (!PROVIDERS.length) {
    send({ type: 'meta', mode: 'local' });
    const reply = buildFallbackReply(messages, req.body?.timeZone);
    const tokens = reply.match(/\S+\s*/g) ?? [reply];
    for (const token of tokens) {
      if (clientClosed || res.writableEnded) return;
      send({ type: 'delta', value: token });
      await sleep(16);
    }
    if (!clientClosed) {
      send({ type: 'done' });
      res.end();
    }
    return;
  }

  const systemPrompt = buildSystemPrompt({
    ...options,
    timeZone: req.body?.timeZone,
    weather,
    page: req.body?.page,
    instructions: req.body?.instructions,
    browserLinked: req.body?.browserLinked === true,
    browserTools: req.body?.browserTools === true,
    browserToolsFinal: req.body?.browserToolsFinal === true,
    extensionOutdated: req.body?.extensionOutdated === true,
    lessons: req.body?.lessons,
    toolResults: req.body?.toolResults,
  });
  let lastFailure = null;

  for (const provider of PROVIDERS) {
    if (clientClosed || res.writableEnded) return;

    controller = new AbortController();
    const state = { committed: false };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 60_000);

    try {
      const body = providerBody(provider, messages, systemPrompt);
      const result = await requestProvider(provider, body, controller.signal, send, state);
      clearTimeout(timer);
      if (result.ok) {
        if (!clientClosed) {
          send({ type: 'done' });
          res.end();
        }
        return;
      }
      lastFailure = result;
      if (result.committed) {
        if (!clientClosed) {
          send({ type: 'error', message: result.message || 'My AI core returned an error. Please try again.' });
          res.end();
        }
        return;
      }
    } catch (error) {
      clearTimeout(timer);
      if (clientClosed) return;
      console.error(`[jarvis] ${provider.name} request failed:`, error?.message ?? error);
      if (state.committed) {
        send({
          type: 'error',
          message: timedOut
            ? 'My AI core took too long to respond. Please try again.'
            : 'I could not reach my AI core. Please try again.',
        });
        res.end();
        return;
      }
      lastFailure = { committed: false, message: timedOut ? 'My AI core took too long to respond. Please try again.' : null };
    }
  }

  if (clientClosed || res.writableEnded) return;
  let message = 'I could not reach my AI core. Please try again.';
  if (lastFailure?.status !== undefined) message = friendlyUpstreamError(lastFailure.status);
  else if (lastFailure?.message) message = lastFailure.message;
  send({ type: 'error', message });
  res.end();
});

app.get('/api/weather', requirePassword, rateLimited(weatherLimiter), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q || q.length > 80) {
    res.status(400).json({ error: 'A place is required.' });
    return;
  }
  const result = await lookupWeather(q);
  if (result.summary) {
    res.json({ summary: result.summary });
    return;
  }
  if (result.error === 'not_found') res.status(404).json({ error: 'I could not find that place.' });
  else res.status(502).json({ error: 'Weather data is unavailable right now.' });
});

app.get(
  '/api/read',
  requirePassword,
  rateLimited(readLimiter),
  async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!url || url.length > 2000) {
      res.status(400).json({ error: 'A link is required.' });
      return;
    }
    const result = await readPage(url);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.page);
  },
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

if (isProd) {
  const distDir = path.join(root, 'dist');
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    if (/\.[a-z0-9]+$/i.test(req.path)) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    root,
    appType: 'spa',
    server: {
      middlewareMode: true,
      hmr: { server: httpServer },
    },
  });
  app.use(vite.middlewares);
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log('\n  J.A.R.V.I.S. online');
  console.log(`  URL:   http://localhost:${PORT}`);
  console.log(`  Mode:  ${PROVIDERS.length ? `AI (${PROVIDERS[0].model})` : 'local (no BASETEN_API_KEY)'}\n`);
});
