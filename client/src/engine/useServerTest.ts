// Server view of a finished test for Results: transcripts and the score.
import { useEffect, useState } from 'react';
import type { Answer, TestScore } from '@shared/index';
import { api, ApiError, type PreviousTest, type ServerAnswer } from '../api/client';
import { useUploads } from './uploads';

const POLL_MS = 2000;
const isOpen = (a: ServerAnswer) => a.stt.status === 'pending' || a.stt.status === 'processing';

export type ResultsPhase =
  | { kind: 'progress'; transcribed: number; total: number; analysing: boolean }
  /** Nothing to score on the server; `message` explains why. */
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed' }
  | { kind: 'insufficient'; score: TestScore }
  | { kind: 'done'; score: TestScore };

/** Polls every 2 s until every answer is transcribed and the score is final. */
export function useServerTest(serverId: string | null, answers: Answer[]) {
  const [byId, setById] = useState<Record<string, ServerAnswer>>({});
  const [score, setScore] = useState<TestScore | null>(null);
  const [previous, setPrevious] = useState<PreviousTest | null>(null);
  const [gone, setGone] = useState(false);
  const [tick, setTick] = useState(0);
  const uploads = useUploads((st) => st.byAnswer);

  const inFlight = (a: Answer) => {
    const up = uploads[a.id]?.state;
    return up === 'queued' || up === 'uploading';
  };
  const spoken = answers.filter((a) => !a.noResponse && uploads[a.id]?.state !== 'failed');
  const transcribed = spoken.filter((a) => byId[a.id] && !isOpen(byId[a.id])).length;
  const uploading = answers.some(inFlight);
  const scored = !!score && score.status !== 'pending';
  const active = !gone && (uploading || transcribed < spoken.length || !scored);

  useEffect(() => {
    if (!serverId) return;
    let stop = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const t = await api.getTest(serverId);
        if (stop) return;
        setById(Object.fromEntries(t.answers.map((a) => [a.answerId, a])));
        setScore(t.score);
        setPrevious(t.previous);
      } catch (e) {
        if (stop) return;
        if (e instanceof ApiError && e.status === 404) {
          setGone(true);
          return;
        }
        // offline / server down: keep the last view, try again
      }
      if (active) timer = window.setTimeout(() => void load(), POLL_MS);
    };
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [serverId, active, tick]);

  const phase = ((): ResultsPhase => {
    if (gone) {
      return { kind: 'unavailable', message: 'This test is no longer on the server.' };
    }
    if (!serverId && !uploading) {
      const error = answers.map((a) => uploads[a.id]?.error).find(Boolean);
      return {
        kind: 'unavailable',
        message: error ?? 'This test was never sent to the server.',
      };
    }
    if (!uploading && score && score.status !== 'pending') {
      if (score.status === 'failed') return { kind: 'failed' };
      return { kind: score.status, score };
    }
    return {
      kind: 'progress',
      transcribed,
      total: spoken.length,
      analysing: !uploading && transcribed === spoken.length,
    };
  })();

  return { byId, uploads, phase, previous, refresh: () => setTick((n) => n + 1) };
}
