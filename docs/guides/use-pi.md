# Use Pi

Load Strict Lint as a Pi extension so `/lint` commands and the `strict_lint` tool are available inside a Pi session.

## What it assumes

- A built package from this checkout — see [Install from this checkout](install-from-checkout.md) — and [Pi](https://github.com/earendil-works/pi) 1.11+ installed.
- You have read the [trust model](../learn/trust-model.md): in Pi, native checks require project trust and an interactive confirmation.
- You know what a report means: [exit codes](../learn/exit-codes.md) and [coverage semantics](../learn/coverage-semantics.md).

## Steps

### 1. Try the extension without installing it

From the built package directory:

```sh
pi --no-extensions -e "$PWD"
```

`--no-extensions` disables extension discovery; `-e "$PWD"` loads this package's extension (its `pi.extensions` entry points at `dist/pi.js`). The terminal startup status checks for the Rust executable without scanning the project or launching linters: it shows `Lint: Rust core found · /lint-doctor` or `Lint: Rust core unavailable · /lint-doctor`.

### 2. Install it for later sessions

```sh
pi install "$PWD"
```

Keep that directory in place and move any duplicate loose-file extension out of Pi's autoload directory first. Restart Pi after installing. Point `pi install` at an unpacked, built release directory rather than the tarball.

### 3. Run checks from the chat

| Command | What it does |
| --- | --- |
| `/lint --policy [path]` | Policy scan only; no analyzer subprocesses. |
| `/lint [path]` | Static checks after project trust and confirmation. |
| `/lint --runtime` | Tests from the project root, also requiring trust and confirmation; no path is accepted. |
| `/lint-doctor [path]` | Lists available and missing analyzer executables with installation links. It does not run or install them. |
| `/lint-auto off` / `/lint-auto on` | Pauses or enables after-edit checks for this session. |
| `/lint-report` | Views the latest slash-command or after-edit report. |

### 4. Let the agent call `strict_lint`

The `strict_lint` tool accepts `action` (`policy`, `doctor`, or `static`) and an optional `path`, and returns compact JSON for the same report the CLI produces. `static` requires Pi project trust and interactive confirmation; without both it answers `Native checks did not run: static lint requires Pi project trust and interactive confirmation. Use doctor to inspect prerequisites.`

The tool cannot run tests, install tools, or apply fixes. Native analyzers may still write build artifacts or run hooks.

### 5. Decide about after-edit checks

After-edit checks run automatically when you edit or write a source file. In trusted projects, automatic native checks are limited to file-level Ruff and Tidy; everything else waits for an explicit `/lint`. The CLI is the way to check changes made by people or by other tools. Use `/lint-auto off` to pause the behavior entirely.

## Complete example

A session against this checkout, loaded with `pi --no-extensions -e "$PWD"`. Command and tool shapes are checked against the registrations in `src/pi.ts` and `pi --help` for 1.12.0; the counts are the real `policy` and `static` runs on this checkout (the TUI itself is not scripted here):

```text
$ pi --no-extensions -e "$PWD"
  Lint: Rust core found · /lint-doctor            ← startup status, no scan ran

> /lint-doctor
  Strict Lint doctor · 2/6 executables found · 2027-01-02T05:15:00.000Z
  tidy: https://www.html-tidy.org/
  tsc: https://www.typescriptlang.org/download/
  eslint: https://eslint.org/docs/latest/use/getting-started
  hadolint: https://github.com/hadolint/hadolint#install
  (presence only; nothing was executed)

> /lint --policy
  STRICT LINT  policy · .
  0 passed · 0 failed · 0 unavailable · 13 PQ advisories
  • 1 unreadable, binary, or oversized files skipped by policy.
  PQ REVIEW src/engine.ts:167 · RSA: review legacy public-key use against your PQ migration policy.
  …12 more findings…

> /lint
  Run native checks?  Some build-backed checks can execute project hooks. Use /lint --policy for a process-free scan. Continue?  (confirm)
  STRICT LINT  static · .
  1 passed · 0 failed · 4 unavailable · 13 PQ advisories
  • 1 unreadable, binary, or oversized files skipped by PQ policy.
  • Install or configure tools: https://www.html-tidy.org/
  • Install or configure tools: https://www.typescriptlang.org/download/
  …2 more install links…
  PQ REVIEW src/engine.ts:167 · RSA: review legacy public-key use against your PQ migration policy.

> /lint-report
  STRICT LINT  static · .
  …scrollable list of every check, its state, and its output…
```

A run without project trust never reaches that confirmation: native checks are skipped with the note `Native checks skipped: Pi project trust is not active.` and only the policy portion runs.

Next: gate a pipeline on the same report — [Run in CI](run-in-ci.md) — or serve the same project over stdio — [Configure MCP](configure-mcp.md).
