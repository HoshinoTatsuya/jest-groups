/**
 * An integer greater than zero from an environment variable; empty means the default.
 * Garbage throws: a silent fallback to the default would hide a typo in CI.
 */
export const readPositiveInt = (raw: string | undefined, fallback: number, name: string): number => {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be an integer greater than zero, got "${raw}"`);
  }
  return value;
};
