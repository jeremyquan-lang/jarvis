import { useEffect, useState } from 'react';
import type { AnswerLength, Preferences, Tone } from '../types';
import { LANGUAGE_OPTIONS } from '../lib/commands';

const LENGTHS: { value: AnswerLength; label: string; hint: string }[] = [
  { value: 'brief', label: 'Brief', hint: 'One to three short sentences.' },
  { value: 'detailed', label: 'Detailed', hint: 'Longer answers with more depth.' },
];

const TONES: { value: Tone; label: string }[] = [
  { value: 'butler', label: 'Butler' },
  { value: 'direct', label: 'Direct' },
  { value: 'coach', label: 'Coach' },
];

type SettingsDialogProps = {
  preferences: Preferences;
  voiceAvailable: boolean;
  memory: string[];
  locked: boolean;
  unlocked: boolean;
  exportNote: string;
  onChange: (patch: Partial<Preferences>) => void;
  onAddMemory: (fact: string) => void;
  onRemoveMemory: (index: number) => void;
  onUnlock: (password: string) => void;
  onExport: (mode: 'copy' | 'download') => void;
  onClose: () => void;
};

export function SettingsDialog({
  preferences,
  voiceAvailable,
  memory,
  locked,
  unlocked,
  exportNote,
  onChange,
  onAddMemory,
  onRemoveMemory,
  onUnlock,
  onExport,
  onClose,
}: SettingsDialogProps) {
  const [fact, setFact] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Settings">
        <header className="dialog-head">
          <div>
            <div className="dialog-eyebrow">SYSTEM CONFIG</div>
            <h2 className="dialog-title">Settings</h2>
          </div>
          <button type="button" className="dialog-close" onClick={onClose} aria-label="Close settings">
            &times;
          </button>
        </header>

        <div className="dialog-body">
          <section className="dialog-section">
            <h3 className="dialog-section-title">Answer style</h3>

            <div className="field-label">Length</div>
            <div className="segmented" role="group" aria-label="Answer length">
              {LENGTHS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`seg-btn ${preferences.length === option.value ? 'is-active' : ''}`}
                  aria-pressed={preferences.length === option.value}
                  title={option.hint}
                  onClick={() => onChange({ length: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="field-label">Tone</div>
            <div className="segmented" role="group" aria-label="Answer tone">
              {TONES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`seg-btn ${preferences.tone === option.value ? 'is-active' : ''}`}
                  aria-pressed={preferences.tone === option.value}
                  onClick={() => onChange({ tone: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="field-label">Language</div>
            <select
              className="select-field"
              value={preferences.language}
              aria-label="Reply and voice language"
              onChange={(event) => onChange({ language: event.target.value })}
            >
              {LANGUAGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="field-hint">Jarvis replies in this language. The mic and voice use it too.</p>
          </section>

          <section className="dialog-section">
            <h3 className="dialog-section-title">Self-improvement</h3>
            <div className="field-label">Custom instructions</div>
            <textarea
              className="text-area"
              rows={3}
              maxLength={600}
              value={preferences.customInstructions}
              placeholder="For example: Use simple words. End every answer with one next step."
              aria-label="Custom instructions"
              onChange={(event) => onChange({ customInstructions: event.target.value })}
            />
            <p className="field-hint">
              Jarvis follows these in every chat. Also try saying "too long", "be more direct", or "improve yourself".
            </p>
          </section>

          <section className="dialog-section">
            <h3 className="dialog-section-title">Voice extras</h3>

            <div className="setting-row">
              <div>
                <div className="setting-title">Always-on mic</div>
                <p className="setting-desc">Mic stays on. Jarvis replies only after you say "Hey Jarvis", then your request.</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={preferences.alwaysListen}
                aria-label="Always-on mic"
                disabled={!voiceAvailable}
                onClick={() =>
                  onChange(
                    preferences.alwaysListen
                      ? { alwaysListen: false }
                      : { alwaysListen: true, autoListen: false, wakeWord: false },
                  )
                }
              >
                <span className="sr-only">{preferences.alwaysListen ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Wake word while idle</div>
                <p className="setting-desc">Say "Hey Jarvis" only while idle. Off while Always-on mic or Hands-free is on.</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={preferences.wakeWord}
                aria-label="Wake word while idle"
                disabled={!voiceAvailable || preferences.autoListen || preferences.alwaysListen}
                onClick={() => onChange({ wakeWord: !preferences.wakeWord, ...(preferences.wakeWord ? {} : { alwaysListen: false }) })}
              >
                <span className="sr-only">{preferences.wakeWord ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Interrupt by voice</div>
                <p className="setting-desc">Start talking while Jarvis speaks to cut it off. Use headphones to avoid echo.</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={preferences.bargeIn}
                aria-label="Interrupt by voice"
                disabled={!voiceAvailable}
                onClick={() => onChange({ bargeIn: !preferences.bargeIn })}
              >
                <span className="sr-only">{preferences.bargeIn ? 'On' : 'Off'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-title">Sound cues</div>
                <p className="setting-desc">A small chime when the mic opens and when a timer ends.</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={preferences.soundCues}
                aria-label="Sound cues"
                onClick={() => onChange({ soundCues: !preferences.soundCues })}
              >
                <span className="sr-only">{preferences.soundCues ? 'On' : 'Off'}</span>
              </button>
            </div>

            {!voiceAvailable && <p className="field-hint">Voice input needs Chrome, Edge, or Safari.</p>}
            {voiceAvailable && preferences.autoListen && (
              <p className="field-hint">Turn off Hands-free to use Always-on mic or the wake word.</p>
            )}
            {voiceAvailable && preferences.alwaysListen && (
              <p className="field-hint">Say "Hey Jarvis", then your request. End with "please" or "thanks" to send it at once; otherwise Jarvis sends it after 5 seconds of quiet. It drops words like "please" or "thanks" from the request. Keep this tab open, and use headphones so Jarvis does not hear its own voice.</p>
            )}
          </section>

          <section className="dialog-section">
            <h3 className="dialog-section-title">Memory</h3>
            {memory.length === 0 ? (
              <p className="field-hint">Nothing saved yet. Say "remember that ..." or add a fact here.</p>
            ) : (
              <ul className="memory-list">
                {memory.map((item, index) => (
                  <li key={`${index}-${item}`} className="memory-chip">
                    <span>{item}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveMemory(index)}
                      aria-label={`Forget ${item}`}
                    >
                      &times;
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="memory-form"
              onSubmit={(event) => {
                event.preventDefault();
                const next = fact.trim();
                if (!next) return;
                onAddMemory(next);
                setFact('');
              }}
            >
              <input
                type="text"
                className="text-field"
                value={fact}
                maxLength={200}
                placeholder="Add a fact Jarvis should remember"
                aria-label="New memory fact"
                onChange={(event) => setFact(event.target.value)}
              />
              <button type="submit" className="small-btn" disabled={!fact.trim()}>
                Add
              </button>
            </form>
          </section>

          {locked && (
            <section className="dialog-section">
              <h3 className="dialog-section-title">Access</h3>
              {unlocked ? (
                <p className="field-hint">Unlocked for this tab.</p>
              ) : (
                <form
                  className="memory-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!password) return;
                    onUnlock(password);
                    setPassword('');
                  }}
                >
                  <input
                    type="password"
                    className="text-field"
                    value={password}
                    placeholder="Access password"
                    aria-label="Access password"
                    autoComplete="current-password"
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button type="submit" className="small-btn" disabled={!password}>
                    Unlock
                  </button>
                </form>
              )}
            </section>
          )}

          <section className="dialog-section">
            <h3 className="dialog-section-title">Conversation</h3>
            <div className="dialog-actions">
              <button type="button" className="small-btn" onClick={() => onExport('copy')}>
                Copy chat
              </button>
              <button type="button" className="small-btn" onClick={() => onExport('download')}>
                Download .txt
              </button>
            </div>
            {exportNote && (
              <p className="field-hint" role="status">
                {exportNote}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
