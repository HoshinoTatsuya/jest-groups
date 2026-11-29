/**
 * The coverage percentage as istanbul computes it (`percent.js`): truncation to
 * hundredths, not rounding; an empty metric is 100. Otherwise at the threshold boundary
 * (89.996 %) the runner and jest would answer differently.
 */
export const coveragePercent = (covered: number, total: number): number =>
  total > 0 ? Math.floor((1000 * 100 * covered) / total / 10) / 100 : 100;
