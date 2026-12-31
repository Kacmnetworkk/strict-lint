import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as toolkit from '../dist/index.js';

test('library toolkit exposes the public API from the root entry point', () => {
  const expected = [
    'scan', 'compactReport', 'loadAdapters', 'parseAdapters', 'collectChangedFiles',
    'filesWithoutProject', 'nativeCoverage', 'diagnosticsFor', 'cleanLine', 'collectFiles',
    'collectProjectFiles', 'collectSelectedFiles', 'cryptoFindings', 'languageOf', 'plan',
    'readCandidate', 'runChecks', 'scanPolicy', 'corePath', 'nativeExec', 'inspectTools',
    'installDocs', 'serveMcp',
  ];
  for (const name of expected) assert.equal(typeof toolkit[name], 'function', name);
  assert.equal(toolkit.maxJobs, 60);
});

test('programmatic adapters validate and compose with planning, execution, and diagnostics', async () => {
  const adapter = { language: 'Example', extensions: ['.xyz'], bin: 'example-lint', args: ['check', '{file}'], docs: 'https://example.org/install' };
  const [validated] = toolkit.parseAdapters({ version: 1, adapters: [adapter] });
  assert.deepEqual(validated, { ...adapter, filenames: [] });
  assert.throws(() => toolkit.parseAdapters({ version: 2, adapters: [] }), /version: 1/);
  assert.throws(() => toolkit.parseAdapters({ version: 1, adapters: [{ ...adapter, args: ['check'] }] }), /Invalid adapter at index 0/);
  assert.throws(() => toolkit.parseAdapters({ version: 1, adapters: [{ ...adapter, bin: '../bad' }] }), /Invalid adapter/);

  const jobs = toolkit.plan(['demo.xyz'], 'static', '.', undefined, [validated]);
  assert.deepEqual(jobs.map(({ bin, args }) => [bin, args]), [['example-lint', ['check', './demo.xyz']]]);
  const outcomes = await toolkit.runChecks(jobs, async () => ({ code: 1, stdout: '', stderr: 'bad input', killed: false }));
  assert.equal(outcomes[0].state, 'failed');

  const [diagnostic] = toolkit.diagnosticsFor({
    job: { language: 'Python', label: 'Ruff', bin: 'ruff', args: [] },
    state: 'failed',
    output: 'app.py:3:5: F401 unused import',
  }, '/tmp');
  assert.deepEqual(diagnostic, {
    file: 'app.py', line: 3, column: 5, severity: null, rule: 'F401', message: 'unused import',
  });
});

test('scan accepts validated in-memory adapters', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'strict-lint-library-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'demo.xyz'), 'content\n');
  const adapter = { language: 'Example', extensions: ['.xyz'], bin: 'example-lint', args: ['check', '{file}'], docs: 'https://example.org/install' };
  const report = await toolkit.scan({ cwd, profile: 'static', doctor: true, adapters: [adapter] });
  assert.equal(report.profile, 'static');
  assert.ok(report.tools.some(tool => tool.bin === 'example-lint' && tool.docs === adapter.docs));
  await assert.rejects(
    () => toolkit.scan({ cwd, profile: 'static', doctor: true, adapters: [{ language: 'Bad' }] }),
    /Invalid adapter at index 0/,
  );
});
