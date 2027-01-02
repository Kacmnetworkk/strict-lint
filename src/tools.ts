import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, resolve } from 'node:path';
import type { Job } from './engine.js';

const setup: Record<string, string> = {
  cargo: 'https://doc.rust-lang.org/clippy/installation.html', tsc: 'https://www.typescriptlang.org/download/',
  eslint: 'https://eslint.org/docs/latest/use/getting-started', stylelint: 'https://stylelint.io/user-guide/get-started/',
  ruff: 'https://docs.astral.sh/ruff/installation/', mypy: 'https://mypy.readthedocs.io/en/stable/getting_started.html',
  tidy: 'https://www.html-tidy.org/', shellcheck: 'https://www.shellcheck.net/', go: 'https://go.dev/doc/install',
  rubocop: 'https://docs.rubocop.org/rubocop/installation.html', php: 'https://www.php.net/manual/en/install.php',
  luacheck: 'https://luacheck.readthedocs.io/en/stable/', ktlint: 'https://pinterest.github.io/ktlint/',
  dart: 'https://dart.dev/get-dart', swiftlint: 'https://github.com/realm/SwiftLint#installation',
  hadolint: 'https://github.com/hadolint/hadolint#install', javac: 'https://jdk.java.net/',
  'clang-tidy': 'https://clang.llvm.org/extra/clang-tidy/', dotnet: 'https://dotnet.microsoft.com/download',
  gnatmake: 'https://www.adacore.com/download', gnatprove: 'https://docs.adacore.com/spark2014-docs/html/ug/',
  python: 'https://docs.pytest.org/en/stable/getting-started.html', mvn: 'https://maven.apache.org/install.html',
  ctest: 'https://cmake.org/download/', alr: 'https://alire.ada.dev/', git: 'https://git-scm.com/install/',
  sqlfluff: 'https://docs.sqlfluff.com/en/stable/gettingstarted.html', buf: 'https://buf.build/docs/cli/installation/',
  redocly: 'https://redocly.com/docs/cli/installation', asyncapi: 'https://www.asyncapi.com/docs/tools/cli/installation',
};
export const installDocs = (job: Job) => job.docs ?? setup[job.bin] ?? null;

export type ToolInfo = { bin: string; docs: string | null; present: boolean; path?: string };

async function executable(path: string) {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch { return false; }
}

/** Known project-local executable directories, in precedence order. */
const localBinDirs = ['node_modules/.bin', '.venv/bin', 'venv/bin', 'vendor/bin'] as const;

/** Absolute paths of the project-local executable directories that exist, in precedence order. */
export async function projectLocalBinDirs(root: string): Promise<string[]> {
  const dirs: string[] = [];
  for (const dir of localBinDirs) {
    const path = resolve(root, dir);
    try {
      if ((await stat(path)).isDirectory()) dirs.push(path);
    } catch { /* Not every project uses every ecosystem. */ }
  }
  return dirs;
}

export async function inspectTools(jobs: Job[], cwd: string, core: string): Promise<ToolInfo[]> {
  // Project-local directories win over PATH so doctor reports the copy scan() runs.
  const dirs = [...await projectLocalBinDirs(cwd), ...(process.env.PATH ?? '').split(delimiter).filter(Boolean)];
  const suffixes = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  const unique = new Map(jobs.map(job => [`${job.bin}\0${installDocs(job)}`, job]));
  const native = await Promise.all([...unique.values()].map(async job => {
    const hits = await Promise.all(dirs.map(async dir => {
      for (const ext of suffixes) {
        const path = resolve(cwd, dir, job.bin + ext);
        if (await executable(path)) return path;
      }
      return undefined;
    }));
    const path = hits.find(Boolean);
    const tool: ToolInfo = { bin: job.bin, docs: installDocs(job), present: path !== undefined };
    if (path !== undefined) tool.path = path;
    return tool;
  }));
  const coreTool: ToolInfo = { bin: 'strict-lint-core', docs: 'https://github.com/Kacmnetworkk/strict-lint#install-from-this-checkout', present: await executable(core) };
  if (coreTool.present) coreTool.path = core;
  return [coreTool, ...native];
}
