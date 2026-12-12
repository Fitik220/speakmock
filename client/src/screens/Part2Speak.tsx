import { useTitle } from '../engine/useTitle';
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { CueCard } from '../components/CueCard';
import { NotesBox } from '../components/NotesBox';
import { Waveform } from '../components/Waveform';
import { Button } from '../components/Button';
import { NoInputWarning } from '../components/NoInputWarning';
import { WAVE_LONG_TURN } from '../data/waves';
import { formatTime } from '../engine/format';
import { TIMING } from '../engine/machine';
import { test, useSession } from '../engine/session';
import { answerElapsedMs, examinerText } from '../engine/selectors';
import { useTestHotkeys } from '../engine/useTestHotkeys';
import { InterviewScreen } from './Interview';
import s from './Part2.module.css';

export default function Part2Speak() {
  useTitle('Part 2');
  const stage = useSession((st) => st.state?.stage);
  return stage === 'p2roundoff' ? <InterviewScreen part={2} /> : <LongTurn />;
}

function LongTurn() {
  const state = useSession((st) => st.state)!;
  const noInput = useSession((st) => st.noInput);
  const t = state.turn;
  const recording = t.type === 'answering';
  const fallback = t.type === 'examiner' && t.fallback;
  const total = TIMING.P2_SPEAK_MS / 1000;
  const elapsed = answerElapsedMs(state) / 1000;
  const pct = Math.min(100, Math.round((elapsed / total) * 100));

  useTestHotkeys({
    onSpace: () => {
      if (recording && !state.paused) test.stopAnswer('user');
    },
  });

  return (
    <div className="page">
      <Header center={<PartStepper current={2} />}>
        <TestHeaderActions />
      </Header>

      <main className={s.main}>
        <section className={s.sideCol}>
          <CueCard card={state.plan.card} variant="compact" />
          <NotesBox mode="read" value={state.notes} />
        </section>

        <section className={s.speakPanel}>
          <div className={`${s.recBadge} ${recording ? '' : s.recIdle}`} role="status">
            <span className={s.recDot} />
            {state.paused ? 'Paused' : recording ? 'Recording' : 'Get ready…'}
          </div>
          <div className={s.clock}>
            <span className={s.bigTime} role="timer">
              {formatTime(elapsed)}
            </span>
            <span className={s.clockSub}>
              {recording
                ? `of ${formatTime(total)} — keep talking until the examiner stops you`
                : (examinerText(state) ?? '')}
            </span>
          </div>
          <div className={s.progress}>
            <div
              className={s.track}
              role="progressbar"
              aria-label="Speaking time"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={Math.round(elapsed)}
            >
              <div className={s.fill} style={{ width: `${pct}%` }} />
            </div>
            <div className={s.scale}>
              <span>0:00</span>
              <span>1:00 · good minimum</span>
              <span>2:00</span>
            </div>
          </div>
          {recording && noInput ? (
            <NoInputWarning />
          ) : (
            <Waveform heights={WAVE_LONG_TURN} boxHeight={48} live={recording} />
          )}
          {fallback ? (
            <Button variant="dark" size="lg" className={s.finish} onClick={() => test.continue()}>
              Continue
            </Button>
          ) : (
            <Button
              variant="dark"
              size="lg"
              className={s.finish}
              disabled={!recording || state.paused}
              onClick={() => test.stopAnswer('user')}
            >
              <span className={s.stopSquare} />
              Finish answer
            </Button>
          )}
        </section>
      </main>
    </div>
  );
}
