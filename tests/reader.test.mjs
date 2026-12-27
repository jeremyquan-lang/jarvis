import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReadableText,
  formatTranscript,
  isPrivateAddress,
  parseYouTubeId,
  readPage,
} from '../server/reader.mjs';
import { buildSystemPrompt, sanitizeInstructions, sanitizeOptions, sanitizePage } from '../server/assistant.mjs';

test('parseYouTubeId handles common YouTube links', () => {
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=short'), null);
  assert.equal(parseYouTubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseYouTubeId('not a url'), null);
});

test('extractReadableText strips noise, decodes entities, and keeps text lines', () => {
  const html = `<!doctype html><html><head>
    <title>  My &amp; Test Page  </title>
    <style>.x { color: red; }</style>
    <script>var secret = "hide me";</script>
  </head><body>
    <nav>Home | About</nav>
    <header>Site header</header>
    <main><h1>Hello World</h1><p>First&nbsp;paragraph &lt;ok&gt; &#39;quoted&#39;.</p>
    <div>Second line &#x2014; done.</div><script>alert(1)</script>
    <aside>Sidebar text</aside></main>
    <footer>Footer text</footer>
  </body></html>`;
  const { title, text } = extractReadableText(html);
  assert.equal(title, 'My & Test Page');
  assert.match(text, /^Hello World$/m);
  assert.match(text, /First paragraph <ok> 'quoted'\./);
  assert.match(text, /Second line — done\./);
  assert.doesNotMatch(text, /secret|hide me|alert|color: red/);
  assert.doesNotMatch(text, /Home \| About|Site header|Sidebar text|Footer text/);
  const lines = text.split('\n');
  assert.ok(lines.length >= 3);
  assert.ok(lines.every((line) => line === line.trim()));
});

test('extractReadableText falls back to og:title', () => {
  const { title } = extractReadableText(
    '<html><head><meta content="OG Title Here" property="og:title"></head><body><p>Body text</p></body></html>',
  );
  assert.equal(title, 'OG Title Here');
});

test('isPrivateAddress blocks private ranges and allows public addresses', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '169.254.1.2',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
  ]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.0.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isPrivateAddress(ip), false, `${ip} should be public`);
  }
});

test('formatTranscript reads json3 and XML captions', () => {
  const json = JSON.stringify({
    events: [
      { segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] },
      { segs: [{ utf8: '\nsecond line' }] },
    ],
  });
  assert.equal(formatTranscript(json), 'Hello world second line');
  const xml = '<transcript><text start="0">Hi &amp; welcome</text><text start="1">to the <b>show</b></text></transcript>';
  assert.equal(formatTranscript(xml), 'Hi & welcome to the show');
  assert.equal(formatTranscript(''), '');
  assert.equal(formatTranscript('{"foo":1}'), '');
});

test('page and instruction options are sanitized and added to the prompt', () => {
  assert.equal(sanitizeInstructions('  always be brief  '), 'always be brief');
  assert.equal(sanitizeInstructions(42), '');
  assert.equal(sanitizeInstructions('x'.repeat(700)).length, 600);
  assert.equal(sanitizePage(null), null);
  assert.equal(sanitizePage({ text: '   ', url: 'https://a.test' }), null);
  const page = sanitizePage({ url: 'https://example.com/a', title: 'Example', text: '  Page words here.  ', extra: 'drop' });
  assert.deepEqual(page, { url: 'https://example.com/a', title: 'Example', text: 'Page words here.' });
  assert.equal(sanitizePage({ url: 'https://example.com', title: 'T', text: 'y'.repeat(13000) }).text.length, 12000);
  assert.equal(sanitizePage({ url: 'u'.repeat(3000), title: 't'.repeat(500), text: 'ok' }).url.length, 2000);
  assert.equal(sanitizePage({ url: 'https://x.test', title: 't'.repeat(500), text: 'ok' }).title.length, 300);

  // Existing sanitizeOptions shape stays unchanged.
  assert.deepEqual(sanitizeOptions({}), { length: 'brief', tone: 'butler', language: 'en', memory: [] });

  const prompt = buildSystemPrompt({
    instructions: 'Call me captain.',
    page,
  });
  assert.match(prompt, /Standing instructions from the user: Call me captain\./);
  assert.match(prompt, /The user asked about this web page\. Title: Example\. URL: https:\/\/example\.com\/a\./);
  assert.match(prompt, /Content: Page words here\. Use this content/);
  const untitled = buildSystemPrompt({ page: { text: 'Some text' } });
  assert.match(untitled, /Title: Untitled\. URL: unknown\./);
  assert.doesNotMatch(buildSystemPrompt({}), /Standing instructions|web page/);
});

test('readPage rejects invalid, private, and local links without network', async () => {
  const invalid = await readPage('not a link');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.error, 'That link is not valid.');

  for (const url of [
    'ftp://example.com/file',
    'http://localhost:3001/api/status',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://printer.local/',
    'http://user:pass@example.com/',
    'http://169.254.169.254/latest/meta-data/',
  ]) {
    const result = await readPage(url);
    assert.equal(result.ok, false, `${url} should fail`);
    assert.ok([400, 502].includes(result.status), `${url} status ${result.status}`);
    assert.match(result.error, /That link is not valid|I cannot read local or private addresses|I could not open that page right now/);
  }
  const local = await readPage('http://127.0.0.1/');
  assert.equal(local.error, 'I cannot read local or private addresses.');
});
