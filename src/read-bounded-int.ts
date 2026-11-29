/**
 * An integer within `[min, max]` from an environment variable; empty means the
 * default. Garbage and a value outside the limits throw: a silent fallback to the
 * default would hide a typo, and a silent "as requested" would bypass the runner
 * promise (`JEST_GROUP_WORKERS=16`).
 */
export const readBoundedInt = (
  raw: string | undefined,
  fallback: number,
  name: string,
  limits: { readonly min: number; readonly max: number },
): number => {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value)) {
    throw new Error(`${name} must be an integer, got "${raw}"`);
  }
  if (value < limits.min || value > limits.max) {
    throw new Error(`${name} must be from ${limits.min} to ${limits.max}, got ${value}`);
  }
  return value;
};
