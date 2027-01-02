# Use the library toolkit

Run a Strict Lint scan from Node and turn the report into an exit code, without going through the CLI.

## What it assumes

- The package is installed (see [Install from this checkout](install-from-checkout.md)) and the runtime is Node.js 22+ with ESM.
- You have read the [trust model](../learn/trust-model.md): the caller establishes trust before selecting a native profile, and native profiles execute project code.
- You know what a run covers: [coverage semantics](../learn/coverage-semantics.md), and what its `exitCode` means: [exit codes](../learn/exit-codes.md).

## Steps

### 1. Install the package

```sh
pnpm add strict-lint            # from the registry
pnpm add ./strict-lint-0.3.1.tgz  # or from a tarball built in this checkout
```

### 2. Run a policy scan

The `policy` profile reads files and starts no subprocess. It is the safe default for a library call:

```js
import { scan, compactReport } from 'strict-lint';

const result = await scan({ cwd: process.cwd(), profile: 'policy' });
console.log(result.exitCode, result.summary, result.coverage.gaps);
```

### 3. Add a trusted adapter config for a static scan

`scan({ adapters })` accepts either a trusted JSON adapter path or an in-memory adapter list validated with `parseAdapters`/`loadAdapters`. Adapters are only accepted with the `static` profile — passing them with `policy` throws:

```js
import { parseAdapters, scan } from 'strict-lint';

const adapters = parseAdapters({
  version: 1,
  adapters: [{
    language: 'Elixir',
    extensions: ['.ex', '.exs'],
    bin: 'mix',
    args: ['format', '--check-formatted', '{file}'],
    docs: 'https://hexdocs.pm/mix/Mix.Tasks.Format.html',
  }],
});

const result = await scan({ cwd: process.cwd(), profile: 'static', adapters });
process.exitCode = result.exitCode;
```

The schema and its validation limits are in the [adapter schema](../reference/library.md#adapter-schema).

### 4. Compose the building blocks

The [engine subpath](../reference/library.md#entry-points) exposes discovery, planning, execution, and policy scanning as separate functions, so a caller can supply its own executor or run one stage at a time:

```js
import { collectFiles, diagnosticsFor, plan, runChecks, scanPolicy } from 'strict-lint/engine';

const inventory = await collectFiles('/absolute/path/to/project');
const policy = await scanPolicy('/absolute/path/to/project', inventory.files);
const outcomes = await runChecks(plan(inventory.files, 'static'), myExecutor);
const diagnostics = outcomes.flatMap(outcome => diagnosticsFor(outcome, '/absolute/path/to/project'));
```

Every export and subpath is listed in the [library reference](../reference/library.md).

## Complete example

One script that runs both scans. Checked against this checkout: the fixture contains `src/index.ts`, `src/hello.ex`, and the script itself, and neither `tsc` nor `mix` is installed.

```js
// check.mjs
import { scan, compactReport, parseAdapters } from 'strict-lint';

// 1. Policy scan: no subprocesses, no analyzers required.
const policy = await scan({ cwd: process.cwd(), profile: 'policy' });
console.log('policy:', policy.exitCode, JSON.stringify(policy.summary));

// 2. Static scan with an explicitly trusted adapter config.
const adapters = parseAdapters({
  version: 1,
  adapters: [{
    language: 'Elixir',
    extensions: ['.ex', '.exs'],
    bin: 'mix',
    args: ['format', '--check-formatted', '{file}'],
    docs: 'https://hexdocs.pm/mix/Mix.Tasks.Format.html',
  }],
});
const staticReport = await scan({ cwd: process.cwd(), profile: 'static', adapters });
console.log(JSON.stringify(compactReport(staticReport), null, 2));
process.exitCode = 0;
```

Run it:

```sh
node check.mjs
```

Output:

```text
policy: 0 {"files":4,"passed":0,"failed":0,"unavailable":0,"advisories":0}
{
  "schemaVersion": 1,
  "checkedAt": "2027-01-02T05:00:41.405Z",
  "profile": "static",
  "scope": ".",
  "selection": { "mode": "all", "base": null, "noOp": false },
  "exitCode": 2,
  "incomplete": true,
  "summary": { "files": 5, "passed": 0, "failed": 0, "unavailable": 2, "advisories": 0 },
  "notes": [ "No static check selected for: TypeScript." ],
  "gaps": [ "missing_adapter_inputs", "tool_unavailable" ],
  "checks": [
    {
      "language": "JavaScript",
      "bin": "eslint",
      "scope": "files",
      "state": "unavailable",
      "outputTruncated": false,
      "installDocs": "https://eslint.org/docs/latest/use/getting-started",
      "label": "ESLint",
      "diagnostics": [],
      "omittedDiagnostics": 0,
      "detail": "eslint was not found on PATH."
    },
    {
      "language": "Elixir",
      "bin": "mix",
      "scope": "files",
      "state": "unavailable",
      "outputTruncated": false,
      "installDocs": "https://hexdocs.pm/mix/Mix.Tasks.Format.html",
      "label": "mix: src/hello.ex",
      "diagnostics": [],
      "omittedDiagnostics": 0,
      "detail": "mix was not found on PATH."
    }
  ],
  "findings": [],
  "omittedChecks": 0,
  "omittedFindings": 0
}
```

Read the two results together: the policy scan exits 0 because nothing was skipped, while the static scan exits 2 because two tools are missing and TypeScript has no `tsconfig.json` — that is [incomplete coverage](../learn/exit-codes.md), not a lint failure.

## Errors `scan()` raises

All of these are thrown before any file is read:

| Error | Condition |
| --- | --- |
| `Unknown profile.` | `profile` is not `policy`, `static`, or `runtime`. |
| `--runtime must be run from the project root …` | `profile: 'runtime'` with a `path` or `failOnAdvisory`. |
| `--base requires --changed …` | `base` without `changed`, or an empty ref. |
| `--changed does not accept --runtime or a path …` | `changed` with `runtime` or a `path`. |
| `--adapters requires --static …` | `adapters` with any other profile. |
| `--doctor needs a native profile.` | `doctor: true` with the policy profile. |
| `Run inside a project, or specify a project path below your home directory …` | the scan root is a filesystem root, or your home directory with scope `.`. |
| `Run native checks from a trusted project directory, not your home directory.` | a native profile with `cwd` at your home directory. |

The caller establishes trust before selecting a native profile. Do not expose unvalidated paths, adapters, or native execution to untrusted HTTP callers.
