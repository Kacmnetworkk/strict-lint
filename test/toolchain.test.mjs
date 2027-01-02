import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { scan } from '../dist/core-api.js';
import { corePath } from '../dist/native.js';
import { inspectTools, projectLocalBinDirs } from '../dist/tools.js';

const unix = { skip: process.platform === 'win32' };

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'strict-lint-toolchain-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const local = join(cwd, 'node_modules', '.bin');
  mkdirSync(local, { recursive: true });
  writeFileSync(join(cwd, 'main.py'), 'print(42)\n');
  const tool = (name, script) => writeFileSync(join(local, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { cwd, local, tool };
}

test('project-local tools are discovered with their path and run without being on PATH', unix, async t => {
  const { cwd, local, tool } = fixture(t);
  tool('ruff', 'printf ran > "$PWD/local-ruff"; exit 0');
  for (const dir of ['.venv/bin', 'venv/bin', 'vendor/bin']) mkdirSync(join(cwd, dir), { recursive: true });
  assert.equal((process.env.PATH ?? '').split(delimiter).includes(local), false);
  assert.deepEqual(await projectLocalBinDirs(cwd), [local, join(cwd, '.venv/bin'), join(cwd, 'venv/bin'), join(cwd, 'vendor/bin')]);

  const job = { language: 'Python', label: 'Ruff correctness', bin: 'ruff', args: [] };
  const direct = (await inspectTools([job], cwd, corePath())).find(entry => entry.bin === 'ruff');
  assert.equal(direct.present, true);
  assert.equal(direct.path, join(local, 'ruff'));

  const doctor = await scan({ cwd, profile: 'static', doctor: true });
  const reported = doctor.tools.find(entry => entry.bin === 'ruff');
  assert.equal(reported.present, true);
  assert.equal(reported.path, join(local, 'ruff'));

  const report = await scan({ cwd, profile: 'static' });
  const check = report.checks.find(entry => entry.bin === 'ruff');
  assert.equal(check.state, 'passed', check.output);
  assert.equal(existsSync(join(cwd, 'local-ruff')), true);
});

test('scan rejects timeout and parallelism outside their safe integer ranges', async t => {
  const { cwd } = fixture(t);
  const invalid = [
    [{ timeoutMs: 0 }, /timeoutMs/], [{ timeoutMs: 120_001 }, /timeoutMs/],
    [{ timeoutMs: 1.5 }, /timeoutMs/], [{ timeoutMs: Number.NaN }, /timeoutMs/],
    [{ parallelism: 0 }, /parallelism/], [{ parallelism: 33 }, /parallelism/],
    [{ parallelism: 2.5 }, /parallelism/], [{ parallelism: Number.POSITIVE_INFINITY }, /parallelism/],
  ];
  for (const [options, pattern] of invalid) await assert.rejects(() => scan({ cwd, ...options }), pattern);
  const report = await scan({ cwd, timeoutMs: 1, parallelism: 32 });
  assert.equal(report.exitCode, 0);
  const bounds = await scan({ cwd, timeoutMs: 120_000, parallelism: 1 });
  assert.equal(bounds.exitCode, 0);
});

test('a short timeoutMs bounds and kills a slow project-local analyzer', unix, async t => {
  const { cwd, tool } = fixture(t);
  tool('ruff', 'sleep 10; exit 0');
  tool('mypy', 'exit 0');
  const started = Date.now();
  const report = await scan({ cwd, profile: 'static', timeoutMs: 500 });
  const elapsed = Date.now() - started;
  const check = report.checks.find(entry => entry.bin === 'ruff');
  assert.equal(check.state, 'unavailable');
  assert.match(check.output, /timed out/);
  assert.ok(elapsed < 5000, `expected a bounded scan, took ${elapsed}ms`);
});

test('parallelism 1 executes project-local checks sequentially', unix, async t => {
  const { cwd, tool } = fixture(t);
  const record = name => `printf "start ${name}\\n" >> "$PWD/runs.log"; sleep 0.3; printf "end ${name}\\n" >> "$PWD/runs.log"`;
  tool('ruff', record('ruff'));
  tool('mypy', record('mypy'));
  const report = await scan({ cwd, profile: 'static', parallelism: 1, timeoutMs: 30_000 });
  assert.ok(report.checks.every(check => check.state === 'passed'), JSON.stringify(report.checks));
  assert.deepEqual(readFileSync(join(cwd, 'runs.log'), 'utf8').trim().split('\n'),
    ['start ruff', 'end ruff', 'start mypy', 'end mypy']);
});
