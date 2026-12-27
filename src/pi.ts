import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { matchesKey, truncateToWidth } from '@earendil-works/pi-tui';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { Type } from 'typebox';
import { homedir } from 'node:os';
import { parse, relative, resolve } from 'node:path';
import { cleanLine, collectFiles, collectProjectFiles, languageOf, maxJobs, plan, runChecks, scanPolicy, type Finding, type Outcome, type Profile } from './engine.js';
import { filesWithoutProject, nativeCoverage } from './coverage.js';
import { corePath, nativeExec } from './native.js';
import { compactReport, scan } from './core-api.js';
import { installDocs } from './tools.js';

type Report = { scope: string; profile: Profile | 'policy'; outcomes: Outcome[]; findings: Finding[]; notes: string[] };
const key = 'strict-lint';
const styles = { passed: 'success', failed: 'error', unavailable: 'warning' } as const;
const counts = (report: Report) => {
  const count = (state: Outcome['state']) => report.outcomes.filter(x => x.state === state).length;
  return `${count('passed')} passed · ${count('failed')} failed · ${count('unavailable')} unavailable · ${report.findings.length} PQ advisories`;
};

export default function strictLint(pi: ExtensionAPI) {
  let latest: Report | undefined;
  let enabled = true;
  let serial: Promise<unknown> = Promise.resolve();

  function render(report: Report, theme: ExtensionContext['ui']['theme']): string[] {
    const title = theme.fg('accent', theme.bold('STRICT LINT'));
    return [
      `${title}  ${theme.fg('muted', `${report.profile} · ${cleanLine(report.scope)}`)}`,
      counts(report),
      ...report.notes.map(note => theme.fg('muted', `• ${note}`)),
      ...report.outcomes.flatMap(({ job, state, output }) => [
        `${theme.fg(styles[state], state.toUpperCase())}  ${theme.fg('toolTitle', job.language)} · ${cleanLine(job.label)}`,
        ...(state === 'passed' || !output ? [] : output.split('\n').map(line => `  ${line}`)),
      ]),
      ...report.findings.map(({ file, line, family }) => `${theme.fg('warning', 'PQ REVIEW')}  ${cleanLine(file)}:${line} · ${family}: review legacy public-key use against your PQ migration policy.`),
    ];
  }

  function publish(report: Report, ctx: ExtensionContext) {
    latest = report;
    if (!ctx.hasUI) return;
    const hasFailures = report.outcomes.some(x => x.state === 'failed');
    const hasWarnings = report.findings.length > 0 || report.outcomes.some(x => x.state === 'unavailable') || report.notes.length > 0;
    if (ctx.mode === 'tui') {
      const theme = ctx.ui.theme;
      ctx.ui.setStatus(key, `${theme.fg('accent', 'Lint')} ${theme.fg(hasFailures ? 'error' : hasWarnings ? 'warning' : 'success', counts(report))}`);
      const preview = [theme.fg('accent', `STRICT LINT · ${cleanLine(report.scope)}`)];
      for (const result of report.outcomes.filter(x => x.state !== 'passed').slice(0, 3)) {
        preview.push(theme.fg(styles[result.state], `${result.state.toUpperCase()} · ${result.job.language} · ${cleanLine(result.job.label).slice(0, 120)}`));
      }
      for (const item of report.findings.slice(0, 3)) preview.push(theme.fg('warning', `PQ REVIEW · ${cleanLine(item.file).slice(0, 120)}:${item.line} · ${item.family}`));
      preview.push(theme.fg('muted', '/lint-report for details · /lint-auto off to pause automatic checks'));
      ctx.ui.setWidget(key, hasFailures || hasWarnings ? preview : undefined);
    } else if (report.profile !== 'auto') {
      ctx.ui.notify(`Strict Lint · ${counts(report)}\n${report.notes.join('\n')}`, hasFailures ? 'error' : hasWarnings ? 'warning' : 'info');
    }
  }

  async function lint(ctx: ExtensionContext, profile: Report['profile'], input: string, signal = ctx.signal) {
    const root = await realpath(ctx.cwd);
    const scope = relative(root, resolve(root, input)) || '.';
    const home = await realpath(homedir()).catch(() => homedir());
    if (root === parse(root).root || (root === home && scope === '.')) throw new Error('Open a project directory or pass a path below the home directory.');
    if (profile !== 'policy' && root === home) throw new Error('Run native checks from a trusted project directory, not your home directory.');
    const inventory = await collectFiles(root, input, profile === 'auto' ? 1 : 800);
    const report: Report = { scope, profile, findings: [], outcomes: [], notes: [] };
    if (inventory.limited) report.notes.push('File discovery was limited; narrow the scope for full coverage.');
    if (profile === 'static' && inventory.unsupported.count) report.notes.push(`${inventory.unsupported.count} file(s) have no recognized type or adapter; use the CLI for coverage details.`);
    if (profile !== 'runtime') {
      const { findings, skipped, advisoriesLimited } = await scanPolicy(root, inventory.files, signal);
      report.findings = findings;
      if (skipped) report.notes.push(`${skipped} unreadable, binary, or oversized files skipped by PQ policy.`);
      if (advisoriesLimited) report.notes.push('PQ advisory limit reached; some findings may be omitted.');
    }
    if (profile !== 'policy') {
      const projects = profile === 'static' && scope !== '.' ? await collectProjectFiles(root, inventory.files) : undefined;
      if (projects?.limited) report.notes.push('Project manifest discovery was limited; narrow the scope.');
      const manifests = [...new Set([...inventory.files, ...(projects?.files ?? [])])];
      const jobs = plan(inventory.files, profile, scope, manifests);
      if (profile === 'static') {
        const orphaned = filesWithoutProject(inventory.files, manifests, jobs);
        if (orphaned.length) report.notes.push(`${orphaned.length} source file(s) have no enclosing project manifest.`);
      }
      if (profile !== 'auto') {
        const uncovered = nativeCoverage(inventory.files, profile, jobs, []).filter(row => row.status === 'not_configured');
        if (!jobs.length) report.notes.push('No matching native checks; check project layout and prerequisites.');
        if (uncovered.length) report.notes.push(`No ${profile} check selected: ${uncovered.map(row => row.language).join(', ')}.`);
      }
      if (profile === 'auto' && !jobs.length) report.notes.push('PQ policy only for this edit; run /lint for native checks.');
      if (jobs.length > maxJobs) report.notes.push(`Only the first ${maxJobs} of ${jobs.length} native checks run; narrow the scope.`);
      if (jobs.length && !ctx.isProjectTrusted()) report.notes.push('Native checks skipped: Pi project trust is not active.');
      if (ctx.isProjectTrusted()) {
        report.outcomes = await runChecks(jobs.slice(0, maxJobs), nativeExec(root, profile === 'auto' ? 5_000 : profile === 'runtime' ? 120_000 : 60_000, signal), profile === 'runtime' ? 1 : 3);
        const links = new Set(report.outcomes.filter(x => x.state === 'unavailable').map(x => installDocs(x.job)));
        for (const link of links) if (link) report.notes.push(`Install or configure tools: ${link}`);
      }
    }
    if (!inventory.files.length) report.notes.push('No supported source or configuration files found.');
    if (!signal?.aborted) { publish(report, ctx); return report; }
    return undefined;
  }

  function enqueue(ctx: ExtensionContext, profile: Report['profile'], input: string, signal = ctx.signal) {
    const run = serial.then(async () => {
      try { if (!signal?.aborted) return await lint(ctx, profile, input, signal); }
      catch (error) {
        if (!signal?.aborted && profile !== 'auto' && ctx.hasUI) ctx.ui.notify(`Strict Lint: ${cleanLine(error instanceof Error ? error.message : String(error))}`, 'error');
      }
    });
    serial = run;
    return run;
  }

  pi.on('session_start', async (_event, ctx) => {
    latest = undefined;
    if (ctx.mode !== 'tui') return;
    ctx.ui.setWidget(key, undefined);
    const ready = await (async () => {
      const path = corePath();
      await access(path, constants.X_OK);
      return (await stat(path)).isFile();
    })().catch(() => false);
    ctx.ui.setStatus(key, ctx.ui.theme.fg(ready ? 'muted' : 'warning',
      ready ? 'Lint: Rust core found · /lint-doctor' : 'Lint: Rust core unavailable · /lint-doctor'));
  });

  pi.registerTool({
    name: 'strict_lint',
    label: 'Strict Lint',
    description: 'Check the current project or a relative path. Policy scans for PQ migration advisories; doctor lists relevant analyzer prerequisites without running them. Static runs installed analyzers and requires project trust and interactive confirmation. Never applies fixes.',
    promptSnippet: 'Check lint coverage and diagnostics before runtime; use doctor for missing tooling.',
    parameters: Type.Object({
      action: Type.Union([Type.Literal('policy'), Type.Literal('doctor'), Type.Literal('static')]),
      path: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
    }, { additionalProperties: false }),
    async execute(_id, { action, path }, signal, _update, ctx) {
      const stopped = (text: string) => ({ content: [{ type: 'text' as const, text }], details: {} });
      const abort = signal ?? ctx.signal;
      abort?.throwIfAborted();
      if (action === 'static') {
        if (!ctx.isProjectTrusted() || !ctx.hasUI) {
          return stopped('Native checks did not run: static lint requires Pi project trust and interactive confirmation. Use doctor to inspect prerequisites.');
        }
        if (!(await ctx.ui.confirm('Run native checks?', 'Analyzers can execute project hooks, write artifacts, and use the network. Continue?', { signal: abort }))) {
          return stopped('Native checks were not authorized.');
        }
      }
      const report = compactReport(await scan({ cwd: ctx.cwd, path, signal: abort,
        profile: action === 'policy' ? 'policy' : 'static', doctor: action === 'doctor' }));
      return { content: [{ type: 'text' as const, text: JSON.stringify(report) }], details: {} };
    },
  });

  pi.on('tool_result', async (event, ctx) => {
    if (!enabled || !ctx.hasUI || event.isError || (event.toolName !== 'edit' && event.toolName !== 'write')) return;
    const file = event.input.path;
    if (typeof file === 'string' && languageOf(file)) await enqueue(ctx, 'auto', file);
    // Never patch the tool result, set isError, or block Pi.
  });

  pi.registerCommand('lint', {
    description: 'Run strict lint [path]; --policy only or --runtime tests (trusted project)',
    async handler(raw, ctx) {
      const args = raw.trim();
      const match = /^(--policy|--runtime)(?:\s+|$)/.exec(args);
      const profile = match?.[1] === '--runtime' ? 'runtime' : match ? 'policy' : 'static';
      const input = (match ? args.slice(match[0].length).trim() : args) || '.';
      if (input.startsWith('--')) { ctx.ui.notify('Usage: /lint [path], /lint --policy [path], or /lint --runtime', 'warning'); return; }
      if (profile === 'runtime') {
        if (input !== '.') { ctx.ui.notify('Run /lint --runtime from the project root without a path.', 'warning'); return; }
        if (!ctx.isProjectTrusted() || !ctx.hasUI) { ctx.ui.notify('Runtime checks require a trusted project and confirmation.', 'warning'); return; }
        if (!(await ctx.ui.confirm('Run project tests?', 'Build and test hooks can execute project code, write files, and use the network. Continue?'))) return;
      } else if (profile === 'static' && ctx.isProjectTrusted() && ctx.hasUI) {
        if (!(await ctx.ui.confirm('Run native checks?', 'Some build-backed checks can execute project hooks. Use /lint --policy for a process-free scan. Continue?'))) return;
      } else if (profile === 'static' && ctx.isProjectTrusted() && !ctx.hasUI) return;
      const report = await enqueue(ctx, profile, input);
      if (report && ctx.mode === 'tui') ctx.ui.notify(`Strict Lint · ${counts(report)} · /lint-report`, report.outcomes.some(x => x.state === 'failed') ? 'warning' : 'info');
    },
  });

  pi.registerCommand('lint-doctor', {
    description: 'Check which analyzers are installed for this project or path, without running them',
    async handler(raw, ctx) {
      try {
        const report = await scan({ cwd: ctx.cwd, path: raw.trim() || undefined, profile: 'static', doctor: true, signal: ctx.signal });
        const tools = report.tools ?? [];
        const missing = tools.filter(tool => !tool.present);
        const lines = [`Strict Lint doctor · ${tools.length - missing.length}/${tools.length} executables found · ${report.checkedAt}`,
          ...missing.slice(0, 12).map(tool => `${cleanLine(tool.bin)}: ${cleanLine(tool.docs ?? 'Install via your project’s toolchain.')}`),
          ...(missing.length > 12 ? [`${missing.length - 12} more missing; narrow the path or use strict-lint --doctor.`] : []),
          ...report.notes.map(cleanLine)];
        ctx.ui.notify(lines.join('\n'), report.incomplete ? 'warning' : 'info');
      } catch (error) {
        if (!ctx.signal?.aborted) ctx.ui.notify(`Strict Lint: ${cleanLine(error instanceof Error ? error.message : String(error))}`, 'error');
      }
    },
  });

  pi.registerCommand('lint-auto', {
    description: 'Turn automatic lint after Pi edits on or off for this session',
    async handler(raw, ctx) {
      const value = raw.trim();
      if (value === 'on' || value === 'off') enabled = value === 'on';
      ctx.ui.notify(`Automatic strict lint is ${enabled ? 'on' : 'off'}.`, 'info');
    },
  });
  pi.registerCommand('lint-report', {
    description: 'View the latest color-coded lint report',
    async handler(_, ctx) {
      const report = latest;
      if (!report) { ctx.ui.notify('No lint report yet. Run /lint.', 'info'); return; }
      if (ctx.mode !== 'tui') { ctx.ui.notify(render(report, ctx.ui.theme).map(cleanLine).slice(0, 90).join('\n'), 'info'); return; }
      await ctx.ui.custom<void>((tui, theme, _keys, done) => {
        let offset = 0;
        const lines = render(report, theme);
        const page = Math.max(3, Math.min(22, (process.stdout.rows ?? 24) - 6));
        return {
          render: width => [
            ...lines.slice(offset, offset + page).map(line => truncateToWidth(line, width)),
            truncateToWidth(theme.fg('muted', `↑↓ scroll   PgUp/PgDn page   Esc close   ${offset + 1}–${Math.min(offset + page, lines.length)}/${lines.length}`), width),
          ],
          invalidate() {},
          handleInput(data) {
            if (matchesKey(data, 'escape') || matchesKey(data, 'q')) { done(); return; }
            const delta = matchesKey(data, 'down') ? 1 : matchesKey(data, 'up') ? -1 : matchesKey(data, 'pageDown') ? page : matchesKey(data, 'pageUp') ? -page : 0;
            if (!delta) return;
            offset = Math.max(0, Math.min(Math.max(0, lines.length - page), offset + delta));
            tui.requestRender();
          },
        };
      });
    },
  });
}
