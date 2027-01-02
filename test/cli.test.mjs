import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('changed mode reports when Git is unavailable', { skip: process.platform === 'win32' }, t => {
  const { run } = fixture(t);
  const result = run('--changed');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /requires Git on PATH/);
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
  executable('ruff', String.raw`printf './case.py:2:4: F821 Undefined \033[31mname\n' >&2; exit 1`);
  const incomplete = run('--static', '--json');
  assert.equal(incomplete.status, 2);
  const report = JSON.parse(incomplete.stdout);
  assert.deepEqual(report.checks.map(x => [x.bin, x.state, x.output]), [
    ['ruff', 'failed', './case.py:2:4: F821 Undefined name'], ['mypy', 'unavailable', 'mypy was not found on PATH.'],
  ]);
  assert.deepEqual(report.checks[0].diagnostics, [{ file: 'case.py', line: 2, column: 4, rule: 'F821', severity: null, message: 'Undefined name' }]);
  assert.deepEqual(report.checks[1].diagnostics, []);
  assert.deepEqual(report.coverage.gaps, ['tool_unavailable']);
  assert.deepEqual(report.coverage.native, [{ language: 'Python', status: 'incomplete', planned: 2, passed: 0, failed: 1, unavailable: 1, notRun: 0 }]);
  executable('mypy', 'exit 0');
  assert.equal(run('--static').status, 1);
  executable('ruff', 'exit 0');
  assert.equal(run('--static').status, 0);
});

test('runtime invokes the test runner only on explicit request', { skip: process.platform === 'win32' }, t => {
  const { run, write, executable } = fixture(t);
  write('test_sample.py', 'def test_fixture(): pass');
  write('index.html', '<!doctype html>');
  const blocked = run('--runtime', '--json');
  assert.equal(blocked.status, 2);
  assert.deepEqual(JSON.parse(blocked.stdout).coverage.gaps, ['tool_unavailable']);
  executable('python', '[ "$1 $2 $3 $4" = "-m pytest -q ." ]');
  assert.deepEqual(JSON.parse(run('--json').stdout).checks, []);
  const result = run('--runtime', '--json');
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.checks[0].label, 'pytest');
  assert.equal(report.checks[0].state, 'passed');
  assert.deepEqual(report.coverage.gaps, []);
  assert.deepEqual(report.coverage.native.map(x => [x.language, x.status]), [['HTML', 'not_applicable'], ['Python', 'completed']]);
});

test('reports missing project configuration separately from inapplicable checks', t => {
  const { run, write } = fixture(t);
  write('index.html', '<!doctype html>');
  const htmlOnly = run('--runtime', '--json');
  assert.equal(htmlOnly.status, 2);
  const report = JSON.parse(htmlOnly.stdout);
  assert.deepEqual(report.coverage.gaps, ['no_native_checks']);
  assert.equal(report.coverage.native[0].status, 'not_applicable');
  assert.equal(report.summary.unavailable, 0);

  write('main.rs', 'fn main() {}');
  const noManifest = JSON.parse(run('--runtime', '--json').stdout);
  assert.deepEqual(noManifest.coverage.gaps, ['no_native_checks', 'missing_adapter_inputs']);
  assert.equal(noManifest.coverage.native.find(x => x.language === 'Rust').status, 'not_configured');
});

test('--version prints the package version and --format selects the output format', t => {
  const { run, write } = fixture(t);
  const version = run('--version');
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), `strict-lint ${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}`);
  assert.match(run('--help').stdout, /--format <format>/);

  write('my code.py', 'key = rsa.generate_private_key()\n');
  const json = run('--json');
  const compact = run('--compact');
  for (const [alias, format] of [['--json', 'json'], ['--compact', 'compact']]) {
    const result = run('--format', format);
    assert.equal(result.status, json.status);
    const fromFormat = JSON.parse(result.stdout);
    const fromAlias = JSON.parse(alias === '--json' ? json.stdout : compact.stdout);
    assert.deepEqual({ ...fromFormat, checkedAt: null }, { ...fromAlias, checkedAt: null });
  }

  const sarif = run('--format', 'sarif');
  assert.equal(sarif.status, 0);
  const log = JSON.parse(sarif.stdout);
  assert.equal(log.version, '2.1.0');
  assert.equal(log.runs[0].tool.driver.name, 'Strict Lint');
  assert.deepEqual(log.runs[0].results.map(result => [result.ruleId, result.level]), [['strict-lint/pq-RSA', 'warning']]);

  // Exit-code semantics stay those of the report: an incomplete scan still exits 2.
  const empty = fixture(t);
  const incomplete = empty.run('--format', 'sarif');
  assert.equal(incomplete.status, 2);
  assert.equal(JSON.parse(incomplete.stdout).runs[0].tool.driver.name, 'Strict Lint');
});

test('conflicting or unknown output flags fail with a usage error', t => {
  const { run } = fixture(t);
  const conflicts = [
    ['--json', '--compact'],
    ['--format', 'json', '--json'],
    ['--format', 'compact', '--compact'],
    ['--format', 'yaml'],
    ['--format', 'json', '--format', 'sarif'],
    ['--format'],
  ];
  for (const args of conflicts) {
    const result = run(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.stderr, /Strict Lint:/, args.join(' '));
    assert.equal(result.stdout, '', args.join(' '));
  }
  assert.match(run('--json', '--compact').stderr, /conflict/);
  assert.match(run('--format', 'yaml').stderr, /--format/);
});
