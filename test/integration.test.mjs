import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { scan, compactReport } from '../dist/core-api.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'strict-lint-integration-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = join(cwd, 'bin');
  mkdirSync(bin);
  const write = (file, code) => writeFileSync(join(cwd, file), code);
  const tool = (name, script) => writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const run = (args, input) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8', timeout: 10_000, env: { ...process.env, PATH: bin } });
    assert.ifError(result.error);
    return result;
  };
  return { cwd, write, tool, run };
}

const unix = { skip: process.platform === 'win32' };
test('unknown inputs fail static coverage until an explicitly documented adapter is selected', unix, t => {
  const { run, tool, write, cwd } = fixture(t);
  const source = 'example source\n';
  write('weird name.xyz', source);
  write('local.json', JSON.stringify({ version: 1, adapters: [{ language: 'Example', extensions: ['.xyz'], bin: 'example-lint', args: ['check', '{file}'], docs: 'https://example.org/install' }] }));
  const before = run(['--static', '--json']);
  assert.equal(before.status, 2);
  assert.deepEqual(JSON.parse(before.stdout).coverage.unsupported, { count: 1, examples: ['weird name.xyz'] });
  const missing = run(['--doctor', '--adapters', 'local.json', '--json']);
  assert.equal(missing.status, 2);
  assert.deepEqual(JSON.parse(missing.stdout).tools.find(x => x.bin === 'example-lint'), { bin: 'example-lint', present: false, docs: 'https://example.org/install' });
  tool('example-lint', '[ "$#" = 2 ] && [ "$1" = check ] && [ "$2" = "./weird name.xyz" ]');
  assert.equal(run(['--doctor', '--adapters', 'local.json']).status, 0);
  const after = run(['--static', '--adapters', 'local.json', '--json']);
  assert.equal(after.status, 0);
  assert.equal(JSON.parse(after.stdout).checks[0].state, 'passed');
  assert.equal(readFileSync(join(cwd, 'weird name.xyz'), 'utf8'), source);
  write('invalid.json', JSON.stringify({ version: 1, adapters: [{ language: 'Example', extensions: ['.xyz'], bin: '../check', args: ['{file}'], docs: 'https://example.org/install' }] }));
  assert.match(run(['--static', '--adapters', 'invalid.json']).stderr, /Invalid adapter at index 0/);
});

test('doctor does not run installed tools and JS API exposes UTC and the bounded agent view', unix, async t => {
  const { run, tool, write, cwd } = fixture(t);
  write('api.js', 'const value = unknownName;\n');
  tool('eslint', 'printf "\\n%s/api.js\\n  1:15  error  name not defined  no-undef\\n" "$PWD"; printf executed > marker; exit 1');
  const doctor = run(['--doctor', '--json']);
  assert.equal(doctor.status, 0);
  const planned = JSON.parse(doctor.stdout);
  assert.ok(planned.tools.some(x => x.bin === 'eslint' && x.present));
  assert.deepEqual(planned.checks, []);
  assert.throws(() => readFileSync(join(cwd, 'marker')));
  const report = JSON.parse(run(['--static', '--compact']).stdout);
  assert.equal(report.exitCode, 1);
  assert.match(report.checkedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.equal(report.checks[0].diagnostics[0].rule, 'no-undef');
  assert.equal(report.checks[0].diagnostics[0].file, 'api.js');
  assert.equal(Object.hasOwn(report.checks[0], 'output'), false);
  const policy = compactReport(await scan({ cwd }));
  assert.equal(policy.exitCode, 0);
  assert.equal(policy.summary.files, 1);
});

test('MCP negotiates stdio and only permits policy checks by default', t => {
  const { run, write } = fixture(t);
  write('main.py', 'print(42)\n');
  const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
  const call = (id, args) => request(id, 'tools/call', { name: 'lint_project', arguments: args });
  const messages = [request(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
    request(undefined, 'notifications/initialized'), request(2, 'tools/list'), call(3, {}), call(4, { profile: 'static' }), call(5, { path: '..' }),
    call(6, { cwd: '/' }), request(7, 'ping')];
  const result = run(['--mcp'], `${messages.map(x => JSON.stringify(x)).join('\n')}\n`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(x => x.id), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(replies[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(replies[1].result.tools[0].inputSchema.properties.profile.enum, ['policy']);
  assert.equal(JSON.parse(replies[2].result.content[0].text).summary.files, 1);
  assert.equal(replies[3].error.code, -32602);
  assert.equal(replies[4].result.isError, true);
  assert.match(replies[4].result.content[0].text, /outside/);
  assert.equal(replies[5].error.code, -32602);
  assert.deepEqual(replies[6].result, {});
});

test('MCP native opt-in uses installed analyzers but never offers runtime tests', unix, t => {
  const { run, write, tool } = fixture(t);
  write('main.py', 'print(42)\n');
  tool('ruff', 'printf "./main.py:1:3: F821 missing name\\n"; exit 1');
  tool('mypy', 'exit 0');
  const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
  const call = (id, profile) => request(id, 'tools/call', { name: 'lint_project', arguments: { profile } });
  const messages = [request(1, 'initialize', { protocolVersion: '2025-06-18' }),
    request(undefined, 'notifications/initialized'), call(2, 'static'), call(3, 'runtime')];
  const result = run(['--mcp', '--allow-native'], `${messages.map(x => JSON.stringify(x)).join('\n')}\n`);
  assert.equal(result.status, 0, result.stderr);
  const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  const report = JSON.parse(replies[1].result.content[0].text);
  assert.equal(report.exitCode, 1);
  assert.equal(report.checks[0].diagnostics[0].rule, 'F821');
  assert.equal(replies[2].error.code, -32602);
});

test('a passing Go module does not cover files outside the module', unix, t => {
  const { run, write, tool, cwd } = fixture(t);
  mkdirSync(join(cwd, 'module'));
  write('module/go.mod', 'module example.org/module\n');
  write('module/main.go', 'package main\nfunc main() {}\n');
  write('orphan.go', 'package orphan\n');
  tool('go', '[ "$1 $2 $3 $4 $5" = "-C ./module vet -mod=readonly ./..." ]');
  const result = run(['--static', '--json']);
  assert.equal(result.status, 2);
  const report = JSON.parse(result.stdout);
  assert.equal(report.checks[0].state, 'passed');
  assert.ok(report.coverage.gaps.includes('files_without_project'));
  assert.deepEqual(report.coverage.orphanFiles, { count: 1, examples: ['orphan.go'] });
});

test('API description and common web inputs select configured ecosystem checks', unix, t => {
  const { run, write } = fixture(t);
  for (const file of ['openapi.yaml', 'asyncapi.yml', 'page.html', 'app.mjs', 'app.css', 'schema.graphql', 'test.sh', 'Dockerfile']) write(file, '\n');
  const report = JSON.parse(run(['--doctor', '--json']).stdout);
  const tools = report.tools.map(x => x.bin);
  for (const tool of ['redocly', 'asyncapi', 'tidy', 'eslint', 'stylelint', 'shellcheck', 'hadolint']) assert.ok(tools.includes(tool), tool);
});
