import { Link } from 'react-router-dom';
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { TimerPill } from '../components/TimerPill';
import { ExaminerBar } from '../components/ExaminerBar';
import { MicButton } from '../components/MicButton';
import { Waveform } from '../components/Waveform';
import { ProgressDots } from '../components/ProgressDots';
import { mockPart1 as m } from '../data/mock';
import { MicBlockedScreen } from '../components/MicBlockedScreen';
import { NoInputWarning } from '../components/NoInputWarning';
import { useMicrophone } from '../audio/useMicrophone';
import { useAnswerRecording } from '../audio/useAnswerRecording';
import { useElapsed } from '../audio/useLevel';
import { formatTime } from '../engine/format';
import s from './Interview.module.css';

export default function Part1() {
  const mic = useMicrophone({ active: true });
  const answer = useAnswerRecording();
  const elapsed = useElapsed(answer.startedAt);
  const recording = answer.recording;

  if (mic.permission === 'denied' || mic.permission === 'unsupported') {
    return <MicBlockedScreen part={1} reason={mic.permission} />;
  }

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
          onToggle={answer.toggle}
          elapsed={formatTime(elapsed / 1000)}
          above={
            recording && answer.noInput ? (
              <NoInputWarning />
            ) : recording ? (
              <Waveform heights={m.wave} boxHeight={44} live />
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
