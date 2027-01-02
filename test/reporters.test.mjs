import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { sarifReport } from '../dist/index.js';

const { version } = createRequire(import.meta.url)('../package.json');

function syntheticReport(overrides = {}) {
  return {
    schemaVersion: 1,
    checkedAt: '2026-06-01T12:00:00.000Z',
    profile: 'static',
    scope: '.',
    selection: { mode: 'all', base: null, noOp: false },
    summary: { files: 3, passed: 1, failed: 1, unavailable: 0, advisories: 2 },
    incomplete: false,
    exitCode: 1,
    notes: [],
    coverage: { gaps: [], policy: null, native: [], unsupported: { count: 0, examples: [] }, orphanFiles: { count: 0, examples: [] } },
    tools: null,
    checks: [
      {
        language: 'Python', label: 'ruff', bin: 'ruff', scope: 'files', state: 'failed',
        output: 'RAW_TOOL_OUTPUT_MARKER this line must never reach SARIF', outputTruncated: false,
        diagnostics: [
          { file: 'src/app.py', line: 3, column: 7, severity: 'error', rule: 'F821', message: 'Undefined name' },
          { file: 'src/app.py', line: 9, column: null, severity: 'warning', rule: 'W291', message: 'Trailing whitespace' },
          { file: 'src/util.py', line: 1, column: null, severity: null, rule: null, message: 'Style note' },
          { file: 'src/app.py', line: 12, column: 2, severity: 'note', rule: 'weird/rule id', message: 'Note with a rule that needs sanitizing' },
        ],
      },
      { language: 'Rust', label: 'clippy', bin: 'clippy', scope: 'files', state: 'passed', output: undefined, outputTruncated: false, diagnostics: [] },
    ],
    findings: [
      { file: 'src/crypto.py', line: 12, family: 'RSA' },
      { file: 'src/key.py', line: 4, family: 'DH' },
    ],
    ...overrides,
  };
}

const resultsOf = (sarif) => sarif.runs[0].results;
const ruleIds = (sarif) => resultsOf(sarif).map(result => result.ruleId);

test('SARIF log carries the 2.1.0 schema and a complete tool driver', () => {
  const sarif = sarifReport(syntheticReport());
  assert.match(sarif.$schema, /sarif-2\.1\.0/);
  assert.equal(sarif.version, '2.1.0');
  const driver = sarif.runs[0].tool.driver;
  assert.equal(driver.name, 'Strict Lint');
  assert.equal(driver.version, version);
  assert.equal(driver.informationUri, 'https://github.com/Kacmnetworkk/strict-lint');
  assert.ok(Array.isArray(driver.rules));
});

test('diagnostics become located results with deterministic rule ids and mapped levels', () => {
  const sarif = sarifReport(syntheticReport());
  const results = resultsOf(sarif);
  assert.deepEqual(ruleIds(sarif), [
    'strict-lint/ruff/F821', 'strict-lint/ruff/W291', 'strict-lint/ruff', 'strict-lint/ruff/weird-rule-id',
    'strict-lint/pq-RSA', 'strict-lint/pq-DH',
  ]);
  assert.deepEqual(results.map(result => result.level), ['error', 'warning', 'note', 'note', 'warning', 'warning']);

  const first = results[0];
  assert.equal(first.message.text, 'Undefined name');
  const region = first.locations[0].physicalLocation.region;
  assert.deepEqual(first.locations[0].physicalLocation.artifactLocation, { uri: 'src/app.py' });
  assert.deepEqual(region, { startLine: 3, startColumn: 7 });

  // A missing column is omitted rather than reported as zero.
  assert.deepEqual(results[1].locations[0].physicalLocation.region, { startLine: 9 });

  // PQ findings keep their file and line as warning results.
  const pq = results[4];
  assert.equal(pq.level, 'warning');
  assert.equal(pq.message.text, 'PQ advisory: RSA cryptography');
  assert.deepEqual(pq.locations[0].physicalLocation.artifactLocation, { uri: 'src/crypto.py' });
  assert.equal(pq.locations[0].physicalLocation.region.startLine, 12);
});

test('every rule id used has a rule entry with the first message and default level', () => {
  const sarif = sarifReport(syntheticReport());
  const { rules } = sarif.runs[0].tool.driver;
  const byId = new Map(rules.map(rule => [rule.id, rule]));
  assert.deepEqual([...byId.keys()].sort(), [...new Set(ruleIds(sarif))].sort());
  for (const ruleId of ruleIds(sarif)) assert.ok(byId.has(ruleId), ruleId);
  assert.equal(byId.get('strict-lint/ruff/F821').shortDescription.text, 'Undefined name');
  assert.equal(byId.get('strict-lint/ruff/F821').defaultConfiguration.level, 'error');
  assert.equal(byId.get('strict-lint/ruff/W291').defaultConfiguration.level, 'warning');
  assert.equal(byId.get('strict-lint/ruff').shortDescription.text, 'Style note');
  assert.equal(byId.get('strict-lint/ruff').defaultConfiguration.level, 'note');
  assert.equal(byId.get('strict-lint/pq-RSA').defaultConfiguration.level, 'warning');
});

test('SARIF output is deterministic, bounded, and free of raw tool output', () => {
  const report = syntheticReport();
  const first = sarifReport(report);
  assert.deepEqual(sarifReport(report), first);
  assert.equal(JSON.stringify(sarifReport(report)), JSON.stringify(first));
  assert.equal(JSON.stringify(first).includes('RAW_TOOL_OUTPUT_MARKER'), false);
  assert.equal(JSON.stringify(first).includes(report.checkedAt), false);

  const huge = syntheticReport({
    checks: [{
      language: 'Python', label: 'ruff', bin: 'ruff', scope: 'files', state: 'failed',
      output: 'RAW_TOOL_OUTPUT_MARKER', outputTruncated: true,
      diagnostics: Array.from({ length: 600 }, (_, index) => ({
        file: `src/file${index}.py`, line: index + 1, column: null, severity: 'error', rule: 'F401',
        message: `Unused import ${index}: ${'x'.repeat(1000)}`,
      })),
    }],
    findings: [],
  });
  const bounded = sarifReport(huge);
  assert.equal(resultsOf(bounded).length, 500);
  for (const result of resultsOf(bounded)) assert.ok(result.message.text.length <= 400);
  assert.ok(bounded.runs[0].tool.driver.rules.length <= 500);
});
