# Strict Lint

A CLI for running native code checks and flagging places to review during a post-quantum (PQ) migration. It runs without Pi, has no npm runtime dependencies, and does not upload reports.

## Install from this checkout

Requires Node.js 22+ and npm. No registry publication is needed:

```sh
cd ~/Projects/strict-lint
npm ci
npm test
npm pack
npm install --global ./strict-lint-0.1.0.tgz
strict-lint --help
```

## Use from your project root

```sh
strict-lint                            # advisory scan, no subprocesses
strict-lint src                        # narrow file discovery
strict-lint --json --fail-on-advisory  # CI gate for migration advisories
strict-lint --static                   # native checks plus advisory scan
strict-lint --runtime                  # native test runners only
```

`--static` and `--runtime` explicitly authorize running native tools from `PATH`. **Use them only on trusted projects or in an isolated, credential-free environment.** Build and test tools can execute project code, write files, and use the network. Strict Lint is not a sandbox. A path narrows discovery, not what build-backed tools can access. Run native modes from the project root so manifests and tool configuration are discoverable. `--runtime` does not accept a path.

### CI results

- **0**: requested checks completed without a blocking finding.
- **1**: a native check failed or `--fail-on-advisory` found a match.
- **2**: invalid input or incomplete coverage (e.g., missing tool, no applicable checks, or scan limits). Takes precedence over 1; both kinds of result remain in the report.

`--json` emits one report per completed scan, with `schemaVersion: 1`, check outcomes, findings, summary, and the exit code. Errors before a report is available go to stderr. Native diagnostic output can include source snippets; review it before sharing. Policy findings expose only paths, lines, and algorithm families. The policy scan is heuristic: it identifies migration review leads, not vulnerabilities or proof of compliance.

### Native tools

Install the tools needed for your project; they are not bundled:

- Rust: Clippy / Cargo tests, offline.
- Java: `javac` with strict warnings and no processors / offline Maven tests.
- C++: clang-tidy with analyzer, bug-prone, and CERT checks / CTest for an existing build. Static checks use fixed C++20 flags, not a compilation database.
- C#: `dotnet build` with nullable analysis and warnings as errors / `dotnet test`, both without restore.
- Python: Ruff and strict mypy / pytest.
- HTML: HTML Tidy markup and baseline accessibility checks; no runtime runner.
- Ada: GNAT, plus GNATprove for discovered SPARK projects / Alire tests.

The standalone source started from the local Pi extension's lint engine. The installed extension and its `/lint` commands are unchanged. Run `npm test` for engine and CLI tests; most CLI tests do not need native analyzers installed.
