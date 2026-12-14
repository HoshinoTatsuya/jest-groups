# Security policy

jest-groups runs test commands on developer machines and in CI. A vulnerability is a test path,
file name or argument that runs as shell code, a report written outside the path it was given,
or a report that the no-skipped check accepts although tests were skipped or did not run.

## Reporting

Please report vulnerabilities privately through GitHub: the **Security** tab of this repository,
**Report a vulnerability** (a private security advisory). Do not open a public issue or pull request
for a path or argument that runs as code or a check that passes wrongly.

A useful report says which version, which runner (jest, vitest or pytest) with its version, the
platform, and the smallest project that shows it.

## What to expect

- An acknowledgement within 7 days.
- A fix, or an explanation of why the behaviour is intended, within 30 days of the acknowledgement;
  a limit the README documents is not a vulnerability unless the report shows the documentation is
  wrong.
- A release with a CHANGELOG entry that credits the reporter, unless they ask not to be named, and a
  published advisory once the fixed version is on npm.

## Supported versions

Only the latest release on npm gets fixes. The package is pre-1.0, so a fix may come in a minor
version that changes the API; such a version has a **Migration** section in the CHANGELOG.
