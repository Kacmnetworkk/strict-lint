import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';

import type { Adapter } from './adapters.js';

export type Language = string;
export type Profile = 'auto' | 'static' | 'runtime';
export type Job = { language: Language; label: string; bin: string; args: string[]; scratch?: boolean; scope?: 'project'; docs?: string };
export type Outcome = { job: Job; state: 'passed' | 'failed' | 'unavailable'; output: string; outputTruncated?: boolean };
export type Exec = (job: Job) => Promise<{ code: number; stdout: string; stderr: string; killed: boolean }>;
const extensions: Readonly<Record<string, Language>> = {
  '.rs': 'Rust', '.java': 'Java', '.cpp': 'C++', '.cc': 'C++', '.cxx': 'C++', '.hpp': 'C++', '.hh': 'C++', '.hxx': 'C++', '.h': 'C++',
  '.cs': 'C#', '.py': 'Python', '.pyi': 'Python', '.htm': 'HTML', '.html': 'HTML', '.adb': 'Ada', '.ads': 'Ada',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
  '.c': 'C', '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.vue': 'JavaScript', '.svelte': 'JavaScript',
  '.css': 'CSS', '.scss': 'CSS', '.sh': 'Shell', '.bash': 'Shell', '.go': 'Go', '.rb': 'Ruby',
  '.php': 'PHP', '.lua': 'Lua', '.kt': 'Kotlin', '.kts': 'Kotlin', '.swift': 'Swift', '.dart': 'Dart',
  '.sql': 'SQL', '.proto': 'Protocol Buffers', '.graphql': 'GraphQL', '.gql': 'GraphQL',
};
export const languageOf = (file: string): Language | undefined => {
  const name = basename(file);
  if (name === 'Dockerfile' || name.endsWith('.Dockerfile')) return 'Dockerfile';
  if (/^(?:openapi|swagger)\.(json|ya?ml)$/i.test(name)) return 'OpenAPI';
  if (/^asyncapi\.(json|ya?ml)$/i.test(name)) return 'AsyncAPI';
  return extensions[extname(file).toLowerCase()];
};
const matches = (adapter: Adapter, file: string) => adapter.filenames.includes(basename(file)) || adapter.extensions.includes(extname(file).toLowerCase());
const marker = /^(?:Cargo\.toml|pom\.xml|alire\.toml|go\.mod|CTestTestfile\.cmake|.+\.(?:slnx?|csproj|gpr))$/;
const config = /\.(?:json|toml|yaml|yml|conf|cfg|ini|xml)$/i;
const ignored = /^(?:\..*|node_modules|target|build|dist|bin|obj|vendor|third_party|__pycache__|coverage)$/;
const maxSize = 512 * 1024;
export const maxJobs = 60;
const maxFilesDefault = 800;
const maxVisited = 12_000;
const supported = (file: string, adapters: readonly Adapter[]) => Boolean(languageOf(file) || marker.test(basename(file)) || config.test(file) || adapters.some(a => matches(a, file)));
const nonSource = /(?:^|\/)(?:readme|license|licence|notice|copying)(?:\.[a-z]+)?$|\.(?:md|txt|rst|png|jpe?g|gif|webp|ico|svg|avif|pdf|woff2?|ttf|otf|map|lock|sum|mp[34]|wav|zip|gz|tgz|wasm)$/i;
const isUnsupported = (file: string) => !nonSource.test(file);
const shortPath = (path: string) => path.split(sep).join('/');
const within = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export async function collectFiles(rootPath: string, input = '.', maxFiles = maxFilesDefault, adapters: readonly Adapter[] = []) {
  const root = await realpath(rootPath);
  const start = resolve(root, input);
  if (!within(root, start)) throw new Error('Path is outside the current project');
  const resolved = await realpath(start);
  if (!within(root, resolved)) throw new Error('Path is outside the current project');
  if (start !== resolved) throw new Error('Symbolic-link targets are not scanned');
  const files: string[] = [];
  const unsupported = { count: 0, examples: [] as string[] };
  let limited = false;
  let visited = 0;
  async function scan(path: string, depth: number): Promise<void> {
    if (files.length >= maxFiles || depth > 20 || ++visited > maxVisited) { limited = true; return; }
    const info = await lstat(path);
    if (info.isSymbolicLink()) return;
    if (info.isFile()) {
      const file = shortPath(relative(root, path));
      if (supported(file, adapters)) files.push(file);
      else if (isUnsupported(file)) {
        unsupported.count++;
        if (unsupported.examples.length < 5) unsupported.examples.push(file);
      }
    } else if (info.isDirectory()) {
      for (const entry of (await readdir(path)).sort()) {
        if (limited && (files.length >= maxFiles || visited > maxVisited)) break;
        if (ignored.test(entry)) continue;
        try { await scan(resolve(path, entry), depth + 1); }
        catch { limited = true; }
      }
    }
  }
  await scan(start, 0);
  // A conventional CMake test marker, without traversing the generated build tree.
  if (start === root) {
    const markerPath = resolve(root, 'build/CTestTestfile.cmake');
    if (await realpath(markerPath).then(p => p === markerPath, () => false) && (await lstat(markerPath)).isFile()) {
      if (files.length < maxFiles) files.push('build/CTestTestfile.cmake');
      else limited = true;
    }
  }
  return { files, limited, unsupported };
}

