export function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

export function sampleStdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = average(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1));
}

export function quantile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const at = Math.max(0, Math.min(sorted.length - 1, p * (sorted.length - 1)));
  const lower = Math.floor(at);
  const upper = Math.ceil(at);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (at - lower);
}

export function valueAtRiskAndExpectedShortfall(pnls: number[], confidence = 0.95): { var: number; expectedShortfall: number } {
  const losses = pnls.map((pnl) => -pnl);
  if (!losses.length) return { var: 0, expectedShortfall: 0 };
  const threshold = quantile(losses, confidence);
  const tail = losses.filter((loss) => loss >= threshold);
  return { var: Math.max(0, threshold), expectedShortfall: Math.max(0, average(tail)) };
}

export function returnsFromValues(values: number[]): number[] {
  return values.slice(1).flatMap((value, index) => {
    const previous = values[index];
    return previous > 0 ? [value / previous - 1] : [];
  });
}

export function correlation(xs: number[], ys: number[]): number {
  const count = Math.min(xs.length, ys.length);
  if (count < 2) return 0;
  const x = xs.slice(0, count);
  const y = ys.slice(0, count);
  const xMean = average(x);
  const yMean = average(y);
  const numerator = x.reduce((sum, value, i) => sum + (value - xMean) * (y[i] - yMean), 0);
  const denominator = Math.sqrt(
    x.reduce((sum, value) => sum + (value - xMean) ** 2, 0) *
    y.reduce((sum, value) => sum + (value - yMean) ** 2, 0),
  );
  return denominator ? numerator / denominator : 0;
}

export function linearRegression(xs: number[], ys: number[]): { slope: number; intercept: number; rSquared: number } {
  const count = Math.min(xs.length, ys.length);
  if (count < 2) return { slope: 0, intercept: 0, rSquared: 0 };
  const x = xs.slice(0, count);
  const y = ys.slice(0, count);
  const xMean = average(x);
  const yMean = average(y);
  const variance = x.reduce((sum, value) => sum + (value - xMean) ** 2, 0);
  const slope = variance ? x.reduce((sum, value, i) => sum + (value - xMean) * (y[i] - yMean), 0) / variance : 0;
  const intercept = yMean - slope * xMean;
  const total = y.reduce((sum, value) => sum + (value - yMean) ** 2, 0);
  const residual = y.reduce((sum, value, i) => sum + (value - (intercept + slope * x[i])) ** 2, 0);
  return { slope, intercept, rSquared: total ? Math.max(0, 1 - residual / total) : 0 };
}

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

export function blackScholesPrice(
  spot: number,
  strike: number,
  tau: number,
  iv: number,
  isCall: boolean,
  rate: number,
  dividendYield = 0,
): number {
  if (spot <= 0 || strike <= 0 || tau <= 0 || iv <= 0) return 0;
  const sqrtT = Math.sqrt(tau);
  const d1 = (Math.log(spot / strike) + (rate - dividendYield + 0.5 * iv * iv) * tau) / (iv * sqrtT);
  const d2 = d1 - iv * sqrtT;
  const discountedSpot = spot * Math.exp(-dividendYield * tau);
  const discountedStrike = strike * Math.exp(-rate * tau);
  return isCall
    ? discountedSpot * normalCdf(d1) - discountedStrike * normalCdf(d2)
    : discountedStrike * normalCdf(-d2) - discountedSpot * normalCdf(-d1);
}
