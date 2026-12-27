import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo = new URL('../', import.meta.url);
const target = new URL('target/npm/', repo);
const cargo = spawnSync('cargo', ['build', '--locked', '--release', '--target-dir', fileURLToPath(target)], { cwd: repo, stdio: 'inherit' });
if (cargo.error || cargo.status !== 0) {
  console.error(cargo.error?.message ?? 'Rust core build failed. Install Rust and Cargo (https://rustup.rs/).');
  process.exit(1);
}
const suffix = process.platform === 'win32' ? '.exe' : '';
mkdirSync(new URL('dist/', repo), { recursive: true });
copyFileSync(new URL(`release/strict-lint-core${suffix}`, target), new URL(`dist/strict-lint-core-${process.platform}-${process.arch}${suffix}`, repo));
