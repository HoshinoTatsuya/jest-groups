'use strict';
/**
 * Measuring the cost of grouping. Run: `pnpm build && node bench/capacity.cjs`.
 *
 *  1. planning without running: estimating the number of tests by AST and the layout
 *     (`estimateTests`, `planGroups`) on 1 / 10 / 50 thousand files;
 *  2. an end-to-end run in a mkdtemp project: 3,000 trivial tests in 300
 *     files: what running jest per group costs. Tests run in groups
 *     of ≤300 with `--maxWorkers=2`, as the library itself requires.
 */
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, sep } = require('node:path');
const { performance } = require('node:perf_hooks');
const ts = require('typescript');
const { estimateTests, planGroups } = require('../dist/index.js');

const spec = (index, tests) =>
  `describe('module ${index}', () => {\n${Array.from(
    { length: tests },
    (_, t) => `  it('case ${t}', () => {\n    expect(${t} + 1).toBe(${t + 1});\n  });\n`,
  ).join('')}});\n`;

function planning() {
  console.log('## 1. planning (without running)');
  for (const files of [1_000, 10_000, 50_000]) {
    const texts = Array.from({ length: files }, (_, i) => spec(i, 1 + (i % 25)));
    let started = performance.now();
    const entries = texts.map((text, i) => ({ file: `src/m${i}.spec.ts`, tests: estimateTests(ts, `m${i}.spec.ts`, text) }));
    const estimateMs = performance.now() - started;
    started = performance.now();
    const groups = planGroups(entries, 285);
    const planMs = performance.now() - started;
    const total = entries.reduce((sum, entry) => sum + entry.tests, 0);
    console.log(
      `files ${files} (tests ${total}): AST estimate ${(estimateMs / 1000).toFixed(2)} s, layout ${planMs.toFixed(0)} ms, groups ${groups.length}`,
    );
  }
}

function endToEnd() {
  console.log('## 2. end-to-end run: 300 files × 10 tests');
  const root = mkdtempSync(join(tmpdir(), 'jest-groups-bench-'));
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'bench', private: true }));
    writeFileSync(join(root, 'jest.config.js'), "module.exports = { testEnvironment: 'node', maxWorkers: 2 };\n");
    mkdirSync(join(root, 'src'));
    for (let i = 0; i < 300; i++) {
      writeFileSync(join(root, 'src', `m${i}.spec.js`), spec(i, 10));
    }
    const jest = join(__dirname, '..', 'node_modules', '.bin', 'jest');
    const cli = join(__dirname, '..', 'dist', 'bin', 'jest-groups.js');
    const run = (label, args) => {
      const started = performance.now();
      const output = execFileSync(process.execPath, [cli, '--out', join(root, `${label}.json`), '--', jest, ...args], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const seconds = (performance.now() - started) / 1000;
      const groups = (output.match(/\[group \d+, \d+\/\d+\]/g) ?? []).length;
      return { seconds, groups, output };
    };
    // The first run warms up the test count cache and the jest transform cache.
    run('warm', []);
    const all = run('all', []);
    const one = run('one', ['--testPathPatterns', 'src/m0\\.spec\\.js$']);
    console.log(
      `3,000 tests: ${all.seconds.toFixed(1)} s; one file (one group): ${one.seconds.toFixed(1)} s: the fixed cost of a group`,
    );
    console.log(all.output.split('\n').filter((line) => /group/i.test(line)).slice(0, 3).join('\n'));
  } finally {
    // Only the directory created by mkdtemp in this run is removed.
    if (root.startsWith(tmpdir() + sep) && root.includes('jest-groups-bench-')) {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

planning();
endToEnd();
