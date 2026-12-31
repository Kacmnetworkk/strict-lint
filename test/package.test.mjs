import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../', import.meta.url));
const pi = join(repo, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
const pnpm = (args, cwd) => execFileSync('pnpm', args, { cwd, encoding: 'utf8', timeout: 30_000 });

test('the packed CLI and Pi commands work without installing Pi as a runtime dependency', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'strict-lint-package-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const prefix = join(temp, 'install');
  const agentDir = join(temp, 'agent');
  const project = join(temp, 'project');
  await mkdir(project);
  await writeFile(join(project, 'main.py'), 'print("hello")\n');
  const tarball = JSON.parse(pnpm(['pack', '--ignore-scripts', '--json', '--pack-destination', temp], repo));
  await mkdir(prefix);
  await writeFile(join(prefix, 'package.json'), '{"private":true}\n');
  pnpm(['add', '--offline', '--ignore-scripts', tarball.filename], prefix);
  const modules = join(prefix, 'node_modules');
  assert.deepEqual((await readdir(modules)).filter(name => !name.startsWith('.')), ['strict-lint']);
  const installed = join(modules, 'strict-lint');
  const report = JSON.parse(execFileSync(process.execPath, [join(installed, 'dist/cli.js'), '--json'], { cwd: project, encoding: 'utf8', timeout: 10_000 }));
  assert.equal(report.summary.files, 1);
  assert.equal(report.exitCode, 0);
  if (process.platform !== 'win32') {
    const bin = join(temp, 'tools');
    await mkdir(bin);
    for (const name of ['ruff', 'mypy']) await writeFile(join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const native = JSON.parse(execFileSync(process.execPath, [join(installed, 'dist/cli.js'), '--static', '--json'], {
      cwd: project, env: { ...process.env, PATH: bin }, encoding: 'utf8', timeout: 10_000,
    }));
    assert.deepEqual(native.checks.map(check => [check.bin, check.state]), [['ruff', 'passed'], ['mypy', 'passed']]);
    const api = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { scan, plan, parseAdapters } from "strict-lint";
      import { runChecks } from "strict-lint/engine";
      import { diagnosticsFor } from "strict-lint/diagnostics";
      import { loadAdapters } from "strict-lint/adapters";
      console.log(JSON.stringify([scan, plan, parseAdapters, runChecks, diagnosticsFor, loadAdapters].map(value => typeof value)));
    `], {
      cwd: prefix, encoding: 'utf8', timeout: 10_000,
    });
    assert.deepEqual(JSON.parse(api), ['function', 'function', 'function', 'function', 'function', 'function']);
  }

  const env = { PATH: process.env.PATH, HOME: temp, USERPROFILE: temp };
  execFileSync(process.execPath, [pi, '--agent-dir', agentDir, 'install', installed], { cwd: project, env, timeout: 15_000 });
  const child = spawn(process.execPath, [pi, '--agent-dir', agentDir, '--offline', '--no-session', '--no-skills', '--mode', 'rpc'],
    { cwd: project, env, timeout: 20_000, killSignal: 'SIGKILL' });
  const closed = once(child, 'close');
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout });
  const send = record => child.stdin.write(`${JSON.stringify(record)}\n`);
  const notices = [];
  let completed = false;
  try {
    send({ id: 'commands', type: 'get_commands' });
    for await (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === 'extension_ui_request' && event.method === 'notify') notices.push(event.message);
      if (event.type !== 'response') continue;
      assert.equal(event.success, true, JSON.stringify(event));
      if (event.id === 'commands') {
        const commands = event.data.commands.filter(cmd => cmd.sourceInfo?.path === join(installed, 'dist/pi.js'));
        assert.deepEqual(commands.map(cmd => cmd.name).sort(), ['lint', 'lint-auto', 'lint-doctor', 'lint-report']);
        send({ id: 'policy', type: 'prompt', message: '/lint --policy' });
      } else if (event.id === 'policy') {
        assert.equal(event.data.disposition, 'handled');
        send({ id: 'report', type: 'prompt', message: '/lint-report' });
      } else if (event.id === 'report') {
        assert.equal(event.data.disposition, 'handled');
        send({ id: 'doctor', type: 'prompt', message: '/lint-doctor' });
      } else if (event.id === 'doctor') {
        assert.equal(event.data.disposition, 'handled');
        completed = true;
        child.stdin.end();
      }
    }
    const [code, signal] = await closed;
    assert.equal(code, 0, `Pi exited with ${code ?? signal}: ${stderr}`);
    assert.ok(completed, stderr);
    assert.ok(notices.some(message => message.startsWith('Strict Lint doctor')), notices.join('\n'));
    assert.ok(notices.some(message => /STRICT LINT\s+policy/.test(message) && message.includes('0 PQ advisories')), notices.join('\n'));
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  }
});
