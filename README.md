# J.A.R.V.I.S. Voice Assistant

A voice-first AI assistant web app with a sci-fi console, live transcript, spoken replies that stream while the answer is still arriving, and an AI chat core.

Live website: <https://jarvis-s47j61.freebuff.site> (preview: <https://jarvis-s47j61-preview.freebuff.site>). Source code: <https://github.com/jeremyquan-lang/jarvis>. The site asks for the access password before chat. The password is in the site secrets; ask the owner if you do not have it.

## What it does

- **Voice input**: tap the core or the microphone, or hold **Space** to talk. The mic stays open for the whole sentence, and you send what you said by tapping again or releasing Space.
- **Spoken replies**: JARVIS reads each reply while it is still streaming, sentence by sentence. The sentence being spoken shows as a caption under the core.
- **Always-on mic**: on by default. The mic stays on and Jarvis ignores what you say until you say "Hey Jarvis". After you say it, speak your request. End the request with "please", "pls", "thanks", or "thank you" and Jarvis sends it at once (those words are removed). Without a polite ending, Jarvis sends the request after 5 seconds of quiet. For example: "Hey Jarvis, pause the video, thanks" sends "pause the video" right away. If you say only "Hey Jarvis" and then nothing for 8 seconds, Jarvis goes back to standby. It stays in wake-word waiting while idle and while Jarvis speaks, so saying "Hey Jarvis" during a reply cuts the reply off and takes a new request. Turn it off with the Always-on mic switch in Voice settings. Hands-free (reopen the mic after each reply), wake word while idle, and voice interruption remain in Settings for other ways to use voice.
- **AI chat**: messages stream from a Baseten Model API through a small Express server, so the API key never reaches the browser. A local model server (Ollama) can be used as a second provider or fallback.
- **Answer style and language**: pick brief or detailed answers, a tone (butler, direct, coach), and the reply and voice language.
- **Memory**: say "remember that ..." and JARVIS keeps the fact for later chats. Manage facts in Settings.
- **Timers and reminders**: say "set a timer for 5 minutes" or "remind me to stretch in 20 minutes". JARVIS replies and speaks when the time is up.
- **Open apps and play media**: say "open YouTube", "open Spotify", or "play jazz on Spotify". Jarvis opens the site in a new tab, where you are already signed in. If the browser blocks the tab, the reply includes a link to click.
- **Read, summarize, and analyze web pages**: paste a link or say "summarize https://example.com". The server fetches the page, pulls out the readable text, and Jarvis summarizes or answers questions about it out loud. A chip above the chat shows the page in use; follow-up questions use it until you close the page or say "close the page". Pages are capped at 12,000 characters, and local or private addresses (like localhost) are blocked.
- **YouTube**: give a YouTube link to summarize the video and show an embedded player in Jarvis. Voice or text commands control it: "pause", "play", "mute", "unmute", "close video". YouTube does not always give captions to servers; when captions are missing, Jarvis only has the title and description and says so.
- **Self-improvement**: feedback such as "too long", "more detail", "be more direct", or "coach me" changes the answer style. Say "improve yourself" and Jarvis reviews your recent messages, applies style feedback it finds, and reports what changed. Add standing **Custom instructions** in Settings. For accuracy, Jarvis keeps up to 10 browser lessons: a failed browser step is saved, and corrections like "no, I meant pause the video" or "that's wrong, I said click Settings" are saved too. The AI sees these lessons on later requests. Say "clear browser lessons" to reset them. Jarvis cannot rewrite its own source code from the browser.
- **Browser extension (live actions)**: with the optional Chrome or Edge extension, Jarvis can act in your other tabs: read the tab, click buttons and links by name, type in text boxes, press keys, scroll, go back, reload, switch, and close tabs. Click **Link browser** above the chat for the setup steps. The extension folder is `extension/`. When the link is active, **the AI interprets natural speech and picks the actions itself**: for example "can you put on some music on youtube", "go to YouTube and play one of the videos", "find that button that says settings and open it", or "what does this page say about refunds" become tool steps. To play a video, Jarvis opens the site, clicks a visible video (or one whose title matches what you asked for), waits for the page to load, and starts the player. If you say "play the video I see" or "click a video on my fyp", Jarvis clicks the video that is visible on screen without a title. It does not search unless you ask for a specific song, topic, channel, or video. On YouTube Shorts, "scroll down" or "scroll up" moves to the next or previous Short. To change the sound, say "turn the volume up", "volume down", or "set the volume to 40%"; each step changes the volume by 10%. Jarvis reads each result, retries with another element name or reads the tab after a failure, and then answers. Up to 6 browser steps run per request; fixed commands like "click Sign in" or "pause the video" still work as before. The AI does not switch tabs unless you ask it to change tabs. Jarvis sends an action only when you say or type it in the chat; nothing runs in the background. Chrome blocks extensions on some pages (browser settings, the Chrome Web Store, PDF viewers) and on `file://` pages.
- **Saved conversations**: chats stay in the browser across reloads. The Conversations panel lists them; you can reopen or delete one. **New session** starts a fresh chat.
- **Retry, edit, and export**: copy a reply, ask again (Regenerate), retry a failed reply, edit your last question, and copy or download the whole chat as text.
- **Local mode**: without an AI provider, the app still works for the time, date, jokes, facts, motivation, timers, weather (needs internet on the server), and simple questions. Plain time and date questions like "what time is it" or "what's the date" are always answered from the browser clock, in AI mode too.
- **Install as an app**: a web app manifest and an offline shell let you install it on a phone or desktop from a production build.
- **Server safety**: per-IP rate limits, reply limits, safe response headers, and an optional access password.

