import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { CueCard } from '../components/CueCard';
import { NotesBox } from '../components/NotesBox';
import { TimerRing } from '../components/TimerRing';
import { ButtonLink } from '../components/Button';
import { mockCueCard, mockPart2 } from '../data/mock';
import { useTestStore } from '../engine/testStore';
import s from './Part2.module.css';

export default function Part2Prep() {
  const notes = useTestStore((st) => st.notes);
  const setNotes = useTestStore((st) => st.setNotes);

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
          <CueCard card={mockCueCard} variant="full" />
          <NotesBox mode="edit" value={notes} onChange={setNotes} />
        </section>

        <aside className={s.timerAside}>
          <span className={s.timerLabel}>Preparation time</span>
          <TimerRing remaining={mockPart2.prepRemaining} total={mockPart2.prepTotal} />
          <p className={s.timerText}>
            Recording starts automatically when the timer ends. You'll then speak for up to 2
            minutes.
          </p>
          <ButtonLink to="/part2/speak" variant="outlineDark" size="lg" block>
            I'm ready — start speaking
          </ButtonLink>
        </aside>
      </main>
    </div>
  );
}
