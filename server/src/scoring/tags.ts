// What kind of mistake it is: the same short list for every test, so that
// mistakes can be counted across tests. Same list in shared/src/index.ts.
export const MISTAKE_TAGS = [
  'past-tense',
  'present-perfect',
  'articles',
  'subject-verb',
  'plurals',
  'prepositions',
  'word-order',
  'comparatives',
  'word-choice',
  'collocation',
  'filler-overuse',
  'other',
] as const;
export type MistakeTag = (typeof MISTAKE_TAGS)[number];