// Git candidates are relative filenames, not directory roots to traverse. Scan the
// current working-tree contents, never the index or a symlink's target.
export async function collectSelectedFiles(root: string, candidates: string[], maxFiles = maxFilesDefault, adapters: readonly Adapter[] = []) {
  const files: string[] = [];
  const unsupported = { count: 0, examples: [] as string[] };
  let visited = 0;
  for (const file of [...new Set(candidates)].sort()) {
    const path = resolve(root, file);
    if (isAbsolute(file) || !within(root, path) || file.split('/').some(part => ignored.test(part))) continue;
    if (++visited > maxVisited) return { files, limited: true, unsupported };
    try {
      if (!(await lstat(path)).isFile() || await realpath(path) !== path) continue;
    } catch (error) {
      // A staged or committed path may have since been deleted locally.
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) continue;
      throw error;
    }
    if (!supported(file, adapters)) {
      if (isUnsupported(file)) {
        unsupported.count++;
        if (unsupported.examples.length < 5) unsupported.examples.push(file);
      }
      continue;
    }
    if (files.length >= maxFiles) return { files, limited: true, unsupported };
    files.push(shortPath(relative(root, path)));
  }
  return { files, limited: false, unsupported };
}

function projectLanguage(file: string): Language | undefined {
  if (file === 'Cargo.toml') return 'Rust';
  if (file === 'go.mod') return 'Go';
  if (file === 'tsconfig.json') return 'TypeScript';
  if (/\.(?:slnx?|csproj)$/.test(file)) return 'C#';
  if (file.endsWith('.gpr')) return 'Ada';
}

export async function collectProjectFiles(root: string, selected: string[]) {
  const parents = new Map<string, Set<Language>>();
  for (const file of selected) {
    const language = projectLanguage(basename(file)) ?? languageOf(file);
    if (language !== 'Rust' && language !== 'TypeScript' && language !== 'C#' && language !== 'Ada' && language !== 'Go') continue;
    for (let dir = dirname(file); ; dir = dirname(dir)) {
      const languages = parents.get(dir) ?? new Set<Language>();
      parents.set(dir, languages.add(language));
      if (dir === '.') break;
    }
  }
  const manifests: string[] = [];
  let limited = false;
  for (const [dir, languages] of parents) {
    const entries = (await readdir(resolve(root, dir))).sort();
    for (const name of entries) {
      const language = projectLanguage(name);
      if (!language || !languages.has(language)) continue;
      if (manifests.length >= maxVisited) { limited = true; break; }
      manifests.push(dir === '.' ? name : `${dir}/${name}`);
    }
    if (limited) break;
  }
  const result = await collectSelectedFiles(root, manifests);
  return { files: result.files, limited: limited || result.limited };
}

export async function readCandidate(rootPath: string, file: string): Promise<string | undefined> {
  const root = await realpath(rootPath);
  const path = resolve(root, file);
  if (!within(root, path) || !within(root, await realpath(path)) || !(await lstat(path)).isFile()) return undefined;
  const fd = await open(path, 'r');
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size > maxSize) return undefined;
    const bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0);
    if (bytesRead > maxSize || bytes.subarray(0, bytesRead).includes(0)) return undefined;
    return bytes.toString('utf8', 0, bytesRead);
  } finally { await fd.close(); }
}

