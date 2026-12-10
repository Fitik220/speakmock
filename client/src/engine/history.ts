// Names and texts shared by History and Results.
import type { HistoryTest, MistakeTag, TestMode } from '@shared/index';

export const MODE_NAME: Record<TestMode, string> = {
  full: 'Full test',
  p1: 'Part 1 only',
  p2: 'Part 2 only',
  p3: 'Part 3 only',
};

export const CRITERIA = {
  FC: 'Fluency & Coherence',
  LR: 'Lexical Resource',
  GRA: 'Grammatical Range & Accuracy',
  PR: 'Pronunciation',
} as const;

/** "10 Dec", with the year if it is not this one. */
export function formatDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year });
}

export function formatDateTime(iso: string): string {
  const time = new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${formatDay(iso)}, ${time}`;
}

/** "+0.5", "−1"; empty when nothing changed. */
export function formatDelta(now: number, before: number | undefined): string {
  if (before === undefined || now === before) return '';
  return `${now > before ? '+' : '−'}${Math.abs(now - before)}`;
}

/**
 * Last and best band. A single part is a rougher estimate, so it counts only
 * while there is no scored full test. `tests`: newest first.
 */
export function bandStats(tests: HistoryTest[]) {
  const scored = tests.filter((t) => t.overall !== null);
  const full = scored.filter((t) => t.mode === 'full');
  const from = full.length ? full : scored;
  if (!from.length) return null;
  const best = from.reduce((a, b) => (b.overall! > a.overall! ? b : a));
  return { last: from[0], best, fullOnly: full.length > 0 };
}

export const ISSUE_TEXT: Record<Exclude<MistakeTag, 'other'>, { name: string; hint: string }> = {
  'past-tense': {
    name: 'Past tense',
    hint: 'When you tell a story, keep every finished action in the past: went, saw, decided.',
  },
  'present-perfect': {
    name: 'Present perfect',
    hint: 'Use have + past participle for experience and for things that are still true: “I have lived here for ten years.”',
  },
  articles: {
    name: 'Articles (a, an, the)',
    hint: 'Use a / an the first time you mention one thing, and the when the listener knows which one.',
  },
  'subject-verb': {
    name: 'Subject and verb agreement',
    hint: 'After he, she, it or one person, add -s to the verb. “People” is plural: people are.',
  },
  plurals: {
    name: 'Plurals',
    hint: 'Add -s after many, some and numbers. Words like information and advice have no plural.',
  },
  prepositions: {
    name: 'Prepositions',
    hint: 'Learn the preposition together with the word: depend on, good at, interested in.',
  },
  'word-order': {
    name: 'Word order',
    hint: 'Keep to subject, verb, object, then place and time: “I met my friend in the park yesterday.”',
  },
  comparatives: {
    name: 'Comparatives',
    hint: 'Short words take -er, long words take more. Never both: “better”, not “more better”.',
  },
  'word-choice': {
    name: 'Word choice',
    hint: 'If you are not sure of a word, choose a simpler one you know well or explain the idea.',
  },
  collocation: {
    name: 'Word combinations',
    hint: 'Learn words in pairs: make a decision, do homework, take a photo.',
  },
  'filler-overuse': {
    name: 'Too many filler words',
    hint: 'Replace “um” with a short silent pause, or with a phrase such as “Let me think”.',
  },
};
