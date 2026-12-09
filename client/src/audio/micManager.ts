// Single owner of the microphone stream. Screens "acquire" the mic while they
// need it and "release" it on unmount; when nobody holds it, tracks are
// stopped so the browser's recording indicator turns off.
import { create } from 'zustand';
import { DEFAULT_DEVICE_ID, useSettings } from '../store/settings';
import { toast } from '../store/toast';
import { getAudioContext } from './audioContext';
import { ANALYSER_FFT_SIZE, MIC_RELEASE_GRACE_MS } from './constants';
import { readRms } from './levels';
import { audioConstraints } from './quality';

export type MicPermission = 'prompt' | 'granted' | 'denied' | 'unsupported';
export type MicStatus = 'idle' | 'opening' | 'live' | 'error';

export interface MicDevice {
  deviceId: string;
  label: string;
}

export interface MicState {
  permission: MicPermission;
  /** Real input devices (Chrome's "default"/"communications" pseudo-devices removed). */
  devices: MicDevice[];
  /** Label of the system default device if the browser exposes it (Chrome/Edge). */
  defaultLabel: string | null;
  stream: MediaStream | null;
  analyser: AnalyserNode | null;
  status: MicStatus;
  error: string | null;
}

export const useMic = create<MicState>(() => ({
  permission: 'prompt',
  devices: [],
  defaultLabel: null,
  stream: null,
  analyser: null,
  status: 'idle',
  error: null,
}));

const get = useMic.getState;
const set = useMic.setState;

let holders = 0;
let releaseTimer: number | undefined;
let generation = 0;
let source: MediaStreamAudioSourceNode | null = null;
let initialized = false;
/** deviceId → label, so we can name a device after it disappears. */
const knownLabels = new Map<string, string>();

export function isMicSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== 'undefined' &&
    typeof AudioContext !== 'undefined'
  );
}

// ── init ───────────────────────────────────────────────────────────────
export function initMic(): void {
  if (initialized) return;
  initialized = true;
  if (!isMicSupported()) {
    set({ permission: 'unsupported' });
    return;
  }

  // Permissions API: Chrome/Edge/Firefox, Safari 16+. Not fatal if missing.
  navigator.permissions
    ?.query({ name: 'microphone' as PermissionName })
    .then((status) => {
      const apply = () => {
        const p = status.state as MicPermission;
        set({ permission: p });
        if (p === 'granted') void refreshDevices(false);
        // Permission revoked while open → drop the stream.
        if (p === 'denied') closeStream();
        // Unblocked in site settings while a screen is waiting → open now.
        if (p !== 'denied' && holders > 0 && !get().stream) void openStream();
      };
      apply();
      status.addEventListener('change', apply);
    })
    .catch(() => {});

  navigator.mediaDevices.addEventListener('devicechange', () => {
    void refreshDevices(true);
  });
  void refreshDevices(false);

  // Hot-swap the stream when the device or quality preset changes.
  useSettings.subscribe((s, prev) => {
    if ((s.deviceId !== prev.deviceId || s.quality !== prev.quality) && holders > 0) {
      void openStream();
    }
  });
}

// ── devices ────────────────────────────────────────────────────────────
/** Labels are empty until permission is granted — call again after getUserMedia. */
export async function refreshDevices(notifyOnLoss: boolean): Promise<void> {
  if (!isMicSupported()) return;
  let all: MediaDeviceInfo[];
  try {
    all = await navigator.mediaDevices.enumerateDevices();
  } catch {
    return;
  }
  const inputs = all.filter((d) => d.kind === 'audioinput');
  const def = inputs.find((d) => d.deviceId === 'default');
  const devices = inputs
    .filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  const hasLabels = inputs.some((d) => d.label);
  if (hasLabels) devices.forEach((d) => knownLabels.set(d.deviceId, d.label));

  set({
    devices: hasLabels ? devices : [],
    defaultLabel: def?.label ? def.label.replace(/^Default\s*-\s*/i, '') : null,
  });

  // Selected device unplugged → fall back to default.
  const selected = useSettings.getState().deviceId;
  if (
    hasLabels &&
    selected !== DEFAULT_DEVICE_ID &&
    !devices.some((d) => d.deviceId === selected)
  ) {
    const name = knownLabels.get(selected);
    useSettings.getState().set('deviceId', DEFAULT_DEVICE_ID); // triggers reopen if held
    if (notifyOnLoss) {
      toast(
        `${name ? `“${name}”` : 'Your microphone'} was disconnected — switched to the default microphone`,
      );
    }
  }
}

