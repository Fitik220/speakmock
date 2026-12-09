import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { CueCard } from '../components/CueCard';
import { NotesBox } from '../components/NotesBox';
import { Waveform } from '../components/Waveform';
import { ButtonLink } from '../components/Button';
import { mockCueCard, mockPart2 as m } from '../data/mock';
import { formatTime } from '../engine/format';
import { useTestStore } from '../engine/testStore';
import { MicBlockedScreen } from '../components/MicBlockedScreen';
import { useMicrophone } from '../audio/useMicrophone';
import s from './Part2.module.css';

export default function Part2Speak() {
  const notes = useTestStore((st) => st.notes);
  // Live waveform only — the timed recording itself is the test engine (Stage 3).
  const mic = useMicrophone({ active: true });
  const pct = Math.round((m.speakElapsed / m.speakTotal) * 100);

  if (mic.permission === 'denied' || mic.permission === 'unsupported') {
    return <MicBlockedScreen part={2} reason={mic.permission} />;
  }

  return (
    <div className="page">
      <Header center={<PartStepper current={2} />}>
        <TestHeaderActions />
      </Header>

      <main className={s.main}>
        <section className={s.sideCol}>
          <CueCard card={mockCueCard} variant="compact" />
          <NotesBox mode="read" value={notes} />
        </section>

        <section className={s.speakPanel}>
          <div className={s.recBadge} role="status">
            <span className={s.recDot} />
            Recording
          </div>
          <div className={s.clock}>
            <span className={s.bigTime} role="timer">
              {formatTime(m.speakElapsed)}
            </span>
            <span className={s.clockSub}>
              of {formatTime(m.speakTotal)} — keep talking until the examiner stops you
            </span>
          </div>
          <div className={s.progress}>
            <div
              className={s.track}
              role="progressbar"
              aria-label="Speaking time"
              aria-valuemin={0}
              aria-valuemax={m.speakTotal}
              aria-valuenow={m.speakElapsed}
            >
              <div className={s.fill} style={{ width: `${pct}%` }} />
            </div>
            <div className={s.scale}>
              <span>0:00</span>
              <span>1:00 · good minimum</span>
              <span>2:00</span>
            </div>
          </div>
          <Waveform heights={m.wave} boxHeight={48} live />
          <ButtonLink to="/part3" variant="dark" size="lg" className={s.finish}>
            <span className={s.stopSquare} />
            Finish answer
          </ButtonLink>
        </section>
      </main>
    </div>
  );
}
