import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanForSpeech, takeSpeechChunks } from '../src/lib/speech.ts';
import {
  extractWeatherPlace,
  formatClockReply,
  isClosePageCommand,
  isSelfReviewCommand,
  parseClockQuestion,
  parseFeedback,
  parseForget,
  parseMediaCommand,
  parseRemember,
  parseReminder,
} from '../src/lib/commands.ts';
import { findUrl, parseAppCommand } from '../src/lib/apps.ts';
import {
  EXTENSION_MIN_VERSION,
  browserStatusReply,
  describeBrowserResult,
  isBrowserStatusQuery,
  isExtensionOutdated,
  parseBrowserAction,
} from '../src/lib/browserActions.ts';
import { parseWakeSpeech, stripCommandEnding } from '../src/lib/wake.ts';
import {
  describeToolStep,
  formatToolResult,
  parseAgentPlan,
  parseCorrection,
  readChatStream,
  toolCallToAction,
} from '../src/lib/agent.ts';

test('AI agent parses tool calls and answers, and allows only safe browser actions', () => {
  assert.deepEqual(parseAgentPlan('{"tool":"click","text":"Sign in"}'), {
    kind: 'tool',
    tool: 'click',
    args: { tool: 'click', text: 'Sign in' },
  });
  assert.deepEqual(parseAgentPlan('```json\n{"tool":"answer","text":"Done, sir."}\n```'), {
    kind: 'answer',
    text: 'Done, sir.',
  });
  assert.deepEqual(parseAgentPlan('Here is a note: {"tool":"read_tab"} extra'), {
    kind: 'tool',
    tool: 'read_tab',
    args: { tool: 'read_tab' },
  });
  assert.deepEqual(parseAgentPlan('Just a normal reply.'), { kind: 'answer', text: 'Just a normal reply.' });
  assert.deepEqual(parseAgentPlan('{broken json'), { kind: 'answer', text: '{broken json' });
  assert.deepEqual(parseAgentPlan('{"tool":"answer","text":""}'), {
    kind: 'answer',
    text: '{"tool":"answer","text":""}',
  });

  assert.deepEqual(toolCallToAction('click', { text: 'Sign in' }), { action: 'click', text: 'Sign in' });
  assert.deepEqual(toolCallToAction('click', { text: '  ' }), null);
  assert.deepEqual(toolCallToAction('type', { text: 'hello', field: 'search box', submit: true }), {
    action: 'type',
    text: 'hello',
    field: 'search box',
    submit: true,
  });
  assert.deepEqual(toolCallToAction('read_tab', {}), { action: 'readTab' });
  assert.deepEqual(toolCallToAction('scroll', { direction: 'sideways' }), { action: 'scroll', direction: 'down' });
  assert.deepEqual(toolCallToAction('media', { media: 'pause' }), { action: 'media', media: 'pause' });
  assert.equal(toolCallToAction('media', { media: 'record' }), null);
  assert.deepEqual(toolCallToAction('click_video', {}), { action: 'clickVideo' });
  assert.deepEqual(toolCallToAction('click_video', { text: 'Relaxing piano' }), { action: 'clickVideo', text: 'Relaxing piano' });
  assert.deepEqual(toolCallToAction('play_video', { title: '  Jazz  ' }), { action: 'clickVideo', text: 'Jazz' });
  assert.deepEqual(toolCallToAction('open', { url: 'https://www.youtube.com' }), {
    action: 'openTab',
    url: 'https://www.youtube.com/',
  });
  assert.equal(toolCallToAction('open', { url: 'javascript:alert(1)' }), null);
  assert.equal(toolCallToAction('open', { url: 'not a link' }), null);
  assert.deepEqual(toolCallToAction('switch_tab', { index: 2 }), { action: 'switchTab', index: 2 });
  assert.equal(toolCallToAction('switch_tab', { index: 0 }), null);
  assert.equal(toolCallToAction('close_tab', {}), null);
  assert.equal(toolCallToAction('delete_everything', {}), null);
  assert.equal(toolCallToAction('next_tab', {}).action, 'nextTab');
  assert.equal(toolCallToAction('prev_tab', {}).action, 'prevTab');
  assert.equal(toolCallToAction('reload', {}).action, 'reload');
  assert.equal(toolCallToAction('list_tabs', {}).action, 'listTabs');
});

