import { Link } from 'react-router-dom';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useAudioContextState } from '../audio/audioContext';
import { QUALITY_PRESETS } from '../audio/quality';
import { useRecentSound } from '../audio/useLevel';
import { useMicrophone } from '../audio/useMicrophone';
import { requestMic } from '../audio/micManager';
import { resolveVoice, speak, useEnglishVoices, VOICE_GROUPS, voiceGroup } from '../audio/voices';
import {
  DEFAULT_DEVICE_ID,
  SPEECH_RATES,
  useSettings,
  type RecordingQuality,
} from '../store/settings';
import { Button } from './Button';
import { CheckCircleIcon, CloseIcon, InfoIcon } from './icons';
import { LevelMeter } from './LevelMeter';
import { MicBlocked } from './MicBlocked';
import { MicTest } from './MicTest';
import { previewVoice, PREVIEW_LINE, stopPreview } from '../engine/examiner';
import s from './SettingsModal.module.css';

/** Pre-rendered examiner voices (public/audio/{id}). */
const EXAMINER_VOICES = [
  { id: 'harry', label: 'Male · Harry' },
  { id: 'emily', label: 'Female · Emily' },
];

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className={s.toggleRow}>
      <span className={s.toggleText}>
        <span id={`${id}-l`}>{label}</span>
        <span className={s.hint} id={`${id}-h`}>
          {hint}
        </span>
      </span>
      <span className={s.switchHit}>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-l`}
          aria-describedby={`${id}-h`}
          className={s.switch}
          onClick={() => onChange(!checked)}
        />
      </span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={s.section} aria-labelledby={id}>
      <h3 className={s.sectionTitle} id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Body is only mounted while open, so the mic is held only while visible. */
function SettingsBody() {
  const mic = useMicrophone({ active: true });
  const ctxState = useAudioContextState((st) => st.state);
  const heard = useRecentSound(mic.status === 'live');
  const settings = useSettings();
  const voices = useEnglishVoices();
  const voice = resolveVoice(voices, settings.voiceURI);

  // Stop any preview when the modal closes.
  useEffect(() => stopPreview, []);

  const blocked = mic.permission === 'denied' || mic.permission === 'unsupported';

  return (
    <>
      <Section title="Microphone">
        {blocked ? (
          <MicBlocked reason={mic.permission as 'denied' | 'unsupported'} variant="panel" />
        ) : mic.permission !== 'granted' ? (
          // No prompt on open: the browser asks only when the user chooses to check.
          <div className={s.micAsk}>
            <span className={s.hint}>
              {mic.requesting
                ? 'Choose “Allow” in your browser’s prompt'
                : (mic.error ?? 'We’ll ask for microphone access when you check it.')}
            </span>
            <Button variant="secondary" disabled={mic.requesting} onClick={() => void requestMic()}>
              Check microphone
            </Button>
          </div>
        ) : (
          <>
            <label className={s.field}>
              Input device
              <select
                className={s.select}
                value={settings.deviceId}
                disabled={!mic.devices.length}
                onChange={(e) => mic.selectDevice(e.target.value)}
              >
                <option value={DEFAULT_DEVICE_ID}>
                  {mic.defaultLabel ? `Default — ${mic.defaultLabel}` : 'System default'}
                </option>
                {mic.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <LevelMeter live={mic.status === 'live'} />
            <div className={s.status} role="status">
              {heard ? (
                <>
                  <CheckCircleIcon />
                  <span style={{ color: 'var(--c-success)' }}>Microphone is working</span>
                </>
              ) : (
                <>
                  <InfoIcon />
                  <span style={{ color: 'var(--c-text-2)' }}>
                    {mic.status === 'opening'
                      ? 'Waiting for microphone access…'
                      : mic.error
                        ? mic.error
                        : ctxState === 'suspended'
                          ? 'Click anywhere to start the level check'
                          : 'Say something to test your microphone'}
                  </span>
                </>
              )}
            </div>
            <MicTest />
          </>
        )}
      </Section>

      <Section title="Recording quality">
        <div className={s.pills} role="radiogroup" aria-label="Recording quality">
          {(Object.keys(QUALITY_PRESETS) as RecordingQuality[]).map((q) => (
            <button
              key={q}
              type="button"
              role="radio"
              aria-checked={settings.quality === q}
              className={`${s.pill} ${settings.quality === q ? s.pillOn : ''}`}
              onClick={() => settings.set('quality', q)}
            >
              {QUALITY_PRESETS[q].label}
            </button>
          ))}
        </div>
        <span className={s.hint}>{QUALITY_PRESETS[settings.quality].description}</span>
      </Section>

      <Section title="Examiner voice">
        <div className={s.field}>
          <span id="examiner-voice-label">Voice</span>
          <div className={s.pills} role="radiogroup" aria-labelledby="examiner-voice-label">
            {EXAMINER_VOICES.map((v) => (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={settings.examinerVoice === v.id}
                className={`${s.pill} ${settings.examinerVoice === v.id ? s.pillOn : ''}`}
                onClick={() => settings.set('examinerVoice', v.id)}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <div className={s.field}>
          <span id="rate-label">Speaking speed</span>
          <div className={s.pills} role="radiogroup" aria-labelledby="rate-label">
            {SPEECH_RATES.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={settings.rate === r}
                className={`${s.pill} ${settings.rate === r ? s.pillOn : ''}`}
                onClick={() => settings.set('rate', r)}
              >
                {r === 1 ? '1.0×' : `${r}×`}
              </button>
            ))}
          </div>
        </div>
        <label className={s.field}>
          Volume
          <span className={s.row}>
            <input
              type="range"
              className={s.range}
              min={0}
              max={1}
              step={0.05}
              value={settings.volume}
              onChange={(e) => settings.set('volume', Number(e.target.value))}
            />
            <span className={s.rangeValue}>{Math.round(settings.volume * 100)}%</span>
          </span>
        </label>
        <div className={s.row}>
          <Button
            variant="secondary"
            onClick={() =>
              void previewVoice(settings.examinerVoice).then((ok) => {
                // No audio files (e.g. not built yet) → preview the fallback voice.
                if (!ok)
                  speak(PREVIEW_LINE.text, { voice, rate: settings.rate, volume: settings.volume });
              })
            }
          >
            Preview voice
          </Button>
        </div>
      </Section>

      <Section title="Fallback voice">
        <span className={s.hint}>
          The browser's own voice, used only if the examiner's recordings can't be played.
        </span>
        <label className={s.field}>
          Browser voice
          <select
            className={s.select}
            value={voice?.voiceURI ?? ''}
            disabled={!voices.length}
            onChange={(e) => settings.set('voiceURI', e.target.value || null)}
          >
            {!voices.length && (
              <option value="">No English voices available in this browser</option>
            )}
            {VOICE_GROUPS.map((g) => {
              const list = voices.filter((v) => voiceGroup(v) === g);
              if (!list.length) return null;
              const label =
                g === 'Other'
                  ? 'Other English'
                  : g === 'UK'
                    ? 'UK English'
                    : g === 'US'
                      ? 'US English'
                      : 'Australian English';
              return (
                <optgroup key={g} label={label}>
                  {list.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </label>
        <div className={s.row}>
          <Button
            variant="secondary"
            disabled={!('speechSynthesis' in window)}
            onClick={() => {
              stopPreview();
              speak(PREVIEW_LINE.text, { voice, rate: settings.rate, volume: settings.volume });
            }}
          >
            Preview browser voice
          </Button>
        </div>
      </Section>

      <Section title="During the test">
        <Toggle
          label="Practice mode"
          hint="Show the question text and allow pausing. Off = exam mode: listen only."
          checked={settings.showQuestionText}
          onChange={(v) => settings.set('showQuestionText', v)}
        />
        <Toggle
          label="Auto-stop on silence"
          hint="Finish the answer after 4 seconds of silence."
          checked={settings.autoStopOnSilence}
          onChange={(v) => settings.set('autoStopOnSilence', v)}
        />
        <Toggle
          label="Start answering automatically"
          hint="Recording starts as soon as the examiner finishes the question."
          checked={settings.autoStartAnswer}
          onChange={(v) => settings.set('autoStartAnswer', v)}
        />
        <Toggle
          label="Keyboard shortcuts"
          hint="Space starts and stops an answer, R repeats the question."
          checked={settings.hotkeys}
          onChange={(v) => settings.set('hotkeys', v)}
        />
      </Section>
    </>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!open && d.open) d.close();
  }, [open]);

  // Explicit focus trap (native modal <dialog> still lets Tab reach browser UI).
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
      (el) => el.offsetParent !== null,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={ref}
      className={s.dialog}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      // Esc fires "cancel" — route it through our state so focus returns properly.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop click
      }}
    >
      <div className={s.head}>
        <h2 className={s.title} id={titleId}>
          Settings
        </h2>
        <button
          type="button"
          className={s.iconBtn}
          aria-label="Close settings"
          onClick={onClose}
          data-autofocus
        >
          <CloseIcon />
        </button>
      </div>
      <div className={s.body}>{open && <SettingsBody />}</div>
      <div className={s.foot}>
        <Link to="/privacy" className={s.privacy} onClick={onClose}>
          Privacy and your data
        </Link>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </dialog>
  );
}