## Run it

```bash
npm install
npm run dev
```

Open `http://localhost:3001`.

```bash
npm test   # server and browser helper tests
```

## Link your browser (optional extension)

With the small Jarvis extension, Jarvis can act in your other Chrome or Edge tabs. This lets it do live actions that a normal web page cannot do.

1. Keep the `extension/` folder in this project on your computer.
2. Open Chrome and go to `chrome://extensions` (in Edge: `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `extension/` folder.
5. Open or reload Jarvis. Click **Link browser** above the chat to check the link.

After you get a new version of Jarvis, reload the extension in `chrome://extensions` with the reload arrow on the Jarvis Browser Control card, then reload the Jarvis page. If the button above the chat says **Update extension**, the loaded copy is old and cannot play videos, scroll Shorts, or change the volume yet. Reload the extension after you update Jarvis (the current extension version is 1.2.0).

The extension talks only to this Jarvis page. Jarvis sends an action only when you say or type a command in the chat, and it acts in the non-Jarvis tab you used last.

When the browser link is active, "open YouTube" or "open github.com" opens the new tab through the extension, so the browser's popup blocker does not stop it. Without the link, Jarvis uses a normal new tab and gives you a link if the browser blocks it.

Commands: "read this tab", "click Sign in", "type hello in the search box and press enter", "scroll down", "go back", "go forward", "reload", "list tabs", "next tab", "previous tab", "switch to tab 2", "close this tab", and video controls for the tab you used last: "pause the video", "play the video", "mute", "unmute", "turn the volume up", "turn the volume down", "set the volume to 40%" (also "press the play button"). The video controls work on pages that play video with a standard video player, such as YouTube. For an embedded YouTube video inside Jarvis, the same words control that player instead.

Chrome asks to let the extension read and change data on websites. Jarvis needs that access to click and type in the tab you choose. Some pages stay blocked by Chrome: browser settings, the Chrome Web Store, PDF viewers, and `file://` pages. The extension allows the Jarvis page on `localhost`, `*.freebuff.site`, and `*.agent37.app`. If you host Jarvis at another address, add it to `content_scripts.matches` in `extension/manifest.json` and reload the extension.

## Turn on the AI core

Jarvis needs a Baseten API key. Keep the key out of the browser and out of git. Pick one way to set it.

### Option A: Freebuff project secret (recommended)

1. Create a Baseten API key.
2. In Freebuff, open **Settings → Project settings → Secrets**.
3. Add a secret with the name `BASETEN_API_KEY` and your key as the value.
4. Restart the dev server.

Freebuff passes your project secrets to commands, from the next message after you save them. Freebuff also writes the secrets to `.env.local` and replaces that file when the secrets change. Do not edit `.env.local` by hand. It is in `.gitignore`.

The secret name `BASTENAPIKEYS` also works. That name is a typo that was used before. Prefer `BASETEN_API_KEY`.

### Option B: local `.env` file

1. Copy `.env.example` to `.env`.
2. Set `BASETEN_API_KEY=...` in `.env`.
3. Restart the dev server.

### Option C: local model server (no cloud key)

Set `OLLAMA_URL` (for example `http://127.0.0.1:11434`) and optionally `OLLAMA_MODEL` (default `llama3.2`). When both Baseten and Ollama are set, Baseten is tried first and Ollama is used if it fails.

### Which value wins

- A real environment variable wins over both files.
- `.env.local` wins over `.env`.
- A key with only spaces counts as missing.

### Check it works

After the restart, reload the page. The top bar should say "Neural link online", and the AI model box should show the model name instead of "Awaiting key".

### Server settings

Set these in a secret, `.env.local`, `.env`, or the environment:

- `BASETEN_API_KEY` (or the old typo `BASTENAPIKEYS`): Baseten key. Leave empty for local mode.
- `BASETEN_MODEL` (or `BASETEN_MODEL_ID`): defaults to `zai-org/GLM-5.3`.
- `BASETEN_API_URL`: defaults to `https://inference.baseten.co/v1/chat/completions`.
- `OLLAMA_URL`: optional local model server URL. Enables the Ollama provider.
- `OLLAMA_MODEL`: defaults to `llama3.2`.
- `APP_PASSWORD`: optional. When set, the chat and weather endpoints need this password. The page shows an unlock prompt; the password is kept only for the open tab.
- `PORT`: defaults to `3001`.

Limits: 30 chat requests per 5 minutes per IP, 60 weather requests per minute per IP, 30 page reads per minute per IP, 20 messages per request, and 700 output tokens per reply.

## Build and run for production

```bash
npm run build
npm start
```

The production server serves `dist/`. The service worker (offline shell) registers only in the production build. After changing files, stop the server, rebuild, and start it again.

## Host it as a website (Cloudflare Workers)

This repo also has a web-host version of the server for [Freebuff Sites](https://freebuff.com) (Cloudflare Workers). It has the same `/api/status`, `/api/chat`, `/api/weather`, and `/api/read` routes as the Node server, and it serves the built `dist/` site.

- `worker/index.mjs` is the Worker entry. It uses `server/assistant.mjs` and `server/reader-core.mjs` (no Node modules). Page reading checks host names with DNS over HTTPS instead of Node DNS.
- `server/reader.mjs` is the Node wrapper around `reader-core.mjs`. The local server still uses the system DNS resolver.
- `freebuff-site.json` is the deploy manifest: entry `worker/dist/worker.mjs`, static assets from `dist/`.
- `site.json` holds the site ID, preview URL, and live URL.

```bash
npm run build:web   # builds dist/ and worker/dist/worker.mjs
```

Secrets on the host (set them in the Sites panel, never in this repo):

- `BASETEN_API_KEY`: the AI key.
- `BASETEN_MODEL`: optional model override.
- `APP_PASSWORD`: the access password for the public site. Set it so other people cannot use your AI key.

Without `BASETEN_API_KEY` the hosted site runs in local mode (no AI). The Node server and the Worker share the same reply helpers. A key in the browser or in git is never needed.

## Your data

- Chats, preferences, and memory facts stay in this browser's local storage. They are not sent anywhere except as chat context to your AI provider.
- The access password is kept in session storage for the open tab only.
- The API key stays on the server and never reaches the browser.
- Jarvis does not ask for, see, or store your Spotify, Google, or other account passwords. App commands only open the public site in a new browser tab, using the login you already have in that browser.
- Without the browser extension, Jarvis cannot press play, pause, or next inside Spotify or YouTube tabs it opens. Pick a song or video on the page it opens. With the extension linked, Jarvis can open YouTube and play a video, then pause, play, mute, and unmute it. For YouTube, the embedded player inside Jarvis also supports play, pause, mute, and close by voice or text.
- Jarvis reads pages on the server. The page text is sent to your AI provider with the chat and is not stored on the server. YouTube captions may be unavailable; the server never downloads video or audio.

## Browser notes

- Voice input uses the Web Speech API. It works best in Chrome, Edge, or Safari. Firefox does not support speech recognition yet, so the app falls back to typed messages. The microphone requires `localhost` or HTTPS.
- The welcome screen asks for microphone access. If you skip it or block the prompt, use **Allow microphone** in Voice settings, or allow the mic in your browser's site settings and reload.
- Always-on mic, wake word, and voice interruption use the browser's speech recognition. Browsers may stop it after silence or restart it; Jarvis starts it again while the mode is on. It uses one continuous session for the wake word and the request, and pauses only while Jarvis thinks. Speech-service errors such as "no speech" or a network blip are retried without an error message. Keep the tab open, and use headphones so Jarvis does not hear its own voice. Always-on listening needs Chrome, Edge, or Safari with microphone access; phones may close the mic when the screen locks.
- Timers and reminders fire while the page is open. Browser notifications need permission.
- Weather comes from Open-Meteo and needs an internet connection from the server. Web page reading and YouTube page data also need internet access from the server.
