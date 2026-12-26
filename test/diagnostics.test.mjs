import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { diagnosticsFor } from '../dist/diagnostics.js';
import { runChecks } from '../dist/engine.js';
import { nativeCoverage } from '../dist/coverage.js';

const root = resolve('fixture');
const parse = (bin, output, args = []) => diagnosticsFor({ job: { bin, args }, output }, root);

test('normalizes adapter formats without inventing missing fields', () => {
  assert.deepEqual(parse('javac', './Main Test.java:7: error: cannot find symbol'), [
    { file: 'Main Test.java', line: 7, column: null, severity: 'error', rule: null, message: 'cannot find symbol' },
  ]);
  assert.deepEqual(parse('clang-tidy', `${resolve(root, 'src/main.cpp')}:10:2: warning: move over copy [performance-move-const-arg]`), [
    { file: 'src/main.cpp', line: 10, column: 2, severity: 'warning', rule: 'performance-move-const-arg', message: 'move over copy' },
  ]);
  assert.deepEqual(parse('mypy', 'checks/test.py:4:9: error: Incorrect return  [return-value]'), [
    { file: 'checks/test.py', line: 4, column: 9, severity: 'error', rule: 'return-value', message: 'Incorrect return' },
  ]);
  assert.equal(parse('cargo', 'src/main.rs:1:3: error[E0425]: cannot find value')[0].rule, 'E0425');
  assert.equal(parse('dotnet', './Example.cs(8,21): warning CS0168: Unused variable')[0].rule, 'CS0168');
  assert.equal(parse('tidy', 'line 5 column 1 - Warning: missing title', ['./index.html'])[0].file, 'index.html');
  assert.deepEqual(parse('python', 'tests/test_app.py:8: error: generic test output'), []);
});

test('caps sanitized output and preserves a marker when lines are omitted', async () => {
  const job = { bin: 'ruff', label: 'Ruff', language: 'Python', args: [] };
  const [outcome] = await runChecks([job], async () => ({ code: 1, killed: false,
    stderr: '\u001b[31mwarning\u001b[0m\r\n' + 'line\r\n'.repeat(119), stdout: 'not captured' }));
  assert.equal(outcome.output.split('\n').length, 120);
  assert.equal(outcome.output.split('\n')[0], 'warning');
  assert.equal(outcome.output.includes('not captured'), false);
  assert.equal(outcome.outputTruncated, true);
});

test('coverage does not conflate failed checks with checks omitted by the job cap', () => {
  const job = { bin: 'tidy', label: 'Tidy', language: 'HTML', args: [] };
  assert.deepEqual(nativeCoverage(['index.html', 'about.html'], 'static', [job, job], [{ job, output: '', state: 'failed' }]), [
    { language: 'HTML', status: 'incomplete', planned: 2, passed: 0, failed: 1, unavailable: 0, notRun: 1 },
  ]);
  assert.equal(nativeCoverage(['index.html'], 'static', [job], [{ job, output: '', state: 'failed' }])[0].status, 'completed');
});
