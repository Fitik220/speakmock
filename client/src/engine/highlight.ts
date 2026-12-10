// Splits a transcript into plain and highlighted parts. The server guarantees
// that every quote is an exact substring; positions are found here.
import type { Mistake } from '@shared/index';

export interface TranscriptPart {
  t: string;
  mistake?: Mistake;
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/**
 * Marks never overlap. The same quote twice means two places: each mistake takes
 * the first free occurrence. Longer quotes go first, so "is" inside "people is
 * friendly" cannot take the place of the longer one.
 */
export function highlight(text: string, mistakes: Mistake[]): TranscriptPart[] {
  const taken: { start: number; end: number; mistake: Mistake }[] = [];
  const bySize = [...mistakes].sort((a, b) => b.quote.length - a.quote.length);
  for (const mistake of bySize) {
    const q = mistake.quote;
    if (!q) continue;
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + 1)) {
      const end = i + q.length;
      const cutsWord =
        (isWordChar(q[0]) && isWordChar(text[i - 1])) ||
        (isWordChar(q[q.length - 1]) && isWordChar(text[end]));
      if (cutsWord || taken.some((t) => i < t.end && t.start < end)) continue;
      taken.push({ start: i, end, mistake });
      break;
    }
  }
  taken.sort((a, b) => a.start - b.start);

  const parts: TranscriptPart[] = [];
  let at = 0;
  for (const { start, end, mistake } of taken) {
    if (start > at) parts.push({ t: text.slice(at, start) });
    parts.push({ t: text.slice(start, end), mistake });
    at = end;
  }
  if (at < text.length) parts.push({ t: text.slice(at) });
  return parts;
}
