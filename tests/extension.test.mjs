import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const extensionDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension');

function makeChromeMock() {
  const tabs = [
    { id: 1, windowId: 1, index: 0, url: 'http://localhost:3001/', title: 'Jarvis', active: true, lastAccessed: 30 },
    { id: 2, windowId: 1, index: 1, url: 'https://example.com/', title: 'Example Domain', active: false, lastAccessed: 20 },
    { id: 3, windowId: 1, index: 2, url: 'https://news.test/', title: 'News', active: false, lastAccessed: 10 },
    { id: 4, windowId: 1, index: 3, url: 'https://pv-test.freebuff.site/', title: 'Jarvis preview', active: false, lastAccessed: 25 },
    { id: 5, windowId: 2, index: 0, url: 'https://other-window.test/', title: 'Other window', active: true, lastAccessed: 40 },
  ];
  const state = {
    session: {},
    executed: [],
    updated: [],
    removed: [],
    reloaded: [],
    back: 0,
    forward: 0,
    created: [],
    failScript: false,
  };
  const listeners = { onMessage: [], onActivated: [], onInstalled: [] };

  const chrome = {
    runtime: {
      id: 'ext-id',
      getManifest: () => ({ version: '1.0.0' }),
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
      onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
    },
    tabs: {
      onActivated: { addListener: (fn) => listeners.onActivated.push(fn) },
      get: async (id) => {
        const tab = tabs.find((item) => item.id === id);
        if (!tab) throw new Error('No tab with id: ' + id);
        return { ...tab };
      },
      query: async (query = {}) =>
        tabs.filter((tab) => !query.windowId || tab.windowId === query.windowId).map((tab) => ({ ...tab })),
      update: async (id, patch) => {
        state.updated.push({ id, patch });
        const tab = tabs.find((item) => item.id === id);
        if (tab) Object.assign(tab, patch);
        return tab ? { ...tab } : null;
      },
      remove: async (id) => {
        state.removed.push(id);
        const index = tabs.findIndex((item) => item.id === id);
        if (index >= 0) tabs.splice(index, 1);
      },
      create: async ({ url, active }) => {
        const id = Math.max(...tabs.map((tab) => tab.id)) + 1;
        const tab = { id, windowId: 1, index: tabs.filter((item) => item.windowId === 1).length, url, title: url, active: Boolean(active), lastAccessed: Date.now() };
        tabs.push(tab);
        state.created.push({ id, url, active });
        return { ...tab };
      },
      reload: async (id) => {
        state.reloaded.push(id);
      },
      goBack: async () => {
        state.back += 1;
      },
      goForward: async () => {
        state.forward += 1;
      },
    },
    scripting: {
      executeScript: async ({ target, func, args }) => {
        const arg = args[0] || {};
        state.executed.push({ tabId: target.tabId, name: func.name, args: arg });
        if (state.failScript) {
          throw new Error('Cannot access contents of url "chrome://settings". Extension manifest must request permission.');
        }
        if (func.name === 'pageRead') {
          return [{ result: { ok: true, title: 'Example Domain', url: 'https://example.com/', text: 'Example text. '.repeat(2000) } }];
        }
        if (func.name === 'pageClick') return [{ result: { ok: true, clicked: arg.text } }];
        if (func.name === 'pageClickVideo') {
          return [{ result: { ok: true, clicked: arg.text ? 'Match ' + arg.text : 'First Video', url: 'https://www.youtube.com/watch?v=abc' } }];
        }
        if (func.name === 'pageType') return [{ result: { ok: true, field: 'Search' } }];
        if (func.name === 'pageKey') return [{ result: { ok: true, key: arg.key } }];
        if (func.name === 'pageScroll') return [{ result: { ok: true, scrolled: arg.direction } }];
        if (func.name === 'pageMedia') {
          if (!arg.command) return [{ result: { ok: false, error: 'I do not know that media command.' } }];
          return [{ result: { ok: true, media: arg.command } }];
        }
        return [{ result: { ok: false, error: 'Unknown page function.' } }];
      },
    },
    storage: {
      session: {
        get: async (key) => ({ [key]: state.session[key] }),
        set: async (values) => Object.assign(state.session, values),
      },
    },
  };

  return { chrome, state, listeners, tabs };
}

