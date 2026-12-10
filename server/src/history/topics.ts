// Which Part 1 topic a question belongs to. Taken from the questions really
// asked, so it needs no extra fields in the session.

/** "p1-maps-2" → "p1-maps" (the topic id); null for the introduction and other parts. */
export const part1TopicOf = (questionId: string): string | null =>
  /^(p1-.+)-\d+$/.exec(questionId)?.[1] ?? null;
