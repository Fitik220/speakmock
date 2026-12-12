// Question-and-answer screen: Part 1, Part 3 and the Part 2 round-off question.
// Everything shown comes from the engine state; buttons only send events.
import { Header, TestHeaderActions } from '../components/Header';
import { PartStepper } from '../components/PartStepper';
import { TimerPill } from '../components/TimerPill';
import { ExaminerBar } from '../components/ExaminerBar';
import { MicButton } from '../components/MicButton';
import { Waveform } from '../components/Waveform';
import { ProgressDots } from '../components/ProgressDots';
import { NoInputWarning } from '../components/NoInputWarning';
import { Button } from '../components/Button';
import { WAVE_INTERVIEW } from '../data/waves';
import { formatTime } from '../engine/format';
import { P1_QUESTIONS } from '../engine/plan';
import { test, useSession } from '../engine/session';
import {
  answerElapsedMs,
  canRepeat,
  examinerSpeaking,
  examinerText,
  partElapsedMs,
  partNominalMs,
} from '../engine/selectors';
import { useTestHotkeys } from '../engine/useTestHotkeys';
import { useSettings } from '../store/settings';
import { useTitle } from '../engine/useTitle';
import s from './Interview.module.css';

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function InterviewScreen({ part }: { part: 1 | 2 | 3 }) {
  useTitle(`Part ${part}`);
  const state = useSession((st) => st.state)!;
  const noInput = useSession((st) => st.noInput);
  const practice = useSettings((st) => st.showQuestionText);

  const t = state.turn;
  const q = state.question;
  const speaking = examinerSpeaking(state);
  const fallback = t.type === 'examiner' && t.fallback;
  const recording = t.type === 'answering';
  const repeatOk = canRepeat(state);

  const toggle = () => {
    if (state.paused) return;
    if (t.type === 'answering') test.stopAnswer('user');
    else if (t.type === 'waiting') test.startAnswer();
  };
  useTestHotkeys({
    onSpace: toggle,
    onRepeat: () => {
      if (canRepeat(state)) test.repeat();
    },
  });

  // What the examiner is saying (practice) — the question itself once it's asked.
  const line = examinerText(state);
  // "Okay." after a Part 3 answer doesn't replace the question.
  const ack = t.type === 'examiner' && t.then === 'decide';
  const ownLine = t.type === 'examiner' && !ack;
  const shownText = ownLine ? line : q?.text;
  const showText = practice || fallback;

  const eyebrow =
    part === 1
      ? !q || q.topic === 'Introduction'
        ? 'Introduction'
        : `Topic · ${cap(q.topic)}`
      : part === 3
        ? `Discussion · ${state.plan.card.topic}`
        : 'Part 2 · Follow-up';
  const sub =
    part === 1
      ? q
        ? `Question ${q.index + 1} of ${q.blockSize}${q.parentId ? ' · follow-up' : ''}`
        : ' '
      : part === 3
        ? `${state.mode === 'p3' ? 'Based on the cue card topic' : 'Linked to your Part 2 topic'}${q ? ` · question ${state.askedInPart}${q.parentId ? ' · follow-up' : ''}` : ''}`
        : 'One more question about your talk';

  const examinerLabel = state.paused
    ? 'Paused'
    : fallback
      ? 'Examiner · voice unavailable'
      : speaking
        ? 'Examiner is speaking…'
        : recording
          ? 'Examiner is listening'
          : 'Examiner';

  const micLabel = state.paused
    ? 'Paused'
    : speaking || t.type === 'deciding'
      ? 'Examiner is speaking…'
      : fallback
        ? 'Press Continue first'
        : t.type === 'done'
          ? 'Test complete'
          : '';

  const p1Total = Math.max(P1_QUESTIONS[state.plan.length ?? 'quick'], state.askedInPart);
  const timer =
    part === 2 ? undefined : (
      <TimerPill
        elapsed={formatTime(partElapsedMs(state) / 1000)}
        total={formatTime(partNominalMs(state) / 1000)}
      />
    );

  return (
    <div className="page">
      <Header center={<PartStepper current={part} />}>
        <TestHeaderActions timer={timer} />
      </Header>

      <main className={`${s.main} ${part === 3 ? s.main3 : ''}`}>
        <div className={s.meta}>
          <span className="eyebrow">{eyebrow}</span>
          <span className={s.sub}>{sub}</span>
        </div>

        <ExaminerBar
          label={examinerLabel}
          onRepeat={part === 2 ? undefined : () => test.repeat()}
          repeatDisabled={!repeatOk}
        />

        <h1
          className={`${part === 3 ? s.q3 : s.q1} ${showText ? '' : s.hidden}`}
          aria-live="polite"
        >
          {showText ? shownText : 'Listen to the examiner'}
        </h1>
        {fallback ? (
          <div className={s.fallback}>
            <span className={s.note1}>
              The examiner's voice isn't available in this browser — read the text, then continue.
            </span>
            <Button onClick={() => test.continue()}>Continue</Button>
          </div>
        ) : part === 3 && practice ? (
          <span className={s.note3}>
            Tip: give a reason, an example, and compare — longer answers are expected here than in
            Part 1.
          </span>
        ) : (
          <span className={part === 3 ? s.note3 : s.note1}>
            {practice
              ? 'Practice mode · question text shown'
              : 'Exam mode · the question is not shown'}
          </span>
        )}

        <MicButton
          recording={recording}
          onToggle={toggle}
          elapsed={formatTime(answerElapsedMs(state) / 1000)}
          gap={part === 3 ? 16 : 18}
          disabled={state.paused || (!recording && t.type !== 'waiting')}
          disabledLabel={micLabel}
          above={
            recording && noInput ? (
              <NoInputWarning />
            ) : recording ? (
              <Waveform heights={WAVE_INTERVIEW} boxHeight={44} live />
            ) : (
              <div className={s.waveSlot} />
            )
          }
        />
      </main>

      <footer className={s.footer}>
        {part === 1 ? (
          <div className={s.progress}>
            <ProgressDots total={q?.blockSize ?? 3} done={q?.index ?? 0} />
            Part 1 · question {Math.max(1, state.askedInPart)} of {p1Total}
          </div>
        ) : (
          <span className={s.sub}>
            {part === 3
              ? state.mode === 'full'
                ? 'Part 3 · last part of the test'
                : 'Part 3 · discussion'
              : 'Part 2 · round-off question'}
          </span>
        )}
      </footer>
    </div>
  );
}
