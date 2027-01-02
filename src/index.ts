/**
 * Strict Lint library toolkit.
 *
 * High-level scans are available here; focused building blocks are available
 * both from this entry point and through module subpaths such as
 * `strict-lint/engine` and `strict-lint/adapters`.
 */
export { scan, compactReport } from './core-api.js';
export type { ScanOptions, ScanReport } from './core-api.js';

export { sarifReport } from './reporters.js';

export { loadAdapters, parseAdapters } from './adapters.js';
export type { Adapter, AdapterConfig } from './adapters.js';

export { collectChangedFiles } from './changed.js';

export { filesWithoutProject, nativeCoverage } from './coverage.js';
export type { Gap } from './coverage.js';

export { diagnosticsFor } from './diagnostics.js';
export type { Diagnostic } from './diagnostics.js';

export {
  cleanLine, collectFiles, collectProjectFiles, collectSelectedFiles, cryptoFindings,
  languageOf, maxJobs, plan, readCandidate, runChecks, scanPolicy,
} from './engine.js';
export type { Exec, Finding, Job, Language, Outcome, Profile } from './engine.js';

export { corePath, nativeExec } from './native.js';

export { inspectTools, installDocs } from './tools.js';

export { serveMcp } from './mcp.js';
