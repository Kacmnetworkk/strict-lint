# Run in CI

Gate a pipeline on Strict Lint: the job fails when a check fails, when an advisory is gated, or when coverage is incomplete.

## What it assumes

- You have installed the package in the job — see [Install from this checkout](install-from-checkout.md) — or install it from the registry.
- You have read the [trust model](../learn/trust-model.md): a CI runner is a disposable environment, which is exactly the "isolated environment without secrets" the warnings ask for; pin analyzer versions in the job image.
- You know the signals: [exit codes](../learn/exit-codes.md) and [coverage semantics](../learn/coverage-semantics.md).

## Steps

### 1. Install Strict Lint in the job

```sh
npm install --global strict-lint     # registry install
# or, from this checkout:
pnpm install --frozen-lockfile --ignore-scripts && pnpm test && pnpm pack
pnpm add --global ./strict-lint-0.3.1.tgz
```

### 2. Run the policy gate

No analyzers are required, so this step needs only Node:

```sh
strict-lint --json --fail-on-advisory
```

`--fail-on-advisory` turns PQ migration advisories into exit 1. Without it, advisories are reported but do not fail the job. Both remain in the `--json` report.

### 3. Run the static checks

Install and pin the analyzers your project uses (the per-language list is in [coverage semantics](../learn/coverage-semantics.md)), then:

```sh
strict-lint --doctor --json          # print tool presence; exits 2 if anything is missing
strict-lint --static --compact       # bounded JSON for the job log
```

A missing tool is a coverage gap, not a silent skip: the run exits 2. That is deliberate — see [exit codes](../learn/exit-codes.md).

### 4. Check only what changed

```sh
git fetch --depth=1 origin main
strict-lint --static --changed --base origin/main --compact
```

`--changed` needs Git on `PATH` and enough history to find the merge base. Selection rules are in [coverage semantics](../learn/coverage-semantics.md#changed-mode).

### 5. Upload results as SARIF

```sh
strict-lint --static --format sarif > strict-lint.sarif
```

`--format sarif` prints a SARIF 2.1.0 log — structured diagnostics with rule ids and levels, plus PQ findings as warnings — with no raw tool output. Upload it with `github/codeql-action/upload-sarif` to get inline annotations on the pull request:

```yaml
      - name: Static checks (SARIF)
        run: strict-lint --static --format sarif > strict-lint.sarif
        continue-on-error: true
      - name: Upload SARIF
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: strict-lint.sarif
```

Keep the gating step (`--static --compact` or `--json --fail-on-advisory`) separate from the SARIF upload so a failed scan still uploads its report.

### 6. Or run it hermetically in a container

```sh
docker build -t strict-lint:local .
docker run --rm --network none \
  --mount "type=bind,src=$PWD,dst=/workspace,readonly" strict-lint:local --json
```

The non-root image includes Git and the core, not the external analyzers. If Git rejects the checkout ownership on Linux, pass `--user "$(id -u):$(id -g)"` as a Docker option. To export the tested package tarball instead, use `docker build --target package --output type=local,dest=./dist/docker .`. Builds download public dependencies but do not publish anything.

### 7. Know what this repository's own CI runs

`pnpm test` builds the Rust runner and TypeScript integration, exercises fake analyzer subprocesses and MCP over stdio, and smoke-tests the installed package tarball and Pi. `pnpm run lint:self` runs TypeScript checks, rustfmt, and Clippy. Both steps appear in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).

## Complete example

A workflow that gates a pull request on the policy report and on static checks. Validated as YAML; exit-code behavior is from [exit codes](../learn/exit-codes.md).

```yaml
name: strict-lint
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  lint:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Install Strict Lint
        run: |
          npm install --global strict-lint
          strict-lint --help
      - name: Policy gate (no analyzers required)
        run: strict-lint --json --fail-on-advisory
      - name: Report analyzer presence
        run: strict-lint --doctor --json
        continue-on-error: true
      - name: Static checks
        run: strict-lint --static --compact
```

What each step's exit code means for the job:

| Step | Exit 0 | Exit 1 | Exit 2 |
| --- | --- | --- | --- |
| Policy gate | No gated advisories | `--fail-on-advisory` with PQ findings | Coverage gap (for example a skipped policy file) |
| Doctor | Every expected executable present | — | Any executable missing |
| Static | All checks passed | A check failed | Incomplete coverage: missing tool, missing manifest, discovery limit |

For a job that must never execute project code, keep only the policy gate and drop the static step; that combination needs no analyzers and no native core.

Next: the maintainer steps that follow a green pipeline are in [Install from this checkout](install-from-checkout.md#maintainer-notes).
