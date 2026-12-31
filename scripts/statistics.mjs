/** Fewer values have no 95% confidence interval for their median. */
const MIN_VALUES = 6;

/**
 * Describes repeated measurements by their typical value, which is the median or the
 * mean, and how far they spread. The precision is how far the confidence interval may
 * reach to either side of the typical value, in percent of it, for that to count as
 * precise.
 */
export function summarize(values, statistic, precision) {
  const sorted = [...values].sort((a, b) => a - b);
  const typicalValue =
    statistic === "mean" ? findMean(sorted) : findQuantile(sorted, 0.5);
  const confidenceInterval =
    sorted.length < MIN_VALUES
      ? undefined
      : statistic === "mean"
        ? findIntervalOfMean(sorted)
        : findIntervalOfMedian(sorted);
  const tolerance = (typicalValue * precision) / 100;
  return {
    runs: sorted.length,
    statistic,
    typicalValue,
    // Absent if there are too few values for one.
    ...(confidenceInterval && { confidenceInterval }),
    isPrecise:
      confidenceInterval !== undefined &&
      confidenceInterval.low >= typicalValue - tolerance &&
      confidenceInterval.high <= typicalValue + tolerance,
    middleHalf: {
      low: findQuantile(sorted, 0.25),
      high: findQuantile(sorted, 0.75),
    },
    range: { low: sorted[0], high: sorted.at(-1) },
  };
}

function findMean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/** Interpolates between the two closest values, like most statistics software. */
function findQuantile(sorted, fraction) {
  const position = (sorted.length - 1) * fraction;
  const below = sorted[Math.floor(position)];
  const above = sorted[Math.ceil(position)];
  return below + (above - below) * (position % 1);
}

/**
 * Returns the narrowest pair of values, equally far from both ends, that has the true
 * median between them with a probability of at least 95%. This needs no assumption
 * about how the values are distributed.
 *
 * Each value is below the true median with a probability of one half. So the chance
 * that the true median lies outside follows from the binomial distribution.
 */
function findIntervalOfMedian(sorted) {
  const count = sorted.length;
  let probability = 0.5 ** count;
  let outside = 0;
  let skipped = 0;
  while (outside + probability <= 0.025) {
    outside += probability;
    probability *= (count - skipped) / (skipped + 1);
    skipped++;
  }
  return { low: sorted[skipped - 1], high: sorted[count - skipped] };
}

/**
 * Returns the 95% confidence interval of the mean, from Student's t-distribution. The
 * mean of 30 values is close enough to normally distributed for that, even if the
 * values themselves are not.
 */
function findIntervalOfMean(values) {
  const count = values.length;
  const mean = findMean(values);
  const squares = values.reduce(
    (total, value) => total + (value - mean) ** 2,
    0,
  );
  const standardError = Math.sqrt(squares / (count - 1) / count);
  const margin = findStudentFactor(count - 1) * standardError;
  return { low: mean - margin, high: mean + margin };
}

/**
 * Returns the 97.5% quantile of the t-distribution, which is 1.96 for many degrees of
 * freedom. This is the usual series for it, which is exact to 0.01 from 5 on.
 */
function findStudentFactor(degrees) {
  const z = 1.959964;
  return (
    z +
    (z ** 3 + z) / (4 * degrees) +
    (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * degrees ** 2) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * degrees ** 3)
  );
}
