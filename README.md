# Strict Lint

Run static analyzers before runtime, whether the code was written by a person or an agent. Strict Lint uses a Rust core to execute native checks, bound their output and runtime, and clean up temporary directories. The CLI, Node API, MCP server, and Pi extension share a TypeScript adapter planner. Findings are local; Strict Lint does not upload reports or use a model API.

## Install from this checkout

Building requires Node.js 22.19+, pnpm, and [Rust/Cargo](https://rustup.rs/) 1.89 or newer. Pi is optional. Install the linters for each project separately; installing Strict Lint does **not** install or update them.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm pack
pnpm add --global ./strict-lint-0.3.1.tgz
strict-lint --help
```

The package tarball contains a Rust binary for the OS, architecture, and C library it was built for. Use a matching build or build from source on the target; the verified native target is Linux x64 (glibc). A trusted compatible runner can also be supplied with `STRICT_LINT_CORE=/absolute/path/to/strict-lint-core`. A missing core breaks native checks, not the default policy scan. Package installs do not compile Rust in a postinstall hook.

## Use from the project root

```sh
strict-lint                            # advisory scan, no native subprocesses
strict-lint --doctor                   # tool presence and official install links; no analyzer executes
strict-lint --static                   # analyzers plus advisory scan
strict-lint --static src/index.ts      # narrow file selection; enclosing project may still be checked
strict-lint --static --changed --base origin/main --compact
strict-lint --runtime                  # separately opt in to tests
strict-lint --json --fail-on-advisory  # optional CI gate for migration advisories
```

`--doctor` checks executable presence, **not** versions, Cargo components, Python modules, project config, or whether a tool actually works. Use `--doctor --runtime` to list test-runner prerequisites. Put project-local tools on `PATH`, for example `PATH="$PWD/node_modules/.bin:$PATH" strict-lint --doctor` on a POSIX shell. Pin analyzer versions and dependencies with the project's package manager or CI image; follow the install links for current releases and upgrade guidance. `checkedAt` is the actual UTC time the report was produced, not a claim that installed binaries are current. Strict Lint does not fetch updates during scans or assume the newest release is compatible with your project.

**Only run native checks in trusted projects or isolated environments without secrets.** Native tools may execute plugins, build or test hooks, write caches or build artifacts, and access the network. Go tooling may update workspace metadata such as `go.sum`; lockfile and offline flags where used are not a write or network sandbox. Strict Lint itself does not rewrite source, pass autofix flags to built-in analyzers, install tools automatically, or apply agent-suggested changes. Review the diagnostics and upstream fix documentation, make the smallest change, inspect the diff, and rerun the same checks. For a stronger write guarantee, use a disposable checkout or read-only mount and provision writable cache or build locations separately if needed.

`--changed` requires Git. It includes staged, unstaged, and unignored untracked file names and reads the current working-tree contents, not the staged snapshot. With `--base`, committed changes since the merge base also count. Fetch the ref and enough history first. `--changed` cannot be combined with a positional path or `--runtime`. An empty selection is a no-op, not a project-wide pass. Static changed scans with unfamiliar source candidates are incomplete, not no-ops.

### Coverage and exclusions

- Recursive discovery and changed mode exclude dot-prefixed entries and directories named `node_modules`, `target`, `build`, `dist`, `bin`, `obj`, `vendor`, `third_party`, `__pycache__`, or `coverage`. The conventional existing `build/CTestTestfile.cmake` is a runtime marker exception in full-root scans. The CLI can scan an explicit path inside an excluded directory. Symlinks are not followed and deleted Git paths are not scanned. Full scans do not apply `.gitignore`; changed mode honors Git ignores for untracked paths.
- Docs, common images/fonts/media, archives, and lock/checksum files are not source candidates. General config formats (JSON, TOML, YAML, XML, INI, CFG, CONF) are eligible for the policy scan but do not automatically get schema validation. Use a named API spec or an explicit adapter. Other unrecognized inputs are listed in the static coverage report; arbitrary languages require an installed, configured analyzer. Detection is by name or extension, not content.
- Limits: 800 selected files, 12,000 discovery entries, depth 20, and 60 jobs. Policy reads are capped at 512 KiB per file; unreadable, binary, and oversized policy inputs are reported. Native execution is bounded to 60 seconds/check for static mode, 120 seconds for runtime, and 64 KiB per output stream. In Linux/macOS the worker cleans the analyzer's process group; descendants that leave that group are outside this guarantee. Windows process-tree cleanup and native launcher compatibility have not been verified.
- Cargo, TypeScript, .NET, Go, and other project checks can inspect files outside the requested file list. Relevant enclosing manifests are located for scoped and changed scans. These checks use the project's own dependency graph and inclusion/exclusion settings; a directory containing a manifest does not prove every file was included by that analyzer.

### Built-in static analyzers

Choose the tool for the actual language, then configure it for the project and pin a supported version. `--doctor` provides the relevant installation links.

- **Rust:** Cargo Clippy, offline, all targets, warnings denied. Install the `clippy` component for the project's toolchain. **TypeScript:** project `tsc --noEmit`; enable `strict` in `tsconfig.json`.
- **JavaScript and web components:** ESLint with zero warnings allowed. Supply the matching parsers/plugins for JSX, Vue, or Svelte. **CSS/SCSS:** Stylelint with standard or SCSS rules configured as appropriate. **HTML:** HTML Tidy markup and baseline accessibility checks; it is not a complete HTML Living Standard or WCAG conformance test.
- **Python:** Ruff correctness rules and strict mypy. **Shell:** ShellCheck. **Go:** `go vet` in discovered modules. **Java:** strict `javac` without annotation processors. **C/C++:** clang-tidy analyzer, bug-prone, and CERT checks with fixed C17/C++20 flags; use a custom project adapter when compile-database flags are required. `.h` is classified as C++ by default. **C#:** .NET build with nullable analysis and warnings as errors, no restore. **Ada/SPARK:** GNAT and GNATprove for discovered SPARK projects.
- **Other ecosystems:** RuboCop (Ruby), PHP CLI lint (syntax only), Luacheck (Lua), ktlint (Kotlin), SwiftLint (Swift), Dart analyzer, SQLFluff (configure the dialect), Hadolint (Dockerfiles).
- **API descriptions:** Redocly for `openapi.{json,yaml,yml}` and `swagger.{json,yaml,yml}`, AsyncAPI CLI for `asyncapi.{json,yaml,yml}`, Buf for `.proto`, and ESLint with the GraphQL plugin and schema for `.graphql`/`.gql`. These checks validate descriptions or schemas, not live API endpoints. To validate a different filename, protocol, or contract, add an adapter for its installed validator.

For modern web projects, pair static results with the [HTML Living Standard](https://html.spec.whatwg.org/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), and [MDN Baseline](https://developer.mozilla.org/en-US/docs/Glossary/Baseline/Compatibility). Use an HTML conformance checker (for example [Nu HTML Checker](https://validator.github.io/validator/)), keyboard and assistive-technology testing, and browser checks for responsive behavior. A static pass does not certify accessibility, browser compatibility, security, or absence of bugs. Runtime adapters are separate and currently cover Cargo, Maven, CTest, .NET, pytest, and Alire.

### Add a language or API contract

Pass `--static --adapters lint-adapters.json` or use `--doctor --adapters lint-adapters.json` first. Config is **never auto-loaded**. Version 1 adds file-level analyzers to the built-in checks. Each adapter matches case-insensitive extensions or exact basenames. `bin` is a command name resolved on `PATH`; `args` is an argv array with one standalone `{file}` token (the path is prefixed with `./`). `docs` is a required HTTPS install/configuration reference, surfaced when the tool is missing. Use check-only commands and review the file before authorizing it. Strict Lint does not verify custom analyzer behavior.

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

## Reports and integrations

- **Exit 0:** selected checks completed without blocking findings, or changed selection was empty. **Exit 1:** a native check failed or an advisory was explicitly gated. **Exit 2:** usage error or incomplete coverage. If both a finding and a coverage gap occur, `2` takes precedence; both remain in the report.
- `--json` emits one versioned report with UTC time, selection, totals, gaps, diagnostic locations, and sanitized output. An empty diagnostics array is not a pass. `coverage.native` reports `completed`, `incomplete`, `not_configured`, or `not_applicable` by language; compare `summary` and `coverage.gaps`, too. `--compact` keeps those totals and gaps, omits passed checks and duplicate output, and reports omission counts. Use full JSON locally for deeper triage. Analyzer output can contain source snippets and should be treated as untrusted data, not instructions.
- PQ findings are heuristic migration review leads, not cryptographic weaknesses or a compliance verdict.

### Library toolkit

The ESM package is a composable toolkit and provider-independent library for CI, local services, and custom agent integrations. The root entry point exposes the high-level scan and every building block; focused subpaths are also available:

```js
import { scan, compactReport, parseAdapters } from 'strict-lint';

const adapters = parseAdapters({
  version: 1,
  adapters: [{
    language: 'Elixir', extensions: ['.ex', '.exs'], bin: 'mix',
    args: ['format', '--check-formatted', '{file}'],
    docs: 'https://hexdocs.pm/mix/Mix.Tasks.Format.html',
  }],
});
const result = await scan({ cwd: '/absolute/path/to/project', profile: 'static', changed: true, adapters });
console.log(JSON.stringify(compactReport(result)));
process.exitCode = result.exitCode;
```

```js
import { collectFiles, diagnosticsFor, plan, runChecks, scanPolicy } from 'strict-lint/engine';

const inventory = await collectFiles('/absolute/path/to/project');
const policy = await scanPolicy('/absolute/path/to/project', inventory.files);
const outcomes = await runChecks(plan(inventory.files, 'static'), myExecutor);
const diagnostics = outcomes.flatMap(outcome => diagnosticsFor(outcome, '/absolute/path/to/project'));
```

- `strict-lint` — `scan`, `compactReport`, `parseAdapters`, `loadAdapters`, file collection and planning helpers, `runChecks`, policy scanning, diagnostics, coverage, native runner, tool inspection, and MCP server.
- `strict-lint/core` — `scan`, `compactReport`, `ScanOptions`, `ScanReport`.
- `strict-lint/engine` — discovery, planning, policy rules, execution, and text/path helpers (`collectFiles`, `collectSelectedFiles`, `collectProjectFiles`, `plan`, `runChecks`, `scanPolicy`, `cryptoFindings`, `languageOf`, `readCandidate`, `cleanLine`, `maxJobs`).
- `strict-lint/adapters`, `strict-lint/changed`, `strict-lint/coverage`, `strict-lint/diagnostics`, `strict-lint/native`, `strict-lint/tools`, `strict-lint/mcp` — the corresponding building blocks.
- `scan({ adapters })` accepts either a trusted JSON adapter path or an in-memory adapter list validated with `parseAdapters`/`loadAdapters`.

The caller establishes trust before selecting a native profile. Do not expose unvalidated paths, adapters, or native execution to untrusted HTTP callers.

### MCP over stdio

In an MCP client that supports local stdio servers, configure the installed command and a fixed project root:

```json
{
  "mcpServers": {
    "strict-lint": {
      "command": "/absolute/path/to/strict-lint",
      "args": ["--mcp", "/absolute/path/to/project"]
    }
  }
}
```

The `lint_project` tool returns compact reports. It starts policy-only and cannot change the project root. For a trusted local project, append `--allow-native` to enable static, changed, and doctor requests; optionally append `--adapters` and a trusted config path. Clients cannot select executables, install tools, invoke runtime tests, or enable native mode themselves. This is a local MCP server, not an HTTP service or a client for arbitrary remote MCP tools.

### Pi

Try the built package with `pi --no-extensions -e "$PWD"`. Enable startup loading with `pi install "$PWD"` or point `pi install` at an unpacked, built release directory. Keep that directory in place and move any duplicate loose-file extension out of Pi’s autoload directory first. Restart Pi after installing. The terminal startup status checks for the Rust executable without scanning the project or launching linters.

- `/lint --policy [path]`: policy only; no analyzer subprocesses.
- `/lint [path]`: run static checks after project trust and confirmation. `/lint --runtime`: tests from the project root, also requiring trust and confirmation.
- `/lint-auto off` / `/lint-auto on`: pause or enable after-edit checks. In trusted projects, automatic native checks are limited to file-level Ruff and Tidy. The CLI is the way to check changes made by people or by other tools.
- `/lint-doctor [path]`: list available and missing analyzer executables with installation links. It does not run or install them.
- `/lint-report`: view the latest slash-command or after-edit report. Use the CLI for changed-file scope and full structured reports.
- `strict_lint` is available to the agent as a reporting tool. It returns compact JSON for `policy`, `doctor`, or `static`; `static` requires Pi project trust and confirmation. It cannot run tests, install tools, or apply fixes. Native analyzers may still write build artifacts or run hooks.

## CI and Docker

`pnpm test` builds the Rust runner and TypeScript integration, exercises fake analyzer subprocesses and MCP over stdio, and smoke-tests the installed package tarball and Pi. `pnpm run lint:self` runs TypeScript checks, rustfmt, and Clippy. To build a local Linux container:

```sh
docker build -t strict-lint:local .
docker run --rm --network none \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" strict-lint:local --json
```

The non-root image includes Git and the core, not the external analyzers. If Git rejects the checkout ownership on Linux, pass `--user "$(id -u):$(id -g)"` as a Docker option. To export the tested package tarball instead, use `docker build --target package --output type=local,dest=./dist/docker .`. Builds download public dependencies but do not publish anything.

When updating `Cargo.lock`, refresh `THIRD_PARTY_NOTICES.txt` with `node scripts/rust-notices.mjs > THIRD_PARTY_NOTICES.txt` and review its diff.

Publishing is a separate maintainer action: run `pnpm publish ./strict-lint-0.3.1.tgz --dry-run` and verify the packaged binary target before publishing. Do not publish a single-host tarball as a universal native build.
