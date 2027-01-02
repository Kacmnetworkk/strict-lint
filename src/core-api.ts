import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parse, relative, resolve, sep } from 'node:path';
import { cleanLine, collectFiles, collectProjectFiles, maxJobs, plan, runChecks, scanPolicy, type Finding, type Outcome } from './engine.js';
import { collectChangedFiles } from './changed.js';
import { filesWithoutProject, nativeCoverage, type Gap } from './coverage.js';
import { diagnosticsFor } from './diagnostics.js';
import { loadAdapters, parseAdapters, type Adapter } from './adapters.js';
import { corePath, nativeExec } from './native.js';
import { inspectTools, installDocs } from './tools.js';

export type ScanOptions = {
  cwd?: string; path?: string; profile?: 'policy' | 'static' | 'runtime';
  changed?: boolean; base?: string; failOnAdvisory?: boolean;
  /** Path to a version 1 adapter JSON file, or a trusted in-memory adapter list. */
  adapters?: string | readonly Adapter[];
  doctor?: boolean; signal?: AbortSignal;
  /** Per-check execution timeout in milliseconds (1..120000). */
  timeoutMs?: number;
  /** Maximum number of checks running concurrently (1..32). */
  parallelism?: number;
};

const scanInteger = (name: string, value: number | undefined, min: number, max: number) => {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < min || value > max)) {
    throw new Error(`${name} must be a safe integer from ${min} to ${max}.`);
  }
};

/** Native profiles may execute project code; callers must establish trust first. */
export async function scan(options: ScanOptions = {}) {
  const { cwd = process.cwd(), path, profile = 'policy', changed, base, failOnAdvisory, adapters, doctor, signal, timeoutMs, parallelism } = options;
  signal?.throwIfAborted();
  if (!['policy', 'static', 'runtime'].includes(profile)) throw new Error('Unknown profile.');
  scanInteger('timeoutMs', timeoutMs, 1, 120_000);
  scanInteger('parallelism', parallelism, 1, 32);
  if (profile === 'runtime' && (path !== undefined || failOnAdvisory)) {
    throw new Error('--runtime must be run from the project root without a path or --fail-on-advisory.');
  }
  if (base !== undefined && (!changed || !base.trim())) throw new Error('--base requires --changed and a non-empty Git ref.');
  if (changed && (profile === 'runtime' || path !== undefined)) {
    throw new Error('--changed does not accept --runtime or a path; run it from the directory to check.');
  }
  if (adapters !== undefined && profile !== 'static') throw new Error('--adapters requires --static or --doctor with the static profile.');
  if (doctor && profile === 'policy') throw new Error('--doctor needs a native profile.');

  const root = await realpath(cwd);
  const input = path ?? '.';
  const scope = (relative(root, resolve(root, input)) || '.').split(sep).join('/');
  const home = await realpath(homedir()).catch(() => homedir());
  if (root === parse(root).root || (root === home && scope === '.')) {
    throw new Error('Run inside a project, or specify a project path below your home directory for a policy scan.');
  }
  if (profile !== 'policy' && root === home) throw new Error('Run native checks from a trusted project directory, not your home directory.');
  const custom = adapters === undefined ? []
    : typeof adapters === 'string' ? await loadAdapters(resolve(root, adapters))
    : parseAdapters({ version: 1, adapters });
  const inventory = changed ? await collectChangedFiles(root, base, custom) : await collectFiles(root, input, undefined, custom);
  const unsupported = inventory.unsupported;
  const noOp = Boolean(changed && !inventory.files.length && !inventory.limited && !(profile === 'static' && unsupported.count));
  const selection = { mode: changed ? 'changed' : 'all', base: base ?? null, noOp };
  const notes: string[] = noOp ? ['No supported changed files to check.'] : [];
  let findings: Finding[] = [];
  let outcomes: Outcome[] = [];
  const gaps: Gap[] = [];
  let native: ReturnType<typeof nativeCoverage> = [];
  let policy: { scanned: number; skipped: number; advisoriesLimited: boolean } | null = null;
  let tools: Awaited<ReturnType<typeof inspectTools>> | null = null;
  const gap = (reason: Gap, note?: string) => { gaps.push(reason); if (note) notes.push(note); };
  if (inventory.limited) gap('file_limit', 'File discovery was limited; narrow the scope.');
  if (profile === 'static' && unsupported.count) gap('unsupported_files', `${unsupported.count} file(s) have no recognized type or adapter: ${unsupported.examples.map(x => cleanLine(x).slice(0, 120)).join(', ')}.`);

  if (!doctor && profile !== 'runtime') {
    const { findings: hits, ...coverage } = await scanPolicy(root, inventory.files, signal);
    findings = hits;
    policy = coverage;
    if (policy.skipped) gap('policy_files_skipped', `${policy.skipped} unreadable, binary, or oversized files skipped by policy.`);
    if (policy.advisoriesLimited) gap('policy_advisory_limit', 'PQ advisory limit reached; some findings may be omitted.');
  }

  let orphanFiles: string[] = [];
  if (profile !== 'policy' && !noOp) {
    const projects = changed || scope !== '.' ? await collectProjectFiles(root, inventory.files) : undefined;
    if (projects?.limited) gap('project_file_limit', 'Project manifest discovery was limited; narrow the scope.');
    const manifests = [...new Set([...inventory.files, ...(projects?.files ?? [])])];
    const jobs = plan(inventory.files, profile, scope, manifests, custom);
    if (profile === 'static') {
      orphanFiles = filesWithoutProject(inventory.files, manifests, jobs);
      if (orphanFiles.length) gap('files_without_project', `${orphanFiles.length} source file(s) have no enclosing project manifest: ${orphanFiles.slice(0, 5).map(x => cleanLine(x).slice(0, 120)).join(', ')}.`);
    }
    if (doctor) tools = await inspectTools(jobs, root, corePath());
    else outcomes = await runChecks(jobs.slice(0, maxJobs),
      nativeExec(root, timeoutMs ?? (profile === 'runtime' ? 120_000 : 60_000), signal),
      parallelism ?? (profile === 'runtime' ? 1 : 3));
    native = nativeCoverage(inventory.files, profile, jobs, outcomes);
    const unconfigured = native.filter(row => row.status === 'not_configured');
    if (!jobs.length) gap('no_native_checks', 'No applicable native checks selected; check scope and project layout.');
    if (unconfigured.length) gap('missing_adapter_inputs', `No ${profile} check selected for: ${unconfigured.map(row => row.language).join(', ')}.`);
    if (jobs.length > maxJobs) gap('job_limit', `A lint run executes at most ${maxJobs} of ${jobs.length} checks; narrow the scope.`);
  }
  signal?.throwIfAborted();
  if (doctor && !tools) tools = await inspectTools([], root, corePath());
  if (!inventory.files.length && !noOp) gap('no_files', 'No supported source or configuration files found.');
  const summary = {
    files: inventory.files.length,
    passed: outcomes.filter(x => x.state === 'passed').length,
    failed: outcomes.filter(x => x.state === 'failed').length,
    unavailable: outcomes.filter(x => x.state === 'unavailable').length,
    advisories: findings.length,
  };
  if (summary.unavailable || tools?.some(tool => !tool.present)) gap('tool_unavailable');
  const incomplete = gaps.length > 0;
  const exitCode = incomplete ? 2 : summary.failed || (failOnAdvisory && findings.length) ? 1 : 0;
  const checks = outcomes.map(outcome => {
    const { job: { language, label, bin, scope: checkScope = 'files' }, state, output, outputTruncated = false } = outcome;
    return { language, label, bin, scope: checkScope, state, output, outputTruncated, diagnostics: diagnosticsFor(outcome, root),
      ...(state === 'unavailable' ? { installDocs: installDocs(outcome.job) } : {}) };
  });
  return { schemaVersion: 1 as const, checkedAt: new Date().toISOString(), profile, scope, selection, summary, incomplete,
    exitCode, notes, coverage: { gaps, policy, native, unsupported, orphanFiles: { count: orphanFiles.length, examples: orphanFiles.slice(0, 5) } }, tools, checks, findings };
}

