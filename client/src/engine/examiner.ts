// The examiner's voice. Every line is pre-rendered (public/audio/{voice}/{id}.mp3,
// see server/scripts/tts-build.ts) and played through an HTMLAudioElement.
// Fallbacks: no file (or stale text) → speechSynthesis → reject, and the engine
// shows the text with a Continue button.
import { resolveVoice } from '../audio/voices';
import { useSettings } from '../store/settings';
import { textHash, type AudioManifest } from './lines';
import type { Line } from './script';

const AUDIO_BASE = `${import.meta.env.BASE_URL}audio/`;
const VOICES_WAIT_MS = 1500;
const PRELOAD_KEEP = 6;

// ── manifest ───────────────────────────────────────────────────────────
let manifestP: Promise<AudioManifest | null> | null = null;
export function loadManifest(): Promise<AudioManifest | null> {
  manifestP ??= fetch(`${AUDIO_BASE}manifest.json`)
    .then((r) => (r.ok ? (r.json() as Promise<AudioManifest>) : null))
    .catch(() => null);
  return manifestP;
}

function fileFor(m: AudioManifest | null, voiceId: string, line: Line): string | null {
  const e = m?.lines[voiceId]?.[line.id];
  // A file rendered for an older text must not be played.
  return e && e.hash === textHash(line.text) ? `${AUDIO_BASE}${e.file}` : null;
}

// ── HTMLAudioElement playback ──────────────────────────────────────────
const preloaded = new Map<string, HTMLAudioElement>();
let current: { el: HTMLAudioElement; stop: () => void } | null = null;

function audioFor(url: string): HTMLAudioElement {
  const el = preloaded.get(url) ?? new Audio(url);
  preloaded.delete(url);
  el.preload = 'auto';
  return el;
}

function applySettings(el: HTMLAudioElement) {
  const { rate, volume } = useSettings.getState();
  el.volume = volume;
  el.playbackRate = rate;
  el.preservesPitch = true; // speed changes without the chipmunk effect
}

function playUrl(url: string, gen: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (gen !== generation) return resolve();
    const el = audioFor(url);
    applySettings(el);
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      el.onended = el.onerror = null;
      if (current?.el === el) current = null;
      if (err) reject(err);
      else resolve();
    };
    el.onended = () => done();
    el.onerror = () => done(new Error('audio failed to load'));
    current = {
      el,
      stop: () => {
        el.pause();
        done(); // cancelled — not a failure
      },
    };
    el.currentTime = 0;
    el.play().catch((e: Error) => done(e));
  });
}

// ── speechSynthesis fallback ───────────────────────────────────────────
let synthUnavailable = false;
const synthSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const englishVoices = () =>
  speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));

function waitForVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = englishVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      speechSynthesis.removeEventListener('voiceschanged', done);
      window.clearTimeout(timer);
      resolve(englishVoices());
    };
    const timer = window.setTimeout(done, VOICES_WAIT_MS);
    speechSynthesis.addEventListener('voiceschanged', done);
  });
}

async function speakSynth(text: string, gen: number): Promise<void> {
  if (!synthSupported() || synthUnavailable) throw new Error('speech unavailable');
  const voices = await waitForVoices();
  if (!voices.length) {
    synthUnavailable = true;
    throw new Error('no English voices');
  }
  if (gen !== generation) return;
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
      if (e.error === 'interrupted' || e.error === 'canceled') resolve();
      else reject(new Error(e.error));
    };
    speechSynthesis.speak(u);
  });
}

// ── public API ─────────────────────────────────────────────────────────
let queue: Promise<void> = Promise.resolve();
let generation = 0;

async function speakNow(line: Line, gen: number): Promise<void> {
  const url = fileFor(await loadManifest(), useSettings.getState().examinerVoice, line);
  if (gen !== generation) return;
  if (url) {
    try {
      return await playUrl(url, gen);
    } catch {
      // missing file / decode error / autoplay refused → browser voice
    }
  }
  return speakSynth(line.text, gen);
}

export const examiner = {
  /** Queue a line; resolves when it has been said, rejects if no voice works. */
  speak(line: Line): Promise<void> {
    const gen = generation;
    const p = queue.then(() => (gen === generation ? speakNow(line, gen) : undefined));
    queue = p.catch(() => {});
    return p;
  },
  /** Fetch the audio of upcoming lines so there is no gap between them. */
  preload(lines: Line[]): void {
    void loadManifest().then((m) => {
      const voiceId = useSettings.getState().examinerVoice;
      for (const line of lines) {
        const url = fileFor(m, voiceId, line);
        if (!url || preloaded.has(url)) continue;
        const el = new Audio();
        el.preload = 'auto';
        el.src = url;
        preloaded.set(url, el);
        // Keep the cache small.
        while (preloaded.size > PRELOAD_KEEP) preloaded.delete(preloaded.keys().next().value!);
      }
    });
  },
  /** Stop speaking and drop everything queued. */
  cancel(): void {
    generation++;
    queue = Promise.resolve();
    current?.stop();
    if (synthSupported()) speechSynthesis.cancel();
  },
  /** Voices may appear later (e.g. after an OS voice install) — allow a retry. */
  resetAvailability(): void {
    synthUnavailable = false;
  },
};

/** Settings → "Preview": one line in the given pre-rendered voice. */
export const PREVIEW_LINE: Line = {
  id: 'p2-intro-1',
  text: "Now, in Part 2, I'm going to give you a topic.",
};

// Preview has its own player: it must never cut off the running examiner.
let previewEl: HTMLAudioElement | null = null;

export function stopPreview(): void {
  previewEl?.pause();
  previewEl = null;
}

export async function previewVoice(voiceId: string): Promise<boolean> {
  stopPreview();
  const url = fileFor(await loadManifest(), voiceId, PREVIEW_LINE);
  if (!url) return false;
  const el = new Audio(url);
  applySettings(el);
  previewEl = el;
  return el.play().then(
    () => true,
    () => false,
  );
}
