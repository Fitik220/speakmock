// Examiner lines. Every line has a stable id: it names the pre-rendered audio
// file (public/audio/{voice}/{id}.mp3). Lines stay one short sentence —
// the speechSynthesis fallback cuts utterances longer than ~15 seconds.
import type { CueCard, Part1Topic, Part3Subtopic } from '@shared/index';

export interface Line {
  id: string;
  text: string;
}

const L = (id: string, text: string): Line => ({ id, text });
const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const SCRIPT = {
  greeting: [
    L('greeting-morning', 'Good morning.'),
    L('greeting-welcome', 'Welcome to the speaking test.'),
    L('p1-intro', 'In this first part, I would like to ask you some questions about yourself.'),
  ],
  topicIntro: (t: Part1Topic) => L(`topic-intro-${t.id}`, `Let's talk about ${t.title}.`),
  thanks: L('thanks', 'Thank you.'),

  /** Said at once after a Part 3 answer, while the follow-up is being chosen. */
  acks: [L('ack-okay', 'Okay.'), L('ack-right', 'Right.'), L('ack-i-see', 'I see.')],
  mmhm: L('ack-mm-hm', 'Mm-hm.'),
  why: L('why', 'Why?'),
  whynot: L('whynot', 'Why not?'),
  tellMore: L('tell-more', 'Can you tell me a bit more?'),

  part2Intro: [
    L('p2-intro-1', "Now, in Part 2, I'm going to give you a topic."),
    L('p2-intro-2', "I'd like you to talk about it for one to two minutes."),
    L(
      'p2-intro-3',
      "Before you talk, you'll have one minute to think about what you're going to say.",
    ),
    L('p2-intro-4', 'You can make some notes if you wish.'),
    L('p2-intro-5', 'Here is your topic.'),
  ],
  part2Topic: (card: CueCard) => L(`p2-topic-${card.id}`, `I'd like you to ${lc(card.title)}`),
  part2Start: [
    L('p2-start-1', 'All right.'),
    L('p2-start-2', 'Remember, you have one to two minutes for this.'),
    L('p2-start-3', 'Please start speaking now.'),
  ],
  part2Resume: [L('p2-start-3', 'Please start speaking now.')],

  part3Intro: (card: CueCard) => [
    L(`p3-intro-${card.id}`, `We've been talking about ${card.topic.toLowerCase()}.`),
    L('p3-intro-general', "Now I'd like to discuss some more general questions related to this."),
  ],
  part3IntroOnly: (card: CueCard) => [
    L('greeting-morning', 'Good morning.'),
    L(
      `p3only-intro-${card.id}`,
      `In this part of the test, we're going to discuss ${card.topic.toLowerCase()}.`,
    ),
    L('p3only-ask', "I'd like to ask you some general questions."),
  ],
  subtopicIntro: (card: CueCard, sub: Part3Subtopic) =>
    L(`p3-sub-${card.id}-${sub.id}`, `Let's consider ${sub.title.toLowerCase()}.`),

  endFull: [L('thanks', 'Thank you.'), L('end-test', 'That is the end of the speaking test.')],
  endPart: (n: 1 | 2 | 3) => [
    L('thanks', 'Thank you.'),
    L(`end-part-${n}`, `That is the end of Part ${n}.`),
  ],
} as const;

/** Every line must be short enough for speechSynthesis (checked in tests). */
export const MAX_LINE_CHARS = 120;
