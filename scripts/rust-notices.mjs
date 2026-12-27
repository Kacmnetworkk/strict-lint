// Regenerate the packaged notices after updating Cargo.lock:
// node scripts/rust-notices.mjs > THIRD_PARTY_NOTICES.txt
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const { packages } = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version', '1'], { encoding: 'utf8' }));
console.log('Strict Lint Rust runner: third-party notices\n');
console.log('The Rust standard library is distributed under MIT or Apache-2.0.');
console.log('Source and notices: https://github.com/rust-lang/rust\n');
for (const [index, pkg] of packages.filter(item => item.source).entries()) {
  if (index > 0) console.log();
  const dir = dirname(pkg.manifest_path);
  console.log(`=== ${pkg.name} ${pkg.version} (${pkg.license}) ===`);
  console.log(pkg.repository ?? `https://crates.io/crates/${pkg.name}`);
  // These dependencies offer MIT; include their MIT text plus any additional notices.
  const notices = readdirSync(dir).filter(name => /^(?:license[-_]mit|license[-_]unicode|copyright|notice)(?:\..*)?$/i.test(name));
  if (!notices.some(name => /^license[-_]mit/i.test(name))) {
    // r-efi is a UEFI-only dependency and its crate does not ship standalone license files.
    if (pkg.name !== 'r-efi') throw new Error(`Review redistributed license for ${pkg.name}`);
    console.log('UEFI-only dependency, not included in the supported native binary. See upstream for notices.');
  }
  for (const name of notices) console.log(`\n${name}\n${readFileSync(join(dir, name), 'utf8').trimEnd()}`);
}
