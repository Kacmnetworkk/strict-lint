import { languageOf, type Job, type Language, type Outcome } from './engine.js';

export type Gap = 'file_limit' | 'no_files' | 'policy_files_skipped' | 'policy_advisory_limit' |
  'no_native_checks' | 'missing_adapter_inputs' | 'project_file_limit' | 'job_limit' | 'tool_unavailable';

export function nativeCoverage(files: string[], profile: 'static' | 'runtime', jobs: Job[], outcomes: Outcome[]) {
  const languages = [...new Set([...files.map(languageOf), ...jobs.map(job => job.language)].filter((x): x is Language => x !== undefined))].sort();
  const rows = languages.map(language => {
    const planned = jobs.filter(job => job.language === language).length;
    const results = outcomes.filter(result => result.job.language === language);
    const passed = results.filter(result => result.state === 'passed').length;
    const failed = results.filter(result => result.state === 'failed').length;
    const unavailable = results.filter(result => result.state === 'unavailable').length;
    const notRun = planned - results.length;
    const hasAdapter = profile === 'static' || (language !== 'HTML' && language !== 'TypeScript');
    const status = planned === 0 ? hasAdapter ? 'not_configured' : 'not_applicable' :
      notRun || unavailable ? 'incomplete' : 'completed';
    return { language, status, planned, passed, failed, unavailable, notRun };
  });
  return rows;
}
