# Library reference

Every public export of the `strict-lint` package, by entry point. The exports are listed in [`src/index.ts`](../../src/index.ts) and the subpath modules it re-exports; each entry names its parameters, result, and errors, and links to the concept behind it in [Learn](../learn/trust-model.md).

## Entry points

| Import | Module | Contents |
| --- | --- | --- |
| `strict-lint` | `dist/index.js` | Everything below: the scan API plus every building block. |
| `strict-lint/core` | `dist/core-api.js` | [`scan`](#scan), [`compactReport`](#compactreport), [`ScanOptions`](#scanoptions), [`ScanReport`](#scanreport). |
| `strict-lint/engine` | `dist/engine.js` | Discovery, planning, policy, execution: [`collectFiles`](#collectfiles), [`collectSelectedFiles`](#collectselectedfiles), [`collectProjectFiles`](#collectprojectfiles), [`plan`](#plan), [`runChecks`](#runchecks), [`scanPolicy`](#scanpolicy), [`cryptoFindings`](#cryptofindings), [`diagnosticsFor`](#diagnosticsfor), [`languageOf`](#languageof), [`readCandidate`](#readcandidate), [`cleanLine`](#cleanline), [`maxJobs`](#maxjobs). |
| `strict-lint/adapters` | `dist/adapters.js` | [`parseAdapters`](#parseadapters), [`loadAdapters`](#loadadapters), [`Adapter`](#adapter), [`AdapterConfig`](#adapterconfig). |
| `strict-lint/changed` | `dist/changed.js` | [`collectChangedFiles`](#collectchangedfiles). |
| `strict-lint/coverage` | `dist/coverage.js` | [`filesWithoutProject`](#fileswithoutproject), [`nativeCoverage`](#nativecoverage), [`Gap`](#gap). |
| `strict-lint/diagnostics` | `dist/diagnostics.js` | [`diagnosticsFor`](#diagnosticsfor), [`Diagnostic`](#diagnostic). |
| `strict-lint/native` | `dist/native.js` | [`corePath`](#corepath), [`nativeExec`](#nativeexec). |
| `strict-lint/tools` | `dist/tools.js` | [`inspectTools`](#inspecttools), [`installDocs`](#installdocs), [`projectLocalBinDirs`](#projectlocalbindirs), [`ToolInfo`](#toolinfo). |
| `strict-lint/mcp` | `dist/mcp.js` | [`serveMcp`](#servemcp). |

## The scan API

### scan

```ts
function scan(options?: ScanOptions): Promise<ScanReport>
```

Run one scan and return the full report. `profile` defaults to `'policy'`. The caller establishes trust before selecting a native profile — see the [trust model](../learn/trust-model.md#native-checks-execute-project-code).

Validation happens before any file is read, and each failure is thrown as an `Error`:

| Message | Condition |
| --- | --- |
| `Unknown profile.` | `profile` is not `policy`, `static`, or `runtime`. |
| `--runtime must be run from the project root …` | `runtime` with a `path` or `failOnAdvisory`. |
| `--base requires --changed and a non-empty Git ref.` | `base` without `changed`, or an empty ref. |
| `--changed does not accept --runtime or a path …` | `changed` with `runtime` or a `path`. |
| `--adapters requires --static or --doctor …` | `adapters` with any other profile. |
| `--doctor needs a native profile.` | `doctor` with the policy profile. |
| `timeoutMs must be a safe integer from 1 to 120000.` | `timeoutMs` outside 1–120000, or not a safe integer. |
| `parallelism must be a safe integer from 1 to 32.` | `parallelism` outside 1–32, or not a safe integer. |
| `Run inside a project, or specify a project path below your home directory …` | root is a filesystem root, or your home directory with scope `.`. |
| `Run native checks from a trusted project directory, not your home directory.` | a native profile rooted at your home directory. |
| `--changed requires Git …` | `changed` outside a Git working tree, or Git missing. |

The returned `exitCode` follows [exit codes](../learn/exit-codes.md), and `coverage` follows [coverage semantics](../learn/coverage-semantics.md).

### ScanOptions

```ts
type ScanOptions = {
  cwd?: string;              // project root; defaults to process.cwd()
  path?: string;             // scope inside the root; defaults to '.'
  profile?: 'policy' | 'static' | 'runtime';
  changed?: boolean;         // Git-based selection (see collectChangedFiles)
  base?: string;             // merge-base ref, requires changed
  failOnAdvisory?: boolean;  // exit 1 on PQ findings
  adapters?: string | readonly Adapter[];  // trusted path or validated list
  doctor?: boolean;          // inspect tools instead of running checks
  timeoutMs?: number;        // per-check timeout, 1..120000; default 60000 static, 120000 runtime
  parallelism?: number;      // concurrent checks, 1..32; default 3 static, 1 runtime
  signal?: AbortSignal;      // cancellation between checks
}
```

Concept: [trust model](../learn/trust-model.md#who-establishes-trust-in-each-mode).

### ScanReport

```ts
type ScanReport = Awaited<ReturnType<typeof scan>>
```

The `--json` shape: `schemaVersion`, `checkedAt`, `profile`, `scope`, `selection`, `summary`, `incomplete`, `exitCode`, `notes`, `coverage`, `tools`, `checks`, `findings`. Field by field: [report fields](cli.md#report-fields).

### compactReport

```ts
function compactReport(report: ScanReport): object
```

A bounded view for agents: at most 16 non-passing checks with 4 diagnostics each, 16 findings, 24 tools, strings truncated to 240 characters, and `omitted*` counters for everything dropped. It never changes `summary`, `coverage`, `incomplete`, or `exitCode`. Field list: [compact report](cli.md#compact-report).

### sarifReport

```ts
function sarifReport(report: ScanReport): object
```

Convert a scan report into a SARIF 2.1.0 log: structured diagnostics become located results with deterministic `strict-lint/...` rule ids and severity-mapped levels, PQ findings become `strict-lint/pq-<family>` warnings, and every used rule appears in `tool.driver.rules`. Output is deterministic and bounded; raw tool output is never included. The CLI prints it with `--format sarif`.

## Adapters

### parseAdapters

```ts
function parseAdapters(config: unknown): Adapter[]
```

Validate and normalize an in-memory or parsed version 1 adapter configuration. Throws `Adapter config needs version: 1 and at most 50 adapters.` for a wrong shape, and `Invalid adapter at index <n>; …` for a field that fails its pattern. Rules: [adapter schema](#adapter-schema).

### loadAdapters

```ts
function loadAdapters(path: string): Promise<Adapter[]>
```

Read a version 1 adapter file from disk — a regular file of at most 64 KiB, strict UTF-8 — and run it through [`parseAdapters`](#parseadapters). Throws on a non-regular file, an oversized file, invalid UTF-8, or invalid JSON. The file is opened read-only and never auto-discovered: the caller passes its path explicitly. Concept: [trust model](../learn/trust-model.md#who-establishes-trust-in-each-mode).

### Adapter

```ts
type Adapter = {
  language: string;      // display name, /^[\w+#. -]{1,60}$/
  extensions: string[];  // e.g. ['.ex', '.exs'], matched case-insensitively
  filenames: string[];   // exact basenames, e.g. 'payments-contract.yaml'
  bin: string;           // command resolved on PATH
  args: string[];        // argv, exactly one standalone '{file}' token
  docs: string;          // required HTTPS install/configuration reference
}
```

### AdapterConfig

```ts
type AdapterConfig = { version: 1; adapters: Adapter[] }
```

### Adapter schema

Version 1, passed as `--adapters <file>` to the CLI, `adapters` to [`scan`](#scan), or an in-memory object to [`parseAdapters`](#parseadapters). Config is **never auto-loaded**.

Validation rules:

| Field | Rule |
| --- | --- |
| `version` | Must be `1`. |
| `adapters` | Array of at most 50 entries. |
| `language` | `/^[\w+#. -]{1,60}$/`. |
| `bin` | `/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/`, resolved on `PATH`. |
| `docs` | `^https://\S+$`, at most 500 characters. |
| `extensions` | At most 50 strings matching `/^\.[a-z0-9][a-z0-9_+-]{0,24}$/`. |
| `filenames` | At most 50 strings matching `/^[a-zA-Z0-9_.-]{1,100}$/`. |
| matchers | At least one of `extensions` or `filenames`. |
| `args` | At most 60 strings of at most 500 characters each, no control characters, and exactly one standalone `{file}` token. |
| file form | A regular file of at most 64 KiB, strict UTF-8. |

`bin` is a command name resolved on `PATH`; `args` is an argv array with one standalone `{file}` token (the path is prefixed with `./`). `docs` is a required HTTPS install/configuration reference, surfaced when the tool is missing. Use check-only commands and review the file before authorizing it. Strict Lint does not verify custom analyzer behavior.

```json
{
  "version": 1,
  "adapters": [
    {
      "language": "Elixir",
      "extensions": [".ex", ".exs"],
      "bin": "mix",
      "args": ["format", "--check-formatted", "{file}"],
      "docs": "https://hexdocs.pm/mix/Mix.Tasks.Format.html"
    },
    {
      "language": "OpenAPI",
      "filenames": ["payments-contract.yaml"],
      "bin": "redocly",
      "args": ["lint", "{file}"],
      "docs": "https://redocly.com/docs/cli/installation"
    }
  ]
}
```

The Elixir example checks formatting only; add the appropriate compiler or correctness analyzer for a full project gate. An adapter is invoked once per matching file. For project-level custom behavior, use an installed wrapper that accepts the selected file and resolves the enclosing project itself. Custom adapters are supported by the CLI, Node API, and explicitly configured MCP servers, not by Pi automatic checks.

## Discovery and planning

### collectFiles

```ts
function collectFiles(
  rootPath: string, input?: string, maxFiles?: number, adapters?: readonly Adapter[]
): Promise<{ files: string[]; limited: boolean; unsupported: { count: number; examples: string[] } }>
```

Recursively discover supported files under `input` (default `.`), skipping dot-prefixed entries, the excluded build/vendor directories, and symlinks. `limited` is true when a file, depth, or entry limit was hit; `unsupported` counts files with no recognized type or adapter. Selection rules: [coverage semantics](../learn/coverage-semantics.md#file-selection).

### collectSelectedFiles

```ts
function collectSelectedFiles(
  root: string, candidates: string[], maxFiles?: number, adapters?: readonly Adapter[]
): Promise<{ files: string[]; limited: boolean; unsupported: { count: number; examples: string[] } }>
```

Turn Git-provided relative paths into the selected file list: deduplicated, sorted, inside the root, not ignored by the exclusion rules, and present as real files in the working tree. Deleted paths are dropped silently. Concept: [coverage semantics](../learn/coverage-semantics.md#changed-mode).

### collectProjectFiles

```ts
function collectProjectFiles(root: string, selected: string[]):
  Promise<{ files: string[]; limited: boolean }>
```

Locate enclosing project manifests (`Cargo.toml`, `go.mod`, `tsconfig.json`, `*.sln`/`*.csproj`, `*.gpr`) for the languages present in `selected`, so scoped and changed scans can run project-level checks. Concept: [coverage semantics](../learn/coverage-semantics.md#limits).

### collectChangedFiles

```ts
function collectChangedFiles(root: string, base?: string, adapters?: readonly Adapter[]):
  Promise<{ files: string[]; limited: boolean; unsupported: { count: number; examples: string[] } }>
```

Select files with Git: staged, unstaged, and unignored untracked names, read from the working tree; with `base`, also committed changes since the merge base with `HEAD`. Throws `--changed requires Git on PATH.` or `--changed requires a Git working tree.` when Git is unusable, and a context-prefixed error when a ref cannot be resolved. Concept: [coverage semantics](../learn/coverage-semantics.md#changed-mode).

### languageOf

```ts
function languageOf(file: string): string | undefined
```

Map a file name to its language by extension, with special cases for `Dockerfile`, `openapi.*`/`swagger.*`, and `asyncapi.*`. Detection is by name or extension, not content. Returns `undefined` for unrecognized files. Concept: [coverage semantics](../learn/coverage-semantics.md#file-selection).

### plan

```ts
function plan(
  files: string[], profile: Profile, scope?: string,
  projectFiles?: string[], adapters?: readonly Adapter[]
): Job[]
```

Turn selected files into executable jobs for `profile`: file-level analyzers for the `auto` and `static` profiles, project-level checks where a manifest exists, test runners for `runtime`, and one job per matching adapter. Concept: [coverage semantics](../learn/coverage-semantics.md#built-in-static-analyzers).

### maxJobs

```ts
const maxJobs = 60
```

The job cap for one run. A longer plan is truncated and reported as the `job_limit` gap — see [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes).

### Language

```ts
type Language = string
```

A language display name (`Rust`, `TypeScript`, `C#`, …), or an adapter's `language` for custom checks.

## Execution

### runChecks

```ts
function runChecks(jobs: Job[], exec: Exec, parallelism?: number): Promise<Outcome[]>
```

Run every job through `exec` with bounded concurrency (default 3; the scan passes 1 for `runtime`) and return one `Outcome` per job in plan order. A job that cannot start becomes `unavailable`; a job that exceeds its deadline or output cap is marked killed with a truncated `output`. Output is sanitized and capped at 120 lines. Concept: [native worker behavior](../learn/native-worker.md).

### Exec

```ts
type Exec = (job: Job) => Promise<{ code: number; stdout: string; stderr: string; killed: boolean }>
```

The seam for custom executors. Supply your own to [`runChecks`](#runchecks) instead of [`nativeExec`](#nativeexec) — for example, to run checks in a sandbox you control. Concept: [trust model](../learn/trust-model.md#who-establishes-trust-in-each-mode).

### Job

```ts
type Job = {
  language: string; label: string; bin: string; args: string[];
  scratch?: boolean; scope?: 'project'; docs?: string;
}
```

One planned check: the executable with its argv, a human label, whether it needs a scratch directory, whether it inspects the whole project, and an optional install reference.

### Outcome

```ts
type Outcome = {
  job: Job;
  state: 'passed' | 'failed' | 'unavailable';
  output: string;
  outputTruncated?: boolean;
}
```

The result of one check. `output` is analyzer data — untrusted — see the [trust model](../learn/trust-model.md#findings-stay-local).

### nativeExec

```ts
function nativeExec(cwd: string, timeout: number, signal?: AbortSignal): Exec
```

The default `Exec`: run each job through the Rust core with `timeout` in milliseconds, parse the core's JSON report, and translate `ENOENT` into `` `${bin} was not found on PATH.` ``. Throws `Rust core is not installed for this platform. Build it or set STRICT_LINT_CORE.` when the core is missing, and `Rust core did not return a report.` when it produces nothing usable. Concept: [native worker behavior](../learn/native-worker.md#the-rust-core).

### corePath

```ts
function corePath(): string
```

Absolute path to the Rust core: `STRICT_LINT_CORE` when set (a relative value throws), otherwise `strict-lint-core-<platform>-<arch>` next to the module. Concept: [native worker behavior](../learn/native-worker.md#the-rust-core).

### Profile

```ts
type Profile = 'auto' | 'static' | 'runtime'
```

`auto` runs only file-level Ruff and Tidy (Pi after-edit checks); `static` runs the full matrix; `runtime` runs test runners. The CLI's `policy` profile never reaches [`plan`](#plan) — it reads files through [`scanPolicy`](#scanpolicy). Concept: [coverage semantics](../learn/coverage-semantics.md#built-in-static-analyzers).

## Policy and diagnostics

### scanPolicy

```ts
function scanPolicy(root: string, files: string[], signal?: AbortSignal):
  Promise<{ findings: Finding[]; scanned: number; skipped: number; advisoriesLimited: boolean }>
```

Read each selected file (at most 512 KiB, binary and oversized files skipped) and collect PQ migration advisories. `skipped` and `advisoriesLimited` become the `policy_files_skipped` and `policy_advisory_limit` gaps — see [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes).

### cryptoFindings

```ts
function cryptoFindings(file: string, source: string): Finding[]
```

Find legacy public-key usage by pattern, with comments blanked out to preserve line numbers and capped at 50 findings per file. This is not a language parser. PQ findings are heuristic migration review leads, not cryptographic weaknesses or a compliance verdict — see the [trust model](../learn/trust-model.md#findings-stay-local).

### Finding

```ts
type Finding = { file: string; line: number; family: 'RSA' | 'ECC' | 'DH' | 'DSA' }
```

One PQ advisory. `line` is 1-based.

### diagnosticsFor

```ts
function diagnosticsFor({ job, output }: Outcome, root: string): Diagnostic[]
```

Parse an outcome's output into located diagnostics for the analyzers whose formats are known (`javac`, `clang-tidy`, `mypy`, `cargo`, `tsc`, `eslint`, `ruff`, `tidy`, `go`, `dotnet`, `gnat*`, `shellcheck`), deduplicated, with paths made project-relative. Unparseable output yields an empty list — which is not a pass. Concept: [report fields](cli.md#report-fields).

### Diagnostic

```ts
type Diagnostic = {
  file: string; line: number; column: number | null;
  severity: 'error' | 'warning' | 'note' | null;
  rule: string | null; message: string;
}
```

One parsed location inside a check's output.

## Coverage

### nativeCoverage

```ts
function nativeCoverage(
  files: string[], profile: 'static' | 'runtime', jobs: Job[], outcomes: Outcome[]
): { language: string; status: string;
     planned: number; passed: number; failed: number; unavailable: number; notRun: number }[]
```

One row per language: what was planned, what ran, and whether the language is covered. The declared `status` type is `string`; its values are `completed`, `incomplete`, `not_configured`, or `not_applicable`. `not_configured` means an analyzer exists but nothing selected it; `not_applicable` means the runtime profile has no test adapter for that language. Concept: [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes).

### filesWithoutProject

```ts
function filesWithoutProject(files: string[], manifests: string[], jobs: Job[]): string[]
```

List selected source files whose language has a project-level check but no enclosing manifest directory — the conservative check behind the `files_without_project` gap. A directory containing a manifest does not prove every file was included by that analyzer. Concept: [coverage semantics](../learn/coverage-semantics.md#limits).

### Gap

```ts
type Gap =
  | 'file_limit' | 'no_files' | 'policy_files_skipped' | 'policy_advisory_limit'
  | 'no_native_checks' | 'missing_adapter_inputs' | 'project_file_limit'
  | 'job_limit' | 'tool_unavailable' | 'unsupported_files' | 'files_without_project'
```

Any value here sets `incomplete` and the exit code to 2. Meanings: [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes); consequence: [exit codes](../learn/exit-codes.md).

## Tools and server

### inspectTools

```ts
function inspectTools(jobs: Job[], cwd: string, core: string): Promise<ToolInfo[]>
```

Check for the executable each job needs, plus the Rust core itself, without running anything. This is what `--doctor` prints. Project-local directories (`node_modules/.bin`, `.venv/bin`, `venv/bin`, `vendor/bin`) are checked before `PATH`, and a present tool carries its resolved absolute `path`. Presence only — not versions, config, or whether the tool works — see the [`--doctor` flag](cli.md#--doctor). The declared `docs` type is `string`; for a hand-written job whose `bin` has neither a `docs` field nor a built-in reference, the value is `null` at runtime.

### projectLocalBinDirs

```ts
function projectLocalBinDirs(root: string): Promise<string[]>
```

Absolute paths of the known project-local executable directories under `root` that exist, in precedence order: `node_modules/.bin`, `.venv/bin`, `venv/bin`, `vendor/bin`. `nativeExec()` prepends these to the child `PATH` so local analyzers are found without editing the environment.

### ToolInfo

```ts
type ToolInfo = { bin: string; docs: string | null; present: boolean; path?: string }
```

One `--doctor` row: the executable, its install reference, whether it was found, and — when present — the absolute path of the copy that won (project-local first, then `PATH`).

### installDocs

```ts
function installDocs(job: Job): string
```

The install/configuration reference for a job: the adapter's `docs`, then the built-in reference for the executable. Surfaced as `installDocs` on unavailable checks and in `--doctor` output. The declared type is `string`; a job whose `bin` has neither a `docs` field nor a built-in reference yields `null` at runtime.

### serveMcp

```ts
function serveMcp(cwd: string, allowNative: boolean, adapters?: string): Promise<void>
```

Serve MCP over local stdio, pinned to the project directory `cwd`. Throws when `cwd` is your home directory, a filesystem root, or not a directory. `allowNative` adds `static`, `changed`, `base`, and `doctor` to the `lint_project` tool; `adapters` is a trusted adapter file path for `static` calls. Setup and trust rules: [Configure MCP](../guides/configure-mcp.md).

## Helpers

### cleanLine

```ts
function cleanLine(value: string): string
```

Strip ANSI escapes, control characters, and bidirectional overrides from analyzer output before it reaches a terminal or a report. Every printed line goes through it. Concept: [trust model](../learn/trust-model.md#findings-stay-local).

### readCandidate

```ts
function readCandidate(rootPath: string, file: string): Promise<string | undefined>
```

Read one candidate as UTF-8 if it is a regular file inside the root, at most 512 KiB, and contains no NUL bytes; `undefined` otherwise. Used by [`scanPolicy`](#scanpolicy).
