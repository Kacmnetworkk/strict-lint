import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cleanLine, collectSelectedFiles } from './engine.js';
import type { Adapter } from './adapters.js';

const exec = promisify(execFile);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const diff = ['diff', '--relative', '--name-only', '-z', '--diff-filter=ACMRTU', '--no-renames',
  '--ignore-submodules=all', '--no-ext-diff', '--no-textconv'];

async function git(cwd: string, args: string[], context: string) {
  try {
    const { stdout } = await exec('git', ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
      cwd, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true,
    });
    return decoder.decode(stdout);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw new Error('--changed requires Git on PATH.');
    const detail = error instanceof Error && 'stderr' in error ? cleanLine(String(error.stderr).trim()).slice(0, 300) : '';
    throw new Error(`${context}${detail ? `: ${detail}` : '.'}`);
  }
}

export async function collectChangedFiles(root: string, base?: string, adapters?: readonly Adapter[]) {
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree'], '--changed requires a Git working tree');
  if (inside.trim() !== 'true') throw new Error('--changed requires a Git working tree.');

  const names = (args: string[]) => git(root, [...args, '--', '.'], 'Could not list changed Git paths').then(text => text.split('\0').filter(Boolean));
  const sources = [
    names([...diff, '--cached']),
    names(diff),
    names(['ls-files', '--others', '--exclude-standard', '-z']),
  ];
  if (base !== undefined) {
    sources.push((async () => {
      const tip = (await git(root, ['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`], 'Could not resolve --base to a commit')).trim();
      const fork = (await git(root, ['merge-base', tip, 'HEAD'], 'Could not find a merge base for --base and HEAD; check history depth')).trim();
      return names([...diff, fork, 'HEAD']);
    })());
  }
  return collectSelectedFiles(root, (await Promise.all(sources)).flat(), undefined, adapters);
}