export type Finding = { file: string; line: number; family: 'RSA' | 'ECC' | 'DH' | 'DSA' };
const rules = [
  ['RSA', /\b(?:rsa[.:]\s*(?:generate_private_key|generate_key|new|RsaPrivateKey|RsaPublicKey)|RSA_(?:new|generate_key\w*|public_encrypt|private_decrypt)|EVP_PKEY_RSA|EVP_PKEY_(?:RSA_PSS)|RSA\.Create\s*\(|OPENSSL_KEYTYPE_RSA|(?:SHA\d+(?:with|With)RSA(?:andMGF1)?|RSASSA-PSS|RSA-OAEP|RSA-PSS)\b(?=["'])|RSA\b(?=["'])|ssh-rsa\b)/i],
  ['ECC', /\b(?:ECDiffieHellman\.Create\s*\(|ECDsa\.Create\s*\(|EC_KEY_(?:new\w*|generate_key)|EVP_PKEY_(?:EC|X25519|X448|ED25519|ED448)|(?:ec|x25519|x448|ed25519|ed448)\.\s*(?:generate_private_key|\w+PrivateKey)|(?:ECDH|ECDSA|SHA\d+withECDSA|X25519|X448|Ed25519|Ed448|secp256[kr]1|prime256v1|secp384r1)\b(?=["'])|ssh-ed25519\b|ecdsa-sha2-nistp\d+\b)/i],
  ['DH', /\b(?:DiffieHellman\b(?=["'])|EVP_PKEY_DH(?:X)?\b|DH_(?:new|generate_key|compute_key)\b|ffdhe(?:2048|3072|4096|6144|8192)\b)/i],
  ['DSA', /\b(?:DSA\.Create\s*\(|EVP_PKEY_DSA\b|DSA_(?:new|generate_key)\b|(?:DSA|SHA\d+withDSA)\b(?=["'])|ssh-dss\b)/i],
] as const;

export function cryptoFindings(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  // Preserve line numbers while stripping comment blocks; this is not a language parser.
  const lang = languageOf(file);
  const blocks = lang === 'HTML' ? /<!--[\s\S]*?(?:-->|$)/g : lang === 'Python' || lang === 'Ada' ? /$^/g : /\/\*[\s\S]*?(?:\*\/|$)/g;
  const lines = source.replace(blocks, comment => comment.replace(/[^\n]/g, ' ')).split('\n');
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:\/\/|#|--|\*)/.test(line)) continue;
    for (const [family, rule] of rules) {
      if (rule.test(line)) findings.push({ file, line: index + 1, family });
      if (findings.length >= 50) return findings;
    }
  }
  return findings;
}

export async function scanPolicy(root: string, files: string[], signal?: AbortSignal) {
  const findings: Finding[] = [];
  let scanned = 0;
  let skipped = 0;
  let advisoriesLimited = false;
  for (const file of files) {
    signal?.throwIfAborted();
    const source = await readCandidate(root, file).catch(() => undefined);
    if (source === undefined) { skipped++; continue; }
    scanned++;
    const hits = cryptoFindings(file, source);
    if (hits.length === 50 || hits.length > 100 - findings.length) advisoriesLimited = true;
    findings.push(...hits.slice(0, 100 - findings.length));
  }
  return { findings, scanned, skipped, advisoriesLimited };
}

export function plan(files: string[], profile: Profile, scope = '.', projectFiles?: string[], adapters: readonly Adapter[] = []): Job[] {
  const jobs: Job[] = [];
  const manifests = projectFiles ?? files;
  const add = (language: Language, label: string, bin: string, args: string[], scratch?: boolean, wholeProject = profile === 'runtime') => {
    jobs.push({ language, label, bin, args, scratch, ...(wholeProject ? { scope: 'project' } : {}) });
  };
  const forLang = (language: Language) => files.filter(f => languageOf(f) === language);
  const paths = (items: string[]) => items.map(file => `./${file}`);
  const python = forLang('Python');
  const html = forLang('HTML');
  const cargo = manifests.filter(f => basename(f) === 'Cargo.toml');
  const java = forLang('Java');
  const cpp = forLang('C++');
  const cs = manifests.filter(f => /\.(?:slnx?|csproj)$/.test(f));
  const tsconfigs = manifests.filter(f => basename(f) === 'tsconfig.json');
  const ada = forLang('Ada');
  const runtime = profile === 'runtime';
  if (runtime) {
    for (const manifest of cargo) add('Rust', 'Test all targets (offline)', 'cargo', ['test', '--offline', '--all-targets', '--message-format=short', '--manifest-path', `./${manifest}`]);
    if (files.includes('pom.xml')) add('Java', 'Maven tests (offline)', 'mvn', ['-o', 'test']);
    for (const testFile of files.filter(f => basename(f) === 'CTestTestfile.cmake')) add('C++', 'CTest (existing build)', 'ctest', ['--test-dir', `./${dirname(testFile)}`, '--output-on-failure', '--no-tests=error']);
    for (const project of cs) add('C#', 'Project tests (no restore)', 'dotnet', ['test', `./${project}`, '--no-restore']);
    if (python.length || files.includes('pyproject.toml')) add('Python', 'pytest', 'python', ['-m', 'pytest', '-q', scope === '.' ? '.' : `./${scope}`]);
    if (files.includes('alire.toml')) add('Ada', 'Alire project tests', 'alr', ['test']);
    return jobs;
  }
  if (python.length) {
    add('Python', 'Ruff correctness', 'ruff', ['check', '--output-format=concise', ...(profile === 'auto' ? ['--isolated', '--no-cache'] : []), '--no-fix', '--select', 'E4,E7,E9,F,B,SIM', '--', ...paths(python)]);
    if (profile === 'static') add('Python', 'mypy strict', 'mypy', ['--strict', '--show-column-numbers', '--', ...paths(python)]);
  }
  if (html.length) for (const file of html) add('HTML', `Tidy + accessibility: ${file}`, 'tidy', ['-errors', '-access', '3', '--write-back', 'no', `./${file}`]);
  if (profile === 'auto') return jobs;
  for (const manifest of cargo) add('Rust', 'Clippy (offline, warnings denied)', 'cargo', ['clippy', '--offline', '--all-targets', '--message-format=short', '--manifest-path', `./${manifest}`, '--', '-D', 'warnings'], false, true);
  for (const config of tsconfigs) {
    add('TypeScript', `Type check: ${config}`, 'tsc', ['--project', `./${config}`, '--noEmit', '--pretty', 'false'], false, true);
  }
  if (java.length) add('Java', 'javac (all warnings, no processors)', 'javac', ['-proc:none', '-Xlint:all', '-Werror', '-d', '@scratch', ...paths(java)], true);
  for (const file of cpp) add('C++', `clang-tidy: ${file}`, 'clang-tidy', [`./${file}`, '--checks=-*,clang-analyzer-*,bugprone-*,cert-*', '--warnings-as-errors=*', '--', '-x', 'c++', '-std=c++20', '-Wall', '-Wextra', '-Wpedantic', '-Werror']);
  for (const project of cs) add('C#', 'Build (nullable + analyzers)', 'dotnet', ['build', `./${project}`, '--no-restore', '-warnaserror', '-p:Nullable=enable', '-p:EnableNETAnalyzers=true', '-p:AnalysisLevel=latest-all'], false, true);
  const gpr = manifests.filter(f => extname(f) === '.gpr');
  for (const project of gpr) add('Ada', `SPARK contract proof: ${project}`, 'gnatprove', ['-P', `./${project}`, '--mode=prove', '--checks-as-errors=on', '-j1'], false, true);
  for (const file of ada) add('Ada', `GNAT checks: ${file}`, 'gnatmake', ['-c', '-D', '@scratch', '-gnatc', '-gnatwa', '-gnatwe', '-gnata', `./${file}`], true);
  for (const file of forLang('C')) add('C', `clang-tidy: ${file}`, 'clang-tidy', [`./${file}`, '--checks=-*,clang-analyzer-*,bugprone-*,cert-*', '--warnings-as-errors=*', '--', '-x', 'c', '-std=c17']);
  const js = forLang('JavaScript');
  const css = forLang('CSS');
  const shell = forLang('Shell');
  if (js.length) add('JavaScript', 'ESLint', 'eslint', ['--max-warnings', '0', '--', ...paths(js)]);
  if (css.length) add('CSS', 'Stylelint', 'stylelint', ['--max-warnings', '0', '--', ...paths(css)]);
  if (shell.length) add('Shell', 'ShellCheck', 'shellcheck', ['--format=gcc', '--severity=style', '--', ...paths(shell)]);
  for (const file of manifests.filter(f => basename(f) === 'go.mod')) add('Go', `Go vet: ${file}`, 'go', ['-C', `./${dirname(file)}`, 'vet', '-mod=readonly', './...'], false, true);
  for (const file of forLang('Ruby')) add('Ruby', `RuboCop: ${file}`, 'rubocop', ['--cache', 'false', '--', `./${file}`]);
  for (const file of forLang('PHP')) add('PHP', `PHP syntax: ${file}`, 'php', ['-n', '-l', `./${file}`]);
  for (const file of forLang('Lua')) add('Lua', `Luacheck: ${file}`, 'luacheck', ['--no-cache', '--', `./${file}`]);
  for (const file of forLang('Kotlin')) add('Kotlin', `ktlint: ${file}`, 'ktlint', [`./${file}`]);
  for (const file of forLang('Dart')) add('Dart', `Dart analyzer: ${file}`, 'dart', ['analyze', '--fatal-infos', `./${file}`]);
  for (const file of forLang('Swift')) add('Swift', `SwiftLint: ${file}`, 'swiftlint', ['lint', '--strict', `./${file}`]);
  for (const file of forLang('Dockerfile')) add('Dockerfile', `Hadolint: ${file}`, 'hadolint', [`./${file}`]);
  for (const file of forLang('SQL')) add('SQL', `SQLFluff: ${file}`, 'sqlfluff', ['lint', `./${file}`]);
  if (forLang('Protocol Buffers').length) add('Protocol Buffers', 'Buf lint', 'buf', ['lint', ...forLang('Protocol Buffers').flatMap(file => ['--path', `./${file}`])], false, true);
  if (forLang('GraphQL').length) add('GraphQL', 'GraphQL ESLint', 'eslint', ['--max-warnings', '0', '--', ...paths(forLang('GraphQL'))]);
  for (const file of forLang('OpenAPI')) add('OpenAPI', `Redocly: ${file}`, 'redocly', ['lint', `./${file}`]);
  for (const file of forLang('AsyncAPI')) add('AsyncAPI', `AsyncAPI validate: ${file}`, 'asyncapi', ['validate', `./${file}`]);
  for (const adapter of adapters) for (const file of files.filter(f => matches(adapter, f))) {
    jobs.push({ language: adapter.language, label: `${adapter.bin}: ${file}`, bin: adapter.bin,
      args: adapter.args.map(arg => arg === '{file}' ? `./${file}` : arg), docs: adapter.docs });
  }
  return jobs;
}

export const cleanLine = (value: string) => value
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '')
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
  .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');

export async function runChecks(jobs: Job[], exec: Exec, parallelism = 3): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  let next = 0;
  const width = Math.min(jobs.length, Number.isFinite(parallelism) ? Math.max(1, Math.floor(parallelism)) : 1);
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < jobs.length) {
      const index = next++;
      const job = jobs[index]!;
      try {
        const result = await exec(job);
        const lines = [result.stderr, result.stdout].filter(Boolean).join('\n').trimEnd().split(/\r?\n/);
        const output = lines.slice(0, 120).map(cleanLine).join('\n').trim();
        const unavailable = result.code === 1 && !result.stdout && ['ENOENT', 'EACCES', 'EPERM'].some(code => result.stderr.trim() === `spawn ${job.bin} ${code}`);
        outcomes[index] = { job, state: result.killed || unavailable ? 'unavailable' : result.code === 0 ? 'passed' : 'failed', output: result.killed ? `Cancelled, timed out, or exceeded output limit. ${output}` : unavailable ? `${job.bin} could not be started. ${output}` : output, outputTruncated: lines.length > 120 };
      } catch (error) {
        const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
        outcomes[index] = { job, state: 'unavailable', output: missing ? `${job.bin} was not found on PATH.` : cleanLine(error instanceof Error ? error.message : String(error)) };
      }
    }
  }));
  return outcomes;
}