// ── stream lifecycle ───────────────────────────────────────────────────
function closeStream(): void {
  generation++;
  const { stream } = get();
  stream?.getTracks().forEach((t) => t.stop());
  source?.disconnect();
  source = null;
  set({ stream: null, analyser: null, status: 'idle' });
}

async function openStream(): Promise<void> {
  if (!isMicSupported()) return;
  const myGen = ++generation;
  const { deviceId, quality } = useSettings.getState();
  const exact = deviceId !== DEFAULT_DEVICE_ID ? deviceId : undefined;

  // Stop the previous stream first: some systems refuse two captures of one device.
  const old = get().stream;
  old?.getTracks().forEach((t) => t.stop());
  source?.disconnect();
  source = null;
  set({ status: 'opening', error: null, stream: null, analyser: null });

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(quality, exact) });
  } catch (err) {
    if (myGen !== generation) return;
    const name = (err as DOMException)?.name;
    if ((name === 'OverconstrainedError' || name === 'NotFoundError') && exact) {
      // The saved device is gone — retry with the default one.
      const label = knownLabels.get(exact);
      useSettings.getState().set('deviceId', DEFAULT_DEVICE_ID);
      toast(
        `${label ? `“${label}”` : 'Selected microphone'} is not available — using the default microphone`,
      );
      return; // settings subscription reopens
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      // Chrome also throws NotAllowedError when the prompt is merely dismissed —
      // ask the Permissions API whether it is really blocked.
      let p: MicPermission = 'denied';
      try {
        const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
        if (st && st.state === 'prompt') p = 'prompt';
      } catch {
        /* keep denied */
      }
      set({
        permission: p,
        status: 'error',
        error: p === 'prompt' ? 'Microphone access was dismissed.' : null,
      });
      return;
    }
    set({
      status: 'error',
      error:
        name === 'NotFoundError'
          ? 'No microphone found. Plug one in and try again.'
          : name === 'NotReadableError'
            ? 'The microphone is busy — close other apps that use it and try again.'
            : 'Could not open the microphone.',
    });
    return;
  }

  // Released (or superseded) while the prompt was open.
  if (myGen !== generation || holders === 0) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }

  const ctx = getAudioContext();
  let analyser: AnalyserNode | null = null;
  try {
    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = ANALYSER_FFT_SIZE;
    analyser.smoothingTimeConstant = 0.2;
    source.connect(analyser); // not connected to destination — no echo
  } catch {
    // e.g. sample-rate mismatch in some browsers: recording still works, level doesn't.
    source = null;
  }

  // Device yanked / OS revoked access → reopen (falls back to default if needed).
  stream.getAudioTracks().forEach((t) =>
    t.addEventListener('ended', () => {
      if (get().stream === stream && holders > 0) {
        void refreshDevices(true).then(() => {
          if (get().stream === stream) void openStream();
        });
      }
    }),
  );

  set({ stream, analyser, status: 'live', permission: 'granted', error: null });
  void refreshDevices(false); // labels are available now
}

/** Hold the mic open. Returns the release function. */
export function acquireMic(): () => void {
  initMic();
  holders++;
  window.clearTimeout(releaseTimer);
  const st = get();
  if (
    st.permission !== 'unsupported' &&
    st.permission !== 'denied' &&
    !st.stream &&
    st.status !== 'opening'
  ) {
    void openStream();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders === 0) {
      window.clearTimeout(releaseTimer);
      releaseTimer = window.setTimeout(() => {
        if (holders === 0) closeStream();
      }, MIC_RELEASE_GRACE_MS);
    }
  };
}

/** "Try again" on the blocked screen. */
export function retryMic(): void {
  if (holders > 0) void openStream();
}

// ── level bus: one rAF loop shared by every meter/waveform ─────────────
type LevelListener = (rms: number) => void;
const levelListeners = new Set<LevelListener>();
let rafId = 0;

function tick() {
  const { analyser } = get();
  const rms = analyser ? readRms(analyser) : 0;
  levelListeners.forEach((l) => l(rms));
  rafId = levelListeners.size ? requestAnimationFrame(tick) : 0;
}

export function subscribeLevel(listener: LevelListener): () => void {
  levelListeners.add(listener);
  if (!rafId) rafId = requestAnimationFrame(tick);
  return () => {
    levelListeners.delete(listener);
    if (!levelListeners.size && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
}
