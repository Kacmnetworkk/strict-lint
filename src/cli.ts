#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { cleanLine } from './engine.js';
import { compactReport, scan } from './core-api.js';
import { sarifReport } from './reporters.js';
import { serveMcp } from './mcp.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

const help = `Usage: strict-lint [options] [path]

  --policy             Scan for PQ migration advisories (default)
  --static             Run installed analyzers before runtime (trusted projects only)
  --runtime            Run project tests from the root (trusted projects only)
  --changed            Use Git to select staged, unstaged, and unignored untracked files
  --base <ref>         Also include committed changes since the merge base (with --changed)
  --adapters <file>    Load explicitly trusted static adapters from JSON (see README)
  --doctor             Show tools on PATH and install links without executing them (default: static)
  --format <format>    Output format: text (default), json, compact, or sarif
  --json               Alias for --format json (versioned report to stdout)
  --compact            Alias for --format compact (bounded JSON for agents)
  --version            Print the strict-lint version and exit
  --fail-on-advisory   Return 1 when PQ advisories are found
  --mcp [root]         Serve MCP over stdio, pinned to one project directory
  --allow-native      Permit MCP static analysis for a trusted root; off by default
  --help, -h           Show this help

Exit codes: 0 completed, 1 failed checks or gated advisories,
            2 error, unavailable tools, or incomplete coverage.
Native modes may execute project code. They are not sandboxed. No automatic fixes.`;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    policy: { type: 'boolean' }, static: { type: 'boolean' }, runtime: { type: 'boolean' },
    changed: { type: 'boolean' }, base: { type: 'string' }, adapters: { type: 'string' }, doctor: { type: 'boolean' },
    json: { type: 'boolean' }, compact: { type: 'boolean' }, format: { type: 'string' }, version: { type: 'boolean' },
    'fail-on-advisory': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    mcp: { type: 'boolean' }, 'allow-native': { type: 'boolean' },
  } });
  if (values.help) { console.log(help); return; }
  if (values.version) { console.log(`strict-lint ${version}`); return; }
  const formats = ['text', 'json', 'compact', 'sarif'];
  const formatArgs = process.argv.slice(2).filter(arg => arg === '--format' || arg.startsWith('--format='));
  if (formatArgs.length > 1) throw new Error('--format may be given only once. See --help.');
  if (values.format !== undefined && !formats.includes(values.format)) {
    throw new Error(`--format accepts ${formats.join(', ')}. See --help.`);
  }
  if (values.json && values.compact) throw new Error('--json and --compact conflict; use --format instead. See --help.');
  if (values.format !== undefined && (values.json || values.compact)) {
    throw new Error('--format conflicts with --json and --compact; choose one output flag. See --help.');
  }
  const format = values.format ?? (values.compact ? 'compact' : values.json ? 'json' : 'text');
  const profiles = (['policy', 'static', 'runtime'] as const).filter(p => values[p]);
  if (profiles.length > 1 || positionals.length > 1) throw new Error('Choose at most one profile and one path. See --help.');
  if (values.mcp) {
    if (Object.keys(values).some(key => !['mcp', 'allow-native', 'adapters'].includes(key)) || (values.adapters && !values['allow-native'])) {
      throw new Error('--mcp only accepts a project root, --allow-native, and (with --allow-native) --adapters.');
    }
    await serveMcp(positionals[0] ?? '.', Boolean(values['allow-native']), values.adapters);
    return;
  }
  if (values['allow-native']) throw new Error('--allow-native requires --mcp.');
  const profile = profiles[0] ?? (values.doctor ? 'static' : 'policy');
  const report = await scan({ path: positionals[0], profile, changed: values.changed, base: values.base,
    failOnAdvisory: values['fail-on-advisory'], adapters: values.adapters, doctor: values.doctor });
  const { checks, findings, notes, summary, coverage, tools, exitCode, incomplete, scope, checkedAt } = report;
  if (format === 'compact') console.log(JSON.stringify(compactReport(report)));
  else if (format === 'json') console.log(JSON.stringify(report, null, 2));
  else if (format === 'sarif') console.log(JSON.stringify(sarifReport(report)));
  else {
    console.log(`Strict Lint · ${tools ? 'doctor · ' : ''}${profile}${values.changed ? ' · changed files' : ''} · ${cleanLine(scope)} · ${checkedAt.slice(0, 10)} UTC`);
    for (const tool of tools ?? []) console.log(`${tool.present ? 'FOUND' : 'MISSING'} ${cleanLine(tool.bin)}${tool.docs && !tool.present ? ` · ${cleanLine(tool.docs)}` : ''}`);
    for (const { state, language, label, scope, output, installDocs } of checks) {
      console.log(`${state.toUpperCase()} ${cleanLine(language)} · ${cleanLine(label)}${scope === 'project' ? ' · whole project' : ''}`);
      if (state !== 'passed' && output) console.log(output);
      if (installDocs) console.log(`INSTALL ${cleanLine(installDocs)}`);
    }
    for (const row of coverage.native) if (row.status === 'not_applicable') console.log(`NOT APPLICABLE ${row.language} · no ${profile} adapter`);
    for (const { file, line, family } of findings) console.log(`PQ REVIEW ${cleanLine(file)}:${line} · ${family}`);
    for (const note of notes) console.log(`NOTE ${note}`);
    if (tools) console.log(`Tool presence only; no analyzers ran${incomplete ? ' · incomplete' : ''}.`);
    else console.log(`${summary.files} files · ${summary.passed} passed · ${summary.failed} failed · ${summary.unavailable} unavailable · ${summary.advisories} advisories${incomplete ? ' · incomplete' : ''}`);
  }
  process.exitCode = exitCode;
}

main().catch((error: unknown) => {
  console.error(`Strict Lint: ${cleanLine(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 2;
});