test('extension background routes commands to the right tab and blocks bad senders', async () => {
  const { chrome, state, listeners, tabs } = makeChromeMock();
  globalThis.chrome = chrome;
  const backgroundUrl = pathToFileURL(path.join(extensionDir, 'background.js')).href + '?t=' + Date.now();
  await import(backgroundUrl);

  const listener = listeners.onMessage[0];
  assert.equal(typeof listener, 'function');
  const sender = { id: 'ext-id', tab: { id: 1, windowId: 1 } };

  function send(message, from = sender) {
    return new Promise((resolve) => {
      const kept = listener(message, from, resolve);
      if (!kept) resolve('ignored');
    });
  }

  // Messages from another channel or another extension are ignored or refused.
  assert.equal(await send({ channel: 'other', command: { action: 'readTab' } }), 'ignored');
  assert.equal((await send({ channel: 'jarvis-ext', command: { action: 'readTab' } }, { id: 'someone-else', tab: sender.tab })).ok, false);
  assert.equal((await send({ channel: 'jarvis-ext', command: { action: 'readTab' } }, { id: 'ext-id' })).ok, false);

  // Without a remembered tab, the most recently used non-Jarvis tab is used.
  const read = await send({ channel: 'jarvis-ext', command: { action: 'readTab' } });
  assert.equal(read.ok, true);
  assert.equal(read.title, 'Example Domain');
  assert.equal(read.text.length, 14000);
  assert.equal(state.executed.at(-1).name, 'pageRead');
  assert.equal(state.executed.at(-1).tabId, 2);

  // Remember the tab the user switched to.
  listeners.onActivated[0]({ tabId: 3 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(state.session.lastOtherTabId, 3);
  listeners.onActivated[0]({ tabId: 1 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(state.session.lastOtherTabId, 3);

  const click = await send({ channel: 'jarvis-ext', command: { action: 'click', text: 'Sign in' } });
  assert.deepEqual(click, { ok: true, clicked: 'Sign in' });
  assert.deepEqual(state.executed.at(-1), { tabId: 3, name: 'pageClick', args: { text: 'Sign in' } });

  const type = await send({
    channel: 'jarvis-ext',
    command: { action: 'type', text: 'hello', field: 'search box', submit: true },
  });
  assert.equal(type.ok, true);
  assert.equal(type.field, 'Search');
  const lastTwo = state.executed.slice(-2);
  assert.equal(lastTwo[0].name, 'pageType');
  assert.deepEqual(lastTwo[0].args, { text: 'hello', field: 'search box' });
  assert.equal(lastTwo[1].name, 'pageKey');
  assert.deepEqual(lastTwo[1].args, { key: 'Enter' });

  const key = await send({ channel: 'jarvis-ext', command: { action: 'key', key: 'Escape' } });
  assert.deepEqual(key, { ok: true, key: 'Escape' });

  const scroll = await send({ channel: 'jarvis-ext', command: { action: 'scroll', direction: 'up' } });
  assert.deepEqual(scroll, { ok: true, scrolled: 'up' });

  // Video controls run in the remembered tab (the one the user watches).
  for (const media of ['pause', 'play', 'mute', 'unmute']) {
    const result = await send({ channel: 'jarvis-ext', command: { action: 'media', media } });
    assert.deepEqual(result, { ok: true, media });
    assert.equal(state.executed.at(-1).name, 'pageMedia');
    assert.equal(state.executed.at(-1).tabId, 3);
    assert.deepEqual(state.executed.at(-1).args, { command: media });
  }
  const badMedia = await send({ channel: 'jarvis-ext', command: { action: 'media', media: 'explode' } });
  assert.equal(badMedia.ok, false);

  // Playing a video clicks a visible video link, then starts the player.
  const video = await send({ channel: 'jarvis-ext', command: { action: 'clickVideo' } });
  assert.equal(video.ok, true);
  assert.equal(video.clicked, 'First Video');
  assert.equal(video.playing, true);
  assert.equal(video.url, 'https://www.youtube.com/watch?v=abc');
  const videoCalls = state.executed.slice(-2);
  assert.equal(videoCalls[0].name, 'pageClickVideo');
  assert.deepEqual(videoCalls[0].args, { text: '' });
  assert.equal(videoCalls[1].name, 'pageMedia');
  assert.deepEqual(videoCalls[1].args, { command: 'play' });
  assert.equal(videoCalls[0].tabId, 3);
  const namedVideo = await send({ channel: 'jarvis-ext', command: { action: 'clickVideo', text: 'piano' } });
  assert.equal(namedVideo.clicked, 'Match piano');

  // Opening a site makes a new active tab and remembers it for later commands.
  const opened = await send({ channel: 'jarvis-ext', command: { action: 'openTab', url: 'https://www.youtube.com/' } });
  assert.equal(opened.ok, true);
  assert.deepEqual(state.created, [{ id: 6, url: 'https://www.youtube.com/', active: true }]);
  assert.equal(state.session.lastOtherTabId, 6);
  const badOpen = await send({ channel: 'jarvis-ext', command: { action: 'openTab', url: 'javascript:alert(1)' } });
  assert.equal(badOpen.ok, false);
  const emptyOpen = await send({ channel: 'jarvis-ext', command: { action: 'openTab', url: 'not a link' } });
  assert.equal(emptyOpen.ok, false);
  // Remove the opened tab so later tab checks see the original list.
  tabs.splice(tabs.findIndex((tab) => tab.id === 6), 1);
  await chrome.storage.session.set({ lastOtherTabId: 3 });

  // Tab commands skip Jarvis tabs and other windows.
  const listed = await send({ channel: 'jarvis-ext', command: { action: 'listTabs' } });
  assert.deepEqual(
    listed.tabs.map((tab) => [tab.index, tab.title]),
    [
      [1, 'Example Domain'],
      [2, 'News'],
    ],
  );

  // Current remembered tab is 3 (News, index 2). Next wraps to Example Domain.
  const next = await send({ channel: 'jarvis-ext', command: { action: 'nextTab' } });
  assert.equal(next.ok, true);
  assert.equal(next.tabTitle, 'Example Domain');
  assert.deepEqual(state.updated.at(-1), { id: 2, patch: { active: true } });
  assert.equal(state.session.lastOtherTabId, 2);

  const prev = await send({ channel: 'jarvis-ext', command: { action: 'prevTab' } });
  assert.equal(prev.tabTitle, 'News');

  const switched = await send({ channel: 'jarvis-ext', command: { action: 'switchTab', index: 1 } });
  assert.equal(switched.tabTitle, 'Example Domain');
  const missing = await send({ channel: 'jarvis-ext', command: { action: 'switchTab', index: 9 } });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /only found 2 other open tabs/);

  const reload = await send({ channel: 'jarvis-ext', command: { action: 'reload' } });
  assert.equal(reload.ok, true);
  assert.deepEqual(state.reloaded, [2]);

  assert.equal((await send({ channel: 'jarvis-ext', command: { action: 'back' } })).ok, true);
  assert.equal((await send({ channel: 'jarvis-ext', command: { action: 'forward' } })).ok, true);
  assert.equal(state.back, 1);
  assert.equal(state.forward, 1);

  // Blocked pages give a clear message.
  state.failScript = true;
  const blocked = await send({ channel: 'jarvis-ext', command: { action: 'click', text: 'Sign in' } });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /Chrome blocks extensions on some pages/);
  state.failScript = false;

  assert.equal((await send({ channel: 'jarvis-ext', command: { action: 'dance' } })).ok, false);

  // Closing the last other tab leaves only Jarvis, then commands report no target.
  const closed = await send({ channel: 'jarvis-ext', command: { action: 'closeTab' } });
  assert.equal(closed.ok, true);
  assert.equal(closed.tabTitle, 'Example Domain');
  assert.deepEqual(state.removed, [2]);
  tabs.splice(
    tabs.findIndex((tab) => tab.id === 3),
    1,
  );
  const noTarget = await send({ channel: 'jarvis-ext', command: { action: 'readTab' } });
  assert.equal(noTarget.ok, false);
  assert.match(noTarget.error, /could not find another tab/);
  const noNext = await send({ channel: 'jarvis-ext', command: { action: 'nextTab' } });
  assert.equal(noNext.ok, false);

  delete globalThis.chrome;
});

test('extension content script relays pings and commands to the app', async () => {
  const source = fs.readFileSync(path.join(extensionDir, 'content.js'), 'utf8');
  const posted = [];
  const handlers = [];
  const fakeWindow = {
    addEventListener: (type, fn) => {
      if (type === 'message') handlers.push(fn);
    },
    postMessage: (data) => posted.push(data),
  };
  const sent = [];
  const chromeStub = {
    runtime: {
      getManifest: () => ({ version: '1.0.0' }),
      sendMessage: async (message) => {
        sent.push(message);
        return { ok: true, clicked: 'Sign in' };
      },
    },
  };
  new Function('window', 'chrome', source)(fakeWindow, chromeStub);

  assert.equal(posted.length, 1);
  assert.equal(posted[0].source, 'jarvis-extension');
  assert.equal(posted[0].type, 'jarvis:pong');

  const handle = handlers[0];
  handle({ source: {}, data: { source: 'jarvis-app', type: 'jarvis:ping' } });
  assert.equal(posted.length, 1, 'messages from another window are ignored');

  handle({ source: fakeWindow, data: { source: 'jarvis-app', type: 'jarvis:ping' } });
  assert.equal(posted.at(-1).type, 'jarvis:pong');

  handle({ source: fakeWindow, data: { source: 'jarvis-app', type: 'jarvis:command', id: 'abc', command: { action: 'click', text: 'Sign in' } } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, [{ channel: 'jarvis-ext', command: { action: 'click', text: 'Sign in' } }]);
  assert.deepEqual(posted.at(-1), {
    source: 'jarvis-extension',
    type: 'jarvis:result',
    id: 'abc',
    result: { ok: true, clicked: 'Sign in' },
  });
});
