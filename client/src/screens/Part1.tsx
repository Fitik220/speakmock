import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { TimerPill } from '../components/TimerPill';
import { ExaminerBar } from '../components/ExaminerBar';
import { MicButton } from '../components/MicButton';
import { Waveform } from '../components/Waveform';
import { ProgressDots } from '../components/ProgressDots';
import { mockPart1 as m } from '../data/mock';
import s from './Interview.module.css';

export default function Part1() {
  // Design shows the recording state by default.
  const [recording, setRecording] = useState(true);

  return (
    <div className="page">
      <Header center={<PartStepper current={1} />}>
        <TestHeaderActions timer={<TimerPill elapsed={m.partElapsed} total={m.partTotal} />} />
      </Header>

      <main className={s.main}>
        <div className={s.meta}>
          <span className="eyebrow">Topic · {m.topic}</span>
          <span className={s.sub}>
            Question {m.questionIndex} of {m.questionsInTopic}
          </span>
        </div>

        <ExaminerBar label="Examiner" />

        <h1 className={s.q1}>{m.question}</h1>
        <span className={s.note1}>Practice mode · question text shown</span>

        <MicButton
          recording={recording}
          onToggle={() => setRecording((r) => !r)}
          elapsed={m.answerElapsed}
          above={
            recording ? (
              <Waveform heights={m.wave} boxHeight={44} />
            ) : (
              <div className={s.waveSlot} />
            )
          }
        />
      </main>

      <footer className={s.footer}>
        <div className={s.progress}>
          <ProgressDots total={8} done={3} />
          Part 1 · question {m.overallIndex} of ~{m.overallTotal}
        </div>
        <Link to="/part2/prep" className={s.skip}>
          Skip to Part 2 (demo) →
        </Link>
      </footer>
    </div>
  );
}
