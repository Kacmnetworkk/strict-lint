import { execFile } from 'node:child_process';
import { delimiter, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Exec } from './engine.js';
import { projectLocalBinDirs } from './tools.js';

export const corePath = () => {
  const override = process.env.STRICT_LINT_CORE;
  if (override !== undefined) {
    if (!isAbsolute(override)) throw new Error('STRICT_LINT_CORE must be an absolute path to a trusted Rust runner.');
    return override;
  }
  const suffix = process.platform === 'win32' ? '.exe' : '';
  return fileURLToPath(new URL(`./strict-lint-core-${process.platform}-${process.arch}${suffix}`, import.meta.url));
};

// The Rust core and its analyzers inherit this environment, so existing
// project-local directories must be prepended to find local installs first.
function localEnv(cwd: string): Promise<NodeJS.ProcessEnv> {
  return (async () => {
    const env = { ...process.env };
    const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
    env[key] = [...await projectLocalBinDirs(cwd), env[key] ?? ''].filter(Boolean).join(delimiter);
    return env;
  })();
}

export function nativeExec(cwd: string, timeout: number, signal?: AbortSignal): Exec {
  let env: Promise<NodeJS.ProcessEnv> | undefined;
  return async job => {
    signal?.throwIfAborted();
    const core = corePath();
    env ??= localEnv(cwd);
    const inherited = await env;
    // Do not kill the worker on cancellation: let it reap its child at its own deadline.
    const output = await new Promise<string>((resolve, reject) => {
      execFile(core, [String(timeout), job.scratch ? '1' : '0', job.bin, ...job.args], {
        cwd, env: inherited, timeout: timeout + 5000, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL', windowsHide: true,
      }, (error, stdout) => {
        if (!error) resolve(stdout);
        else if (error.code === 'ENOENT') reject(new Error('Rust core is not installed for this platform. Build it or set STRICT_LINT_CORE.'));
        else reject(new Error('Rust core did not return a report.'));
      });
    });
    signal?.throwIfAborted();
    const value = JSON.parse(output);
    if (value.error === 'ENOENT') throw Object.assign(new Error(`${job.bin} was not found on PATH.`), { code: 'ENOENT' });
    if (typeof value.error === 'string') throw new Error(`${job.bin} could not be started: ${value.error}`);
    if (!Number.isInteger(value.code) || typeof value.stdout !== 'string' || typeof value.stderr !== 'string' || typeof value.killed !== 'boolean') {
      throw new Error('Invalid report from Rust core.');
    }
    return value;
  };
}
