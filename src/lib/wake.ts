export type WakeParse =
  | { kind: 'none' }
  | { kind: 'wake' }
  | { kind: 'command'; command: string; polite: boolean };

const WAKE_PATTERN = /\b(?:(?:hey|hi|ok|okay)\s+)?jarvis\b/i;
const ENDING_PATTERN =
  /(?:^|\s)(?:please|pls|thanks(?:\s+(?:a\s+lot|very\s+much))?|thank\s*(?:you|u)?(?:\s+(?:very\s+much|a\s+lot))?|thankyou)(?:[\s,.!?;:]+)?$/i;

function restAfterWake(text: string, match: RegExpExecArray) {
  return text
    .slice(match.index + match[0].length)
    .replace(/^[\s,.!?;:]+/, '')
    .trim();
}

/** Removes "please", "pls", "thanks", "thank you", or "thank you very much" from the start or end. */
export function stripCommandEnding(text: string): { text: string; ended: boolean } {
  let next = text
    .trim()
    .replace(/^(?:please|pls)\s+/i, '')
    .trim();
  let ended = false;
  let match: RegExpExecArray | null;
  while ((match = ENDING_PATTERN.exec(next))) {
    ended = true;
    next = next
      .slice(0, match.index)
      .replace(/[\s,;:]+$/, '')
      .trim();
  }
  return { text: next, ended };
}

/**
 * Reads the speech heard since the recognition session opened.
 * Jarvis reacts only when "Hey Jarvis" is in the speech, and only takes words that come after it.
 * Polite words at the end ("please", "thanks", "thank you") are removed from the command.
 */
export function parseWakeSpeech(fullText: string): WakeParse {
  const match = WAKE_PATTERN.exec(fullText);
  if (!match) return { kind: 'none' };
  const raw = restAfterWake(fullText, match);
  const cleaned = stripCommandEnding(raw);
  if (!cleaned.text) return { kind: 'wake' };
  return { kind: 'command', command: cleaned.text, polite: cleaned.ended };
}
