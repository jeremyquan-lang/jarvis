import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSystemPrompt,
  createRateLimiter,
  isWeatherQuestion,
  parsePlace,
  sanitizeOptions,
  weatherCodeText,
} from '../server/assistant.mjs';

test('sanitizeOptions applies defaults and rejects bad values', () => {
  assert.deepEqual(sanitizeOptions(undefined), { length: 'brief', tone: 'butler', language: 'en', memory: [] });
  const clean = sanitizeOptions({
    length: 'huge',
    tone: 'angry',
    language: 'not a language!',
    memory: ['  likes tea  ', '', 42, 'x'.repeat(300), null],
  });
  assert.equal(clean.length, 'brief');
  assert.equal(clean.tone, 'butler');
  assert.equal(clean.language, 'en');
  assert.equal(clean.memory.length, 2);
  assert.equal(clean.memory[0], 'likes tea');
  assert.equal(clean.memory[1], 'x'.repeat(200));
  assert.equal(sanitizeOptions({ memory: ['a'.repeat(300)] }).memory[0].length, 200);
  assert.equal(sanitizeOptions({ memory: Array.from({ length: 20 }, (_, i) => `fact ${i}`) }).memory.length, 15);
  assert.equal(sanitizeOptions({ length: 'detailed', tone: 'coach', language: 'es-ES' }).language, 'es-ES');
});

