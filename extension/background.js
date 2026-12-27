/* global chrome */

const MAX_TEXT = 14000;
const LAST_TAB_KEY = 'lastOtherTabId';

function isJarvisHost(hostname) {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.freebuff.site') ||
    hostname.endsWith('.agent37.app')
  );
}

function isJarvisUrl(url) {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    return isJarvisHost(parsed.hostname);
  } catch {
    return true;
  }
}

function isScriptable(tab) {
  return Boolean(tab && tab.id && /^https?:\/\//i.test(tab.url || ''));
}

function isOtherTab(tab) {
  return isScriptable(tab) && !isJarvisUrl(tab.url);
}

async function rememberTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isOtherTab(tab)) {
      await chrome.storage.session.set({ [LAST_TAB_KEY]: tab.id });
    }
  } catch {
    // The tab may be gone already.
  }
}

chrome.tabs.onActivated.addListener((info) => {
  rememberTab(info.tabId);
});

async function resolveTarget(sender) {
  const stored = await chrome.storage.session.get(LAST_TAB_KEY).catch(() => ({}));
  const savedId = stored && stored[LAST_TAB_KEY];
  if (savedId) {
    try {
      const tab = await chrome.tabs.get(savedId);
      if (isOtherTab(tab)) return tab;
    } catch {
      // Saved tab is gone. Find another one below.
    }
  }

  const windowId = sender.tab && sender.tab.windowId;
  const tabs = await chrome.tabs.query(windowId ? { windowId } : {});
  const others = tabs.filter(isOtherTab);
  if (!others.length) return null;
  others.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return others[0];
}

function otherTabsInWindow(sender) {
  const windowId = sender.tab && sender.tab.windowId;
  return chrome.tabs.query(windowId ? { windowId } : {}).then((tabs) => tabs.filter(isOtherTab).sort((a, b) => a.index - b.index));
}

function friendlyFailure(error) {
  const message = (error && error.message) || '';
  if (/cannot be scripted|extensions gallery|permission|chrome:\/\//i.test(message)) {
    return 'I cannot control this page. Chrome blocks extensions on some pages, like the Chrome Web Store or browser settings.';
  }
  if (/No tab with given id|No tab with id/i.test(message)) {
    return 'That tab is closed now. Open the website in another tab and ask me again.';
  }
  return message || 'That browser action did not work on this page.';
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Wait until a tab is no longer loading (or its URL changed after a click).
async function waitForTabReady(tabId, options = {}) {
  const minWait = options.minWait ?? 0;
  const maxWait = options.maxWait ?? 8000;
  const fromUrl = options.fromUrl || '';
  const start = Date.now();
  if (minWait) await sleep(minWait);
  let sawLoading = false;
  while (Date.now() - start < maxWait) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      return null;
    }
    if (!tab) return null;
    // Test doubles have no status field. Treat them as ready.
    if (tab.status === undefined) return tab;
    if (tab.status === 'loading') sawLoading = true;
    const elapsed = Date.now() - start;
    const changed = fromUrl ? tab.url !== fromUrl : false;
    if (tab.status === 'complete' && elapsed >= minWait + 200) {
      if (fromUrl) {
        if (sawLoading || changed) return tab;
        if (elapsed >= 2500) return tab; // The click did not navigate.
      } else if (sawLoading || elapsed >= 1500) {
        return tab;
      }
    }
    await sleep(150);
  }
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    return null;
  }
}

async function runInTab(tab, func, args) {
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: [args] });
    return (results && results[0] && results[0].result) || { ok: false, error: 'The page gave no answer.' };
  } catch (error) {
    return { ok: false, error: friendlyFailure(error) };
  }
}

