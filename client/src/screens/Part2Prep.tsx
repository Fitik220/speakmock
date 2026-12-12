import { useTitle } from '../engine/useTitle';
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { CueCard } from '../components/CueCard';
import { NotesBox } from '../components/NotesBox';
import { TimerRing } from '../components/TimerRing';
import { Button } from '../components/Button';
import { TIMING } from '../engine/machine';
import { test, useSession } from '../engine/session';
import { examinerSpeaking, examinerText } from '../engine/selectors';
import { useSettings } from '../store/settings';
import s from './Part2.module.css';

export default function Part2Prep() {
  useTitle('Part 2');
  const state = useSession((st) => st.state)!;
  const practice = useSettings((st) => st.showQuestionText);
  const t = state.turn;
  const prepping = t.type === 'prep';
  const fallback = t.type === 'examiner' && t.fallback;
  const total = TIMING.P2_PREP_MS / 1000;
  const remaining = prepping ? Math.max(0, (t.endsAt - state.clock) / 1000) : total;

  return (
    <div className="page">
      <Header center={<PartStepper current={2} />}>
        <TestHeaderActions />
      </Header>

      <main className={`${s.main} ${s.prepMain}`}>
        <section className={s.cardCol}>
          <div className={s.intro}>
            <span className="eyebrow">Your cue card</span>
            <p className={s.introText}>You have one minute to prepare. Make notes if you wish.</p>
          </div>
          <CueCard card={state.plan.card} variant="full" />
          <NotesBox mode="edit" value={state.notes} onChange={test.setNotes} />
        </section>

        <aside className={s.timerAside}>
          <span className={s.timerLabel}>Preparation time</span>
          <TimerRing remaining={remaining} total={total} />
          {prepping ? (
            <p className={s.timerText}>
              Recording starts automatically when the timer ends. You'll then speak for up to 2
              minutes.
            </p>
          ) : (
            <p className={s.timerText} aria-live="polite">
              {state.paused
                ? 'Paused'
                : fallback || practice
                  ? examinerText(state)
                  : examinerSpeaking(state)
                    ? 'The examiner is introducing Part 2…'
                    : ''}
            </p>
          )}
          {fallback ? (
            <Button variant="outlineDark" size="lg" block onClick={() => test.continue()}>
              Continue
            </Button>
          ) : (
            <Button
              variant="outlineDark"
              size="lg"
              block
              disabled={!prepping || state.paused}
              onClick={() => test.ready()}
            >
              I'm ready — start speaking
            </Button>
          )}
        </aside>
      </main>
    </div>
  );
}