test('buildSystemPrompt keeps persona, date, and plain text rules', () => {
  const prompt = buildSystemPrompt({ timeZone: 'America/New_York' });
  assert.match(prompt, /Today's date is [A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, \d{4}\./);
  assert.match(prompt, /quietly witty/);
  assert.match(prompt, /one to three short sentences/);
  assert.match(prompt, /no markdown/);
  assert.doesNotMatch(prompt, /selected language/);
  assert.doesNotMatch(prompt, /Facts the user asked/);
});

test('buildSystemPrompt applies tone, length, language, memory and weather', () => {
  const detailed = buildSystemPrompt({ tone: 'direct', length: 'detailed' });
  assert.match(detailed, /do not use titles like sir/);
  assert.match(detailed, /longer, structured plain-text answers/);
  const coach = buildSystemPrompt({ tone: 'coach' });
  assert.match(coach, /warm, encouraging/);
  const extra = buildSystemPrompt({
    language: 'fr',
    memory: ['likes tea', 'lives in Paris'],
    weather: 'London: 7°C, partly cloudy',
  });
  assert.match(extra, /selected language \(fr\)/);
  assert.match(extra, /Facts the user asked you to remember: likes tea; lives in Paris\./);
  assert.match(extra, /Live weather data: London: 7°C, partly cloudy\. Use it to answer weather questions\./);
});

test('buildSystemPrompt reports browser link status honestly', () => {
  const linked = buildSystemPrompt({ browserLinked: true });
  assert.match(linked, /Browser link status: ACTIVE\./);
  assert.match(linked, /do not say you have no way to use the browser/);
  assert.match(linked, /click X/);

  const off = buildSystemPrompt({ browserLinked: false });
  assert.match(off, /Browser link status: NOT ACTIVE\./);
  assert.match(off, /Link browser/);
  assert.match(off, /Never claim the browser is linked/);
  assert.match(buildSystemPrompt({}), /Browser link status: NOT ACTIVE\./);
  assert.match(buildSystemPrompt({ browserLinked: 'yes' }), /Browser link status: NOT ACTIVE\./);
});

test('buildSystemPrompt switches to tool mode and includes lessons and tool results', () => {
  const tools = buildSystemPrompt({ browserLinked: true, browserTools: true });
  assert.match(tools, /interpret what they mean and act with tools/);
  assert.match(tools, /Reply with exactly one JSON object/);
  assert.match(tools, /\{"tool":"click","text":"Sign in"\}/);
  assert.match(tools, /\{"tool":"read_tab"\}/);
  assert.match(tools, /Never ask the user to say or type fixed commands/);
  assert.match(tools, /Never repeat an action that already succeeded/);
  assert.match(tools, /"tool":"click_video"/);
  assert.match(tools, /do NOT use the search box and do NOT search/);
  assert.match(tools, /then \{"tool":"click_video"\} with no text/);
  assert.doesNotMatch(tools, /reached the browser step limit/);
  assert.match(
    buildSystemPrompt({ browserLinked: true, browserTools: true, browserToolsFinal: true }),
    /reached the browser step limit/,
  );
  assert.doesNotMatch(tools, /Tell them the exact command/);
  assert.doesNotMatch(tools, /Browser tool results so far/);
  // Tool instructions need the link; without it the prompt stays honest.
  assert.match(buildSystemPrompt({ browserLinked: false, browserTools: true }), /Browser link status: NOT ACTIVE\./);
  assert.doesNotMatch(buildSystemPrompt({ browserLinked: false, browserTools: true }), /Reply with exactly one JSON object/);

  const withContext = buildSystemPrompt({
    browserLinked: true,
    browserTools: true,
    lessons: ['  "open music" -> click "Play" failed: no match  ', '', 'x'.repeat(300)],
    toolResults: [{ tool: 'read the tab', ok: true, result: 'Title: News.' }, { tool: 'bad', ok: 'yes', result: '' }],
  });
  assert.match(withContext, /Lessons from earlier mistakes: .*open music/);
  assert.match(withContext, /Step 1: read the tab -> ok: Title: News\./);
  assert.match(withContext, /do not invent others/);
  // Normal mode still shows lessons when they exist.
  assert.match(buildSystemPrompt({ lessons: ['User corrected me: open YouTube'] }), /Lessons from earlier mistakes/);
  // An old extension copy gets clear update steps and no click_video calls.
  const oldExt = buildSystemPrompt({ browserLinked: true, browserTools: true, extensionOutdated: true });
  assert.match(oldExt, /loaded browser extension is an old copy/);
  assert.match(oldExt, /Do NOT call click_video/);
  assert.match(oldExt, /chrome:\/\/extensions/);
  assert.doesNotMatch(tools, /old copy/);
});

test('weather helpers map codes and read places', () => {
  assert.equal(weatherCodeText(0), 'clear sky');
  assert.equal(weatherCodeText(2), 'partly cloudy');
  assert.equal(weatherCodeText(45), 'fog');
  assert.equal(weatherCodeText(53), 'drizzle');
  assert.equal(weatherCodeText(63), 'rain');
  assert.equal(weatherCodeText(75), 'snow');
  assert.equal(weatherCodeText(81), 'rain showers');
  assert.equal(weatherCodeText(86), 'snow showers');
  assert.equal(weatherCodeText(96), 'thunderstorm');
  assert.equal(weatherCodeText(999), 'unsettled');
  assert.equal(weatherCodeText(undefined), 'unsettled');

  assert.equal(isWeatherQuestion('What is the weather in London?'), true);
  assert.equal(isWeatherQuestion('Tell me a joke'), false);
  assert.equal(parsePlace('What is the weather in London today?'), 'London');
  assert.equal(parsePlace('forecast for New York, please'), 'New York');
  assert.equal(parsePlace('temperature at Paris right now'), 'Paris');
  assert.equal(parsePlace('What is the weather like?'), null);
  assert.equal(parsePlace('weather in the morning'), null);
});

test('rate limiter allows up to the limit per window', () => {
  const allow = createRateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(allow('a', 0), true);
  assert.equal(allow('a', 100), true);
  assert.equal(allow('a', 200), false);
  assert.equal(allow('b', 200), true);
  assert.equal(allow('a', 1100), true);
});

test('tool mode prompt gives the clock and tab rules to the AI', () => {
  const prompt = buildSystemPrompt({ browserLinked: true, browserTools: true, timeZone: 'UTC' });
  assert.match(prompt, /The current local time is \d{1,2}:\d{2} [AP]M\./);
  assert.match(prompt, /Use these when the user asks about the time, date, or day/);
  assert.match(prompt, /Never call switch_tab, next_tab, or prev_tab unless the user asks to change tabs/);
  assert.match(prompt, /the open tool opens a new tab and makes it the active tab/i);
});