function pageClick(args) {
  const wanted = String(args.text || '').trim().toLowerCase();
  const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  };

  const candidates = [];
  const nodes = document.querySelectorAll(
    'a, button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input[type="submit"], input[type="button"], summary, label, [aria-label], [title], [onclick]',
  );
  for (const el of nodes) {
    if (!visible(el)) continue;
    const labels = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.tagName === 'INPUT' ? el.value : '']
      .map(norm)
      .filter(Boolean);
    let score = 0;
    for (const label of labels) {
      if (label === wanted) score = Math.max(score, 3);
      else if (label.startsWith(wanted)) score = Math.max(score, 2);
      else if (label.includes(wanted)) score = Math.max(score, 1);
    }
    if (score > 0) candidates.push({ el, score, len: (el.innerText || '').length });
  }

  if (!candidates.length) {
    for (const el of document.querySelectorAll('span, p, div')) {
      if (!visible(el)) continue;
      const label = norm(el.innerText);
      if (label && (label === wanted || (label.includes(wanted) && label.length <= wanted.length + 30))) {
        const clickable = el.closest('a, button, [role="button"], [role="link"], [onclick]') || el;
        candidates.push({ el: clickable, score: 1, len: label.length });
      }
    }
  }

  if (!candidates.length) {
    return { ok: false, error: 'I could not find anything named "' + args.text + '" to click on this page.' };
  }

  candidates.sort((a, b) => b.score - a.score || a.len - b.len);
  const target = candidates[0].el;
  target.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = target.getBoundingClientRect();
  const options = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  target.dispatchEvent(new MouseEvent('mouseover', options));
  target.dispatchEvent(new MouseEvent('mousedown', options));
  target.dispatchEvent(new MouseEvent('mouseup', options));
  if (typeof target.click === 'function') target.click();
  else target.dispatchEvent(new MouseEvent('click', options));

  const shown = (target.innerText || target.getAttribute('aria-label') || target.getAttribute('title') || wanted)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return { ok: true, clicked: shown };
}

function pageType(args) {
  const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const fields = Array.from(document.querySelectorAll('input, textarea, [contenteditable="true"], [contenteditable=""]')).filter(
    (el) => {
      if (!visible(el)) return false;
      if (el.tagName === 'INPUT') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        return !['hidden', 'checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset'].includes(type);
      }
      return true;
    },
  );
  if (!fields.length) return { ok: false, error: 'I could not find a text box on this page.' };

  const describe = (el) => {
    const label = el.labels && el.labels[0] ? el.labels[0].innerText : '';
    return norm(
      [
        el.getAttribute('placeholder'),
        el.getAttribute('aria-label'),
        el.getAttribute('name'),
        el.getAttribute('id'),
        el.getAttribute('title'),
        label,
        el.getAttribute('data-placeholder'),
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  let field = null;
  const wanted = norm(args.field || '');
  if (wanted) {
    const words = wanted
      .replace(/\b(the|a|an|box|field|input|bar|area|text|search|for|in|into)\b/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    let best = 0;
    for (const el of fields) {
      const description = describe(el);
      let score = 0;
      if (description.includes(wanted)) score += 4;
      for (const word of words) if (word.length > 1 && description.includes(word)) score += 1;
      if ((el.getAttribute('type') || '').toLowerCase() === 'search' && /search/.test(wanted)) score += 2;
      if (score > best) {
        best = score;
        field = el;
      }
    }
    if (!field) {
      return { ok: false, error: 'I could not find a text box called "' + args.field + '" on this page.' };
    }
  } else {
    field = fields.find((el) => el === document.activeElement) || fields[0];
  }

  field.scrollIntoView({ block: 'center' });
  field.focus();
  if (field.isContentEditable) {
    field.textContent = args.text;
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: args.text }));
  } else {
    const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
    if (setter) setter.call(field, args.text);
    else field.value = args.text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const shown = (field.getAttribute('placeholder') ||
    field.getAttribute('aria-label') ||
    field.getAttribute('name') ||
    field.getAttribute('id') ||
    'the text box')
    .slice(0, 50);
  return { ok: true, field: shown };
}

function pageKey(args) {
  const key = args.key || 'Enter';
  const codes = { Enter: 13, Escape: 27, Tab: 9 };
  const target = document.activeElement || document.body;
  const options = { key, code: key, keyCode: codes[key] || 0, which: codes[key] || 0, bubbles: true, cancelable: true };
  const proceed = target.dispatchEvent(new KeyboardEvent('keydown', options));
  target.dispatchEvent(new KeyboardEvent('keypress', options));
  target.dispatchEvent(new KeyboardEvent('keyup', options));
  if (key === 'Enter' && proceed && target && typeof target.closest === 'function') {
    const form = target.closest('form');
    if (form) {
      if (typeof form.requestSubmit === 'function') {
        try {
          form.requestSubmit();
        } catch {
          // Some forms block programmatic submit. The Enter key event is enough.
        }
      } else if (typeof form.submit === 'function') {
        form.submit();
      }
    }
  }
  if (key === 'Escape') target.blur();
  return { ok: true, key };
}

function pageRead() {
  const body = document.body ? document.body.innerText || '' : '';
  return {
    ok: true,
    title: document.title || location.hostname,
    url: location.href,
    text: body.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 14000),
  };
}