test('AI agent step labels, result summaries, and correction lessons', () => {
  assert.equal(describeToolStep({ action: 'click', text: 'Sign in' }), 'click "Sign in"');
  assert.equal(describeToolStep({ action: 'media', media: 'pause' }), 'pause the video');
  assert.equal(describeToolStep({ action: 'openTab', url: 'https://youtube.com/' }), 'open https://youtube.com/');
  assert.equal(describeToolStep({ action: 'clickVideo' }), 'play a video');
  assert.equal(describeToolStep({ action: 'clickVideo', text: 'Jazz' }), 'play video "Jazz"');
  assert.equal(
    formatToolResult({ action: 'clickVideo' }, { ok: true, clicked: 'First Video', playing: true, url: 'https://www.youtube.com/watch?v=1' }),
    'Playing "First Video". URL: https://www.youtube.com/watch?v=1.',
  );
  assert.match(
    formatToolResult({ action: 'clickVideo' }, { ok: true, clicked: 'First Video', playing: false }),
    /did not start automatically/,
  );

  const read = formatToolResult({ action: 'readTab' }, {
    ok: true,
    title: 'News',
    url: 'https://news.example',
    text: '  Top   story  ',
  });
  assert.equal(read, 'Title: News. URL: https://news.example. Text: Top story');
  assert.equal(formatToolResult({ action: 'click', text: 'Go' }, { ok: false, error: 'No match.' }), 'Failed: No match.');
  assert.equal(formatToolResult({ action: 'click', text: 'Go' }, { ok: true, clicked: 'Go' }), 'Clicked "Go".');
  assert.match(
    formatToolResult({ action: 'listTabs' }, { ok: true, tabs: [{ index: 1, title: 'News', url: 'https://news.example', active: true }] }),
    /1\. News \(https:\/\/news\.example\) \[active\]/,
  );

  assert.equal(parseCorrection('No, I meant pause the video'), 'pause the video');
  assert.equal(parseCorrection('that\'s wrong, I said click Settings'), 'I said click Settings');
  assert.equal(parseCorrection('No thanks'), null);
  assert.equal(parseCorrection('What is the time?'), null);
  assert.equal(parseCorrection('Not what I meant: open YouTube'), 'open YouTube');
});

test('AI agent reads chat streams and stops when cancelled', async () => {
  const makeResponse = (events) =>
    new Response(
      new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          for (const event of events) controller.enqueue(encoder.encode(`data: ${event}\n\n`));
          controller.close();
        },
      }),
      { status: 200 },
    );
  const ok = await readChatStream(
    makeResponse([JSON.stringify({ type: 'meta', mode: 'ai', model: 'm' }), JSON.stringify({ type: 'delta', value: '{"tool":"answer",' }), JSON.stringify({ type: 'delta', value: '"text":"Hi"}' }), JSON.stringify({ type: 'done' })]),
    () => true,
  );
  assert.equal(ok.text, '{"tool":"answer","text":"Hi"}');
  assert.equal(ok.mode, 'ai');
  assert.equal(ok.model, 'm');
  assert.equal(ok.cancelled, false);

  const cancelled = await readChatStream(
    makeResponse([JSON.stringify({ type: 'delta', value: 'part' })]),
    () => false,
  );
  assert.equal(cancelled.cancelled, true);

  await assert.rejects(
    () => readChatStream(makeResponse([JSON.stringify({ type: 'error', message: 'Boom.' })]), () => true),
    /Boom\./,
  );
});

test('speech chunks split on sentence ends and flush the rest', () => {
  const first = takeSpeechChunks('One sentence is done. Two is not finished', false);
  assert.deepEqual(first.chunks, ['One sentence is done.']);
  assert.equal(first.rest, ' Two is not finished');

  const all = takeSpeechChunks('One sentence is done. Two is not finished', true);
  assert.deepEqual(all.chunks, ['One sentence is done.', ' Two is not finished']);
  assert.equal(all.rest, '');
});

test('speech chunks cut very long text at a space', () => {
  const long = `${'word '.repeat(60)}end`;
  const { chunks, rest } = takeSpeechChunks(long, false);
  assert.ok(chunks.length >= 1);
  assert.ok(chunks[0].length <= 201);
  assert.equal(rest.startsWith(' '), true);
});

