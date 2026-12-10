/** IELTS overall band: the mean of the criteria, rounded DOWN to the nearest 0.5. */
export const overallBand = (bands: number[]): number =>
  Math.floor((bands.reduce((a, b) => a + b, 0) / bands.length) * 2) / 2;

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