function pageScroll(args) {
  const direction = args.direction === 'up' ? 'up' : 'down';
  const isShorts =
    /\/shorts(\/|$)/.test(location.pathname) ||
    Boolean(
      document.querySelector('ytd-shorts #navigation-button-down, ytd-shorts #navigation-button-up, ytd-shorts #shorts-container'),
    );

  if (isShorts) {
    // YouTube Shorts does not scroll the window. Use its own Next/Previous control first.
    const labels = direction === 'down' ? ['Next video', 'Next'] : ['Previous video', 'Previous'];
    const ids = direction === 'down' ? ['#navigation-button-down'] : ['#navigation-button-up'];
    const selectors = [
      ...ids.flatMap((id) => [id + ' button', id, 'ytd-shorts ' + id]),
      ...labels.flatMap((label) => [
        'ytd-shorts button[aria-label="' + label + '"]',
        'ytd-shorts [role="button"][aria-label="' + label + '"]',
        'button[aria-label="' + label + '"]',
      ]),
    ];
    for (const selector of selectors) {
      const found = document.querySelector(selector);
      if (!found) continue;
      const inner = found.tagName === 'BUTTON' ? found : found.querySelector('button');
      const target = inner || found;
      if (target.disabled === true) continue;
      if (target.getAttribute('aria-disabled') === 'true') continue;
      if (target.getAttribute('disabled') !== null) continue;
      target.click();
      return { ok: true, scrolled: direction, short: true };
    }
    // Fallback: scroll the Shorts snap container itself.
    const containers = [document.querySelector('#shorts-container')].filter(Boolean);
    for (const video of Array.from(document.querySelectorAll('video'))) {
      let node = video.parentElement;
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 10) {
          containers.push(node);
          break;
        }
        node = node.parentElement;
      }
    }
    for (const container of containers) {
      if (container.scrollHeight <= container.clientHeight + 10) continue;
      const step = container.clientHeight || window.innerHeight;
      container.scrollBy({ top: direction === 'down' ? step : -step, behavior: 'smooth' });
      return { ok: true, scrolled: direction, short: true };
    }
    // Last resort: send the keyboard shortcut that YouTube Shorts uses.
    const key = direction === 'down' ? 'ArrowDown' : 'ArrowUp';
    const code = direction === 'down' ? 40 : 38;
    const options = { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true };
    const target = document.querySelector('ytd-shorts') || document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', options));
    target.dispatchEvent(new KeyboardEvent('keyup', options));
    return { ok: true, scrolled: direction, short: true };
  }

  const amount = Math.round(window.innerHeight * 0.75) * (direction === 'up' ? -1 : 1);
  window.scrollBy({ top: amount, behavior: 'smooth' });
  return { ok: true, scrolled: direction };
}