test('cleanForSpeech removes markdown and links', () => {
  assert.equal(cleanForSpeech('**Hi** `there` [site](https://x.test)'), 'Hi there site');
  assert.equal(cleanForSpeech('```js\ncode\n``` done'), 'Code block. done');
});

test('memory commands parse', () => {
  assert.equal(parseRemember('remember that I prefer short answers'), 'I prefer short answers');
  assert.equal(parseRemember('remember my keys are in the drawer'), 'my keys are in the drawer');
  assert.equal(parseRemember('remember that?'), null);
  assert.equal(parseRemember('what is the time'), null);
  assert.equal(parseForget('forget everything'), true);
  assert.equal(parseForget('forget it'), false);
});

test('reminder commands parse durations and times', () => {
  const now = new Date('2026-12-26T15:00:00');
  const timer = parseReminder('set a timer for 5 minutes', now);
  assert.equal(timer?.delayMs, 5 * 60_000);
  assert.equal(timer?.confirm, 'Timer set for 5 minutes.');
  assert.equal(timer?.done, 'Your timer is done.');

  const task = parseReminder('remind me to stretch in 20 minutes', now);
  assert.equal(task?.delayMs, 20 * 60_000);
  assert.equal(task?.done, 'Reminder: stretch.');

  const at = parseReminder('remind me at 3:30 pm', now);
  assert.equal(at?.delayMs, 30 * 60_000);

  const tomorrow = parseReminder('remind me at 9 am', now);
  assert.equal(tomorrow?.delayMs, 18 * 3_600_000);

  assert.equal(parseReminder('what time is it', now), null);
  assert.equal(parseReminder('set a timer for 99 hours', now), null);
});

test('app and media commands', () => {
  assert.deepEqual(parseAppCommand('open YouTube'), { url: 'https://www.youtube.com', label: 'YouTube' });
  assert.deepEqual(parseAppCommand('open spotify.'), { url: 'https://open.spotify.com', label: 'Spotify' });
  assert.deepEqual(parseAppCommand('open github.com'), { url: 'https://github.com', label: 'github.com' });
  assert.deepEqual(parseAppCommand('play jazz on Spotify'), {
    url: 'https://open.spotify.com/search/jazz',
    label: 'Spotify for "jazz"',
  });
  assert.deepEqual(parseAppCommand('Can you play lofi beats on YouTube?'), {
    url: 'https://www.youtube.com/results?search_query=lofi%20beats',
    label: 'YouTube for "lofi beats"',
  });
  assert.deepEqual(parseAppCommand('spotify play bohemian rhapsody'), {
    url: 'https://open.spotify.com/search/bohemian%20rhapsody',
    label: 'Spotify for "bohemian rhapsody"',
  });
  assert.deepEqual(parseAppCommand('open YouTube and play relaxing piano'), {
    url: 'https://www.youtube.com/results?search_query=relaxing%20piano',
    label: 'YouTube for "relaxing piano"',
  });
  assert.deepEqual(parseAppCommand('go to youtube and play relaxing piano'), {
    url: 'https://www.youtube.com/results?search_query=relaxing%20piano',
    label: 'YouTube for "relaxing piano"',
  });
  assert.equal(parseAppCommand('go to youtube and play one of the videos'), null);
  assert.equal(parseAppCommand('play one of the videos'), null);
  assert.equal(parseAppCommand('play a video'), null);
  assert.equal(parseAppCommand('play something on YouTube'), null);
  assert.deepEqual(parseAppCommand('play a funny video on YouTube'), {
    url: 'https://www.youtube.com/results?search_query=a%20funny%20video',
    label: 'YouTube for "a funny video"',
  });
  assert.deepEqual(parseAppCommand('play spotify'), { url: 'https://open.spotify.com', label: 'Spotify' });
  assert.equal(parseAppCommand('what can you do'), null);
  assert.equal(parseAppCommand('open the pod bay doors'), null);
});

