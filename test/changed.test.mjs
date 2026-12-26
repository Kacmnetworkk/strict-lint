import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const bin = fileURLToPath(new URL('../node_modules/.bin', import.meta.url));
const advisory = 'key = rsa.generate_private_key()\n';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'strict-lint-git-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'missing-gitconfig'),
    PATH: [dirname(process.execPath), bin, process.env.PATH].join(delimiter) };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CONFIG_COUNT']) delete env[key];
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Strict Lint', '-c', 'user.email=test@example.invalid', ...args], { cwd, env, stdio: 'pipe' });
  const write = (name, content) => {
    const path = join(cwd, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const runAt = (dir, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: join(cwd, dir), env, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(result.error);
    return result;
  };
  return { cwd, git, write, init: () => git('init', '--initial-branch=main', '--quiet'),
    run: (...args) => runAt('.', ...args), runAt };
}

function report(result, status = 0) {
  assert.equal(result.status, status, `${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
}

test('changed mode uses the working tree and honors Git ignores, including for unusual paths', t => {
  const { cwd, init, git, write, run, runAt } = fixture(t);
  init();
  write('untouched.py', advisory);
  write('tracked.py', 'print(1)\n');
  write('deleted.py', advisory);
  write('old.py', advisory);
  write('.gitignore', 'ignored*.py\n');
  write('ignored-but-tracked.py', 'print(1)\n');
  git('add', '.');
  git('add', '-f', 'ignored-but-tracked.py');
  git('commit', '-qm', 'Initial files');
  git('mv', 'old.py', 'renamed.py');
  write('tracked.py', advisory);
  git('add', 'tracked.py');
  write('tracked.py', '\n' + advisory);
  git('rm', '-q', 'deleted.py');
  write('ignored-but-tracked.py', advisory);
  write('ignored-new.py', advisory);
  write('dist/generated.py', advisory);
  const name = process.platform === 'win32' ? '-café space.py' : '-café space\tline\nbreak.py';
  write(`src/${name}`, advisory);
  if (process.platform !== 'win32') symlinkSync(join(cwd, 'untouched.py'), join(cwd, 'link.py'));

  const result = report(run('--changed', '--json', '--fail-on-advisory'), 1);
  assert.deepEqual(result.selection, { mode: 'changed', base: null, noOp: false });
  assert.equal(result.summary.files, 4);
  assert.deepEqual(result.findings.map(f => [f.file, f.line]), [
    ['ignored-but-tracked.py', 1], ['renamed.py', 1], [`src/${name}`, 1], ['tracked.py', 2],
  ]);
  assert.deepEqual(report(runAt('src', '--changed', '--json')).findings.map(f => f.file), [name]);
});

test('changed mode handles unborn HEAD, and no supported changes is a successful no-op', t => {
  const { init, git, write, run } = fixture(t);
  init();
  const empty = report(run('--static', '--changed', '--json'));
  assert.equal(empty.selection.noOp, true);
  assert.equal(empty.incomplete, false);
  assert.deepEqual(empty.checks, []);
  assert.deepEqual(empty.coverage.gaps, []);
  write('only.py', advisory);
  git('add', 'only.py');
  assert.equal(report(run('--changed', '--json')).summary.files, 1);
  git('commit', '-qm', 'Initial file');
  write('README.md', '# docs');
  assert.equal(report(run('--changed', '--json')).selection.noOp, true);
  git('rm', '-q', 'only.py');
  assert.equal(report(run('--changed', '--json')).selection.noOp, true);
});

test('base includes committed branch changes from the merge base plus local changes', t => {
  const { init, git, write, run } = fixture(t);
  init();
  git('commit', '--allow-empty', '-qm', 'Fork point');
  git('checkout', '-qb', 'change');
  write('topic.py', advisory);
  git('add', 'topic.py');
  git('commit', '-qm', 'Topic change');
  git('checkout', '-q', 'main');
  write('upstream-only.py', advisory);
  git('add', 'upstream-only.py');
  git('commit', '-qm', 'Unrelated upstream change');
  git('checkout', '-q', 'change');
  write('local.py', advisory);

  assert.deepEqual(report(run('--changed', '--json')).findings.map(f => f.file), ['local.py']);
  const result = report(run('--changed', '--base', 'main', '--json'));
  assert.equal(result.selection.base, 'main');
  assert.deepEqual(result.findings.map(f => f.file), ['local.py', 'topic.py']);
});

test('invalid changed-mode arguments and Git contexts fail instead of falling back to a full scan', t => {
  const { init, run } = fixture(t);
  for (const [args, message] of [
    [['--changed'], /requires a Git working tree/],
    [['--base=HEAD'], /--base requires --changed/],
    [['--changed', '--base='], /non-empty Git ref/],
    [['--changed', '--runtime'], /does not accept/],
    [['--changed', 'src'], /does not accept/],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
  }
  init();
  const result = run('--changed', '--base', 'bogus');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Could not resolve --base/);
});

test('changed static checks use unchanged ancestor manifests and label whole-project diagnostics', { skip: process.platform === 'win32' }, t => {
  const { init, git, write, run } = fixture(t);
  init();
  const config = JSON.stringify({ compilerOptions: { strict: true, types: [] }, include: ['src'] });
  write('app/tsconfig.json', config);
  write('app/src/changed.ts', 'export const changed = 1;');
  write('app/src/existing.ts', 'export const existing: string = 1;');
  write('other/tsconfig.json', config);
  write('other/src/existing.ts', 'export const unrelated: string = 1;');
  git('add', '.');
  git('commit', '-qm', 'TypeScript projects');
  write('app/src/changed.ts', 'export const changed = 2;');

  const result = report(run('--changed', '--static', '--json'), 1);
  assert.equal(result.summary.files, 1);
  assert.equal(result.coverage.policy.scanned, 1);
  assert.deepEqual(result.checks.map(check => [check.bin, check.scope, check.state]), [['tsc', 'project', 'failed']]);
  assert.deepEqual(result.checks[0].diagnostics.map(d => [d.file, d.rule, d.severity]), [['app/src/existing.ts', 'TS2322', 'error']]);
  assert.match(run('--changed', '--static').stdout, /whole project/);
});
