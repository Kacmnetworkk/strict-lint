import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cryptoFindings, plan, collectFiles, runChecks, cleanLine } from '../dist/engine.js';

test('policy flags API/config uses with line numbers, but not prose, comments, or PQ algorithms', () => {
  const source = `# RSA is a legacy algorithm\nprint("RSA documentation")\nkey = rsa.generate_private_key(public_exponent=65537, key_size=2048)\nkey2 = get("ML-KEM-768")\n`;
  assert.deepEqual(cryptoFindings('sample.py', source).map(({ family, line }) => [family, line]), [['RSA', 3]]);
  assert.deepEqual(cryptoFindings('tls.json', '{"kex":"X25519MLKEM768", "other":"ECDH"}').map(x => x.family), ['ECC']);
  assert.equal(cryptoFindings('Key.java', '// KeyPairGenerator.getInstance("RSA");\n/* Signature.getInstance("Ed25519"); */').length, 0);
});

test('all eight adapters plan checks and only safe file checks are automatic', () => {
  const files = ['Cargo.toml', 'a.rs', 'a.java', 'a.cpp', 'a.cs', 'app.csproj', 'a.py', 'a.html', 'a.adb', 'a.ts', 'tsconfig.json'];
  const staticJobs = plan(files, 'static');
  assert.deepEqual(new Set(staticJobs.map(x => x.language)), new Set(['Rust', 'Java', 'C++', 'C#', 'Python', 'HTML', 'Ada', 'TypeScript']));
  assert.deepEqual(staticJobs.find(x => x.bin === 'tsc')?.args, ['--project', './tsconfig.json', '--noEmit', '--pretty', 'false']);
  assert.equal(staticJobs.find(x => x.bin === 'tsc')?.scope, 'project');
  assert.deepEqual(new Set(plan(files, 'auto').map(x => x.bin)), new Set(['ruff', 'tidy']));
  assert.equal(plan(['src/a.cs'], 'static').length, 0);
  assert.ok(plan(['app.gpr', 'a.adb'], 'static').some(x => x.bin === 'gnatprove' && x.args.includes('--mode=prove')));
  assert.ok(plan(['a.cpp', 'CTestTestfile.cmake'], 'runtime').some(x => x.bin === 'ctest'));
  assert.equal(plan(['a.html'], 'runtime').length, 0);
  assert.ok(plan(['a.py', 'test_a.py'], 'runtime').some(x => x.bin === 'python'));
});

test('file collection refuses symlink escapes and ignores generated trees', async () => {
  const root = await mkdtemp(join(tmpdir(), 'strict-lint-'));
  try {
    await mkdir(join(root, 'node_modules'));
    await writeFile(join(root, 'node_modules', 'hidden.py'), '');
    await writeFile(join(root, 'valid.cpp'), '');
    await symlink('/etc/passwd', join(root, 'linked.py'));
    assert.deepEqual((await collectFiles(root)).files, ['valid.cpp']);
    await assert.rejects(() => collectFiles(root, '../outside.py'));
    await assert.rejects(() => collectFiles(root, 'linked.py'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('runner bounds concurrency, records failures and missing tools, and continues', async () => {
  const jobs = plan(['a.py', 'a.html'], 'static');
  let running = 0, peak = 0;
  const results = await runChecks(jobs, async job => {
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setTimeout(resolve, 5));
    running--;
    if (job.bin === 'mypy') return { code: 1, stdout: '', stderr: 'spawn mypy ENOENT', killed: false };
    return { code: job.bin === 'ruff' ? 1 : 0, stdout: '', stderr: 'diagnostic\u001b[31m', killed: false };
  }, 2);
  assert.equal(peak, 2);
  assert.deepEqual(results.map(x => x.state), ['failed', 'unavailable', 'passed']);
  assert.equal(cleanLine('abc\u001b]52;test\u0007def\r'), 'abcdef');
});
