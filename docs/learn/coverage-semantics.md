# Coverage semantics

A lint run is only as good as the files it actually selected. This page is the home for what Strict Lint selects, what runs on it, what it skips, and how a run reports the difference.

## The problem: a green run that skipped half the repository

A scan reports zero failures while ignoring half the repository. The files were excluded, the analyzer was never configured, or the discovery limit was reached — and none of that shows up as a failure. Strict Lint turns every such case into an explicit coverage row or gap instead of silence. The reader who wants the consequence of a gap reads [exit codes](exit-codes.md) next.

## File selection

Recursive discovery and changed mode exclude dot-prefixed entries and directories named `node_modules`, `target`, `build`, `dist`, `bin`, `obj`, `vendor`, `third_party`, `__pycache__`, or `coverage`. The conventional existing `build/CTestTestfile.cmake` is a runtime marker exception in full-root scans. The CLI can scan an explicit path inside an excluded directory. Symlinks are not followed and deleted Git paths are not scanned. Full scans do not apply `.gitignore`; changed mode honors Git ignores for untracked paths.

Docs, common images/fonts/media, archives, and lock/checksum files are not source candidates. General config formats (JSON, TOML, YAML, XML, INI, CFG, CONF) are eligible for the policy scan but do not automatically get schema validation. Use a named API spec or an explicit adapter. Other unrecognized inputs are listed in the static coverage report; arbitrary languages require an installed, configured analyzer. Detection is by name or extension, not content.

### Changed mode

`--changed` requires Git. It includes staged, unstaged, and unignored untracked file names and reads the current working-tree contents, not the staged snapshot. With `--base`, committed changes since the merge base also count. Fetch the ref and enough history first. `--changed` cannot be combined with a positional path or `--runtime`. An empty selection is a no-op, not a project-wide pass. Static changed scans with unfamiliar source candidates are incomplete, not no-ops.

### Limits

Limits: 800 selected files, 12,000 discovery entries, depth 20, and 60 jobs. Policy reads are capped at 512 KiB per file; unreadable, binary, and oversized policy inputs are reported. Native execution bounds — timeouts, output caps, and process cleanup — live in [native worker behavior](native-worker.md).

Cargo, TypeScript, .NET, Go, and other project checks can inspect files outside the requested file list. Relevant enclosing manifests are located for scoped and changed scans. These checks use the project's own dependency graph and inclusion/exclusion settings; a directory containing a manifest does not prove every file was included by that analyzer.

## Coverage rows and gap codes

Every report carries `coverage.gaps` (why the run is incomplete) and `coverage.native` (one row per language, with a status of `completed`, `incomplete`, `not_configured`, or `not_applicable`). Compare `summary` and `coverage.gaps`, not `summary` alone. The gap codes and their meanings:

| Gap code | Meaning |
| --- | --- |
| `file_limit` | File discovery hit a limit; narrow the scope. |
| `no_files` | No supported source or configuration files found. |
| `policy_files_skipped` | Unreadable, binary, or oversized files skipped by policy. |
| `policy_advisory_limit` | PQ advisory limit reached; some findings may be omitted. |
| `no_native_checks` | No applicable native checks selected; check scope and project layout. |
| `missing_adapter_inputs` | No check selected for a language that has an analyzer. |
| `project_file_limit` | Project manifest discovery was limited; narrow the scope. |
| `job_limit` | A run executes at most 60 checks; narrow the scope. |
| `tool_unavailable` | A required executable is missing from `PATH`. |
| `unsupported_files` | Files have no recognized type or adapter (static profile). |
| `files_without_project` | Source files have no enclosing project manifest (static profile). |

A `not_configured` row means the language has an analyzer but nothing selected it — typically a missing manifest such as `tsconfig.json`. A `not_applicable` row means the runtime profile has no test adapter for that language. Full field list: [report fields](../reference/cli.md#report-fields).

## Built-in static analyzers

Choose the tool for the actual language, then configure it for the project and pin a supported version. `--doctor` provides the relevant installation links.

| Language | Check |
| --- | --- |
| Rust | Cargo Clippy, offline, all targets, warnings denied. Install the `clippy` component for the project's toolchain. |
| TypeScript | Project `tsc --noEmit`; enable `strict` in `tsconfig.json`. |
| JavaScript, JSX, Vue, Svelte | ESLint with zero warnings allowed. Supply the matching parsers/plugins. |
| CSS/SCSS | Stylelint with standard or SCSS rules configured as appropriate. |
| HTML | HTML Tidy markup and baseline accessibility checks; it is not a complete HTML Living Standard or WCAG conformance test. |
| Python | Ruff correctness rules and strict mypy. |
| Shell | ShellCheck. |
| Go | `go vet` in discovered modules. |
| Java | Strict `javac` without annotation processors. |
| C/C++ | clang-tidy analyzer, bug-prone, and CERT checks with fixed C17/C++20 flags; use a custom project adapter when compile-database flags are required. `.h` is classified as C++ by default. |
| C# | .NET build with nullable analysis and warnings as errors, no restore. |
| Ada/SPARK | GNAT and GNATprove for discovered SPARK projects. |
| Ruby, PHP, Lua, Kotlin, Swift, Dart, SQL, Dockerfile | RuboCop, PHP CLI lint (syntax only), Luacheck, ktlint, SwiftLint, Dart analyzer, SQLFluff (configure the dialect), Hadolint. |

API descriptions: Redocly for `openapi.{json,yaml,yml}` and `swagger.{json,yaml,yml}`, AsyncAPI CLI for `asyncapi.{json,yaml,yml}`, Buf for `.proto`, and ESLint with the GraphQL plugin and schema for `.graphql`/`.gql`. These checks validate descriptions or schemas, not live API endpoints. To validate a different filename, protocol, or contract, add an adapter for its installed validator. The `auto` profile (used by Pi after-edit checks) runs only file-level Ruff and Tidy; runtime adapters cover Cargo, Maven, CTest, .NET, pytest, and Alire.

For modern web projects, pair static results with the [HTML Living Standard](https://html.spec.whatwg.org/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), and [MDN Baseline](https://developer.mozilla.org/en-US/docs/Glossary/Baseline/Compatibility). Use an HTML conformance checker (for example [Nu HTML Checker](https://validator.github.io/validator/)), keyboard and assistive-technology testing, and browser checks for responsive behavior. A static pass does not certify accessibility, browser compatibility, security, or absence of bugs.

Custom analyzers join these through the adapter config described in the [adapter schema](../reference/library.md#adapter-schema).

## What this unlocks

Coverage rows feed directly into the process result: a gap makes the run exit 2, which [exit codes](exit-codes.md) explains. The bounds on how checks execute live in [native worker behavior](native-worker.md), and the trust boundary around native execution lives in the [trust model](trust-model.md).
