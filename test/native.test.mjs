import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { corePath } from '../dist/native.js';

const unix = { skip: process.platform === 'win32' };
const run = (cwd, timeout, scratch, bin, ...args) => {
  const child = spawnSync(corePath(), [String(timeout), scratch ? '1' : '0', bin, ...args], { cwd, encoding: 'utf8', timeout: 5000 });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
};

test('Rust uses direct argv, closes stdin, and removes its scratch directory', unix, t => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-lint-native-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = run(dir, 2000, true, '/bin/sh', '-c', 'read value && exit 99; printf "%s\\n%s" "$1" "$2"; touch "$1/temporary"', 'sh', '@scratch', 'literal; no interpolation');
  assert.equal(result.code, 0);
  const [scratch, arg] = result.stdout.split('\n');
  assert.equal(arg, 'literal; no interpolation');
  assert.equal(existsSync(scratch), false);
  assert.deepEqual(run(dir, 2000, false, './missing'), { error: 'ENOENT' });
});

test('Rust reports output overflow and stops descendants in the timed-out process group', unix, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-lint-native-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const noisy = run(dir, 2000, false, '/bin/sh', '-c', 'while :; do printf "%01024d" 0; done');
  assert.equal(noisy.killed, true);
  assert.equal(noisy.stdout.length, 64 * 1024);
  const blocked = run(dir, 150, false, '/bin/sh', '-c', '(/bin/sleep 0.6; printf late > survived) & wait');
  assert.equal(blocked.killed, true);
  const finished = run(dir, 2000, false, '/bin/sh', '-c', '(/bin/sleep 0.6; printf late > leaked) </dev/null >/dev/null 2>&1 & exit 0');
  assert.equal(finished.code, 0);
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(existsSync(join(dir, 'survived')), false);
  if (['linux', 'darwin'].includes(process.platform)) assert.equal(existsSync(join(dir, 'leaked')), false);
});
