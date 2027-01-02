# Native worker behavior

Analyzers can hang, flood stdout, and leave child processes behind after the run. The native worker is the component that prevents all three. It is the reason a Strict Lint run always finishes.

## The problem: an analyzer that never returns

A linter hangs on a generated file, or a build hook spawns a process that outlives the check. A shell timeout kills the parent and leaves the children running; an uncapped pipe fills the buffer and deadlocks the check. Strict Lint executes every analyzer through a Rust core that enforces the deadline, bounds the output, and cleans up the process group.

## The Rust core

Every native check is executed by `strict-lint-core`, a Rust binary shipped inside the package as `strict-lint-core-<platform>-<arch>` next to the JavaScript. The TypeScript side invokes it once per check with three arguments: the timeout in milliseconds, whether the job needs a scratch directory, and the analyzer's command with its argv. The core runs the command, enforces the limits below, and returns a small JSON report (`code`, `stdout`, `stderr`, `killed`) that the TypeScript side parses.

The core location can be overridden with `STRICT_LINT_CORE=/absolute/path/to/strict-lint-core`. The path must be absolute; a relative path is an error. The override exists for trusted compatible runners built on another machine.

A missing core breaks native checks, not the default policy scan. Policy mode reads files directly and never touches the core, so a package built for the wrong OS, architecture, or C library still produces policy reports; `--doctor` lists the core first so a missing binary is visible before any native run.

## Bounds

Native execution is bounded to 60 seconds per check for static mode, 120 seconds for runtime, and 64 KiB per output stream. The outer process wait adds a 5-second grace period before `SIGKILL`, so a job that overruns its deadline still ends. Output is sanitized and truncated: each outcome keeps at most 120 lines, and the report marks truncation with `outputTruncated`.

Static runs up to 3 checks in parallel; runtime runs one check at a time, because test suites share build state. Both are capped at 60 jobs total — see [coverage semantics](coverage-semantics.md) for the `job_limit` gap.

Jobs that need isolation (`scratch`) get a temporary directory that the worker creates and removes with the job. The package's own promise is that the core executes checks, bounds their output and runtime, and cleans up temporary directories.

## Process cleanup

In Linux/macOS the worker cleans the analyzer's process group; descendants that leave that group are outside this guarantee. Windows process-tree cleanup and native launcher compatibility have not been verified.

On cancellation the TypeScript side does not kill the worker: the worker reaps its own child at its own deadline. Killing the worker early would orphan exactly the processes the cleanup exists to reap.

## What this unlocks

The bounds decide whether a run completes at all; [exit codes](exit-codes.md) explains what the result means, and the [trust model](trust-model.md) explains why executing project code in the first place requires a trusted project.
