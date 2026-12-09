import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { TimerPill } from '../components/TimerPill';
import { ExaminerBar } from '../components/ExaminerBar';
import { MicButton } from '../components/MicButton';
import { ButtonLink } from '../components/Button';
import { Waveform } from '../components/Waveform';
import { mockPart1, mockPart3 as m } from '../data/mock';
import { MicBlockedScreen } from '../components/MicBlockedScreen';
import { NoInputWarning } from '../components/NoInputWarning';
import { useMicrophone } from '../audio/useMicrophone';
import { useAnswerRecording } from '../audio/useAnswerRecording';
import { useElapsed } from '../audio/useLevel';
import { formatTime } from '../engine/format';
import s from './Interview.module.css';

export default function Part3() {
  const mic = useMicrophone({ active: true });
  const answer = useAnswerRecording();
  const elapsed = useElapsed(answer.startedAt);
  const recording = answer.recording;

  if (mic.permission === 'denied' || mic.permission === 'unsupported') {
    return <MicBlockedScreen part={3} reason={mic.permission} />;
  }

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
          onToggle={answer.toggle}
          elapsed={formatTime(elapsed / 1000)}
          gap={16}
          above={
            recording ? (
              answer.noInput ? (
                <NoInputWarning />
              ) : (
                <Waveform heights={mockPart1.wave} boxHeight={44} live />
              )
            ) : undefined
          }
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
