// The examiner's voice: a promise-based queue over speechSynthesis.
// speak() resolves when the line has been spoken and rejects when speech is
// unavailable (no API, no English voice, synthesis error) — the engine then
// shows the text with a Continue button instead.
import { resolveVoice } from '../audio/voices';
import { useSettings } from '../store/settings';

const VOICES_WAIT_MS = 1500;

let unavailable = false;
let queue: Promise<void> = Promise.resolve();
let generation = 0;

const supported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const english = () =>
  speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));

/** Chrome fills the voice list asynchronously. */
function waitForVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = english();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      speechSynthesis.removeEventListener('voiceschanged', done);
      window.clearTimeout(timer);
      resolve(english());
    };
    const timer = window.setTimeout(done, VOICES_WAIT_MS);
    speechSynthesis.addEventListener('voiceschanged', done);
  });
}

async function speakNow(text: string, gen: number): Promise<void> {
  if (!supported() || unavailable) throw new Error('speech unavailable');
  const voices = await waitForVoices();
  if (!voices.length) {
    unavailable = true;
    throw new Error('no English voices');
  }
  if (gen !== generation) return; // cancelled while waiting
  const { voiceURI, rate, volume } = useSettings.getState();
  const voice = resolveVoice(voices, voiceURI);

  await new Promise<void>((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    u.rate = rate;
    u.volume = volume;
    // Chrome sometimes never fires onend — resolve after a generous estimate.
    const words = text.split(/\s+/).length;
    const guard = window.setTimeout(finish, ((words / 2.2) * 1000) / rate + 4000);
    function finish() {
      window.clearTimeout(guard);
      resolve();
    }
    u.onend = finish;
    u.onerror = (e) => {
      window.clearTimeout(guard);
      // cancel() reports "interrupted"/"canceled" — not a failure of the voice.
      if (e.error === 'interrupted' || e.error === 'canceled') resolve();
      else reject(new Error(e.error));
    };
    speechSynthesis.speak(u);
  });
}

export const examiner = {
  /** Queue a line. Lines are spoken one after another. */
  speak(text: string): Promise<void> {
    const gen = generation;
    const p = queue.then(() => (gen === generation ? speakNow(text, gen) : undefined));
    queue = p.catch(() => {});
    return p;
  },
  /** Stop speaking and drop everything queued. */
  cancel(): void {
    generation++;
    queue = Promise.resolve();
    if (supported()) speechSynthesis.cancel();
  },
  /** Voices may appear later (e.g. after an OS voice install) — allow a retry. */
  resetAvailability(): void {
    unavailable = false;
  },
};
