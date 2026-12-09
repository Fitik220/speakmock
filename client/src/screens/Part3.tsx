import { useState } from 'react';
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { TimerPill } from '../components/TimerPill';
import { ExaminerBar } from '../components/ExaminerBar';
import { MicButton } from '../components/MicButton';
import { ButtonLink } from '../components/Button';
import { mockPart3 as m } from '../data/mock';
import s from './Interview.module.css';

export default function Part3() {
  // Design shows the idle state by default.
  const [recording, setRecording] = useState(false);

  return (
    <div className="page">
      <Header center={<PartStepper current={3} />}>
        <TestHeaderActions timer={<TimerPill elapsed={m.partElapsed} total={m.partTotal} />} />
      </Header>

      <main className={`${s.main} ${s.main3}`}>
        <div className={s.meta}>
          <span className="eyebrow">Discussion · {m.topic}</span>
          <span className={s.sub}>Linked to your Part 2 topic · question {m.questionNumber}</span>
        </div>

        <ExaminerBar label="Examiner is asking…" />

        <h1 className={s.q3}>{m.question}</h1>
        <span className={s.note3}>
          Tip: give a reason, an example, and compare — longer answers are expected here than in
          Part 1.
        </span>

        <MicButton
          recording={recording}
          onToggle={() => setRecording((r) => !r)}
          elapsed={m.answerElapsed}
          gap={16}
        />
      </main>

      <footer className={s.footer}>
        <span className={s.sub}>Part 3 · last part of the test</span>
        <ButtonLink to="/results" variant="dark" size="md" className={s.finish}>
          Finish test &amp; see results
        </ButtonLink>
      </footer>
    </div>
  );
}