function pageClickVideo(args) {
  const wanted = String(args.text || '').trim().toLowerCase();
  const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  };
  const labelOf = (el) => {
    let title = norm(el.getAttribute('aria-label')) || norm(el.getAttribute('title')) || norm(el.innerText);
    if (!title) {
      const holder = el.closest(
        'ytd-video-renderer, ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, article, li',
      );
      const titleEl = holder && holder.querySelector('a#video-title-link, a#video-title, h3 a, h4 a');
      if (titleEl) {
        title =
          norm(titleEl.getAttribute('aria-label')) || norm(titleEl.getAttribute('title')) || norm(titleEl.innerText);
      }
    }
    return title;
  };
  const inView = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
  };
  const distanceFromCenter = (el) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.abs(cx - window.innerWidth / 2) + Math.abs(cy - window.innerHeight / 2);
  };
  const anchors = Array.from(
    document.querySelectorAll(
      'a#video-title-link, a#video-title, a[href*="/watch?"], a[href*="/watch/"], a[href*="/shorts/"], a[href*="/video/"], a[href*="/videos/"]',
    ),
  );
  const byHref = new Map();
  for (const el of anchors) {
    if (!visible(el)) continue;
    const href = el.href || el.getAttribute('href') || '';
    if (!href || /\/results\?|\/search\b|search_query=/.test(href)) continue;
    const title = labelOf(el);
    if (!title) continue;
    const existing = byHref.get(href);
    if (!existing || existing.title.length < title.length) byHref.set(href, { el, title, href });
  }
  const items = Array.from(byHref.values());
  if (!items.length) {
    const videos = Array.from(document.querySelectorAll('video')).filter(visible);
    if (videos.length) return { ok: true, inline: true, clicked: 'the video on this page', url: location.href };
    return {
      ok: false,
      error: wanted
        ? 'I could not find a video titled like "' + args.text + '" on this page.'
        : 'I could not find a video on this page. Open the video page first.',
    };
  }
  let pick = null;
  if (wanted) {
    const words = wanted.split(/\s+/).filter((word) => word.length > 1);
    let best = 0;
    for (const item of items) {
      let score = 0;
      if (item.title === wanted) score = 6;
      else if (item.title.includes(wanted)) score = 4;
      else score = words.filter((word) => item.title.includes(word)).length;
      if (score > 0 && inView(item.el)) score += 0.5;
      if (score > best) {
        best = score;
        pick = item;
      }
    }
    if (!pick) {
      return { ok: false, error: 'I could not find a video titled like "' + args.text + '" on this page.' };
    }
  } else {
    // No title given: pick the video the user sees on screen, not the first one in the page code.
    const shown = items.filter((item) => inView(item.el));
    if (shown.length) {
      shown.sort((a, b) => distanceFromCenter(a.el) - distanceFromCenter(b.el));
      pick = shown[0];
    } else {
      pick = items[0];
    }
  }
  const target = pick.el;
  target.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = target.getBoundingClientRect();
  const options = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  target.dispatchEvent(new MouseEvent('mouseover', options));
  target.dispatchEvent(new MouseEvent('mousedown', options));
  target.dispatchEvent(new MouseEvent('mouseup', options));
  if (typeof target.click === 'function') target.click();
  else target.dispatchEvent(new MouseEvent('click', options));
  return { ok: true, clicked: pick.title.replace(/\s+/g, ' ').trim().slice(0, 120), url: pick.href };
}

