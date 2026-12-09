// Single owner of the microphone stream.
//
// Permission is only ever requested from a user action (requestMic): Start
// test, a mic/record button, opening Settings. Screens "acquire" the mic while
// they need it, but acquiring never prompts — it only opens the stream once
// permission is already granted. When nobody holds the mic, tracks are stopped
// so the browser's recording indicator turns off.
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
  /** True while the browser's permission prompt is (probably) on screen. */
  requesting: boolean;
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
  requesting: false,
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
let pendingOpen: Promise<void> | null = null;
let initialized = false;
/** Whether the Permissions API can report the microphone state (not in older Safari). */
let permissionsApi = false;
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

// ── permission ─────────────────────────────────────────────────────────
function applyPermission(p: MicPermission): void {
  set({ permission: p });
  if (p === 'granted') {
    void refreshDevices(false);
    // Granted elsewhere (other tab, site settings) while a screen holds the mic.
    if (holders > 0 && !get().stream && get().status !== 'opening') void openStream();
  }
  // Revoked while open → drop the stream.
  if (p === 'denied') closeStream();
}

/** Re-reads navigator.permissions (no prompt). Returns the current state. */
export async function refreshPermission(): Promise<MicPermission> {
  if (!isMicSupported()) return 'unsupported';
  try {
    const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (st) {
      permissionsApi = true;
      applyPermission(st.state as MicPermission);
    }
  } catch {
    // Safari < 16 etc.: unknown until we try getUserMedia from a user action.
  }
  return get().permission;
}

// ── init (no prompts, no getUserMedia) ─────────────────────────────────
export function initMic(): void {
  if (initialized) return;
  initialized = true;
  if (!isMicSupported()) {
    set({ permission: 'unsupported' });
    return;
  }

  navigator.permissions
    ?.query({ name: 'microphone' as PermissionName })
    .then((status) => {
      permissionsApi = true;
      applyPermission(status.state as MicPermission);
      status.addEventListener('change', () => applyPermission(status.state as MicPermission));
    })
    .catch(() => {});

  navigator.mediaDevices.addEventListener('devicechange', () => {
    void refreshDevices(true);
  });
  void refreshDevices(false); // enumerateDevices never prompts

  // Hot-swap the stream when the device or quality preset changes.
  useSettings.subscribe((s, prev) => {
    if ((s.deviceId !== prev.deviceId || s.quality !== prev.quality) && get().stream) {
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
    useSettings.getState().set('deviceId', DEFAULT_DEVICE_ID); // triggers reopen if open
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

/** Calls getUserMedia. May show the browser prompt — only reach this from a user action
 *  or when permission is already granted. */
function openStream(): Promise<void> {
  pendingOpen = doOpen().finally(() => {
    pendingOpen = null;
  });
  return pendingOpen;
}

async function doOpen(): Promise<void> {
  if (!isMicSupported()) return;
  const myGen = ++generation;
  const { deviceId, quality } = useSettings.getState();
  const exact = deviceId !== DEFAULT_DEVICE_ID ? deviceId : undefined;

  // Stop the previous stream first: some systems refuse two captures of one device.
  const old = get().stream;
  old?.getTracks().forEach((t) => t.stop());
  source?.disconnect();
  source = null;
  // The prompt only appears when permission isn't granted yet.
  set({
    status: 'opening',
    error: null,
    stream: null,
    analyser: null,
    requesting: get().permission !== 'granted',
  });

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints(quality, exact),
    });
  } catch (err) {
    if (myGen !== generation) return;
    set({ requesting: false });
    const name = (err as DOMException)?.name;
    if ((name === 'OverconstrainedError' || name === 'NotFoundError') && exact) {
      // The saved device is gone — retry with the default one.
      const label = knownLabels.get(exact);
      useSettings.getState().set('deviceId', DEFAULT_DEVICE_ID);
      toast(
        `${label ? `“${label}”` : 'Selected microphone'} is not available — using the default microphone`,
      );
      return openStream();
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      // Chrome also throws NotAllowedError when the prompt is merely dismissed —
      // ask the Permissions API whether it is really blocked.
      let p: MicPermission = 'denied';
      if (permissionsApi) {
        try {
          const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (st.state === 'prompt') p = 'prompt';
        } catch {
          /* keep denied */
        }
      }
      set({
        permission: p,
        status: 'error',
        error: p === 'prompt' ? 'Microphone access is needed to start the test.' : null,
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
    set({ requesting: false, permission: 'granted', status: 'idle' });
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

  set({
    stream,
    analyser,
    status: 'live',
    permission: 'granted',
    requesting: false,
    error: null,
  });
  void refreshDevices(false); // labels are available now
}

/**
 * Hold the mic open while a screen needs it. Never prompts: the stream opens
 * only if permission is already granted (otherwise call requestMic from a
 * user action). Returns the release function.
 */
export function acquireMic(): () => void {
  initMic();
  holders++;
  window.clearTimeout(releaseTimer);
  const st = get();
  if (st.permission === 'granted' && !st.stream && st.status !== 'opening') void openStream();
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

/**
 * Ask for the microphone from a user action. Shows the browser prompt if the
 * permission is still "prompt"; with "denied" it does not retry (unless
 * `force`, used by "Try again"). Resolves to the resulting permission —
 * 'granted' means a live stream is ready.
 */
export async function requestMic({ force = false } = {}): Promise<MicPermission> {
  initMic();
  if (!isMicSupported()) return 'unsupported';
  // Re-read first: the user may have changed it in site settings.
  await refreshPermission();
  if (get().permission === 'denied' && !force) return 'denied';
  if (get().stream) return 'granted';

  // Hold briefly so the stream survives until the next screen acquires it.
  const release = acquireMic();
  if (!get().stream) await (pendingOpen ?? openStream());
  release();
  return get().stream ? 'granted' : get().permission;
}

/** "Try again" on the blocked screen: re-read permissions and repeat getUserMedia. */
export function retryMic(): Promise<MicPermission> {
  return requestMic({ force: true });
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
