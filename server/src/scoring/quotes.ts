// LLM quotes are trusted only if they are really in the transcript.

/** Same length as the input, so indexes stay valid. */
const fold = (s: string) =>
  s
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s/g, ' ')
    .toLowerCase();

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/** Start of `quote` in `text` as whole words, from `from`; -1 if absent. */
function indexOfWords(text: string, quote: string, from: number): number {
  for (let i = text.indexOf(quote, from); i !== -1; i = text.indexOf(quote, i + 1)) {
    const end = i + quote.length;
    const cutsStart = isWordChar(quote[0]) && isWordChar(text[i - 1]);
    const cutsEnd = isWordChar(quote[quote.length - 1]) && isWordChar(text[end]);
    if (!cutsStart && !cutsEnd) return i;
  }
  return -1;
}

/**
 * The exact substring of `text` that matches `quote` (case, quote marks and
 * surrounding punctuation may differ), or null. `nth` picks a later occurrence.
 */
export function findQuote(text: string, quote: string, nth = 0): string | null {
  const t = fold(text);
  const trimmed = quote.trim().replace(/^["“”'‘’.…\s]+|["“”…\s]+$/g, '');
  const variants = [trimmed, trimmed.replace(/[.,;:!?'’]+$/, '')];
  for (const v of variants) {
    const q = fold(v);
    if (!/[\p{L}\p{N}]/u.test(q)) continue;
    let i = indexOfWords(t, q, 0);
    for (let n = 0; n < nth && i !== -1; n++) i = indexOfWords(t, q, i + q.length);
    if (i !== -1) return text.slice(i, i + q.length);
  }
  return null;
}
