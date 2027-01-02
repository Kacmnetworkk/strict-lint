# Exit codes

CI needs one number that says whether a run is safe to merge. Strict Lint uses three exit codes, and the reason a run exits 2 is almost always a coverage problem rather than a failure.

## The problem: zero failures, red pipeline

A pipeline fails while the log shows `0 failed`. The run was incomplete: a tool was missing, discovery hit a limit, or no checks were selected. Treating that as success would merge unchecked code; treating it as a lint failure would blame the wrong thing. The exit codes below separate the two.

## The three codes

**Exit 0:** selected checks completed without blocking findings, or changed selection was empty. **Exit 1:** a native check failed or an advisory was explicitly gated. **Exit 2:** usage error or incomplete coverage. If both a finding and a coverage gap occur, `2` takes precedence; both remain in the report.

In the implementation, `incomplete` (any entry in `coverage.gaps`) decides 2 first, then failed checks or a gated advisory decide 1, and everything else is 0. Usage errors — an unknown flag, two profiles, a path outside the project — are caught before any scan and also exit 2.

## What each code looks like in practice

Verified against this checkout's build:

```sh
strict-lint --help              # exit 0, prints usage
strict-lint --badflag           # exit 2: Strict Lint: Unknown option '--badflag' …
strict-lint                     # exit 2 here, because a policy file was skipped (gap: policy_files_skipped)
strict-lint --doctor            # exit 2 when any analyzer is missing (gap: tool_unavailable)
```

An empty `--changed` selection is a no-op, not a project-wide pass, and exits 0: there is nothing to check and no gap. A `--json` report whose `diagnostics` array is empty is not a pass on its own — read `exitCode`, `incomplete`, `summary`, and `coverage.gaps` together. The full field list is in [report fields](../reference/cli.md#report-fields).

## What this unlocks

Every gap that can force exit 2 is enumerated in [coverage semantics](coverage-semantics.md), and the bounds that make checks complete instead of hanging are in [native worker behavior](native-worker.md). The trust boundary for the checks behind these codes is the [trust model](trust-model.md).
