// Whisper invents text on silence ("Thank you for watching"). Such results
// are stored as stt.status = "empty" ("Couldn't hear anything").
import type { SttResult } from '../providers/stt/types.js';

/**
 * Measured on Groq's whisper-large-v3-turbo: no_speech_prob is 0 even for pure
 * silence, so this check only helps with other models / providers. The known
 * phrases below do the real work.
 */
export const NO_SPEECH_THRESHOLD = 0.6;

const KNOWN = new Set([
  'thank you for watching',
  'thanks for watching',
  'thank you',
  'thank you very much',
  'you',
]);

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export type EmptyReason = 'blank' | 'noSpeech' | 'knownPhrase';

/**
 * Why the result should be treated as "nothing was said", or null if it is real
 * speech. Known phrases count for any audio length, but only when they are the
 * WHOLE answer: 12 s of silence also comes back as "Thank you.".
 */
export function emptyReason({
  text,
  segments,
}: Pick<SttResult, 'text' | 'segments'>): EmptyReason | null {
  const whole = norm(text);
  if (!whole) return 'blank';
  if (segments.length && segments.every((s) => (s.noSpeechProb ?? 0) > NO_SPEECH_THRESHOLD)) {
    return 'noSpeech';
  }
  // Long silence can repeat the phrase, one per segment.
  const spoken = segments.map((s) => norm(s.text)).filter(Boolean);
  if (KNOWN.has(whole) || (spoken.length > 0 && spoken.every((t) => KNOWN.has(t)))) {
    return 'knownPhrase';
  }
  return null;
}