test('feedback and self-improvement commands', () => {
  assert.equal(parseFeedback('that answer was too long')?.patch.length, 'brief');
  assert.equal(parseFeedback('give me more detail')?.patch.length, 'detailed');
  assert.equal(parseFeedback('be more direct')?.patch.tone, 'direct');
  assert.equal(parseFeedback('coach me please')?.patch.tone, 'coach');
  assert.equal(parseFeedback('go back to butler')?.patch.tone, 'butler');
  assert.equal(parseFeedback('why was that too long?'), null);
  assert.equal(parseFeedback('what is the time'), null);
  assert.equal(isSelfReviewCommand('improve yourself'), true);
  assert.equal(isSelfReviewCommand('hey jarvis, review yourself.'), true);
  assert.equal(isSelfReviewCommand('how do you work'), false);
});

test('page and media commands', () => {
  assert.equal(isClosePageCommand('close the page'), true);
  assert.equal(isClosePageCommand('forget this website'), true);
  assert.equal(isClosePageCommand('open the page'), false);
  assert.equal(parseMediaCommand('pause the video'), 'pause');
  assert.equal(parseMediaCommand('play'), 'play');
  assert.equal(parseMediaCommand('resume'), 'play');
  assert.equal(parseMediaCommand('mute'), 'mute');
  assert.equal(parseMediaCommand('unmute the video'), 'unmute');
  assert.equal(parseMediaCommand('play jazz on spotify'), null);
  assert.equal(parseMediaCommand('press the play button'), 'play');
  assert.equal(parseMediaCommand('press pause'), 'pause');
  assert.equal(parseMediaCommand('press the mute button'), 'mute');
  assert.equal(parseMediaCommand('pause the video thanks'), 'pause');
  assert.equal(parseMediaCommand('pause the video please'), 'pause');
  assert.equal(parseMediaCommand('please play the video'), 'play');
  assert.equal(parseMediaCommand('unmute the video, thank you'), 'unmute');
});

test('browser actions parse click, type, keys, scroll, and history', () => {
  assert.deepEqual(parseBrowserAction('read this tab'), { action: 'readTab' });
  assert.deepEqual(parseBrowserAction('Hey Jarvis, summarize this tab.'), { action: 'readTab' });
  assert.deepEqual(parseBrowserAction('what is on this tab'), { action: 'readTab' });
  assert.deepEqual(parseBrowserAction('click Sign in'), { action: 'click', text: 'Sign in' });
  assert.deepEqual(parseBrowserAction('click the Sign in button'), { action: 'click', text: 'Sign in' });
  assert.deepEqual(parseBrowserAction('press the login button'), { action: 'click', text: 'login' });
  assert.deepEqual(parseBrowserAction('press enter'), { action: 'key', key: 'Enter' });
  assert.deepEqual(parseBrowserAction('hit the escape key'), { action: 'key', key: 'Escape' });
  assert.deepEqual(parseBrowserAction('type hello in the search box'), { action: 'type', text: 'hello', field: 'search box' });
  assert.deepEqual(parseBrowserAction('type hello in the search box and press enter'), {
    action: 'type',
    text: 'hello',
    field: 'search box',
    submit: true,
  });
  assert.deepEqual(parseBrowserAction('write this into the message box'), {
    action: 'type',
    text: 'this',
    field: 'message box',
  });
  assert.deepEqual(parseBrowserAction('type hello'), { action: 'type', text: 'hello' });
  assert.deepEqual(parseBrowserAction('type hello and press enter'), { action: 'type', text: 'hello', submit: true });
  assert.deepEqual(parseBrowserAction('scroll down'), { action: 'scroll', direction: 'down' });
  assert.deepEqual(parseBrowserAction('scroll up a little'), { action: 'scroll', direction: 'up' });
  assert.deepEqual(parseBrowserAction('go back'), { action: 'back' });
  assert.deepEqual(parseBrowserAction('go forward one page'), { action: 'forward' });
  assert.deepEqual(parseBrowserAction('reload this tab'), { action: 'reload' });
  assert.deepEqual(parseBrowserAction('refresh the page'), { action: 'reload' });
});

