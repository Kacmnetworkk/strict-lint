import { posix } from 'node:path';
import { languageOf, type Job, type Language, type Outcome } from './engine.js';

export type Gap = 'file_limit' | 'no_files' | 'policy_files_skipped' | 'policy_advisory_limit' |
  'no_native_checks' | 'missing_adapter_inputs' | 'project_file_limit' | 'job_limit' | 'tool_unavailable' | 'unsupported_files' | 'files_without_project';

const projectInput: Record<string, { bin: string; manifest: RegExp }> = {
  Rust: { bin: 'cargo', manifest: /(?:^|\/)Cargo\.toml$/ },
  TypeScript: { bin: 'tsc', manifest: /(?:^|\/)tsconfig\.json$/ },
  'C#': { bin: 'dotnet', manifest: /\.(?:slnx?|csproj)$/ },
  Go: { bin: 'go', manifest: /(?:^|\/)go\.mod$/ },
};

// A project job must not make unrelated files of the same language look covered.
// This is a conservative directory check, not an interpretation of build configuration.
export function filesWithoutProject(files: string[], manifests: string[], jobs: Job[]) {
  const dirs = new Map(Object.entries(projectInput).map(([language, { bin, manifest }]) => [language,
    jobs.some(job => job.language === language && job.bin === bin && job.scope === 'project')
      ? new Set(manifests.filter(file => manifest.test(file)).map(file => posix.dirname(file))) : null]));
  return files.filter(file => {
    const roots = dirs.get(languageOf(file) ?? '');
    if (!roots?.size) return false;
    for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
      if (roots.has(dir)) return false;
      if (dir === '.') return true;
    }
  });
}

export function nativeCoverage(files: string[], profile: 'static' | 'runtime', jobs: Job[], outcomes: Outcome[]) {
  const languages = [...new Set([...files.map(languageOf), ...jobs.map(job => job.language)].filter((x): x is Language => x !== undefined))].sort();
  const rows = languages.map(language => {
    const planned = jobs.filter(job => job.language === language).length;
    const results = outcomes.filter(result => result.job.language === language);
    const passed = results.filter(result => result.state === 'passed').length;
    const failed = results.filter(result => result.state === 'failed').length;
    const unavailable = results.filter(result => result.state === 'unavailable').length;
    const notRun = planned - results.length;
    const hasAdapter = profile === 'static' || ['Rust', 'Java', 'C++', 'C#', 'Python', 'Ada'].includes(language);
    const status = planned === 0 ? hasAdapter ? 'not_configured' : 'not_applicable' :
      notRun || unavailable ? 'incomplete' : 'completed';
    return { language, status, planned, passed, failed, unavailable, notRun };
  });
  return rows;
}
