import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'strict-lint-test-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'bin');
  mkdirSync(bin);
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, env: { ...process.env, PATH: bin }, encoding: 'utf8', timeout: 5000 });
    assert.ifError(result.error);
    return result;
  };
  return { cwd, run, write: (name, text) => writeFileSync(join(cwd, name), text),
    executable: (name, script) => writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 }) };
}

test('default scan needs no tools, and gate emits structured advisories', t => {
  const { run, write } = fixture(t);
  write('my code.py', 'key = rsa.generate_private_key()\n');
  const advisory = run('--json');
  assert.equal(advisory.status, 0);
  const report = JSON.parse(advisory.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.profile, 'policy');
  assert.deepEqual(report.checks, []);
  assert.deepEqual(report.findings, [{ file: 'my code.py', line: 1, family: 'RSA' }]);
  assert.equal(run('--fail-on-advisory', 'my code.py').status, 1);
});

test('usage errors, outside scopes and empty projects fail without a clean verdict', t => {
  const { run } = fixture(t);
  assert.equal(run('-h').status, 0);
  for (const args of [['--bogus'], ['--static', '--runtime'], ['--runtime', '.'], ['..']]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Strict Lint:/);
  }
  const empty = run('--json');
  assert.equal(empty.status, 2);
  assert.equal(JSON.parse(empty.stdout).incomplete, true);
});

test('scope limits discovery and reports skipped candidates', t => {
  const { run, write } = fixture(t);
  write('clean.py', 'value = 1');
  write('large.py', ' '.repeat(512 * 1024 + 1));
  assert.equal(run('clean.py').status, 0);
  const result = run('--json');
  assert.equal(result.status, 2);
  assert.match(JSON.parse(result.stdout).notes.join(' '), /oversized/);
});

test('static checks distinguish failure, success, missing tools and coverage', { skip: process.platform === 'win32' }, t => {
  const { run, write, executable } = fixture(t);
  write('case.py', 'x = 1');
  executable('ruff', String.raw`printf 'bad\033[31m check\n' >&2; exit 1`);
  const incomplete = run('--static', '--json');
  assert.equal(incomplete.status, 2);
  assert.deepEqual(JSON.parse(incomplete.stdout).checks.map(x => [x.bin, x.state, x.output]), [
    ['ruff', 'failed', 'bad check'], ['mypy', 'unavailable', 'mypy was not found on PATH.'],
  ]);
  executable('mypy', 'exit 0');
  assert.equal(run('--static').status, 1);
  executable('ruff', 'exit 0');
  assert.equal(run('--static').status, 0);
});

test('runtime invokes the test runner only on explicit request', { skip: process.platform === 'win32' }, t => {
  const { run, write, executable } = fixture(t);
  write('test_sample.py', 'def test_fixture(): pass');
  executable('python', '[ "$1 $2 $3 $4" = "-m pytest -q ." ]');
  assert.deepEqual(JSON.parse(run('--json').stdout).checks, []);
  const result = run('--runtime', '--json');
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.checks[0].label, 'pytest');
  assert.equal(report.checks[0].state, 'passed');
});
