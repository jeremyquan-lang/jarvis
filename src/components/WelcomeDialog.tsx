import { useState } from 'react';
import type { MicPermission } from '../types';

type WelcomeDialogProps = {
  voiceSupported: boolean;
  micPermission: MicPermission;
  onRequestMic: () => Promise<string | null>;
  onClose: () => void;
};

export function WelcomeDialog({ voiceSupported, micPermission, onRequestMic, onClose }: WelcomeDialogProps) {
  const [busy, setBusy] = useState(false);
  const [micMessage, setMicMessage] = useState<string | null>(null);
  const granted = micPermission === 'granted';

  async function handlePrimary() {
    if (busy) return;
    if (!voiceSupported || granted) {
      onClose();
      return;
    }
    setBusy(true);
    setMicMessage(null);
    const problem = await onRequestMic();
    setBusy(false);
    if (problem) setMicMessage(problem);
    else onClose();
  }

  return (
    <div className="dialog-backdrop" role="presentation">
      <div className="dialog dialog-narrow" role="dialog" aria-modal="true" aria-label="Welcome">
        <header className="dialog-head">
          <div>
            <div className="dialog-eyebrow">MARK VII // READY</div>
            <h2 className="dialog-title">Welcome to J.A.R.V.I.S.</h2>
          </div>
        </header>
        <div className="dialog-body">
          <p className="welcome-text">A voice-first assistant that lives in your browser. Here is how to start.</p>
          <ul className="welcome-list">
            <li>
              <strong>Microphone:</strong>{' '}
              {!voiceSupported
                ? 'This browser has no voice input. You can type your messages.'
                : granted
                  ? 'Microphone access is allowed.'
                  : 'Jarvis needs microphone access for voice input. Your browser will ask you to allow it.'}
            </li>
            <li>
              <strong>Talk:</strong> tap the core or the mic, or hold <kbd>Space</kbd>, then speak. Tap again, or release
              Space, to send.
            </li>
            <li>
              <strong>Always-on mic:</strong> the mic stays on by default. Say "Hey Jarvis", then your request. End with
              "please" or "thanks" to send it at once, or Jarvis sends it after 5 seconds of quiet. Jarvis ignores other
              speech. Turn it off in Voice settings or Settings.
            </li>
            <li>
              <strong>AI core:</strong> the top bar says "Neural link online" when your key is active. Without a key,
              Jarvis still tells the time and date, tells jokes and facts, and sets timers.
            </li>
            <li>
              <strong>Small commands:</strong> say "set a timer for 5 minutes", "remember that I prefer short answers",
              "open YouTube", "play jazz on Spotify", or paste a link to summarize it.
            </li>
          </ul>
          {micMessage && (
            <p className="welcome-error" role="alert">
              {micMessage}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="small-btn is-primary" onClick={() => void handlePrimary()} disabled={busy}>
              {!voiceSupported || granted
                ? 'Begin'
                : busy
                  ? 'Waiting for permission…'
                  : micPermission === 'denied'
                    ? 'Try microphone again'
                    : 'Allow microphone & begin'}
            </button>
            {voiceSupported && !granted && (
              <button type="button" className="small-btn is-ghost" onClick={onClose} disabled={busy}>
                Continue without voice
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
