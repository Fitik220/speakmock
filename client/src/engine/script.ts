// Examiner lines. Every line is one short sentence: Chrome's speechSynthesis
// silently cuts utterances that run longer than ~15 seconds.
import type { CueCard } from '@shared/index';

export const SCRIPT = {
  greeting: [
    'Good morning.',
    'Welcome to the speaking test.',
    'In this first part, I would like to ask you some questions about yourself.',
  ],
  topicIntro: (title: string) => `Let's talk about ${title}.`,
  thanks: 'Thank you.',

  part2Intro: [
    "Now, in Part 2, I'm going to give you a topic.",
    "I'd like you to talk about it for one to two minutes.",
    "Before you talk, you'll have one minute to think about what you're going to say.",
    'You can make some notes if you wish.',
    'Here is your topic.',
  ],
  part2Topic: (card: CueCard) =>
    `I'd like you to ${card.title.charAt(0).toLowerCase()}${card.title.slice(1)}`,
  part2Start: [
    'All right.',
    'Remember, you have one to two minutes for this.',
    'Please start speaking now.',
  ],
  part2Resume: ['Please start speaking now.'],

  part3Intro: (card: CueCard) => [
    `We've been talking about ${card.topic.toLowerCase()}.`,
    "Now I'd like to discuss some more general questions related to this.",
  ],
  part3IntroOnly: (card: CueCard) => [
    'Good morning.',
    `In this part of the test, we're going to discuss ${card.topic.toLowerCase()}.`,
    "I'd like to ask you some general questions.",
  ],
  subtopicIntro: (title: string) => `Let's consider ${title.toLowerCase()}.`,

  endFull: ['Thank you.', 'That is the end of the speaking test.'],
  endPart: (n: 1 | 2 | 3) => ['Thank you.', `That is the end of Part ${n}.`],
} as const;

/** Every line must be short enough for speechSynthesis (checked in tests). */
export const MAX_LINE_CHARS = 120;