async function pageMedia(args) {
  const command = args.command;
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return { ok: false, error: 'I did not find a video on this tab.' };
  const score = (video) => {
    const rect = video.getBoundingClientRect();
    return (video.paused ? 0 : 1000000) + Math.max(0, rect.width) * Math.max(0, rect.height);
  };
  videos.sort((a, b) => score(b) - score(a));
  const video = videos[0];
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const volumeNow = () => Math.round(video.volume * 100);
  if (command === 'volume_up' || command === 'volume_down') {
    const step = command === 'volume_up' ? 0.1 : -0.1;
    const next = clamp(Math.round((video.volume + step) * 100) / 100, 0, 1);
    video.volume = next;
    if (command === 'volume_up') video.muted = false;
    return { ok: true, media: 'volume', volume: volumeNow(), muted: Boolean(video.muted) };
  }
  if (command === 'volume') {
    const level = Number(args.level);
    if (!Number.isFinite(level)) return { ok: false, error: 'I need a volume level for that.' };
    video.volume = clamp(Math.round(level), 0, 100) / 100;
    video.muted = video.volume === 0;
    return { ok: true, media: 'volume', volume: volumeNow(), muted: Boolean(video.muted) };
  }
  if (command === 'pause') {
    video.pause();
    return { ok: true, media: 'pause' };
  }
  if (command === 'mute') {
    video.muted = true;
    return { ok: true, media: 'mute', volume: volumeNow(), muted: true };
  }
  if (command === 'unmute') {
    video.muted = false;
    return { ok: true, media: 'unmute', volume: volumeNow(), muted: false };
  }
  if (command === 'play') {
    try {
      await video.play();
      return { ok: true, media: 'play' };
    } catch {
      return { ok: false, error: 'I could not start the video. Click play once in the tab, then ask me again.' };
    }
  }
  return { ok: false, error: 'I do not know that media command.' };
}

