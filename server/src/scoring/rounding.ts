/** Overall band: the mean of the criteria to the nearest 0.5; .25 and .75 go UP. */
export const overallBand = (bands: number[]): number =>
  Math.round((bands.reduce((a, b) => a + b, 0) / bands.length) * 2) / 2;

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
