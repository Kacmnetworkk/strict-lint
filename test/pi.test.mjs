import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import extend from '../dist/pi.js';

function register() {
  const tools = new Map();
  const events = new Map();
  extend({ on: (name, hook) => events.set(name, hook), registerTool: spec => tools.set(spec.name, spec), registerCommand() {} });
  return { tool: tools.get('strict_lint'), start: events.get('session_start') };
}

test('Pi startup advertises the Rust core without scanning the workspace', async () => {
  const { start } = register();
  const statuses = [];
  await start({ reason: 'startup' }, {
    mode: 'tui',
    ui: { setWidget() {}, setStatus: (key, value) => statuses.push([key, value]), theme: { fg: (_, text) => text } },
  });
  assert.deepEqual(statuses, [['strict-lint', 'Lint: Rust core found · /lint-doctor']]);
  await start({ reason: 'startup' }, { mode: 'rpc' });
});

test('agent lint supports policy and doctor without trust; static needs trust and consent', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'strict-lint-pi-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'example.py'), 'print("hello")\n');
  const { tool } = register();
  let confirmations = 0;
  const base = { cwd, hasUI: true, ui: { confirm: async () => { confirmations++; return false; } } };
  const call = async (action, context, signal) => (await tool.execute('test', { action }, signal, undefined, context)).content[0].text;
  const untrusted = { ...base, isProjectTrusted: () => false };
  const trusted = { ...base, isProjectTrusted: () => true };
  assert.equal(JSON.parse(await call('policy', untrusted)).summary.files, 1);
  assert.ok(JSON.parse(await call('doctor', untrusted)).tools.some(tool => tool.bin === 'ruff'));
  assert.match(await call('static', untrusted), /did not run/);
  assert.match(await call('static', { ...trusted, hasUI: false }), /did not run/);
  assert.equal(confirmations, 0);
  assert.match(await call('static', trusted), /not authorized/);
  assert.equal(confirmations, 1);
  await assert.rejects(call('policy', untrusted, AbortSignal.abort()), { name: 'AbortError' });
});