export type ScanReport = Awaited<ReturnType<typeof scan>>;
const short = (value: string) => cleanLine(value).slice(0, 240);

/** A bounded view for agents; the full report is available through scan(). */
export function compactReport(report: ScanReport) {
  const relevant = report.checks.filter(check => check.state !== 'passed');
  const { schemaVersion, checkedAt, profile, scope, selection, summary, incomplete, exitCode, notes, coverage, tools } = report;
  return { schemaVersion, checkedAt, profile, scope: short(scope), selection: { ...selection, base: selection.base && short(selection.base) },
    exitCode, incomplete, summary, notes: notes.map(short), gaps: coverage.gaps,
    checks: relevant.slice(0, 16).map(({ output, diagnostics, label, ...check }) => ({ ...check, label: short(label),
      diagnostics: diagnostics.slice(0, 4).map(d => ({ ...d, file: short(d.file), message: short(d.message), rule: d.rule && short(d.rule) })),
      omittedDiagnostics: Math.max(0, diagnostics.length - 4),
      ...(!diagnostics.length && output ? { detail: short(output.split('\n', 1)[0]!) } : {}),
    })),
    findings: report.findings.slice(0, 16).map(f => ({ ...f, file: short(f.file) })),
    ...(tools ? { tools: tools.slice(0, 24), omittedTools: Math.max(0, tools.length - 24) } : {}),
    omittedChecks: Math.max(0, relevant.length - 16), omittedFindings: Math.max(0, report.findings.length - 16),
  };
}
