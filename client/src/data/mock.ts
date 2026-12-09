// Stage 1 mock data — copied from design-reference/*.html renderVals().
// Replaced by the real question bank (Stage 3) and server results (Stage 5).
import type { CriterionBand, CueCardQuestion } from '@shared/index';
import type { AnswerCardProps } from '../components/AnswerCard';

export const mockPart1 = {
  topic: 'Your hometown',
  questionIndex: 3,
  questionsInTopic: 4,
  question: 'What do you like most about your hometown?',
  overallIndex: 7,
  overallTotal: 10,
  partElapsed: '2:41',
  partTotal: '5:00',
  answerElapsed: '0:14',
  wave: [
    10, 18, 28, 16, 34, 24, 12, 30, 40, 22, 14, 26, 36, 20, 10, 18, 30, 38, 24, 12, 20, 32, 16, 26,
    36, 18, 10, 22, 30, 14, 8, 12,
  ],
};

export const mockCueCard: CueCardQuestion = {
  id: 'p2-place-liked',
  part: 'p2',
  topic: 'Travel and tourism',
  text: 'Describe a place you visited that you really liked.',
  points: ['where it was', 'when you went there', 'what you did there'],
  explain: 'and explain why you liked this place so much.',
  explainShort: 'and explain why you liked it',
};

export const mockNotes = `Samarkand · last spring w/ family
Registan at night · bazaar, plov
why: history + calm, felt proud`;

export const mockPart2 = {
  prepRemaining: 42,
  prepTotal: 60,
  speakElapsed: 83,
  speakTotal: 120,
  wave: [
    12, 20, 30, 18, 36, 26, 14, 32, 44, 24, 16, 28, 38, 22, 12, 20, 32, 42, 26, 14, 22, 34, 18, 28,
    38, 20, 12, 24, 32, 16, 10, 22, 30, 18, 26, 36, 14, 20, 12, 8,
  ],
};

export const mockPart3 = {
  topic: 'Travel and tourism',
  questionNumber: 2,
  question:
    'Why do you think some people prefer to travel abroad rather than in their own country?',
  partElapsed: '1:58',
  partTotal: '5:00',
  answerElapsed: '0:06',
};

export const mockMicLevels = [
  8, 14, 22, 30, 18, 26, 32, 20, 12, 24, 30, 16, 10, 18, 26, 14, 8, 6, 6, 6, 6, 6, 6, 6,
];
export const mockMicActiveBars = 17;

// Results — criteria are whole bands (design showed 6.5/6.0/6.5/7.0; ROADMAP requires integers).
export const mockCriteria: { name: string; score: CriterionBand; note: string }[] = [
  {
    name: 'Fluency & Coherence',
    score: 7,
    note: 'Speaks at length, but hesitates and repeats “and” to link ideas.',
  },
  {
    name: 'Lexical Resource',
    score: 6,
    note: 'Enough vocabulary for familiar topics; relies on “very good”, “big”, “nice”.',
  },
  {
    name: 'Grammatical Range & Accuracy',
    score: 6,
    note: 'Mix of simple and complex sentences; subject–verb agreement slips.',
  },
  {
    name: 'Pronunciation',
    score: 7,
    note: 'Clear and easy to follow. Estimated from audio — least precise score.',
  },
];

export const mockTestDuration = '13 min 42 s';

export const mockMetrics = [
  { label: 'Total speaking time', value: '9:12', hint: 'Out of 13:42 test time' },
  { label: 'Words per minute', value: '118', hint: 'Natural range ≈ 120–150' },
  { label: 'Long pauses (2 s+)', value: '6', hint: 'Mostly in Part 3' },
  { label: 'Filler words', value: '14', hint: '“uhm”, “eh”, “hmm”' },
];

export const mockAnswers: Record<'p1' | 'p2' | 'p3', AnswerCardProps[]> = {
  p1: [
    {
      tag: 'Part 1 · Hometown',
      question: 'What do you like most about your hometown?',
      length: '0:24',
      parts: [
        { t: 'I like that my hometown ' },
        { t: 'is very good', mark: 'lexis' },
        { t: ' for living. ' },
        { t: 'Uhm…', mark: 'filler' },
        { t: ' People there ' },
        { t: 'is', mark: 'grammar' },
        { t: ' very friendly and the food is cheap.' },
      ],
      feedback: '“People is” → “people are”. “Very good” is vague — name what makes it good.',
      better:
        'What I love most is how close-knit the community is — neighbours actually know each other, and the local food is both tasty and affordable.',
    },
    {
      tag: 'Part 1 · Hometown',
      question: 'Has your hometown changed much in recent years?',
      length: '0:19',
      parts: [
        { t: 'Yes, it changed a lot. Now there ' },
        { t: 'is many', mark: 'grammar' },
        { t: ' new buildings and ' },
        { t: 'big', mark: 'lexis' },
        { t: ' roads.' },
      ],
      feedback: 'Use present perfect for change up to now: “it has changed”. “There are many”.',
      better:
        'Yes, dramatically. Over the last five years whole neighbourhoods have been rebuilt, and the roads have been widened to cope with traffic.',
    },
  ],
  p2: [
    {
      tag: 'Part 2 · Long turn · 1:47 of 2:00',
      question: 'Describe a place you visited that you really liked.',
      length: '1:47',
      parts: [
        { t: 'I want to talk about Samarkand. I went there last spring with my family. ' },
        { t: 'Eh…', mark: 'filler' },
        { t: ' We ' },
        { t: 'have visited', mark: 'grammar' },
        { t: ' Registan at night and it was ' },
        { t: 'very very beautiful', mark: 'lexis' },
        { t: '…' },
      ],
      feedback:
        'Good structure — you covered all four points. Past simple for a finished trip: “we visited”. Swap repeated “very” for stronger adjectives.',
      better:
        'We visited the Registan after dark, and honestly it was breathtaking — the tiled madrasas were lit up in gold and blue.',
    },
  ],
  p3: [
    {
      tag: 'Part 3 · Travel and tourism',
      question:
        'Why do you think some people prefer to travel abroad rather than in their own country?',
      length: '0:52',
      parts: [
        { t: 'I think people want to see new culture. ' },
        { t: 'Also' },
        { t: ' sometimes travel abroad is ' },
        { t: 'more cheap', mark: 'grammar' },
        { t: ' than in own country. ' },
        { t: 'Hmm… …', mark: 'filler' },
      ],
      feedback:
        '“More cheap” → “cheaper”. Develop the idea with an example and a contrast to reach band 7.',
      better:
        'Partly it is curiosity about other cultures, but there is a practical side too: a package holiday to Turkey can actually be cheaper than a domestic trip, which surprises many people.',
    },
  ],
};
