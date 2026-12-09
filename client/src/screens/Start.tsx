import type { TestMode } from '@shared/index';
import { Header } from '../components/Header';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRightIcon, CheckCircleIcon, InfoIcon } from '../components/icons';
import { LevelMeter } from '../components/LevelMeter';
import { MicBlocked } from '../components/MicBlocked';
import { MicTest } from '../components/MicTest';
import { SettingsButton } from '../components/SettingsButton';
import { Button } from '../components/Button';
import { useAudioContextState } from '../audio/audioContext';
import { useRecentSound } from '../audio/useLevel';
import { useMicrophone } from '../audio/useMicrophone';
import { requestMic } from '../audio/micManager';
import { DEFAULT_DEVICE_ID } from '../store/settings';
import { useTestStore } from '../engine/testStore';
import s from './Start.module.css';

const MODES: { id: TestMode; label: string; to: string }[] = [
  { id: 'full', label: 'Full test · 3 parts', to: '/part1' },
  { id: 'p1', label: 'Part 1 only', to: '/part1' },
  { id: 'p2', label: 'Part 2 only', to: '/part2/prep' },
  { id: 'p3', label: 'Part 3 only', to: '/part3' },
];

const PARTS = [
  { title: 'Part 1 · Interview', desc: '4–5 min of short questions about you' },
  { title: 'Part 2 · Long turn', desc: '1 min to prepare, up to 2 min to talk' },
  { title: 'Part 3 · Discussion', desc: '4–5 min of deeper, abstract questions' },
];

export default function Start() {
  const mode = useTestStore((st) => st.mode);
  const setMode = useTestStore((st) => st.setMode);
  const startTo = MODES.find((m) => m.id === mode)?.to ?? '/part1';

  const navigate = useNavigate();
  // Holds the mic only while permission is granted — never prompts on load.
  const mic = useMicrophone({ active: true });
  const live = mic.status === 'live';
  const heard = useRecentSound(live);
  const ctxState = useAudioContextState((st) => st.state);
  const blocked = mic.permission === 'denied' || mic.permission === 'unsupported';
  const [starting, setStarting] = useState(false);
  const blockedRef = useRef<HTMLDivElement>(null);

  // Bring the instructions into view once they are rendered (after the
  // permission state flips to denied).
  const [focusBlocked, setFocusBlocked] = useState(0);
  const showBlocked = () => setFocusBlocked((n) => n + 1);
  useEffect(() => {
    if (!focusBlocked || !blocked) return;
    const el = blockedRef.current;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
  }, [focusBlocked, blocked]);

  // First action that needs the mic: prompt → wait for the answer → go.
  const onStart = async () => {
    if (starting) return;
    if (mic.permission === 'unsupported') return showBlocked();
    setStarting(true);
    const result = await requestMic(); // denied → no new prompt, just re-reads permissions
    setStarting(false);
    if (result === 'granted') navigate(startTo);
    else if (result === 'denied' || result === 'unsupported') showBlocked();
  };

  const statusText = mic.error
    ? mic.error
    : !live
      ? 'Connecting to your microphone…'
      : ctxState === 'suspended'
        ? 'Click anywhere to start the level check'
        : 'Say something to test your microphone';

  return (
    <div className="page">
      <Header roomy>
        <div className={s.headRight}>
          <span className={s.tagline}>IELTS Speaking · Academic &amp; General</span>
          <SettingsButton />
        </div>
      </Header>

      <main className={s.main}>
        <section className={s.intro}>
          <div className={s.heading}>
            <span className="eyebrow">Mock test</span>
            <h1 className={s.h1}>Speaking Mock Test</h1>
            <p className={s.lead}>
              Three parts, 11–14 minutes, timed exactly like the real exam. The examiner's voice
              asks every question — answer out loud.
            </p>
          </div>

          <div className={s.parts}>
            {PARTS.map((p) => (
              <div key={p.title} className={s.partCard}>
                <span className={s.partTitle}>{p.title}</span>
                <span className={s.partDesc}>{p.desc}</span>
              </div>
            ))}
          </div>

          <fieldset className={s.modeBlock}>
            <legend className={s.modeLabel}>Mode</legend>
            <div className={s.modes}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={mode === m.id}
                  className={`${s.mode} ${mode === m.id ? s.modeOn : ''}`}
                  onClick={() => setMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </fieldset>

          <ul className={s.tips}>
            <li>
              <span className={s.bullet} />
              Tap the mic once to start answering, tap again when you finish
            </li>
            <li>
              <span className={s.bullet} />
              In Parts 1 and 3 you can ask the examiner to repeat a question
            </li>
            <li>
              <span className={s.bullet} />
              Your score and feedback appear after Part 3
            </li>
          </ul>
        </section>

        <aside className={s.aside}>
          <div className={s.asideHead}>
            <h2 className={s.h2}>Microphone check</h2>
            <p className={s.asideText}>Say “Hello, my name is…” and watch the level move.</p>
          </div>
          {blocked ? (
            <div ref={blockedRef} tabIndex={-1} className={s.blockedWrap}>
              <MicBlocked reason={mic.permission as 'denied' | 'unsupported'} variant="panel" />
            </div>
          ) : (
            <>
              {mic.permission === 'granted' ? (
                <>
                  <LevelMeter live={live} />
                  {heard ? (
                    <div className={s.ok} role="status">
                      <CheckCircleIcon />
                      Microphone is working
                    </div>
                  ) : (
                    <div className={`${s.ok} ${s.waiting}`} role="status">
                      <InfoIcon />
                      {statusText}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className={s.meterPlaceholder}>
                    {mic.requesting
                      ? 'Choose “Allow” in your browser’s prompt'
                      : 'We’ll ask for microphone access when you start'}
                  </div>
                  {mic.error && (
                    <div className={`${s.ok} ${s.waiting}`} role="status">
                      <InfoIcon />
                      {mic.error}
                    </div>
                  )}
                </>
              )}
              <label className={s.device}>
                Input device
                <select
                  className={s.select}
                  value={mic.selectedDeviceId}
                  disabled={!mic.devices.length}
                  onChange={(e) => mic.selectDevice(e.target.value)}
                >
                  <option value={DEFAULT_DEVICE_ID}>
                    {mic.defaultLabel ? `Default — ${mic.defaultLabel}` : 'Default microphone'}
                  </option>
                  {mic.devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <MicTest />
            </>
          )}
          <Button
            size="xl"
            block
            className={s.startBtn}
            onClick={() => void onStart()}
            disabled={starting}
            aria-busy={starting}
          >
            {starting && mic.requesting ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Waiting for microphone permission…
              </>
            ) : (
              <>
                Start test
                <ArrowRightIcon />
              </>
            )}
          </Button>
          <span className={s.footnote}>Takes about 14 minutes · find a quiet place</span>
        </aside>
      </main>
    </div>
  );
}