async function handleCommand(sender, command) {
  const action = command && command.action;

  if (action === 'openTab') {
    let parsed;
    try {
      parsed = new URL(String(command.url || '').trim());
    } catch {
      return { ok: false, error: 'That link is not valid.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'That link is not valid.' };
    }
    try {
      const created = await chrome.tabs.create({ url: parsed.href, active: true });
      if (created && created.id) {
        await chrome.storage.session.set({ [LAST_TAB_KEY]: created.id });
        const ready = await waitForTabReady(created.id, { minWait: 300, maxWait: 7000 });
        const title = (ready && ready.title) || (created.title && created.title !== parsed.href ? created.title : '') || parsed.href;
        return { ok: true, url: parsed.href, tabTitle: title };
      }
      return { ok: true, url: parsed.href, tabTitle: parsed.href };
    } catch {
      return { ok: false, error: 'I could not open a new tab.' };
    }
  }

  if (action === 'listTabs') {
    const tabs = await otherTabsInWindow(sender);
    return {
      ok: true,
      tabs: tabs.map((tab, index) => ({
        index: index + 1,
        title: tab.title || tab.url || 'Untitled',
        url: tab.url || '',
        active: Boolean(tab.active),
      })),
    };
  }

  if (action === 'nextTab' || action === 'prevTab' || action === 'switchTab') {
    const tabs = await otherTabsInWindow(sender);
    if (!tabs.length) {
      return { ok: false, error: 'I did not find another tab. Open a website in another tab first.' };
    }
    let next = null;
    if (action === 'switchTab') {
      const index = Number(command.index) - 1;
      next = tabs[index] || null;
      if (!next) return { ok: false, error: 'I only found ' + tabs.length + ' other open tabs.' };
    } else {
      const current = await resolveTarget(sender);
      const position = current ? tabs.findIndex((tab) => tab.id === current.id) : -1;
      const step = action === 'nextTab' ? 1 : -1;
      const nextIndex = position < 0 ? (step > 0 ? 0 : tabs.length - 1) : (position + step + tabs.length) % tabs.length;
      next = tabs[nextIndex];
    }
    await chrome.tabs.update(next.id, { active: true });
    await chrome.storage.session.set({ [LAST_TAB_KEY]: next.id });
    return { ok: true, tabTitle: next.title || next.url || 'the tab' };
  }

  let tab = await resolveTarget(sender);
  if (!tab) {
    return { ok: false, error: 'I could not find another tab to control. Open a website in another tab first.' };
  }
  if (tab.status === 'loading') {
    const ready = await waitForTabReady(tab.id, { maxWait: 6000 });
    if (ready) tab = { ...tab, ...ready };
  }

  switch (action) {
    case 'closeTab': {
      const title = tab.title || tab.url || 'the tab';
      await chrome.tabs.remove(tab.id);
      return { ok: true, tabTitle: title };
    }
    case 'reload':
      await chrome.tabs.reload(tab.id);
      return { ok: true, tabTitle: tab.title };
    case 'back':
      try {
        await chrome.tabs.goBack(tab.id);
        return { ok: true };
      } catch {
        return { ok: false, error: 'This tab has no page to go back to.' };
      }
    case 'forward':
      try {
        await chrome.tabs.goForward(tab.id);
        return { ok: true };
      } catch {
        return { ok: false, error: 'This tab has no forward page.' };
      }
    case 'readTab': {
      const result = await runInTab(tab, pageRead, {});
      if (result && result.ok && typeof result.text === 'string') result.text = result.text.slice(0, MAX_TEXT);
      return result;
    }
    case 'click':
      return runInTab(tab, pageClick, { text: String(command.text || '') });
    case 'type': {
      const result = await runInTab(tab, pageType, { text: String(command.text || ''), field: command.field || '' });
      if (!result || !result.ok) return result;
      if (command.submit) {
        const keyResult = await runInTab(tab, pageKey, { key: 'Enter' });
        if (keyResult && keyResult.ok) result.submitted = true;
      }
      return result;
    }
    case 'key':
      return runInTab(tab, pageKey, { key: ['Enter', 'Escape', 'Tab'].includes(command.key) ? command.key : 'Enter' });
    case 'scroll':
      return runInTab(tab, pageScroll, { direction: command.direction === 'up' ? 'up' : 'down' });
    case 'media': {
      const media = ['play', 'pause', 'mute', 'unmute', 'volume', 'volume_up', 'volume_down'].includes(command.media)
        ? command.media
        : '';
      const mediaArgs = { command: media };
      if (command.level !== undefined && command.level !== null && command.level !== '') {
        mediaArgs.level = Number(command.level);
      }
      return runInTab(tab, pageMedia, mediaArgs);
    }
    case 'clickVideo': {
      const clicked = await runInTab(tab, pageClickVideo, { text: String(command.text || '') });
      if (!clicked || !clicked.ok) return clicked;
      if (clicked.inline) {
        const play = await runInTab(tab, pageMedia, { command: 'play' });
        const playing = Boolean(play && play.ok);
        return {
          ok: true,
          clicked: clicked.clicked,
          inline: true,
          playing,
          playError: playing ? '' : (play && play.error) || '',
        };
      }
      const ready = await waitForTabReady(tab.id, { minWait: 500, maxWait: 8000, fromUrl: tab.url || '' });
      await sleep(700);
      let play = await runInTab(tab, pageMedia, { command: 'play' });
      if (!play || !play.ok) {
        await sleep(1200);
        play = await runInTab(tab, pageMedia, { command: 'play' });
      }
      const playing = Boolean(play && play.ok);
      return {
        ok: true,
        clicked: clicked.clicked,
        url: clicked.url,
        playing,
        playError: playing ? '' : (play && play.error) || '',
        tabTitle: (ready && ready.title) || clicked.clicked,
      };
    }
    default:
      return { ok: false, error: 'I do not know that browser action.' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.channel !== 'jarvis-ext') return undefined;
  if (!sender || sender.id !== chrome.runtime.id || !sender.tab) {
    sendResponse({ ok: false, error: 'This request did not come from Jarvis.' });
    return undefined;
  }
  handleCommand(sender, message.command || {})
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: friendlyFailure(error) }));
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.id) await rememberTab(tab.id);
  } catch {
    // No active tab yet.
  }
});