test('browser tab commands parse and AI requests do not match', () => {
  assert.deepEqual(parseBrowserAction('list tabs'), { action: 'listTabs' });
  assert.deepEqual(parseBrowserAction('show my tabs'), { action: 'listTabs' });
  assert.deepEqual(parseBrowserAction('what tabs are open'), { action: 'listTabs' });
  assert.deepEqual(parseBrowserAction('next tab'), { action: 'nextTab' });
  assert.deepEqual(parseBrowserAction('switch to the next tab'), { action: 'nextTab' });
  assert.deepEqual(parseBrowserAction('previous tab'), { action: 'prevTab' });
  assert.deepEqual(parseBrowserAction('switch to tab 2'), { action: 'switchTab', index: 2 });
  assert.deepEqual(parseBrowserAction('close this tab'), { action: 'closeTab' });
  assert.equal(parseBrowserAction('write a poem'), null);
  assert.equal(parseBrowserAction('write this in French'), null);
  assert.equal(parseBrowserAction('type hello in French'), null);
  assert.equal(parseBrowserAction('tell me a joke'), null);
  assert.equal(parseBrowserAction('what is the weather in London'), null);
  assert.equal(parseBrowserAction('play jazz on Spotify'), null);
  assert.equal(parseBrowserAction('open YouTube'), null);
});

test('browser results map to spoken replies', () => {
  assert.equal(describeBrowserResult({ action: 'click', text: 'Sign in' }, { ok: true, clicked: 'Sign in' }), 'Clicked "Sign in".');
  assert.equal(
    describeBrowserResult({ action: 'type', text: 'x', field: 'search box', submit: true }, { ok: true, field: 'Search' }),
    'Typed into Search and pressed Enter.',
  );
  assert.equal(describeBrowserResult({ action: 'scroll', direction: 'down' }, { ok: true }), 'Scrolled down.');
  assert.equal(
    describeBrowserResult({ action: 'listTabs' }, { ok: true, tabs: [{ index: 1, title: 'News', url: '', active: false }] }),
    'Open tabs: 1. News.',
  );
  assert.equal(describeBrowserResult({ action: 'nextTab' }, { ok: true, tabTitle: 'News' }), 'Switched to "News".');
  assert.equal(describeBrowserResult({ action: 'click', text: 'X' }, { ok: false, error: 'Nothing found.' }), 'Nothing found.');
  assert.equal(describeBrowserResult({ action: 'listTabs' }, { ok: true, tabs: [] }).includes('did not find other open tabs'), true);
  assert.equal(describeBrowserResult({ action: 'media', media: 'pause' }, { ok: true }), 'Paused the video.');
  assert.equal(describeBrowserResult({ action: 'media', media: 'play' }, { ok: true }), 'Playing the video.');
  assert.equal(describeBrowserResult({ action: 'media', media: 'mute' }, { ok: true }), 'Muted the video.');
  assert.equal(describeBrowserResult({ action: 'media', media: 'unmute' }, { ok: true }), 'Sound is on.');
  assert.equal(describeBrowserResult({ action: 'openTab', url: 'https://www.youtube.com/' }, { ok: true }), 'Opened a new tab.');
  assert.equal(
    describeBrowserResult({ action: 'media', media: 'play' }, { ok: false, error: 'I did not find a video on this tab.' }),
    'I did not find a video on this tab.',
  );
});

test('extension version check spots old copies', () => {
  assert.equal(EXTENSION_MIN_VERSION, '1.1.0');
  assert.equal(isExtensionOutdated('1.0.0'), true);
  assert.equal(isExtensionOutdated('1.0.9'), true);
  assert.equal(isExtensionOutdated(undefined), true);
  assert.equal(isExtensionOutdated(''), true);
  assert.equal(isExtensionOutdated('1.1.0'), false);
  assert.equal(isExtensionOutdated('1.2.0'), false);
  assert.equal(isExtensionOutdated('2.0.0'), false);
  assert.equal(isExtensionOutdated('1.10.0'), false);
});

test('browser link status questions answer from the real link state', () => {
  assert.equal(isBrowserStatusQuery('is the browser linked'), true);
  assert.equal(isBrowserStatusQuery('Hey Jarvis, is the extension installed?'), true);
  assert.equal(isBrowserStatusQuery('can you control my browser?'), true);
  assert.equal(isBrowserStatusQuery('are you connected to my browser'), true);
  assert.equal(isBrowserStatusQuery('do you have browser access'), true);
  assert.equal(isBrowserStatusQuery('click Sign in'), false);
  assert.equal(isBrowserStatusQuery('read this tab'), false);
  assert.equal(isBrowserStatusQuery('what is the time'), false);
  assert.match(browserStatusReply(true), /browser link is active/);
  assert.match(browserStatusReply(true), /click Sign in/);
  assert.match(browserStatusReply(true), /play one of the videos/);
  assert.doesNotMatch(browserStatusReply(true), /cannot do browser actions/);
  assert.match(browserStatusReply(false), /Link browser/);
  assert.match(browserStatusReply(false), /Not yet/);
});

