// Pronunciation is an ESTIMATE: nobody listens to the sounds. Two indirect signals:
//  A  how sure Whisper was (avg_logprob per segment, weighted by duration);
//  B  places where the LLM sees a likely mis-recognition (words that make no
//     sense there) — the recogniser could not make out what was said.
// The result never strays more than one band from the other criteria.
// Thresholds are a first guess — to be calibrated in Stage 8.

export interface SegmentInput {
  start: number;
  end: number;
  avgLogprob?: number | null;
}

/** Segments below this count as "unsure". */
export const UNSURE_LOGPROB = -0.5;

/** Mean logprob → band, best first. 9 is never given on indirect evidence. */
const SCALE: [minLogprob: number, band: number][] = [
  [-0.2, 8],
  [-0.32, 7],
  [-0.45, 6],
  [-0.6, 5],
  [-0.85, 4],
];
const LOWEST = 3;

export interface PronunciationResult {
  band: number;
  estimated: true;
  rationale: string;
  signals: {
    meanLogprob: number | null;
    /** 0–1, share of speech time in unsure segments. */
    unsureShare: number | null;
    unclearPlaces: number;
    unclearPer100: number;
  };
}

/** Whole bands within ±1 of `mean`. */
export function clampToMean(band: number, mean: number): number {
  const lo = Math.max(0, Math.ceil(mean - 1));
  const hi = Math.min(9, Math.floor(mean + 1));
  return Math.min(hi, Math.max(lo, Math.round(band)));
}

export function estimatePronunciation(input: {
  segments: SegmentInput[];
  words: number;
  unclearPlaces: number;
  /** FC, LR, GRA */
  otherBands: number[];
}): PronunciationResult {
  const mean = input.otherBands.reduce((a, b) => a + b, 0) / input.otherBands.length;
  const segs = input.segments
    .filter((s): s is SegmentInput & { avgLogprob: number } => typeof s.avgLogprob === 'number')
    .map((s) => ({ lp: s.avgLogprob, w: Math.max(0.1, s.end - s.start) }));
  const weight = segs.reduce((n, s) => n + s.w, 0);
  const meanLogprob = weight ? segs.reduce((n, s) => n + s.lp * s.w, 0) / weight : null;
  const unsureShare = weight
    ? segs.filter((s) => s.lp < UNSURE_LOGPROB).reduce((n, s) => n + s.w, 0) / weight
    : null;
  const unclearPer100 = input.words ? (input.unclearPlaces / input.words) * 100 : 0;

  let band =
    meanLogprob === null ? mean : (SCALE.find(([min]) => meanLogprob >= min)?.[1] ?? LOWEST);
  if ((unsureShare ?? 0) > 0.3) band -= 1;
  if (unclearPer100 > 3) band -= 2;
  else if (unclearPer100 > 1) band -= 1;

  const final = clampToMean(band, mean);
  return {
    band: final,
    estimated: true,
    rationale: explain(input.unclearPlaces, unclearPer100, unsureShare ?? 0),
    signals: {
      meanLogprob: meanLogprob === null ? null : Math.round(meanLogprob * 1000) / 1000,
      unsureShare: unsureShare === null ? null : Math.round(unsureShare * 100) / 100,
      unclearPlaces: input.unclearPlaces,
      unclearPer100: Math.round(unclearPer100 * 10) / 10,
    },
  };
}

function explain(places: number, per100: number, unsure: number): string {
  const n = `${places} place${places === 1 ? '' : 's'}`;
  const first =
    per100 > 3 || unsure > 0.3
      ? `Your speech was often hard for our speech recognition to make out${places ? ` — ${n} came out as words that don't fit` : ''}.`
      : places > 0
        ? `You were mostly easy to understand, but ${n} may have been unclear.`
        : 'Your words were recognised clearly throughout.';
  return `${first} This band is estimated from how well software understood you, not from your accent, stress or intonation.`;
}
