#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, parse, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { cleanLine, collectFiles, cryptoFindings, languageOf, maxJobs, plan, readCandidate, runChecks, type Exec, type Finding, type Outcome } from './engine.js';

const help = `Usage: strict-lint [options] [path]

  --policy             Scan for PQ migration advisories; no subprocesses (default)
  --static             Run native linters plus the policy scan (trusted projects only)
  --runtime            Run project tests from the root (trusted projects only)
  --json               Emit a versioned JSON report to stdout
  --fail-on-advisory   Return 1 when PQ advisories are found
  --help, -h           Show this help

Exit codes: 0 completed, 1 failed checks or gated advisories,
            2 error, unavailable tools, or incomplete coverage.
Native modes may execute project code. They are not sandboxed.`;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    policy: { type: 'boolean' }, static: { type: 'boolean' }, runtime: { type: 'boolean' },
    json: { type: 'boolean' }, 'fail-on-advisory': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) { console.log(help); return; }
  const profiles = (['policy', 'static', 'runtime'] as const).filter(p => values[p]);
  if (profiles.length > 1 || positionals.length > 1) throw new Error('Choose at most one profile and one path. See --help.');
  const profile = profiles[0] ?? 'policy';
  if (profile === 'runtime' && (positionals.length || values['fail-on-advisory'])) {
    throw new Error('--runtime must be run from the project root without a path or --fail-on-advisory.');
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
  const inventory = await collectFiles(root, input);
  const notes: string[] = [];
  const findings: Finding[] = [];
  let outcomes: Outcome[] = [];
  let incomplete = inventory.limited;
  if (inventory.limited) notes.push('File discovery was limited; narrow the scope.');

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
    if (skipped) notes.push(`${skipped} unreadable, binary, or oversized files skipped by policy.`);
    if (capped) notes.push('PQ advisory limit reached; some findings may be omitted.');
    incomplete ||= skipped > 0 || capped;
  }

  if (profile !== 'policy') {
    const jobs = plan(inventory.files, profile, scope);
    const uncovered = [...new Set(inventory.files.map(languageOf))].filter(lang => lang && !jobs.some(job => job.language === lang));
    if (!jobs.length) notes.push('No matching native checks; check scope, project layout, and prerequisites.');
    if (uncovered.length) notes.push(`No ${profile} check selected for: ${uncovered.join(', ')}.`);
    if (jobs.length > maxJobs) notes.push(`Only the first ${maxJobs} of ${jobs.length} native checks run.`);
    incomplete ||= !jobs.length || jobs.length > maxJobs || uncovered.length > 0;
    outcomes = await runChecks(jobs.slice(0, maxJobs), nativeExec(root, profile === 'runtime' ? 120_000 : 60_000), profile === 'runtime' ? 1 : 3);
  }
  if (!inventory.files.length) {
    notes.push('No supported source or configuration files found.');
    incomplete = true;
  }
  const summary = {
    files: inventory.files.length,
    passed: outcomes.filter(x => x.state === 'passed').length,
    failed: outcomes.filter(x => x.state === 'failed').length,
    unavailable: outcomes.filter(x => x.state === 'unavailable').length,
    advisories: findings.length,
  };
  incomplete ||= summary.unavailable > 0;
  const exitCode = incomplete ? 2 : summary.failed || (values['fail-on-advisory'] && findings.length) ? 1 : 0;
  if (values.json) {
    console.log(JSON.stringify({ schemaVersion: 1, profile, scope, summary, incomplete, exitCode, notes,
      checks: outcomes.map(({ job: { language, label, bin }, state, output }) => ({ language, label, bin, state, output })), findings }, null, 2));
  } else {
    console.log(`Strict Lint · ${profile} · ${cleanLine(scope)}`);
    for (const { job, state, output } of outcomes) {
      console.log(`${state.toUpperCase()} ${job.language} · ${cleanLine(job.label)}`);
      if (state !== 'passed' && output) console.log(output);
    }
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
