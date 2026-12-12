import { useEffect, useMemo, useRef, useState, Fragment } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Answer, PartId, TestMode } from '@shared/index';
import { AttemptMenu } from '../components/AttemptMenu';
import { Header, HistoryLink } from '../components/Header';
import { Button, ButtonLink } from '../components/Button';
import { Tabs } from '../components/Tabs';
import { AnswerCard, type AnswerStatus } from '../components/AnswerCard';
import { ScorePanel } from '../components/ScorePanel';
import { api, ApiError, type ServerAnswer, type ServerTest } from '../api/client';
import { highlight } from '../engine/highlight';
import { retryUpload, type UploadState } from '../engine/uploads';
import { useServerTest } from '../engine/useServerTest';
import { formatDuration, formatTime } from '../engine/format';
import { formatDateTime, MODE_NAME } from '../engine/history';
import { bank, type TestPlan } from '../engine/plan';
import { closeFinished, deleteAttempt, useSession } from '../engine/session';
import { loadBlob } from '../engine/storage';
import { toast } from '../store/toast';
import { useTitle } from '../engine/useTitle';
import s from './Results.module.css';

const TABS: { id: PartId; label: string }[] = [
  { id: 'p1', label: 'Part 1' },
  { id: 'p2', label: 'Part 2' },
  { id: 'p3', label: 'Part 3' },
];

const PART_NAME: Record<PartId, string> = { p1: 'Part 1', p2: 'Part 2', p3: 'Part 3' };

const LEGEND = [
  ['Grammar mistake', '--c-hl-grammar'],
  ['Wrong word', '--c-hl-lexis'],
  ['Filler word', '--c-hl-filler'],
  ['Possibly unclear', '--c-hl-unclear'],
] as const;

/** One <audio> for the whole page: playing a card stops the previous one. */
function usePlayer(load: (a: Answer) => Promise<Blob | undefined>) {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  /** The last card pressed: an earlier one may still be loading. */
  const wanted = useRef<string | null>(null);
  const loaded = useRef(new Map<string, Blob>());

  const stop = () => {
    wanted.current = null;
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
    wanted.current = a.id;
    let blob = loaded.current.get(a.id);
    let gone = false;
    if (!blob) {
      blob = await load(a).catch((e) => {
        gone = e instanceof ApiError && e.status === 410;
        return undefined;
      });
      if (blob) loaded.current.set(a.id, blob);
    }
    if (wanted.current !== a.id) return;
    if (!blob) {
      return toast(
        gone
          ? 'Recordings are kept for 30 days. This one has been deleted.'
          : "Couldn't load this recording.",
      );
    }
    url.current = URL.createObjectURL(blob);
    const el = new Audio(url.current);
    el.onended = stop;
    audio.current = el;
    setPlaying(a.id);
    void el.play().catch(stop);
  };
  return { playing, toggle };
}

function statusOf(
  a: Answer,
  upload: UploadState | undefined,
  uploadError: string,
  sa: ServerAnswer | undefined,
  retryStt: () => void,
): AnswerStatus | undefined {
  if (a.noResponse) return { kind: 'muted', label: 'No answer' };
  if (upload === 'failed') {
    return {
      kind: 'error',
      label: `Upload failed${uploadError ? ` — ${uploadError}` : ''}`,
      onRetry: () => void retryUpload(a.id),
    };
  }
  if (upload === 'queued' || upload === 'uploading') return { kind: 'busy', label: 'Uploading…' };
  if (!sa) return upload === 'done' ? { kind: 'busy', label: 'Transcribing…' } : undefined;
  switch (sa.stt.status) {
    case 'pending':
    case 'processing':
      return { kind: 'busy', label: 'Transcribing…' };
    case 'empty':
      return { kind: 'muted', label: "Couldn't hear anything" };
    case 'failed':
      return { kind: 'error', label: 'Failed', onRetry: retryStt };
    default:
      return undefined;
  }
}

/** Question id → topic. A topic no longer in the bank is simply not shown. */
function topicNames(plan?: TestPlan): Map<string, string> {
  const names = new Map<string, string>();
  for (const p of [
    { intro: bank.part1Intro, topics: bank.part1Topics, cards: bank.cueCards },
  ].concat(plan ? [{ intro: plan.intro, topics: plan.topics, cards: [plan.card] }] : [])) {
    p.intro.forEach((q) => names.set(q.id, 'Introduction'));
    [...p.topics, ...p.cards.flatMap((c) => c.part3)].forEach((t) =>
      t.questions.forEach((q) => names.set(q.id, t.title)),
    );
  }
  return names;
}

