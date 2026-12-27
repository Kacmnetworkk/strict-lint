import { once } from 'node:events';
import { realpath, stat } from 'node:fs/promises';
import { parse } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { compactReport, scan, type ScanOptions } from './core-api.js';
import { cleanLine } from './engine.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26'];
const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const limit = 64 * 1024;

/** Local stdio transport only; the client cannot switch roots or configure executables. */
export async function serveMcp(cwd: string, allowNative: boolean, adapters?: string) {
  const root = await realpath(cwd);
  const home = await realpath(homedir()).catch(() => homedir());
  const identity = await stat(root, { bigint: true });
  if (root === parse(root).root || root === home || !identity.isDirectory()) throw new Error('MCP requires a project directory, not a home or filesystem root.');
  const profiles = allowNative ? ['policy', 'static'] : ['policy'];
  const properties = { profile: { type: 'string', enum: profiles }, path: { type: 'string', maxLength: 4096 },
    ...(allowNative ? { changed: { type: 'boolean' }, base: { type: 'string', maxLength: 4096 }, doctor: { type: 'boolean' } } : {}),
    failOnAdvisory: { type: 'boolean' } };
  const tool = {
    name: 'lint_project',
    description: 'Check files in the configured local project. Exit 2 means incomplete; exit 1 means findings gated or checks failed. Policy mode needs no linters. Doctor checks tool presence only.',
    inputSchema: { type: 'object', properties, additionalProperties: false },
  };
  let initializing = false;
  let ready = false;
  const send = async (response: unknown) => {
    if (!process.stdout.write(`${JSON.stringify(response)}\n`)) await once(process.stdout, 'drain');
  };
  const error = (id: string | number | null, code: number, message: string) => send({ jsonrpc: '2.0', id, error: { code, message } });
  async function handle(line: Buffer) {
    if (!line.length) return;
    let msg: unknown;
    try { msg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line)); }
    catch { await error(null, -32700, 'Parse error'); return; }
    if (!record(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
        ('id' in msg && typeof msg.id !== 'string' && !(typeof msg.id === 'number' && Number.isSafeInteger(msg.id)))) {
      await error(null, -32600, 'Invalid request'); return;
    }
    if (!('id' in msg)) {
      if (initializing && msg.method === 'notifications/initialized') ready = true;
      return;
    }
    const id = msg.id as string | number;
    const result = (value: unknown) => send({ jsonrpc: '2.0', id, result: value });
    if (msg.method === 'ping') { await result({}); return; }
    if (msg.method === 'initialize') {
      if (initializing || !record(msg.params) || typeof msg.params.protocolVersion !== 'string') {
        await error(id, -32602, 'Invalid initialize parameters'); return;
      }
      initializing = true;
      await result({ protocolVersion: protocols.includes(msg.params.protocolVersion) ? msg.params.protocolVersion : protocols[0],
        capabilities: { tools: {} }, serverInfo: { name: 'strict-lint', version } });
      return;
    }
    if (!ready) { await error(id, -32002, 'Server is not initialized'); return; }
    if (msg.method === 'tools/list') { await result({ tools: [tool] }); return; }
    if (msg.method !== 'tools/call') { await error(id, -32601, 'Method not found'); return; }
    const params = msg.params;
    if (!record(params) || params.name !== tool.name) { await error(id, -32602, 'Unknown tool'); return; }
    const args = params.arguments === undefined ? {} : params.arguments;
    if (!record(args) || Object.entries(args).some(([key, value]) => {
      if (!Object.hasOwn(properties, key)) return true;
      const field = properties[key as keyof typeof properties]!;
      return typeof value !== field.type || (typeof value === 'string' && (value.length > 4096 || value.includes('\0') || (key === 'profile' && !profiles.includes(value))));
    })) { await error(id, -32602, 'Invalid tool arguments or native execution is not enabled'); return; }
    const opts = args as Pick<ScanOptions, 'profile' | 'path' | 'changed' | 'base' | 'failOnAdvisory' | 'doctor'>;
    const profile = opts.profile ?? (opts.doctor ? 'static' : 'policy');
    try {
      const current = await stat(root, { bigint: true });
      if (current.dev !== identity.dev || current.ino !== identity.ino || await realpath(root) !== root) {
        throw new Error('MCP project root changed; restart the server and verify project trust.');
      }
      const report = await scan({ ...opts, cwd: root, profile, adapters: profile === 'static' ? adapters : undefined });
      await result({ content: [{ type: 'text', text: JSON.stringify(compactReport(report)) }] });
    } catch (err) {
      await result({ isError: true, content: [{ type: 'text', text: cleanLine(err instanceof Error ? err.message : String(err)).slice(0, 500) }] });
    }
  }

  let pending: Buffer[] = [];
  let bytes = 0;
  let discard = false;
  for await (const chunk of process.stdin) {
    const data: Buffer = chunk;
    let start = 0;
    while (start < data.length) {
      const end = data.indexOf(10, start);
      const part = data.subarray(start, end === -1 ? data.length : end);
      if (!discard) {
        bytes += part.length;
        if (bytes > limit) {
          pending = [];
          discard = true;
          await error(null, -32700, 'Message exceeds 64 KiB');
        } else if (part.length) pending.push(part);
      }
      if (end === -1) break;
      if (!discard) await handle(Buffer.concat(pending, bytes));
      bytes = 0;
      discard = false;
      pending = [];
      start = end + 1;
    }
  }
}
