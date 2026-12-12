import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { HistoryTest, RecurringIssue, TestHistory } from '@shared/index';
import { api, ApiError } from '../api/client';
import { Button, ButtonLink } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Header } from '../components/Header';
import { MetricTile } from '../components/MetricTile';
import { SettingsButton } from '../components/SettingsButton';
import {
  bandStats,
  CRITERIA,
  formatDateTime,
  formatDay,
  ISSUE_TEXT,
  MODE_NAME,
} from '../engine/history';
import { formatDuration } from '../engine/format';
import { findCard } from '../engine/plan';
import { deleteAllData } from '../engine/session';
import { toast } from '../store/toast';
import { useTitle } from '../engine/useTitle';
import s from './History.module.css';

// Recharts is heavy and needed only here.
const ProgressChart = lazy(() => import('../components/ProgressChart'));

const CHART_TESTS = 30;
/** While a fresh test is being scored, look again. */
const REFRESH_MS = 5_000;
const SCORING_MAX_MS = 60 * 60 * 1000;

const isScoring = (t: HistoryTest) =>
  t.scoreStatus === 'pending' && Date.now() - Date.parse(t.startedAt) < SCORING_MAX_MS;

function useHistory() {
  const [data, setData] = useState<TestHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api.history().then(
        (h) => {
          setData(h);
          setError(null);
        },
        (e) => setError(e instanceof ApiError ? e.message : 'Something went wrong.'),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!data?.tests.some(isScoring)) return;
    const id = window.setTimeout(() => void load(), REFRESH_MS);
    return () => window.clearTimeout(id);
  }, [data, load]);
  return { data, error, load };
}

function noBandText(t: HistoryTest): string {
  if (isScoring(t)) return 'Scoring…';
  return t.scoreStatus === 'insufficient' ? 'Not enough speech' : 'Not scored';
}

function Attempt({ test: t }: { test: HistoryTest }) {
  const topic = findCard(t.part2CardId)?.title.replace(/\.$/, '');
  return (
    <li>
      <Link to={`/results/${t.id}`} className={s.attempt}>
        <div className={s.attemptText}>
          <span className={s.attemptMeta}>
            {formatDateTime(t.startedAt)}
            {t.durationMs ? ` · ${formatDuration(t.durationMs)}` : ''}
          </span>
          <span className={s.attemptMode}>{MODE_NAME[t.mode]}</span>
          {topic && <span className={s.attemptTopic}>{topic}</span>}
        </div>
        {t.criteria && (
          <div className={s.bars}>
            {(Object.keys(CRITERIA) as (keyof typeof CRITERIA)[]).map((k) => (
              <div key={k} className={s.bar}>
                <abbr className={s.barName} title={CRITERIA[k]}>
                  {k}
                </abbr>
                <span className={s.track} aria-hidden="true">
                  <span className={s.fill} style={{ width: `${(t.criteria![k] / 9) * 100}%` }} />
                </span>
                <span className={s.barValue}>{t.criteria![k]}</span>
              </div>
            ))}
          </div>
        )}
        {t.overall === null ? (
          <span className={s.noBand}>{noBandText(t)}</span>
        ) : (
          <span className={s.band}>
            <span className="sr-only">Overall band </span>
            {t.overall.toFixed(1)}
          </span>
        )}
      </Link>
    </li>
  );
}

function Issue({ issue }: { issue: RecurringIssue }) {
  const text = issue.tag === 'other' ? null : ISSUE_TEXT[issue.tag];
  if (!text) return null;
  const { quote, fix } = issue.example;
  return (
    <li className={s.card}>
      <div className={s.issueHead}>
        <h3 className={s.h3}>{text.name}</h3>
        <span className={s.count}>
          {issue.count} times{issue.tests > 1 ? ` in ${issue.tests} tests` : ''}
        </span>
      </div>
      <p className={s.example}>
        You said: “{quote}”
        {fix && (
          <>
            {' '}
            → <strong>“{fix}”</strong>
          </>
        )}
      </p>
      <p className={s.hint}>{text.hint}</p>
    </li>
  );
}

