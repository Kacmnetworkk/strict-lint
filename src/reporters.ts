import { createRequire } from 'node:module';
import type { ScanReport } from './core-api.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

/** SARIF reports stay bounded so CI uploads cannot grow without limit. */
const MAX_RESULTS = 500;
const MAX_MESSAGE = 400;

type SarifLevel = 'error' | 'warning' | 'note';
type SarifRule = { id: string; shortDescription: { text: string }; defaultConfiguration: { level: SarifLevel } };

const levelOf = (severity: string | null): SarifLevel =>
  severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'note';

/** Keep rule ids to a safe, portable character set without losing their shape. */
const sanitize = (value: string): string =>
  value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'unknown';

const bounded = (value: string): string => {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 3)}...` : text;
};

/** Convert a strict-lint scan report into a SARIF 2.1.0 log for CI upload. */
export function sarifReport(report: ScanReport): object {
  const results: object[] = [];
  const rules = new Map<string, SarifRule>();

  const addResult = (ruleId: string, level: SarifLevel, message: string, file: string, line: number, column: number | null) => {
    if (results.length >= MAX_RESULTS) return;
    const text = bounded(message);
    if (!rules.has(ruleId)) rules.set(ruleId, { id: ruleId, shortDescription: { text }, defaultConfiguration: { level } });
    results.push({
      ruleId,
      level,
      message: { text },
      locations: [{
        physicalLocation: {
          artifactLocation: { uri: bounded(file) },
          region: { startLine: Math.max(1, line), ...(column !== null && column >= 1 ? { startColumn: column } : {}) },
        },
      }],
    });
  };

  for (const check of report.checks) {
    const origin = sanitize(check.bin || check.language);
    for (const diagnostic of check.diagnostics) {
      const ruleId = `strict-lint/${origin}${diagnostic.rule ? `/${sanitize(diagnostic.rule)}` : ''}`;
      addResult(ruleId, levelOf(diagnostic.severity), diagnostic.message || check.label, diagnostic.file,
        diagnostic.line, diagnostic.column);
    }
  }
  for (const finding of report.findings) {
    addResult(`strict-lint/pq-${sanitize(finding.family)}`, 'warning', `PQ advisory: ${finding.family} cryptography`,
      finding.file, finding.line, null);
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'Strict Lint',
          version,
          informationUri: 'https://github.com/Kacmnetworkk/strict-lint',
          rules: [...rules.values()],
        },
      },
      results,
    }],
  };
}
