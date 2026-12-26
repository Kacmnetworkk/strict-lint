import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Outcome } from './engine.js';

export type Diagnostic = {
  file: string;
  line: number;
  column: number | null;
  severity: 'error' | 'warning' | 'note' | null;
  rule: string | null;
  message: string;
};

const located = /^(.+?):(\d+)(?::(\d+))?:\s+(fatal error|error|warning|note)(?:\[([\w:-]+)\])?:\s+(.+)$/;
const parenthesized = /^(.+)\((\d+),(\d+)\):\s+(error|warning)\s+([A-Z]+\d+):\s+(.+)$/;
const tidy = /^line (\d+) column (\d+) - (Warning|Error|Info):\s+(.+)$/i;
const ruff = /^(.+?):(\d+):(\d+):\s+([A-Z]+\d+)\s+(.+)$/;
const trailer = /\s+\[([\w-]+(?:,[\w-]+)*)\]$/;
const locatedTools = new Set(['javac', 'clang-tidy', 'mypy', 'gnatmake', 'gnatprove', 'cargo']);

export function diagnosticsFor({ job, output }: Outcome, root: string): Diagnostic[] {
  const result: Diagnostic[] = [];
  const seen = new Set<string>();
  function add(file: string, lineText: string, columnText: string | undefined, severity: string, rule: string | undefined, message: string) {
    const line = Number(lineText);
    const column = columnText === undefined ? null : Number(columnText);
    if (!Number.isSafeInteger(line) || line < 1 || (column !== null && (!Number.isSafeInteger(column) || column < 1))) return;
    const local = relative(root, resolve(root, file));
    if (local && local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local)) file = local.split(sep).join('/');
    const item: Diagnostic = { file, line, column, severity: severity === 'fatal error' ? 'error' : severity === 'info' ? 'note' :
      severity === 'error' || severity === 'warning' || severity === 'note' ? severity : null, rule: rule ?? null, message };
    const key = JSON.stringify(item);
    if (!seen.has(key)) { seen.add(key); result.push(item); }
  }
  for (const line of output.split('\n')) {
    let match: RegExpExecArray | null;
    if (job.bin === 'ruff' && (match = ruff.exec(line))) {
      add(match[1], match[2], match[3], '', match[4], match[5]);
    } else if ((job.bin === 'dotnet' || job.bin === 'tsc') && (match = parenthesized.exec(line))) {
      add(match[1], match[2], match[3], match[4], match[5], match[6]);
    } else if (job.bin === 'tidy' && (match = tidy.exec(line))) {
      const file = job.args.at(-1);
      if (file) add(file, match[1], match[2], match[3].toLowerCase(), undefined, match[4]);
    } else if (locatedTools.has(job.bin) && (match = located.exec(line))) {
      const suffix = job.bin === 'mypy' || job.bin === 'clang-tidy' ? trailer.exec(match[6]) : null;
      add(match[1], match[2], match[3], match[4], match[5] ?? suffix?.[1], suffix ? match[6].slice(0, suffix.index) : match[6]);
    }
  }
  return result;
}
