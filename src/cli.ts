#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, parse, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { cleanLine, collectFiles, collectProjectFiles, cryptoFindings, maxJobs, plan, readCandidate, runChecks, type Exec, type Finding, type Outcome } from './engine.js';
import { collectChangedFiles } from './changed.js';
import { nativeCoverage, type Gap } from './coverage.js';
import { diagnosticsFor } from './diagnostics.js';

const help = `Usage: strict-lint [options] [path]

  --policy             Scan for PQ migration advisories (default)
  --static             Run native linters plus the policy scan (trusted projects only)
  --runtime            Run project tests from the root (trusted projects only)
  --changed            Use Git to select staged, unstaged, and unignored untracked files
  --base <ref>         Also include committed changes since the merge base (with --changed)
  --json               Emit a versioned JSON report to stdout
  --fail-on-advisory   Return 1 when PQ advisories are found
  --help, -h           Show this help

Exit codes: 0 completed, 1 failed checks or gated advisories,
            2 error, unavailable tools, or incomplete coverage.
Native modes may execute project code. They are not sandboxed.`;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    policy: { type: 'boolean' }, static: { type: 'boolean' }, runtime: { type: 'boolean' },
    changed: { type: 'boolean' }, base: { type: 'string' },
    json: { type: 'boolean' }, 'fail-on-advisory': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(help); return; }
  const profiles = (['policy', 'static', 'runtime'] as const).filter(p => values[p]);
  if (profiles.length > 1 || positionals.length > 1) throw new Error('Choose at most one profile and one path. See --help.');
  const profile = profiles[0] ?? 'policy';
  if (profile === 'runtime' && (positionals.length || values['fail-on-advisory'])) {
    throw new Error('--runtime must be run from the project root without a path or --fail-on-advisory.');
  }
  if (values.base !== undefined && (!values.changed || !values.base.trim())) {
    throw new Error('--base requires --changed and a non-empty Git ref.');
  }
  if (values.changed && (profile === 'runtime' || positionals.length)) {
    throw new Error('--changed does not accept --runtime or a path; run it from the directory to check.');
  }

  const root = await realpath(process.cwd());
  const input = positionals[0] ?? '.';
  const scope = (relative(root, resolve(root, input)) || '.').split(sep).join('/');
  const home = await realpath(homedir()).catch(() => homedir());
  if (root === parse(root).root || (root === home && scope === '.')) {
    throw new Error('Run inside a project, or specify a project path below your home directory for a policy scan.');
  }
  if (profile !== 'policy' && root === home) {
    throw new Error('Run native checks from a trusted project directory, not your home directory.');
  }
  const inventory = values.changed ? await collectChangedFiles(root, values.base) : await collectFiles(root, input);
  const noOp = Boolean(values.changed && !inventory.files.length && !inventory.limited);
  const selection = { mode: values.changed ? 'changed' : 'all', base: values.base ?? null, noOp };
  const notes: string[] = noOp ? ['No supported changed files to check.'] : [];
  const findings: Finding[] = [];
  let outcomes: Outcome[] = [];
  const gaps: Gap[] = [];
  let native: ReturnType<typeof nativeCoverage> = [];
  let policy: { scanned: number; skipped: number; advisoriesLimited: boolean } | null = null;
  const gap = (reason: Gap, note?: string) => { gaps.push(reason); if (note) notes.push(note); };
  if (inventory.limited) gap('file_limit', 'File discovery was limited; narrow the scope.');

  if (profile !== 'runtime') {
    let skipped = 0;
    let capped = false;
    for (const file of inventory.files) {
      const source = await readCandidate(root, file).catch(() => undefined);
      if (source === undefined) { skipped++; continue; }
      const hits = cryptoFindings(file, source);
      if (hits.length === 50 || hits.length > 100 - findings.length) capped = true;
      findings.push(...hits.slice(0, 100 - findings.length));
    }
    if (skipped) gap('policy_files_skipped', `${skipped} unreadable, binary, or oversized files skipped by policy.`);
    if (capped) gap('policy_advisory_limit', 'PQ advisory limit reached; some findings may be omitted.');
    policy = { scanned: inventory.files.length - skipped, skipped, advisoriesLimited: capped };
  }

  if (profile !== 'policy' && !noOp) {
    const projects = values.changed ? await collectProjectFiles(root, inventory.files) : undefined;
    if (projects?.limited) gap('project_file_limit', 'Project manifest discovery was limited; narrow the scope.');
    const jobs = plan(inventory.files, profile, scope, projects?.files);
    outcomes = await runChecks(jobs.slice(0, maxJobs), nativeExec(root, profile === 'runtime' ? 120_000 : 60_000), profile === 'runtime' ? 1 : 3);
    native = nativeCoverage(inventory.files, profile, jobs, outcomes);
    const unconfigured = native.filter(row => row.status === 'not_configured');
    if (!jobs.length) gap('no_native_checks', 'No applicable native checks ran; check scope and project layout.');
    if (unconfigured.length) gap('missing_adapter_inputs', `No ${profile} check selected for: ${unconfigured.map(row => row.language).join(', ')}.`);
    if (jobs.length > maxJobs) gap('job_limit', `Only the first ${maxJobs} of ${jobs.length} native checks ran.`);
  }
  if (!inventory.files.length && !noOp) gap('no_files', 'No supported source or configuration files found.');
  const summary = {
    files: inventory.files.length,
    passed: outcomes.filter(x => x.state === 'passed').length,
    failed: outcomes.filter(x => x.state === 'failed').length,
    unavailable: outcomes.filter(x => x.state === 'unavailable').length,
    advisories: findings.length,
  };
  if (summary.unavailable) gap('tool_unavailable');
  const incomplete = gaps.length > 0;
  const exitCode = incomplete ? 2 : summary.failed || (values['fail-on-advisory'] && findings.length) ? 1 : 0;
  if (values.json) {
    const checks = outcomes.map(outcome => {
      const { job: { language, label, bin, scope: checkScope = 'files' }, state, output, outputTruncated = false } = outcome;
      return { language, label, bin, scope: checkScope, state, output, outputTruncated, diagnostics: diagnosticsFor(outcome, root) };
    });
    console.log(JSON.stringify({ schemaVersion: 1, profile, scope, selection, summary, incomplete, exitCode, notes,
      coverage: { gaps, policy, native }, checks, findings }, null, 2));
  } else {
    console.log(`Strict Lint · ${profile}${values.changed ? ' · changed files' : ''} · ${cleanLine(scope)}`);
    for (const { job, state, output } of outcomes) {
      console.log(`${state.toUpperCase()} ${job.language} · ${cleanLine(job.label)}${job.scope === 'project' ? ' · whole project' : ''}`);
      if (state !== 'passed' && output) console.log(output);
    }
    for (const row of native) if (row.status === 'not_applicable') console.log(`NOT APPLICABLE ${row.language} · no ${profile} adapter`);
    for (const { file, line, family } of findings) console.log(`PQ REVIEW ${cleanLine(file)}:${line} · ${family}`);
    for (const note of notes) console.log(`NOTE ${note}`);
    console.log(`${summary.files} files · ${summary.passed} passed · ${summary.failed} failed · ${summary.unavailable} unavailable · ${summary.advisories} advisories${incomplete ? ' · incomplete' : ''}`);
  }
  process.exitCode = exitCode;
}

function nativeExec(cwd: string, timeout: number): Exec {
  return async job => {
    const scratch = job.scratch ? await mkdtemp(join(tmpdir(), 'strict-lint-')) : undefined;
    try {
      const args = scratch ? job.args.map(arg => arg === '@scratch' ? scratch : arg) : job.args;
      return await new Promise((resolve, reject) => {
        const child = execFile(job.bin, args, { cwd, timeout, maxBuffer: 64 * 1024, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout, stderr) => {
          if (!error) resolve({ code: 0, stdout, stderr, killed: false });
          else if (error.killed || error.signal || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            resolve({ code: 1, stdout, stderr, killed: true });
          } else if (typeof error.code === 'number') resolve({ code: error.code, stdout, stderr, killed: false });
          else reject(error);
        });
        child.stdin?.end();
      });
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  };
}

main().catch((error: unknown) => {
  console.error(`Strict Lint: ${cleanLine(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 2;
});