interface ResultsViewProps {
  eyebrow: string;
  mode: TestMode;
  testMs: number;
  answers: Answer[];
  serverId: string | null;
  loadAudio: (a: Answer) => Promise<Blob | undefined>;
  /** Missing for old tests: the bank is enough. */
  plan?: TestPlan;
  /** The id in this browser, for a test that never reached the server. */
  clientId?: string;
}

/** The test just finished (or the last one): state and recordings from this browser. */
export default function Results() {
  const session = useSession((st) => (st.state?.stage === 'finished' ? st.state : st.last));
  // Just deleted: the route is about to change.
  if (!session) return null;
  return (
    <ResultsView
      key={session.sessionId}
      eyebrow={`Test complete · ${formatDuration(session.clock)}`}
      mode={session.mode}
      testMs={session.clock}
      answers={session.answers.filter((a) => a.durationMs > 0 || a.noResponse)}
      serverId={session.serverSessionId ?? null}
      loadAudio={(a) => loadBlob(a.blobKey)}
      plan={session.plan}
      clientId={session.sessionId}
    />
  );
}

const fromServer = (a: ServerAnswer, sessionId: string): Answer => ({
  id: a.answerId,
  sessionId,
  part: a.part,
  questionId: a.questionId,
  questionText: a.questionText,
  parentQuestionId: a.parentQuestionId || undefined,
  blobKey: '',
  mimeType: a.mimeType,
  durationMs: a.durationMs,
  startedAt: 0,
  repeatsUsed: a.repeatsUsed,
  autoStopped: a.endedBy !== 'user',
  endedBy: a.endedBy,
  noResponse: a.noResponse,
});

/** /results/:sessionId — any finished test of this user, all from the server. */
export function PastResults() {
  const { sessionId = '' } = useParams();
  return <PastTest key={sessionId} id={sessionId} />;
}

