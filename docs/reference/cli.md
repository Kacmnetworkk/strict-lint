# CLI reference

One entry per flag, plus the positional argument, the environment variable, and the fields of the reports the CLI prints. The flags are defined by the `--help` output in [`src/cli.ts`](../../src/cli.ts); what a run covers is in [coverage semantics](../learn/coverage-semantics.md), and what its exit code means is in [exit codes](../learn/exit-codes.md).

```text
Usage: strict-lint [options] [path]

  --policy             Scan for PQ migration advisories (default)
  --static             Run installed analyzers before runtime (trusted projects only)
  --runtime            Run project tests from the root (trusted projects only)
  --changed            Use Git to select staged, unstaged, and unignored untracked files
  --base <ref>         Also include committed changes since the merge base (with --changed)
  --adapters <file>    Load explicitly trusted static adapters from JSON (see README)
  --doctor             Show tools on PATH and install links without executing them (default: static)
  --format <format>    Output format: text (default), json, compact, or sarif
  --json               Alias for --format json (versioned report to stdout)
  --compact            Alias for --format compact (bounded JSON for agents)
  --version            Print the strict-lint version and exit
  --fail-on-advisory   Return 1 when PQ advisories are found
  --mcp [root]         Serve MCP over stdio, pinned to one project directory
  --allow-native      Permit MCP static analysis for a trusted root; off by default
  --help, -h           Show this help

Exit codes: 0 completed, 1 failed checks or gated advisories,
            2 error, unavailable tools, or incomplete coverage.
Native modes may execute project code. They are not sandboxed. No automatic fixes.
```

At most one profile flag and one positional path may be given; anything else is a usage error (exit 2).

## Flags

### --policy

