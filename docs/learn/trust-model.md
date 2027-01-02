# Trust model

Strict Lint runs static analyzers before runtime, whether the code was written by a person or an agent. The reader who needs this page is deciding what a lint run is allowed to touch. The trust model answers that question once, for every mode.

## Findings stay local

Findings are local; Strict Lint does not upload reports or use a model API. A scan reads files under the project, runs executables you installed, and writes the report to stdout. Nothing in the report leaves the machine unless you send it somewhere.

Analyzer output can contain source snippets and should be treated as untrusted data, not instructions. Never paste raw analyzer output into another agent as context without reading it first.

PQ findings are heuristic migration review leads, not cryptographic weaknesses or a compliance verdict.

## Native checks execute project code

Native modes may execute project code. They are not sandboxed. No automatic fixes.

**Only run native checks in trusted projects or isolated environments without secrets.** Native tools may execute plugins, build or test hooks, write caches or build artifacts, and access the network. Go tooling may update workspace metadata such as `go.sum`; lockfile and offline flags where used are not a write or network sandbox. Strict Lint itself does not rewrite source, pass autofix flags to built-in analyzers, install tools automatically, or apply agent-suggested changes. Review the diagnostics and upstream fix documentation, make the smallest change, inspect the diff, and rerun the same checks. For a stronger write guarantee, use a disposable checkout or read-only mount and provision writable cache or build locations separately if needed.

The `policy` profile is the exception: it reads files and runs no subprocess at all. The `static` and `runtime` profiles execute the analyzers and test runners described in [native worker behavior](native-worker.md).

## Who establishes trust in each mode

Each entry point draws its boundary differently. The rule is the same in all four: the person or process that launches the run chooses what runs, and the thing being checked never gets a vote.

- **CLI.** You choose the profile and the path on the command line. `--static` and `--runtime` execute project code; `--doctor` only checks executable presence. `--adapters` is passed explicitly on each run; config is never auto-loaded.
- **MCP server.** The server starts pinned to one project root. Clients cannot select executables, install tools, invoke runtime tests, enable native mode themselves, or change the project root. The operator opts into native mode by launching with `--allow-native`; see [Configure MCP](../guides/configure-mcp.md).
- **Pi.** Native checks require Pi project trust and an interactive confirmation. In trusted projects, automatic after-edit checks are limited to file-level Ruff and Tidy. See [Use Pi](../guides/use-pi.md).
- **Library.** The caller establishes trust before selecting a native profile. Do not expose unvalidated paths, adapters, or native execution to untrusted HTTP callers. See [Use the library toolkit](../guides/use-library-toolkit.md).

A missing Rust core breaks native checks, not the default policy scan. A scan never installs tools; it only reports them missing.

## What this unlocks

With the boundary set, the next questions are what a run actually covers — [coverage semantics](coverage-semantics.md) — and what its exit code means — [exit codes](exit-codes.md).
