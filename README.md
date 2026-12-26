# Strict Lint

Run native code checks and flag places to review during a post-quantum (PQ) migration. The CLI and Pi extension ship in one package and use the same lint engine. The CLI runs without Pi or npm runtime dependencies. Strict Lint does not upload reports.

## Install from this checkout

The packaged CLI requires Node.js 22+. Building this checkout and using the Pi extension require Node.js 22.19+ and npm; the extension is tested with Pi 1.11.0. No registry publication is needed.

```sh
cd ~/Projects/strict-lint
npm ci
npm test
npm pack
npm install --global ./strict-lint-0.2.0.tgz
strict-lint --help
```

### Use in Pi

From the built checkout, try the package for one session with `pi --no-extensions -e "$PWD"`. To enable it for future sessions, run `pi install "$PWD"`. If you already have the original loose-file Strict Lint extension, disable it in `pi config` before enabling this package permanently to avoid duplicate commands.

- `/lint --policy [path]` scans without running subprocesses.
- `/lint [path]` runs native checks in trusted projects after confirmation. `/lint --runtime` runs project tests from the root and also requires trust and confirmation.
- `/lint-auto off` pauses automatic checks after Pi edits for the session; `/lint-auto on` re-enables them. In trusted projects, automatic native checks are limited to file-level Ruff and Tidy.
- `/lint-report` shows the most recent report.

Use the CLI for `--changed` and versioned JSON reports.

### Build or run with Docker

Build and test the npm package, then export the tarball to `dist/docker/`:

```sh
docker build --target package --output type=local,dest=./dist/docker .
```

The build needs network access for public dependencies, but does not use npm credentials or publish anything. Docker does not resolve an npm sign-in block on your public IP.

To run the standalone CLI in a container:

```sh
docker build -t strict-lint:local .
docker run --rm --network none \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" strict-lint:local --json
```

Run the second command from the project you want to scan. The image runs as a non-root user and includes Git for `--changed`, but not Pi or native linters. For `--changed` on Linux, if Git rejects the checkout ownership, pass `--user "$(id -u):$(id -g)"` as a Docker option to match your checkout's owner.

## Use from your project root

```sh
strict-lint                            # advisory scan, no subprocesses
strict-lint src                        # narrow file discovery
strict-lint --json --fail-on-advisory  # CI gate for migration advisories
strict-lint --static                   # native checks plus advisory scan
strict-lint --runtime                  # native test runners only
strict-lint --changed                  # staged, unstaged, and unignored untracked files
strict-lint --changed --base origin/main --static
```

`--changed` requires Git on `PATH` and reads the current working-tree contents, not the staged snapshot. It skips deletions, symlinks, and Strict Lint's usual generated and hidden paths. `--base <ref>` also scans changes committed on the current branch since it diverged from that ref. Fetch the ref and enough history first. The scan is relative to the current directory, and `--changed` cannot be combined with a positional path or `--runtime`. If there are no supported changed files, the result is a successful no-op, not a full-project pass.

`--static` and `--runtime` explicitly authorize running native tools from `PATH`. **Use them only on trusted projects or in an isolated, credential-free environment.** Build and test tools can execute project code, write files, and use the network. Strict Lint is not a sandbox. A path narrows discovery, not what build-backed tools can access. Run native modes from the project root so manifests and tool configuration are discoverable. `--runtime` does not accept a path. With `--changed --static`, Strict Lint also looks in parent directories up to the current directory for relevant manifests. Cargo, TypeScript, .NET, and GNATprove still check their whole project, which can surface diagnostics in unchanged files.

### CI results

- **0**: requested checks completed without a blocking finding.
- **1**: a native check failed or `--fail-on-advisory` found a match.
- **2**: invalid input or incomplete coverage (e.g., missing tool, no applicable checks, or scan limits). Takes precedence over 1; both kinds of result remain in the report.

`--json` emits one report per managed scan, with `schemaVersion: 1`, check outcomes, findings, coverage, and the exit code. Errors before a report is available go to stderr.

- `selection` records `mode` (`all` or `changed`), the optional `base` ref, and whether the scan was a `noOp`. `checks[].scope` is `files` for checks given a file list and `project` for whole-project checks.
- `checks[].diagnostics` contains `file`, 1-based `line` and `column`, `rule`, `severity`, and `message` for recognized file-and-line output. `column`, `rule`, and `severity` are `null` when the tool did not provide them. Ruff, mypy, javac, Cargo/Clippy, clang-tidy, .NET, TypeScript, Tidy, and standard GNAT-style location lines are supported; other output is still available in `checks[].output` (sanitized and bounded). `outputTruncated` flags the 120-line display cap. An empty diagnostics array does **not** mean the check passed.
- `coverage.native` shows per-language status and counts for checks that passed, failed, could not run, or were omitted. `completed` means all planned checks ran, even if a check failed. `not_configured` means no job was selected for an applicable language; `not_applicable` means the profile has no adapter by design. HTML and TypeScript are inapplicable to `--runtime` and do not invalidate a mixed-project run, but a run with no applicable native checks still returns 2. `coverage.gaps` gives machine-readable reasons for an incomplete result. Coverage only describes discovered files and supported adapters; it does not certify a whole project.

Native output can include source snippets; review it before sharing. Policy findings expose only paths, lines, and algorithm families. The policy scan is heuristic: it identifies migration review leads, not vulnerabilities or proof of compliance.

### Native tools

Install the tools needed for your project; they are not bundled:

- Rust: Clippy / Cargo tests, offline.
- Java: `javac` with strict warnings and no processors / offline Maven tests.
- C++: clang-tidy with analyzer, bug-prone, and CERT checks / CTest for an existing build. Static checks use fixed C++20 flags, not a compilation database.
- C#: `dotnet build` with nullable analysis and warnings as errors / `dotnet test`, both without restore.
- Python: Ruff and strict mypy / pytest.
- HTML: HTML Tidy markup and baseline accessibility checks; no runtime runner.
- Ada: GNAT, plus GNATprove for discovered SPARK projects / Alire tests.
- TypeScript: `tsc` on `PATH` checks discovered `tsconfig.json` projects without emitting compiled JS; no runtime runner.

## This repository's CI

GitHub Actions runs on pushes to `main` and on pull requests. It installs locked dependencies, builds and tests with `npm test`, then runs `npm run lint:self` (a full `--static` scan, not a changed-files scan). Type-check failures block CI; PQ migration advisories are reported but not gated because this repository defines the matching rules.

`npm test` covers the engine and CLI and installs a packed tarball into a temporary directory to smoke-test the CLI and Pi commands. The smoke test does not require native analyzers, model credentials, or registry publication.

## Publishing to npm

After CI passes, build the tarball and review its contents before publishing:

```sh
npm ci --ignore-scripts
npm test
npm pack
npm publish ./strict-lint-0.2.0.tgz --dry-run
```

To release the reviewed tarball, sign in to npm with an account allowed to publish `strict-lint`, then run `npm publish ./strict-lint-0.2.0.tgz --access public`. Publishing the package makes its compiled files public; it does not change the visibility of the GitHub repository.

Once published, install the CLI with `npm install -g strict-lint` or the Pi extension with `pi install npm:strict-lint`.