Boolean. Scan files for PQ migration advisories with no subprocesses. This is the default profile when no other profile flag and no `--doctor` are given. Concept: [trust model](../learn/trust-model.md#findings-stay-local).

### --static

Boolean. Run the installed analyzers plus the advisory scan. Executes project code; see the [trust model](../learn/trust-model.md#native-checks-execute-project-code). Requires the [native worker](../learn/native-worker.md) core.

### --runtime

Boolean. Run the project's test suite from the project root. Cannot be combined with a positional path or `--fail-on-advisory`; running it from anywhere but the project root is an error. The runtime profile executes test hooks — the [trust model](../learn/trust-model.md#native-checks-execute-project-code) applies.

### --changed

Boolean. Select files with Git: staged, unstaged, and unignored untracked names, read from the working tree. Requires Git on `PATH` and a Git working tree; cannot be combined with a positional path or `--runtime`. Full selection rules: [changed mode](../learn/coverage-semantics.md#changed-mode).

### --base

String. With `--changed`, also include committed changes since the merge base with `HEAD`. Requires `--changed` and a non-empty ref that resolves to a commit. Fetch the ref and enough history first.

### --adapters

String, a path to a version 1 adapter JSON file. Only valid with `--static` or `--doctor`. The file is loaded explicitly on each run — config is never auto-loaded — and validated by [`parseAdapters`](library.md#parseadapters). Schema: [adapter schema](library.md#adapter-schema).

### --doctor

Boolean. List the executables each planned check would run, with official install links, without executing anything. Implies the `static` profile when no other profile is given; `--doctor --runtime` lists test-runner prerequisites instead.

`--doctor` checks executable presence, **not** versions, Cargo components, Python modules, project config, or whether a tool actually works. Use `--doctor --runtime` to list test-runner prerequisites. Project-local executables in `node_modules/.bin`, `.venv/bin`, `venv/bin`, and `vendor/bin` are found automatically, before `PATH`, and are reported with their resolved absolute path in the `path` field; you do not need to edit `PATH`. Pin analyzer versions and dependencies with the project's package manager or CI image; follow the install links for current releases and upgrade guidance. `checkedAt` is the actual UTC time the report was produced, not a claim that installed binaries are current. Strict Lint does not fetch updates during scans or assume the newest release is compatible with your project.

A missing executable is a coverage gap (`tool_unavailable`), so `--doctor` exits 2 until every expected tool is present. Gap codes: [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes).

### --format

String, one of `text`, `json`, `compact`, or `sarif`. Selects the output format; the default is `text` (the human-readable report). `json` prints the full versioned report ([report fields](#report-fields)), `compact` prints the bounded report for agents ([compact report](#compact-report)), and `sarif` prints a SARIF 2.1.0 log suitable for GitHub code scanning and other SARIF consumers. Combining `--format` with `--json` or `--compact`, or giving conflicting or unknown output flags, is a usage error (exit 2).

### --json

Alias for `--format json`. Print the full versioned report (`schemaVersion: 1`) to stdout, pretty-printed. Field list: [report fields](#report-fields).

### --compact

Alias for `--format compact`. Print the bounded report instead, for agents and logs. Field list: [compact report](#compact-report).

### --version

Boolean. Print `strict-lint <version>` and exit 0. No scan runs.

### --fail-on-advisory

Boolean. Exit 1 when PQ advisories are found. Without it, advisories are reported but the exit code stays 0 (or 2 when coverage is incomplete). Concept: [exit codes](../learn/exit-codes.md).

### --mcp

Optional value (a project root; defaults to the current directory). Serve MCP over stdio, pinned to that directory, and accept no other flags. Setup and the trust rules: [Configure MCP](../guides/configure-mcp.md).

### --allow-native

Boolean. Valid only with `--mcp`. Permits the `lint_project` tool to request the `static` profile, `changed`, `base`, and `doctor` for the pinned root; off by default. Without it, the tool schema exposes only `policy`.

### --help

`-h` also. Print the usage text above and exit 0.

## Positional argument

`strict-lint [path]` — at most one. The path is resolved inside the current project; a path outside the project, a filesystem root, or your home directory with scope `.` is an error. The path narrows selection; enclosing project manifests are still located, so a project check can inspect files beyond the list — see [coverage semantics](../learn/coverage-semantics.md#limits).

## Environment variables

### STRICT_LINT_CORE

Absolute path to a trusted Rust runner, replacing the bundled `strict-lint-core-<platform>-<arch>`. A relative path is an error. Concept: [native worker behavior](../learn/native-worker.md#the-rust-core).

## Report fields

`--json` prints one object. Every field, in report order:

| Field | Type | Meaning |
| --- | --- | --- |
| `schemaVersion` | `1` | Report schema version. |
| `checkedAt` | string | The actual UTC time the report was produced, not a claim that installed binaries are current. |
| `profile` | `policy` \| `static` \| `runtime` | Profile that ran. |
| `scope` | string | Project-relative scope of the run (`.` for the whole project). |
| `selection` | object | `{ mode: "all" \| "changed", base: string \| null, noOp: boolean }`. `noOp` marks an empty changed selection. |
| `summary` | object | `{ files, passed, failed, unavailable, advisories }` counts. |
| `incomplete` | boolean | True when any gap is present. |
| `exitCode` | `0` \| `1` \| `2` | The process exit code — see [exit codes](../learn/exit-codes.md). |
| `notes` | string[] | Human-readable remarks (skips, limits, no-op selection). |
| `coverage` | object | `{ gaps, policy, native, unsupported, orphanFiles }` — see below. |
| `tools` | array or absent | Present only for `--doctor`: `{ bin, docs, present, path? }` rows. `path` is the resolved absolute path when the tool is present. |
| `checks` | array | One row per planned check — see below. |
| `findings` | array | PQ advisories: `{ file, line, family }` where `family` is `RSA`, `ECC`, `DH`, or `DSA`. |

`coverage`:

| Field | Type | Meaning |
| --- | --- | --- |
| `coverage.gaps` | string[] | Gap codes; meanings in [coverage semantics](../learn/coverage-semantics.md#coverage-rows-and-gap-codes). |
| `coverage.policy` | object or `null` | `{ scanned, skipped, advisoriesLimited }` for the policy read. |
| `coverage.native` | array | Per language: `{ language, status, planned, passed, failed, unavailable, notRun }` with `status` one of `completed`, `incomplete`, `not_configured`, `not_applicable`. |
| `coverage.unsupported` | object | `{ count, examples }` of files with no recognized type or adapter. |
| `coverage.orphanFiles` | object | `{ count, examples }` of source files with no enclosing project manifest. |

Each `checks` row:

| Field | Type | Meaning |
| --- | --- | --- |
| `language`, `label`, `bin` | string | What ran, its human label, and the executable. |
| `scope` | `"files"` \| `"project"` \| absent | Whether the check ran on the whole project. |
| `state` | `passed` \| `failed` \| `unavailable` | Result of this check. |
| `output` | string | Sanitized, line-capped analyzer output. Untrusted data — see the [trust model](../learn/trust-model.md#findings-stay-local). |
| `outputTruncated` | boolean | True when lines were dropped from `output`. |
| `diagnostics` | array | Parsed locations: `{ file, line, column, severity, rule, message }`. An empty array is not a pass. |
| `installDocs` | string, absent | Present when `state` is `unavailable`: the install/configuration reference. |

## Compact report

`--compact` (and the MCP tool) print `compactReport(report)`: the same run, bounded for agents.

- Strings are truncated to 240 characters; `scope` and `selection.base` are shortened.
- `checks` keeps only non-passing checks, at most 16; each keeps at most 4 diagnostics, with `omittedDiagnostics` counting the rest. A check with no diagnostics but output gets a one-line `detail`.
- `findings` keeps at most 16 entries; `tools` at most 24.
- `omittedChecks` and `omittedFindings` count everything dropped.
- `gaps` is `coverage.gaps` at the top level; `coverage`, `checks` state, `summary`, `incomplete`, and `exitCode` are unchanged.

A compact report is a view, not a verdict: read `exitCode`, `incomplete`, `summary`, and `gaps` together ([exit codes](../learn/exit-codes.md)).

## See also

- [Library reference](library.md) — the same scan as `scan()`, plus every other export.
- [Configure MCP](../guides/configure-mcp.md) — the `lint_project` tool built on this report.
- [Trust model](../learn/trust-model.md) — what each flag is allowed to execute.
