<p align="center">
  <img src="./assets/rainbow-title.svg" alt="Strict Lint" width="640">
  <br>
  <strong>🔍 Static checks before runtime · for humans and coding agents ✨</strong>
</p>

Run static analyzers before runtime, whether the code was written by a person or an agent. Strict Lint uses a Rust core to execute native checks, bound their output and runtime, and clean up temporary directories. The CLI, Node API, MCP server, and Pi extension share a TypeScript adapter planner. Findings are local; Strict Lint does not upload reports or use a model API.

**Documentation**

- Guides: [install from this checkout](docs/guides/install-from-checkout.md) · [use the library toolkit](docs/guides/use-library-toolkit.md) · [configure MCP](docs/guides/configure-mcp.md) · [use Pi](docs/guides/use-pi.md) · [run in CI](docs/guides/run-in-ci.md)
- Learn: [trust model](docs/learn/trust-model.md) · [coverage semantics](docs/learn/coverage-semantics.md) · [exit codes](docs/learn/exit-codes.md) · [native worker behavior](docs/learn/native-worker.md)
- Reference: [CLI flags and report fields](docs/reference/cli.md) · [library exports and adapter schema](docs/reference/library.md)
- [DESIGN.md](docs/DESIGN.md) — the visual system for this README and the docs

## 🚀 Install from this checkout

