(() => {
  const SOURCE_APP = 'jarvis-app';
  const SOURCE_EXT = 'jarvis-extension';

  function reply(payload) {
    window.postMessage(Object.assign({ source: SOURCE_EXT }, payload), '*');
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== SOURCE_APP) return;

    if (data.type === 'jarvis:ping') {
      reply({ type: 'jarvis:pong', version: chrome.runtime.getManifest().version });
      return;
    }

    if (data.type === 'jarvis:command' && typeof data.id === 'string') {
      chrome.runtime
        .sendMessage({ channel: 'jarvis-ext', command: data.command || {} })
        .then((result) => {
          reply({
            type: 'jarvis:result',
            id: data.id,
            result: result && typeof result === 'object' ? result : { ok: false, error: 'The browser link gave no answer.' },
          });
        })
        .catch((error) => {
          reply({
            type: 'jarvis:result',
            id: data.id,
            result: { ok: false, error: (error && error.message) || 'The browser link failed.' },
          });
        });
    }
  });

  // Say hello as soon as the page loads, so Jarvis shows "Browser linked".
  reply({ type: 'jarvis:pong', version: chrome.runtime.getManifest().version });
})();