test('findUrl picks links and bare domains', () => {
  assert.equal(findUrl('summarize https://example.com/a?b=1 please'), 'https://example.com/a?b=1');
  assert.equal(findUrl('read www.wikipedia.org.'), 'https://www.wikipedia.org');
  assert.equal(findUrl('summarize example.com/page'), 'https://example.com/page');
  assert.equal(findUrl('what is the time'), null);
  assert.equal(findUrl('hello. world'), null);
});

test('wake speech needs Hey Jarvis, removes polite endings, and marks them for instant send', () => {
  assert.deepEqual(parseWakeSpeech(' what is the time'), { kind: 'none' });
  assert.deepEqual(parseWakeSpeech(' tell me a joke'), { kind: 'none' });
  assert.deepEqual(parseWakeSpeech(' what is the time thanks'), { kind: 'none' });
  assert.deepEqual(parseWakeSpeech(' hey jarvis'), { kind: 'wake' });
  assert.deepEqual(parseWakeSpeech(' hey jarvis thank you very much'), { kind: 'wake' });
  assert.deepEqual(parseWakeSpeech(' hey jarvis what is the time'), {
    kind: 'command',
    command: 'what is the time',
    polite: false,
  });
  assert.deepEqual(parseWakeSpeech(' okay jarvis, open youtube'), {
    kind: 'command',
    command: 'open youtube',
    polite: false,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis pause the video thanks'), {
    kind: 'command',
    command: 'pause the video',
    polite: true,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis pause the video, please'), {
    kind: 'command',
    command: 'pause the video',
    polite: true,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis click sign in thank you'), {
    kind: 'command',
    command: 'click sign in',
    polite: true,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis pause the video thank u'), {
    kind: 'command',
    command: 'pause the video',
    polite: true,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis please open youtube'), {
    kind: 'command',
    command: 'open youtube',
    polite: false,
  });
  assert.deepEqual(parseWakeSpeech(' hey jarvis pause the video and thank you'), {
    kind: 'command',
    command: 'pause the video and',
    polite: true,
  });

  assert.deepEqual(stripCommandEnding('open youtube please'), { text: 'open youtube', ended: true });
  assert.deepEqual(stripCommandEnding('open youtube thanks please'), { text: 'open youtube', ended: true });
  assert.deepEqual(stripCommandEnding('please open youtube'), { text: 'open youtube', ended: false });
  assert.deepEqual(stripCommandEnding('open youtube'), { text: 'open youtube', ended: false });
});

test('weather place extraction', () => {
  assert.equal(extractWeatherPlace('what is the weather in London today?'), 'London');
  assert.equal(extractWeatherPlace('weather forecast for New York please'), 'New York');
  assert.equal(extractWeatherPlace('what is the weather'), null);
});

test('plain time and date questions use the real clock', () => {
  assert.equal(parseClockQuestion('what time is it?'), 'time');
  assert.equal(parseClockQuestion("Hey Jarvis, what's the time?"), 'time');
  assert.equal(parseClockQuestion('could you tell me the time, please'), 'time');
  assert.equal(parseClockQuestion('What time is it right now'), 'time');
  assert.equal(parseClockQuestion("what's today's date?"), 'date');
  assert.equal(parseClockQuestion('what day is it'), 'date');
  assert.equal(parseClockQuestion('what is the date today'), 'date');
  assert.equal(parseClockQuestion('what time is it in Tokyo'), null);
  assert.equal(parseClockQuestion('what time is the meeting'), null);
  assert.equal(parseClockQuestion("what's on this tab"), null);
  assert.equal(parseClockQuestion('what time does the shop open'), null);

  const now = new Date(2026, 11, 27, 20, 29, 0);
  assert.equal(formatClockReply('time', now), 'It is 8:29 PM, sir.');
  assert.equal(formatClockReply('date', now), 'Today is Sunday, December 27, 2026, sir.');
});