function PastTest({ id }: { id: string }) {
  const [test, setTest] = useState<ServerTest | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let stop = false;
    api.getTest(id).then(
      (t) => !stop && setTest(t),
      (e: ApiError) => !stop && setError(e),
    );
    return () => {
      stop = true;
    };
  }, [id, tries]);

  if (test?.session.status === 'finished') {
    const { mode, startedAt, durationMs } = test.session;
    const length = durationMs ? [formatDuration(durationMs)] : [];
    return (
      <ResultsView
        eyebrow={[formatDateTime(startedAt), MODE_NAME[mode], ...length].join(' · ')}
        mode={mode}
        testMs={durationMs ?? 0}
        answers={test.answers.map((a) => fromServer(a, id))}
        serverId={id}
        loadAudio={(a) => api.audio(id, a.id)}
      />
    );
  }
  const gone = error?.status === 404;
  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          <HistoryLink />
        </div>
      </Header>
      <main className={s.main}>
        {!test && !error ? (
          <p className={s.loading} role="status">
            <span className="spinner" aria-hidden="true" />
            Loading your results…
          </p>
        ) : (
          <section className={s.pending}>
            <div className={s.pendingText}>
              <strong>
                {test
                  ? 'This test was not finished'
                  : gone
                    ? 'Test not found'
                    : 'Couldn’t load this test'}
              </strong>
              <span>
                {test
                  ? 'Only finished tests have results.'
                  : gone
                    ? 'It may have been deleted, or it belongs to another browser.'
                    : error?.message}
              </span>
              <div className={s.noticeAction}>
                {test || gone ? (
                  <ButtonLink to="/history">Go to History</ButtonLink>
                ) : (
                  <Button
                    onClick={() => {
                      setError(null);
                      setTries(tries + 1);
                    }}
                  >
                    Try again
                  </Button>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

/** true while the browser prints: every part is shown, not only the open tab. */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => setPrinting(true);
    const off = () => setPrinting(false);
    window.addEventListener('beforeprint', on);
    window.addEventListener('afterprint', off);
    return () => {
      window.removeEventListener('beforeprint', on);
      window.removeEventListener('afterprint', off);
    };
  }, []);
  return printing;
}

const today = () =>
  new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function ResultsView({
  eyebrow,
  mode,
  testMs,
  answers,
  serverId,
  loadAudio,
  plan,
  clientId,
}: ResultsViewProps) {
  useTitle('Your results');
  const navigate = useNavigate();
  const firstPart = (['p1', 'p2', 'p3'] as PartId[]).find((p) => answers.some((a) => a.part === p));
  const [tab, setTab] = useState<PartId>(firstPart ?? 'p1');
  const player = usePlayer(loadAudio);
  const [deleting, setDeleting] = useState(false);
  const server = useServerTest(serverId, answers);
  const score = server.phase.kind === 'done' ? server.phase.score : null;
  const feedback = server.feedback;
  const shortLongTurn = !!score?.metrics?.summary.part2Monologue?.short;

  const retake = () => {
    closeFinished();
    navigate('/');
  };
  const remove = async () => {
    setDeleting(true);
    try {
      await deleteAttempt(serverId, clientId);
      navigate('/history', { replace: true });
    } catch (e) {
      setDeleting(false);
      toast(e instanceof ApiError ? e.message : "Couldn't delete this attempt. Try again.");
    }
  };

  // "Part 1 · Hometown", "Part 2 · Long turn · 1:47 of 2:00" (as in the design).
  const tags = useMemo(() => {
    const topicOf = topicNames(plan);
    return (a: Answer) => {
      if (a.parentQuestionId) return 'Follow-up question';
      if (a.questionId.startsWith('card:')) {
        const short = shortLongTurn ? ' · under 1 minute' : '';
        return `Part 2 · Long turn · ${formatTime(a.durationMs / 1000)} of 2:00${short}`;
      }
      if (a.part === 'p2') return 'Part 2 · Round-off question';
      const topic = topicOf.get(a.questionId);
      if (!topic) return PART_NAME[a.part];
      return `${PART_NAME[a.part]} · ${topic.charAt(0).toUpperCase()}${topic.slice(1)}`;
    };
  }, [plan, shortLongTurn]);

  const printing = usePrinting();
  const shownParts = printing
    ? (['p1', 'p2', 'p3'] as PartId[]).filter((p) => answers.some((a) => a.part === p))
    : [tab];

  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          <HistoryLink />
          <Button
            variant="secondary"
            className={s.download}
            disabled={!score}
            title={score ? 'Print or save as PDF' : 'Available when your results are ready'}
            onClick={() => window.print()}
          >
            Download report
          </Button>
          <Button onClick={retake}>Retake test</Button>
          <AttemptMenu onDelete={() => void remove()} busy={deleting} />
        </div>
      </Header>

      <main className={s.main}>
        <p className={s.printHead}>
          SpeakMock · IELTS Speaking mock test report · printed {today()}
        </p>
        <div className={s.titleBlock}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className={s.h1}>Your Speaking results</h1>
        </div>

        <ScorePanel
          phase={server.phase}
          testMs={testMs}
          mode={mode}
          previous={server.previous}
          onRetake={retake}
          onRetryScore={() => {
            if (!serverId) return;
            void api.retryScore(serverId).then(server.refresh, server.refresh);
          }}
        />

        <section className={s.answers}>
          <div className={s.answersHead}>
            <h2 className={s.h2}>Your answers</h2>
            <Tabs tabs={TABS} value={tab} onChange={setTab} idPrefix="answers" />
          </div>
          {feedback && (
            <div className={s.legend}>
              {LEGEND.map(([label, color]) => (
                <span key={label}>
                  <span className={s.swatch} style={{ background: `var(${color})` }} />
                  {label}
                </span>
              ))}
            </div>
          )}
          {shownParts.map((part) => (
            <Fragment key={part}>
              {printing && <h3 className={s.printPart}>{PART_NAME[part]}</h3>}
              {feedback?.failedReviews.includes(part) && (
                <p className={s.empty}>
                  Feedback for {PART_NAME[part]} couldn’t be prepared. Your bands are not affected.
                </p>
              )}
              <div
                className={s.panel}
                role="tabpanel"
                id={printing ? undefined : 'answers-panel'}
                aria-labelledby={`answers-tab-${part}`}
              >
                {answers.some((a) => a.part === part) ? (
                  answers
                    .filter((a) => a.part === part)
                    .map((a) => {
                      const sa = server.byId[a.id];
                      const up = server.uploads[a.id];
                      const status = statusOf(a, up?.state, up?.error ?? '', sa, () => {
                        if (!serverId) return;
                        void api.retryStt(serverId, a.id).then(server.refresh, server.refresh);
                      });
                      const text = !status && sa?.stt.status === 'done' ? sa.stt.text : '';
                      const review = feedback?.reviews.find((x) => x.answerId === a.id);
                      return (
                        <AnswerCard
                          key={a.id}
                          tag={tags(a)}
                          question={a.questionText}
                          length={formatTime(a.durationMs / 1000)}
                          playing={player.playing === a.id}
                          onPlay={() => void player.toggle(a)}
                          noAudio={a.noResponse}
                          followup={!!a.parentQuestionId}
                          status={status}
                          parts={text ? highlight(text, review?.mistakes ?? []) : undefined}
                          upgrades={review?.upgrades}
                          feedback={review?.feedback}
                          better={review?.better}
                        />
                      );
                    })
                ) : (
                  <p className={s.empty}>No recorded answers in {PART_NAME[part]}.</p>
                )}
              </div>
            </Fragment>
          ))}
        </section>
      </main>
    </div>
  );
}
