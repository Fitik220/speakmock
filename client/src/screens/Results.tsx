import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Answer, PartId } from '@shared/index';
import { Header } from '../components/Header';
import { Button } from '../components/Button';
import { Tabs } from '../components/Tabs';
import { AnswerCard } from '../components/AnswerCard';
import { InfoIcon } from '../components/icons';
import { formatTime } from '../engine/format';
import { closeFinished, useSession } from '../engine/session';
import { loadBlob } from '../engine/storage';
import s from './Results.module.css';

const TABS: { id: PartId; label: string }[] = [
  { id: 'p1', label: 'Part 1' },
  { id: 'p2', label: 'Part 2' },
  { id: 'p3', label: 'Part 3' },
];

const PART_NAME: Record<PartId, string> = { p1: 'Part 1', p2: 'Part 2', p3: 'Part 3' };

function formatDuration(ms: number): string {
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)} min ${sec % 60} s`;
}

/** One <audio> for the whole page: playing a card stops the previous one. */
function usePlayer() {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);

  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setPlaying(null);
  };
  useEffect(() => stop, []);

  const toggle = async (a: Answer) => {
    const same = playing === a.id;
    stop();
    if (same) return;
    const blob = await loadBlob(a.blobKey);
    if (!blob) return;
    url.current = URL.createObjectURL(blob);
    const el = new Audio(url.current);
    el.onended = stop;
    audio.current = el;
    setPlaying(a.id);
    void el.play().catch(stop);
  };
  return { playing, toggle };
}

export default function Results() {
  const navigate = useNavigate();
  const session = useSession((st) => (st.state?.stage === 'finished' ? st.state : st.last))!;
  const answers = session.answers.filter((a) => a.durationMs > 0);
  const firstPart = (['p1', 'p2', 'p3'] as PartId[]).find((p) => answers.some((a) => a.part === p));
  const [tab, setTab] = useState<PartId>(firstPart ?? 'p1');
  const player = usePlayer();

  // "Part 1 · Hometown", "Part 2 · Long turn · 1:47 of 2:00" (as in the design).
  const tags = useMemo(() => {
    const topicOf = new Map<string, string>();
    session.plan.intro.forEach((q) => topicOf.set(q.id, 'Introduction'));
    session.plan.topics.forEach((t) => t.questions.forEach((q) => topicOf.set(q.id, t.title)));
    session.plan.card.part3.forEach((p) => p.questions.forEach((q) => topicOf.set(q.id, p.title)));
    return (a: Answer) => {
      if (a.questionId.startsWith('card:')) {
        return `Part 2 · Long turn · ${formatTime(a.durationMs / 1000)} of 2:00`;
      }
      if (a.part === 'p2') return 'Part 2 · Round-off question';
      const topic = topicOf.get(a.questionId) ?? '';
      return `${PART_NAME[a.part]} · ${topic.charAt(0).toUpperCase()}${topic.slice(1)}`;
    };
  }, [session.plan]);

  const list = answers.filter((a) => a.part === tab);

  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          {/* PDF via window.print + print styles — later stage. */}
          <Button variant="secondary" disabled title="Available once scoring is ready">
            Download report
          </Button>
          <Button
            onClick={() => {
              closeFinished();
              navigate('/');
            }}
          >
            Retake test
          </Button>
        </div>
      </Header>

      <main className={s.main}>
        <div className={s.titleBlock}>
          <span className="eyebrow">Test complete · {formatDuration(session.clock)}</span>
          <h1 className={s.h1}>Your Speaking results</h1>
        </div>

        <section className={s.pending} aria-label="Scores">
          <InfoIcon />
          <div className={s.pendingText}>
            <strong>Scoring comes in the next update</strong>
            <span>
              Band scores, speech metrics and feedback on every answer will appear here. For now you
              can listen to your recordings below.
            </span>
          </div>
        </section>

        <section className={s.answers}>
          <div className={s.answersHead}>
            <h2 className={s.h2}>Your answers</h2>
            <Tabs tabs={TABS} value={tab} onChange={setTab} idPrefix="answers" />
          </div>
          <div
            className={s.panel}
            role="tabpanel"
            id="answers-panel"
            aria-labelledby={`answers-tab-${tab}`}
          >
            {list.length ? (
              list.map((a) => (
                <AnswerCard
                  key={a.id}
                  tag={tags(a)}
                  question={a.questionText}
                  length={formatTime(a.durationMs / 1000)}
                  playing={player.playing === a.id}
                  onPlay={() => void player.toggle(a)}
                />
              ))
            ) : (
              <p className={s.empty}>No recorded answers in {PART_NAME[tab]}.</p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