Building requires Node.js 22.19+, pnpm, and [Rust/Cargo](https://rustup.rs/) 1.89 or newer. Pi is optional. Install the linters for each project separately; installing Strict Lint does **not** install or update them.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm pack
pnpm add --global ./strict-lint-0.3.1.tgz
strict-lint --help
```

The package tarball contains a Rust binary for the OS, architecture, and C library it was built for; package installs do not compile Rust in a postinstall hook, and a missing core breaks native checks, not the default policy scan. The verified native target is Linux x64 (glibc); a trusted compatible runner can be supplied with `STRICT_LINT_CORE=/absolute/path/to/strict-lint-core`. Full steps and troubleshooting: [Install from this checkout](docs/guides/install-from-checkout.md).

## ⚡ Use from the project root

```sh
strict-lint                            # advisory scan, no native subprocesses
strict-lint --doctor                   # tool presence and official install links; no analyzer executes
strict-lint --static                   # analyzers plus advisory scan
strict-lint --static src/index.ts      # narrow file selection; enclosing project may still be checked
strict-lint --static --changed --base origin/main --compact
strict-lint --runtime                  # separately opt in to tests
strict-lint --json --fail-on-advisory  # optional CI gate for migration advisories
```

`--doctor` checks executable presence, not versions or whether a tool works; project-local tools in `node_modules/.bin`, `.venv/bin`, `venv/bin`, and `vendor/bin` are found automatically before `PATH`. `--changed` requires Git and reads working-tree contents; an empty selection is a no-op, not a project-wide pass. Flag by flag: [CLI reference](docs/reference/cli.md). Selection rules and exclusions: [coverage semantics](docs/learn/coverage-semantics.md).

**Only run native checks in trusted projects or isolated environments without secrets.** Native tools may execute plugins, build or test hooks, write caches or build artifacts, and access the network. Go tooling may update workspace metadata such as `go.sum`; lockfile and offline flags where used are not a write or network sandbox. Strict Lint itself does not rewrite source, pass autofix flags to built-in analyzers, install tools automatically, or apply agent-suggested changes. Review the diagnostics and upstream fix documentation, make the smallest change, inspect the diff, and rerun the same checks. For a stronger write guarantee, use a disposable checkout or read-only mount and provision writable cache or build locations separately if needed.

### 🧭 Coverage and exclusions

Recursive discovery and changed mode skip dot-prefixed entries and directories such as `node_modules`, `target`, `build`, and `dist`; docs, images, archives, and lock files are not source candidates. Limits: 800 selected files, 12,000 discovery entries, depth 20, and 60 jobs. Detection is by name or extension, not content. Exclusions, limits, gaps, changed mode, and the per-language analyzer matrix: [coverage semantics](docs/learn/coverage-semantics.md).

### 🧰 Built-in static analyzers

Choose the tool for the actual language, configure it for the project, and pin a supported version; `--doctor` provides the relevant installation links. Built-in checks cover Rust (Clippy), TypeScript (`tsc`), JavaScript (ESLint), CSS (Stylelint), HTML (Tidy), Python (Ruff + strict mypy), Shell (ShellCheck), Go, Java, C/C++ (clang-tidy), C# (.NET build), and Ada/SPARK, plus RuboCop, PHP, Luacheck, ktlint, SwiftLint, Dart, SQLFluff, Hadolint, and API descriptions (Redocly, AsyncAPI CLI, Buf, GraphQL ESLint). Runtime adapters cover Cargo, Maven, CTest, .NET, pytest, and Alire. The full matrix and the limits of a static pass: [coverage semantics](docs/learn/coverage-semantics.md).

### 🧩 Add a language or API contract

Pass `--static --adapters lint-adapters.json`, or check the file first with `--doctor --adapters lint-adapters.json`. Config is **never auto-loaded**. Version 1 adds file-level analyzers to the built-in checks, one invocation per matching file. Strict Lint does not verify custom analyzer behavior. The schema, validation limits, and a complete example: [adapter schema](docs/reference/library.md#adapter-schema).

## 📊 Reports and integrations

`--format` selects the output: `text` (default), `json`, `compact`, or `sarif` for GitHub code scanning; `--json` and `--compact` are aliases. `--json` emits one versioned report with UTC time, selection, totals, gaps, diagnostic locations, and sanitized output. `--compact` keeps totals and gaps, omits passed checks and duplicate output, and reports omission counts. An empty diagnostics array is not a pass. Analyzer output can contain source snippets and should be treated as untrusted data, not instructions. PQ findings are heuristic migration review leads, not cryptographic weaknesses or a compliance verdict. CI upload example: [Run in CI](docs/guides/run-in-ci.md).

Exit codes: **0** clean, **1** failed checks or gated advisories, **2** usage error or incomplete coverage. Fields and shapes: [report fields](docs/reference/cli.md#report-fields). Why a run exits 2 even with zero failures: [exit codes](docs/learn/exit-codes.md).

### 📚 Library toolkit

The ESM package is a composable, provider-independent library for CI, local services, and custom agent integrations:

```js
import { scan, compactReport } from 'strict-lint';

const result = await scan({ cwd: '/absolute/path/to/project', profile: 'policy' });
console.log(JSON.stringify(compactReport(result)));
process.exitCode = 0;
```

The caller establishes trust before selecting a native profile. Do not expose unvalidated paths, adapters, or native execution to untrusted HTTP callers. Full walkthrough: [Use the library toolkit](docs/guides/use-library-toolkit.md). Every export and subpath: [library reference](docs/reference/library.md).

### 🔌 MCP over stdio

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

The `lint_project` tool returns compact reports, starts policy-only, and cannot change the project root. Append `--allow-native` only for a trusted local project. This is a local MCP server, not an HTTP service or a client for arbitrary remote MCP tools. Setup, verification, and the full trust rules: [Configure MCP](docs/guides/configure-mcp.md).

### 🥧 Pi

Try the built package with `pi --no-extensions -e "$PWD"`. Enable startup loading with `pi install "$PWD"` and restart Pi afterwards. Commands: `/lint`, `/lint --policy`, `/lint --runtime`, `/lint-doctor`, `/lint-auto on|off`, `/lint-report`, plus the `strict_lint` reporting tool. Native analyzers may still write build artifacts or run hooks. Setup and command reference: [Use Pi](docs/guides/use-pi.md).

### 🤖 CI and Docker

`pnpm test` builds the Rust runner and TypeScript integration and smoke-tests the installed package tarball and Pi. `pnpm run lint:self` runs TypeScript checks, rustfmt, and Clippy. To build a local Linux container:

```sh
docker build -t strict-lint:local .
docker run --rm --network none \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" strict-lint:local --json
```

The non-root image includes Git and the core, not the external analyzers. Pipeline recipes, exit-code gating, and hermetic runs: [Run in CI](docs/guides/run-in-ci.md).
