import type { TestMode } from '@shared/index';
import { Header } from '../components/Header';
import { ButtonLink } from '../components/Button';
import { ArrowRightIcon, CheckCircleIcon } from '../components/icons';
import { mockMicActiveBars, mockMicLevels } from '../data/mock';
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

  return (
    <div className="page">
      <Header roomy>
        <span className={s.tagline}>IELTS Speaking · Academic &amp; General</span>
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
          {/* Static level — real AnalyserNode meter in Stage 2. */}
          <div className={s.meter} aria-hidden="true">
            {mockMicLevels.map((h, i) => (
              <span
                key={i}
                className={`${s.meterBar} ${i < mockMicActiveBars ? s.meterOn : ''}`}
                style={{ height: h }}
              />
            ))}
          </div>
          <div className={s.ok} role="status">
            <CheckCircleIcon />
            Microphone is working
          </div>
          <label className={s.device}>
            Input device
            <select className={s.select}>
              <option>Default — Built-in microphone</option>
            </select>
          </label>
          <ButtonLink to={startTo} size="xl" block>
            Start test
            <ArrowRightIcon />
          </ButtonLink>
          <span className={s.footnote}>Takes about 14 minutes · find a quiet place</span>
        </aside>
      </main>
    </div>
  );
}
