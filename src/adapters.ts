import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export type Adapter = { language: string; extensions: string[]; filenames: string[]; bin: string; args: string[]; docs: string };
export type AdapterConfig = { version: 1; adapters: Adapter[] };

/** Validate and normalize an in-memory or parsed version 1 adapter configuration. */
export function parseAdapters(config: unknown): Adapter[] {
  if (typeof config !== 'object' || config === null ||
      (config as { version?: unknown }).version !== 1 ||
      !Array.isArray((config as { adapters?: unknown }).adapters) ||
      (config as { adapters: unknown[] }).adapters.length > 50) {
    throw new Error('Adapter config needs version: 1 and at most 50 adapters.');
  }
  const entries = (config as { adapters: Partial<Adapter>[] }).adapters;
  const strings = (value: unknown, pattern: RegExp, limit: number): value is string[] =>
    Array.isArray(value) && value.length <= limit && value.every(x => typeof x === 'string' && pattern.test(x));
  return entries.map((entry, index) => {
    const filenames = entry?.filenames ?? [];
    const extensions = entry?.extensions ?? [];
    if (!entry || typeof entry.language !== 'string' || !/^[\w+#. -]{1,60}$/.test(entry.language) ||
        typeof entry.bin !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(entry.bin) ||
        typeof entry.docs !== 'string' || !/^https:\/\/[^\s]+$/.test(entry.docs) || entry.docs.length > 500 ||
        !strings(extensions, /^\.[a-z0-9][a-z0-9_+-]{0,24}$/, 50) ||
        !strings(filenames, /^[a-zA-Z0-9_.-]{1,100}$/, 50) || (!extensions.length && !filenames.length) ||
        !strings(entry.args, /^[^\x00-\x1f\x7f]{0,500}$/, 60) || entry.args.filter(x => x === '{file}').length !== 1) {
      throw new Error(`Invalid adapter at index ${index}; see README for the version 1 schema.`);
    }
    return { language: entry.language, bin: entry.bin, docs: entry.docs, args: entry.args, extensions, filenames };
  });
}

export async function loadAdapters(path: string): Promise<Adapter[]> {
  const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  let config;
  try {
    const stat = await file.stat();
    const limit = 64 * 1024;
    if (!stat.isFile()) throw new Error('Adapter config must be a regular file.');
    if (stat.size > limit) throw new Error('Adapter config exceeds 64 KiB.');
    const data = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(data, 0, data.length, 0);
    if (bytesRead > limit) throw new Error('Adapter config exceeds 64 KiB.');
    config = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, bytesRead)));
  } finally { await file.close(); }
  return parseAdapters(config);
}
