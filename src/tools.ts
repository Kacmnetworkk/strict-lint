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

async function executable(path: string) {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch { return false; }
}

export async function inspectTools(jobs: Job[], cwd: string, core: string) {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const suffixes = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  const unique = new Map(jobs.map(job => [`${job.bin}\0${installDocs(job)}`, job]));
  const native = await Promise.all([...unique.values()].map(async job => ({
    bin: job.bin, docs: installDocs(job), present: (await Promise.all(dirs.flatMap(dir => suffixes.map(ext => executable(resolve(cwd, dir, job.bin + ext)))))).some(Boolean),
  })));
  return [{ bin: 'strict-lint-core', docs: 'https://github.com/Kacmnetworkk/strict-lint#install-from-this-checkout', present: await executable(core) }, ...native];
}
