import type { TestMode } from '@shared/index';
import { Header, HistoryLink } from '../components/Header';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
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
import { DEFAULT_DEVICE_ID, useSettings } from '../store/settings';
import type { TestLength } from '../engine/plan';
import { bank, RANDOM_CARD } from '../engine/plan';
import { discardSaved, startTest, useSession } from '../engine/session';
import { partNumber, ROUTE_OF_STAGE } from '../engine/selectors';
import { resumeSaved } from '../engine/session';
import { api, ApiError } from '../api/client';
import { useTitle } from '../engine/useTitle';
import { Link } from 'react-router-dom';
import s from './Start.module.css';

const MODES: { id: TestMode; label: string }[] = [
  { id: 'full', label: 'Full test · 3 parts' },
  { id: 'p1', label: 'Part 1 only' },
  { id: 'p2', label: 'Part 2 only' },
  { id: 'p3', label: 'Part 3 only' },
];

/** The live level on Start switches off after this long without user activity. */
const IDLE_RELEASE_MS = 60_000;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ago`;
}

/** Current time, refreshed every 30 s (for "6 min ago"). */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Holds the mic for the level check; drops it after a minute of inactivity. */
function useIdleMicCheck() {
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!checking) return;
    let timer = window.setTimeout(() => setChecking(false), IDLE_RELEASE_MS);
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setChecking(false), IDLE_RELEASE_MS);
    };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, bump));
    };
  }, [checking]);
  return [checking, setChecking] as const;
}

const LENGTHS: { id: TestLength; label: string; time: string }[] = [
  { id: 'quick', label: 'Quick', time: '~10 min' },
  { id: 'full', label: 'Full exam', time: '11–14 min' },
];

const PARTS: Record<TestLength, { title: string; desc: string }[]> = {
  quick: [
    { title: 'Part 1 · Interview', desc: '2–3 min, 6 short questions about you' },
    { title: 'Part 2 · Long turn', desc: '1 min to prepare, up to 2 min to talk' },
    { title: 'Part 3 · Discussion', desc: '3–5 min, 5 deeper, abstract questions' },
  ],
  full: [
    { title: 'Part 1 · Interview', desc: '4–5 min, about you and two everyday topics' },
    { title: 'Part 2 · Long turn', desc: '1 min to prepare, up to 2 min to talk' },
    { title: 'Part 3 · Discussion', desc: '4–5 min, deeper, abstract questions' },
  ],
};

export default function Start() {
  useTitle();
  const [mode, setMode] = useState<TestMode>('full');
  const [cardId, setCardId] = useState<string>(RANDOM_CARD);
  const practice = useSettings((st) => st.showQuestionText);
  const length = useSettings((st) => st.testLength);
  const setSetting = useSettings((st) => st.set);
  const saved = useSession((st) => st.saved);
  const now = useNow();
  const location = useLocation();
  const resumeRef = useRef<HTMLDivElement>(null);

  // Sent here by a test URL without a running test → point at the Resume card.
  const fromTest = !!(location.state as { from?: string } | null)?.from;
  useEffect(() => {
    if (fromTest && saved) resumeRef.current?.focus();
  }, [fromTest, saved]);

  const navigate = useNavigate();
  // The mic opens only on "Check microphone" / Start test — never by itself.
  const [checking, setChecking] = useIdleMicCheck();
  const mic = useMicrophone({ active: checking });
  const live = mic.status === 'live';
  const heard = useRecentSound(live);
  const ctxState = useAudioContextState((st) => st.state);
  const blocked = mic.permission === 'denied' || mic.permission === 'unsupported';
  const [starting, setStarting] = useState(false);
  /** Server refused to start (daily limit, …) — shown above the Start button. */
  const [startError, setStartError] = useState<string | null>(null);
  const blockedRef = useRef<HTMLDivElement>(null);
  /** The daily budget is spent (or unknown: then we try anyway). */
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    let live = true;
    api.status().then(
      (r) => live && setClosed(!r.acceptingTests),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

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
    setStartError(null);
    const result = await requestMic(); // denied → no new prompt, just re-reads permissions
    if (result === 'granted') {
      try {
        const state = await startTest({ mode, cardId });
        navigate(ROUTE_OF_STAGE[state.stage]);
      } catch (e) {
        setStartError(e instanceof ApiError ? e.message : 'Could not start the test. Try again.');
      }
    } else if (result === 'denied' || result === 'unsupported') showBlocked();
    setStarting(false);
  };

  const onResume = () => {
    const state = resumeSaved();
    if (state) navigate(ROUTE_OF_STAGE[state.stage]);
  };

  const checkMic = async () => {
    setChecking(true);
    const result = await requestMic();
    if (result === 'denied' || result === 'unsupported') showBlocked();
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
          <HistoryLink />
          <SettingsButton />
        </div>
      </Header>

      <main className={s.main}>
        <section className={s.intro}>
          {saved && (
            <div
              ref={resumeRef}
              tabIndex={-1}
              className={s.resume}
              role="region"
              aria-label="Unfinished test"
            >
              <div className={s.resumeText}>
                <span className={s.resumeTitle}>You have an unfinished test</span>
                <span className={s.resumeSub}>
                  It continues from the start of the question you were on.
                </span>
              </div>
              <div className={s.resumeActions}>
                <Button onClick={onResume}>
                  Resume test (Part {partNumber(saved.state.stage)}, {ago(now - saved.savedAt)})
                </Button>
                <Button variant="secondary" onClick={discardSaved}>
                  Discard
                </Button>
              </div>
            </div>
          )}
          <div className={s.heading}>
            <span className="eyebrow">Mock test</span>
            <h1 className={s.h1}>Speaking Mock Test</h1>
            <p className={s.lead}>
              {length === 'quick'
                ? 'Three parts, about 10 minutes — a little shorter than the real exam.'
                : 'Three parts, 11–14 minutes — as long as the real exam.'}{' '}
              The examiner's voice asks every question — answer out loud.
            </p>
          </div>

          <div className={s.parts}>
            {PARTS[length].map((p) => (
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

          {mode !== 'p2' && (
            <fieldset className={s.modeBlock}>
              <legend className={s.modeLabel}>Length</legend>
              <div className={s.modes}>
                {LENGTHS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={length === l.id}
                    className={`${s.mode} ${length === l.id ? s.modeOn : ''}`}
                    onClick={() => setSetting('testLength', l.id)}
                  >
                    {mode === 'full' ? `${l.label} · ${l.time}` : l.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {mode !== 'p1' && (
            <label className={s.device}>
              {mode === 'p3' ? 'Discussion topic' : 'Part 2 topic'}
              <select
                className={s.select}
                value={cardId}
                onChange={(e) => setCardId(e.target.value)}
              >
                <option value={RANDOM_CARD}>Random topic</option>
                {bank.cueCards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title.replace(/\.$/, '')}
                  </option>
                ))}
              </select>
            </label>
          )}

          <fieldset className={s.modeBlock}>
            <legend className={s.modeLabel}>Style</legend>
            <div className={s.modes}>
              {[
                { on: true, label: 'Practice' },
                { on: false, label: 'Exam' },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={practice === o.on}
                  className={`${s.mode} ${practice === o.on ? s.modeOn : ''}`}
                  onClick={() => setSetting('showQuestionText', o.on)}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <span className={s.styleHint}>
              {practice
                ? 'Question text on screen, and you can pause the test.'
                : 'Like the real exam: listen to the questions, no pausing.'}
            </span>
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
              {mic.permission === 'granted' && !checking ? (
                <div className={s.meterPlaceholder}>
                  <Button variant="secondary" onClick={() => void checkMic()}>
                    Check microphone
                  </Button>
                </div>
              ) : mic.permission === 'granted' ? (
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
              <MicTest onRecord={() => setChecking(true)} />
            </>
          )}
          {closed && !startError && (
            <div className={s.startError} role="status">
              <InfoIcon />
              <span>We're at capacity today, please try again tomorrow.</span>
            </div>
          )}
          {startError && (
            <div className={s.startError} role="alert">
              <InfoIcon />
              <span>{startError}</span>
            </div>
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
            ) : starting ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Starting…
              </>
            ) : (
              <>
                Start test
                <ArrowRightIcon />
              </>
            )}
          </Button>
          <span className={s.footnote}>
            {mode !== 'full'
              ? 'Find a quiet place'
              : length === 'quick'
                ? 'Takes about 10 minutes · find a quiet place'
                : 'Takes 11–14 minutes · find a quiet place'}
          </span>
        </aside>
      </main>
      <footer className={s.pageFoot}>
        <span>An AI estimate, not an official IELTS score.</span>
        <Link to="/privacy" className={s.footLink}>
          Privacy
        </Link>
      </footer>
    </div>
  );
}