function Content({ tests, issues }: { tests: HistoryTest[]; issues: RecurringIssue[] }) {
  const stats = bandStats(tests);
  const scored = tests.filter((t) => t.overall !== null);
  const hint = (t: HistoryTest) =>
    `${formatDay(t.startedAt)}${stats?.fullOnly ? '' : ` · ${MODE_NAME[t.mode]}`}`;
  return (
    <>
      <section className={s.stats} aria-label="Summary">
        <MetricTile
          label="Last band"
          value={stats ? stats.last.overall!.toFixed(1) : '—'}
          hint={stats ? hint(stats.last) : 'No scored test yet'}
        />
        <MetricTile
          label="Best band"
          value={stats ? stats.best.overall!.toFixed(1) : '—'}
          hint={stats ? hint(stats.best) : 'No scored test yet'}
        />
        <MetricTile
          label="Tests taken"
          value={String(tests.length)}
          hint={`${tests.filter((t) => t.mode === 'full').length} full`}
        />
      </section>

      {scored.length > 0 && (
        <section className={s.section}>
          <h2 className={s.h2}>Your progress</h2>
          <div className={s.card}>
            <Suspense fallback={<div className={s.chartWait} />}>
              <ProgressChart tests={scored.slice(0, CHART_TESTS).reverse()} />
            </Suspense>
          </div>
        </section>
      )}

      <section className={s.section}>
        <div className={s.titleBlock}>
          <h2 className={s.h2}>Your recurring issues</h2>
          <p className={s.sub}>
            {issues.length
              ? 'The mistakes you repeat most in your last five full tests.'
              : 'Nothing to show yet. Mistakes that repeat in your full tests will appear here.'}
          </p>
        </div>
        {issues.length > 0 && (
          <ul className={s.issues}>
            {issues.map((i) => (
              <Issue key={i.tag} issue={i} />
            ))}
          </ul>
        )}
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>Your tests</h2>
        <ul className={s.attempts}>
          {tests.map((t) => (
            <Attempt key={t.id} test={t} />
          ))}
        </ul>
      </section>
    </>
  );
}

export default function History() {
  useTitle('Your progress');
  const { data, error, load } = useHistory();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const finished = data?.tests.filter((t) => t.status === 'finished') ?? [];

  const deleteAll = async () => {
    setConfirm(false);
    setDeleting(true);
    try {
      await deleteAllData();
      toast('All your data has been deleted.');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't delete your data. Try again.");
    }
    await load();
    setDeleting(false);
  };

  return (
    <div className="page">
      <Header roomy>
        <div className={s.headRight}>
          <ButtonLink to="/">Start test</ButtonLink>
          <SettingsButton />
        </div>
      </Header>
      <main className={s.main}>
        <div className={s.titleBlock}>
          <span className="eyebrow">History</span>
          <h1 className={s.h1}>Your progress over time</h1>
        </div>

        {!data && !error && (
          <p className={s.loading} role="status">
            <span className="spinner" aria-hidden="true" />
            Loading your tests…
          </p>
        )}
        {error && (
          <div className={s.empty} role="alert">
            <h2 className={s.h2}>Couldn’t load your history</h2>
            <p className={s.sub}>{error}</p>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        )}
        {data && !error && !finished.length && (
          <div className={s.empty}>
            <h2 className={s.h2}>No tests yet</h2>
            <p className={s.sub}>
              Your results and progress will appear here after your first test.
            </p>
            <ButtonLink to="/">Start test</ButtonLink>
          </div>
        )}
        {finished.length > 0 && <Content tests={finished} issues={data!.issues} />}

        {data && (
          <footer className={s.footer}>
            <span>Your history is stored for this browser.</span>
            {data.tests.length > 0 && (
              <button
                type="button"
                className={s.deleteAll}
                disabled={deleting}
                onClick={() => setConfirm(true)}
              >
                {deleting ? 'Deleting…' : 'Delete all my data'}
              </button>
            )}
          </footer>
        )}
      </main>
      <ConfirmDialog
        open={confirm}
        title="Delete all your data?"
        confirmLabel="Delete everything"
        cancelLabel="Keep my data"
        onCancel={() => setConfirm(false)}
        onConfirm={() => void deleteAll()}
      >
        All your tests, recordings, transcripts and scores will be deleted, including an unfinished
        test. This can’t be undone.
      </ConfirmDialog>
    </div>
  );
}
