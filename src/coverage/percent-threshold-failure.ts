/**
 * The failure text of a percent coverage threshold, as in the jest of THE version installed
 * in the project (`CoverageReporter._checkThreshold`): before 30.4
 * `"<name>" coverage threshold for <metric> (<threshold>%) not met: <actual>%`, since
 * 30.4 `Coverage for <metric> (<actual>%) does not meet "<name>" threshold
 * (<threshold>%)`. If the version is unknown (a wrapper did not give it in `--showConfig`),
 * the text of the newest jest.
 */
export const percentThresholdFailure = (
  name: string,
  key: string,
  threshold: number,
  actual: number,
  jestVersion: string | null,
): string => {
  const [major, minor] = (jestVersion ?? '').split('.').map((part) => Number.parseInt(part, 10));
  const before304 =
    major !== undefined && minor !== undefined && !Number.isNaN(major) && !Number.isNaN(minor)
      ? major < 30 || (major === 30 && minor < 4)
      : false;
  return before304
    ? `Jest: "${name}" coverage threshold for ${key} (${threshold}%) not met: ${actual}%`
    : `Jest: Coverage for ${key} (${actual}%) does not meet "${name}" threshold (${threshold}%)`;
};
