# Install from this checkout

Build Strict Lint from the working tree and get a global `strict-lint` command whose tarball contains a native core for this machine.

## What it assumes

- Node.js 22.19+ and pnpm (this repo pins `pnpm@12.25.1` through `packageManager`).
- [Rust/Cargo](https://rustup.rs/) 1.89 or newer for the native core. Pi is optional.
- You have read the [trust model](../learn/trust-model.md) — installing the package installs no analyzers — and [native worker behavior](../learn/native-worker.md) for what the shipped core does.

Installing Strict Lint does **not** install or update the linters. Install the linters for each project separately; `strict-lint --doctor` lists what is missing with official install links.

## Steps

### 1. Install the locked dependencies

```sh
pnpm install --frozen-lockfile --ignore-scripts
```

`--ignore-scripts` keeps dependency install scripts from running; the build steps below are explicit.

### 2. Run the test suite

```sh
pnpm test
```

This builds the Rust runner and the TypeScript integration, exercises fake analyzer subprocesses and MCP over stdio, and smoke-tests the installed package tarball and Pi.

### 3. Pack the tarball

```sh
pnpm pack
```

The `prepack` hook runs `tsc --declaration` and `scripts/build-native.mjs`, which compiles `native/main.rs` with `cargo build --locked --release` and copies the binary into `dist/` as `strict-lint-core-<platform>-<arch>`. The result is `./strict-lint-0.3.1.tgz`.

### 4. Install it globally and verify

```sh
pnpm add --global ./strict-lint-0.3.1.tgz
strict-lint --help
```

Make sure pnpm's global bin directory is on `PATH`, for example `export PATH="$PNPM_HOME/bin:$PATH"` on a POSIX shell.

## The package and its native core

The package tarball contains a Rust binary for the OS, architecture, and C library it was built for. Use a matching build or build from source on the target; the verified native target is Linux x64 (glibc). A trusted compatible runner can also be supplied with `STRICT_LINT_CORE=/absolute/path/to/strict-lint-core`. A missing core breaks native checks, not the default policy scan. Package installs do not compile Rust in a postinstall hook.

If the core is missing or wrong for the platform, native checks report `Rust core is not installed for this platform. Build it or set STRICT_LINT_CORE.` while the default policy scan keeps working. See [native worker behavior](../learn/native-worker.md).

For a self-check of the checkout itself:

```sh
pnpm run lint:self   # tsc --noEmit, cargo fmt --check, cargo clippy
```

## Maintainer notes

When updating `Cargo.lock`, refresh `THIRD_PARTY_NOTICES.txt` with `node scripts/rust-notices.mjs > THIRD_PARTY_NOTICES.txt` and review its diff.

Publishing is a separate maintainer action: run `pnpm publish ./strict-lint-0.3.1.tgz --dry-run` and verify the packaged binary target before publishing. Do not publish a single-host tarball as a universal native build.

## Complete example

A full session from a clean checkout. The global step below was run with a temporary `PNPM_HOME` so the example does not touch a real global prefix; every other command is exactly as documented.

```text
$ pnpm install --frozen-lockfile --ignore-scripts
✓ Lockfile passes supply-chain policies
· Lockfile is up to date, resolution step is skipped

Done in 24ms using pnpm v12.25.1

$ pnpm test
$ pnpm run build && node --test test/*.test.mjs
$ pnpm run build:js && pnpm run build:native
$ tsc --declaration
$ node scripts/build-native.mjs
    Finished `release` profile [optimized] target(s) in 0.05s
…
ℹ tests 33
ℹ pass 33
ℹ fail 0

$ pnpm pack
. prepack$ pnpm run build
. prepack: $ pnpm run build:js && pnpm run build:native
. prepack: $ tsc --declaration
. prepack: $ node scripts/build-native.mjs
. prepack:     Finished `release` profile [optimized] target(s) in 0.01s
. prepack: Done
package: strict-lint@0.3.1
Tarball Contents
dist/adapters.d.ts
…
dist/strict-lint-core-linux-x64
dist/tools.js
LICENSE
package.json
README.md
THIRD_PARTY_NOTICES.txt
Tarball Details
strict-lint-0.3.1.tgz

$ pnpm add --global ./strict-lint-0.3.1.tgz
dependencies:
+ strict-lint 0.3.1

Done in 33ms using pnpm v12.25.1

$ strict-lint --help
Usage: strict-lint [options] [path]

  --policy             Scan for PQ migration advisories (default)
  --static             Run installed analyzers before runtime (trusted projects only)
  --runtime            Run project tests from the root (trusted projects only)
  …
```

Next: run it on a project — the command list lives in the [README quick start](../../README.md) — or wire it into a pipeline: [Run in CI](run-in-ci.md).
