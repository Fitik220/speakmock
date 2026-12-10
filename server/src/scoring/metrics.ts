// Speech metrics from Whisper word timestamps. Pure functions.
//
// Definitions
//  speechSec  first to last word minus the gaps longer than 1 s
//  wpm        words without fillers / time from the first to the last word
//             (pauses included: slow, broken speech must show up here)
//  (a gap = silence between words, including silence hidden in a stretched word)
//  longPauses gaps > 2 s between any two words
//  midPauses  gaps > 1 s inside a sentence (the previous word doesn't end it)
//  fillers    um / uh / er / hmm …, only where the transcript keeps them

export type PartId = 'p1' | 'p2' | 'p3';

export interface Word {
  word: string;
  start: number;
  end: number;
}

export interface AnswerInput {
  answerId: string;
  part: PartId;
  questionId: string;
  endedBy: 'user' | 'silence' | 'timeLimit';
  noResponse: boolean;
  status: 'done' | 'empty' | 'failed';
  text: string;
  words: Word[];
  fillersReliable: boolean;
}

export interface SpeechMetrics {
  speechSec: number;
  /** First to last word, pauses included. */
  spanSec: number;
  /** Without fillers. */
  words: number;
  /** null: too few words to mean anything. */
  wpm: number | null;
  longPauses: number;
  midPauses: number;
  repetitions: number;
  selfCorrections: number;
  fillers: number;
  /** null: no reliable transcript to count in. */
  fillersPer100: number | null;
}

export interface AnswerMetrics extends SpeechMetrics {
  answerId: string;
  part: PartId;
}

export interface PartMetrics extends SpeechMetrics {
  part: PartId;
  answers: number;
  avgAnswerSec: number;
  avgAnswerWords: number;
}

export interface TestMetrics {
  total: SpeechMetrics;
  parts: PartMetrics[];
  answers: AnswerMetrics[];
  summary: {
    answers: number;
    withText: number;
    noResponse: number;
    empty: number;
    failed: number;
    endedBy: { user: number; silence: number; timeLimit: number };
    /** Answers the filler count is based on (out of withText). */
    fillersReliableAnswers: number;
    /** The forms actually heard, most frequent first. */
    topFillers: string[];
    part2Monologue: { sec: number; short: boolean } | null;
  };
}

export const LONG_PAUSE_SEC = 2;
export const MID_PAUSE_SEC = 1;
export const PART2_MIN_SEC = 60;
const MIN_WORDS_FOR_WPM = 5;

const FILLER = /^(u+h*m+|u+h+|e+r+m*|e+h+|a+h+|h+m+|m{2,}h*m*)$/;
/** Doubling these is emphasis or correct grammar, not a stumble. */
const FINE_TWICE = new Set([
  'very',
  'really',
  'so',
  'no',
  'yes',
  'had',
  'that',
  'many',
  'much',
  'bye',
]);
const SUBJECTS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they', 'there']);
/** "I think I …", "you know you …" repeat the subject without restarting. */
const REPORTING = new Set(
  'think thought know knew mean meant guess hope hoped say said believe feel felt wish suppose see saw sure if when because and but or that what which so as'.split(
    ' ',
  ),
);

const norm = (w: string) =>
  w
    .toLowerCase()
    .replace(/[’ʼ]/g, "'")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
export const isFiller = (w: string) => FILLER.test(norm(w));
const endsSentence = (w: string) => /[.!?]["”’)]*$/.test(w) && !/(\.\.|…)$/.test(w);
const isCutOff = (w: string) => /[a-z][-–—]+$/i.test(w);
const round = (x: number, digits = 1) => Math.round(x * 10 ** digits) / 10 ** digits;

/** Repetitions ("I, uh, I think", "in the in the") and restarts ("he go he goes", "wen- went"). */
export function disfluencies(words: string[]): { repetitions: number; selfCorrections: number } {
  const w = words
    .filter((x) => norm(x) && !isFiller(x))
    .map((x) => ({ t: norm(x), cut: isCutOff(x), end: endsSentence(x) }));
  let repetitions = 0;
  let selfCorrections = 0;
  for (let i = 0; i + 1 < w.length; i++) {
    const [a, b, c, d] = [w[i], w[i + 1], w[i + 2], w[i + 3]];
    if (a.end) continue;
    if (a.t === b.t) {
      if (a.cut || !FINE_TWICE.has(a.t)) repetitions++;
    } else if (a.cut) {
      selfCorrections++;
    } else if (c && d && !b.end && a.t === c.t && b.t === d.t) {
      repetitions++;
      i += 1;
    } else if (
      c &&
      d &&
      !b.end &&
      !b.cut &&
      a.t === c.t &&
      SUBJECTS.has(a.t) &&
      !REPORTING.has(b.t)
    ) {
      selfCorrections++;
    }
  }
  return { repetitions, selfCorrections };
}

/**
 * Whisper rarely leaves a pause between words: it stretches the word AFTER the
 * pause over it ("uh, famous" with 2.3 s of silence → "famous" lasting 2.7 s).
 * A word much longer than it can take to say starts later than reported.
 */
export function unstretch(words: Word[]): Word[] {
  return words.map((w) => {
    const plausible = 0.15 + 0.06 * norm(w.word).length;
    const extra = w.end - w.start - plausible;
    return extra > MIN_HIDDEN_PAUSE_SEC ? { ...w, start: w.end - plausible } : w;
  });
}
/** Less than this is slow speech or a drawn-out last word. */
const MIN_HIDDEN_PAUSE_SEC = 1;

interface Raw extends SpeechMetrics {
  reliableWords: number;
}

function measure(a: AnswerInput): Raw {
  const words = a.status === 'done' ? unstretch(a.words) : [];
  // Some providers return text without word timings: count words, not time.
  const tokens = words.length
    ? words.map((w) => w.word)
    : a.status === 'done'
      ? a.text.split(/\s+/).filter(Boolean)
      : [];
  const content = tokens.filter((t) => norm(t) && !isFiller(t)).length;
  const fillers = a.fillersReliable ? tokens.filter(isFiller).length : 0;

  let longPauses = 0;
  let midPauses = 0;
  let silence = 0;
  for (let i = 1; i < words.length; i++) {
    const gap = words[i].start - words[i - 1].end;
    if (gap > LONG_PAUSE_SEC) longPauses++;
    if (gap > MID_PAUSE_SEC) {
      silence += gap;
      if (!endsSentence(words[i - 1].word)) midPauses++;
    }
  }
  const spanSec = words.length ? Math.max(0, words[words.length - 1].end - words[0].start) : 0;
  return finish({
    speechSec: Math.max(0, spanSec - silence),
    spanSec,
    words: content,
    wpm: null,
    longPauses,
    midPauses,
    ...disfluencies(tokens),
    fillers,
    fillersPer100: null,
    reliableWords: a.fillersReliable ? content : 0,
  });
}

function finish(m: Raw): Raw {
  return {
    ...m,
    wpm:
      m.words >= MIN_WORDS_FOR_WPM && m.spanSec > 0 ? Math.round(m.words / (m.spanSec / 60)) : null,
    fillersPer100: m.reliableWords ? round((m.fillers / m.reliableWords) * 100) : null,
  };
}

function sum(list: Raw[]): Raw {
  const add = (k: Exclude<keyof Raw, 'wpm' | 'fillersPer100'>) =>
    list.reduce((n, m) => n + m[k], 0);
  return finish({
    speechSec: add('speechSec'),
    spanSec: add('spanSec'),
    words: add('words'),
    wpm: null,
    longPauses: add('longPauses'),
    midPauses: add('midPauses'),
    repetitions: add('repetitions'),
    selfCorrections: add('selfCorrections'),
    fillers: add('fillers'),
    fillersPer100: null,
    reliableWords: add('reliableWords'),
  });
}

function publish(m: Raw): SpeechMetrics {
  const out: SpeechMetrics & { reliableWords?: number } = { ...m };
  delete out.reliableWords;
  return { ...out, speechSec: round(m.speechSec), spanSec: round(m.spanSec) };
}

export function computeMetrics(answers: AnswerInput[]): TestMetrics {
  const measured = answers.map((a) => ({ a, m: measure(a) }));
  const spoken = measured.filter(({ a }) => a.status === 'done');
  const raws = (l: typeof measured) => l.map((x) => x.m);

  const parts = (['p1', 'p2', 'p3'] as const).flatMap((part): PartMetrics[] => {
    const list = spoken.filter(({ a }) => a.part === part);
    if (!list.length) return [];
    const m = sum(raws(list));
    return [
      {
        part,
        answers: list.length,
        ...publish(m),
        avgAnswerSec: round(m.speechSec / list.length),
        avgAnswerWords: Math.round(m.words / list.length),
      },
    ];
  });

  const forms = new Map<string, number>();
  for (const { a } of spoken) {
    if (!a.fillersReliable) continue;
    for (const w of a.words) {
      if (isFiller(w.word)) forms.set(norm(w.word), (forms.get(norm(w.word)) ?? 0) + 1);
    }
  }
  const ended = (by: AnswerInput['endedBy']) =>
    answers.filter((a) => !a.noResponse && a.endedBy === by).length;
  const longTurn = measured.find(({ a }) => a.questionId.startsWith('card:'));

  return {
    total: publish(sum(raws(spoken))),
    parts,
    answers: spoken.map(({ a, m }) => ({ answerId: a.answerId, part: a.part, ...publish(m) })),
    summary: {
      answers: answers.length,
      withText: spoken.length,
      noResponse: answers.filter((a) => a.noResponse).length,
      empty: answers.filter((a) => !a.noResponse && a.status === 'empty').length,
      failed: answers.filter((a) => a.status === 'failed').length,
      endedBy: { user: ended('user'), silence: ended('silence'), timeLimit: ended('timeLimit') },
      fillersReliableAnswers: spoken.filter(({ a }) => a.fillersReliable).length,
      topFillers: [...forms]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([f]) => f),
      part2Monologue: longTurn
        ? { sec: round(longTurn.m.spanSec), short: longTurn.m.spanSec < PART2_MIN_SEC }
        : null,
    },
  };
}
