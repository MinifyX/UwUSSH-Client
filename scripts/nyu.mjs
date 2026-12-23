// Nyu's painted poses for a build: apps/desktop/public/nyu (filled by CI's nyu-assets step, or
// by hand from a Nyu checkout's assets/) is copied to UwUKeygen and the setup. Without the poses
// a build has no Nyu, which a release must not ship by accident: this fails, or with --warn
// (CI on main, before the secret NYU_TOKEN exists) prints a warning.
//
//   node scripts/nyu.mjs [--warn]

import { cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const poses = join(root, 'apps/desktop/public/nyu');

if (!existsSync(join(poses, 'uwu.json'))) {
  const message = `No Nyu poses in ${poses}: the build would have no Nyu. Copy the Nyu repo's assets/ there (CI: secret NYU_TOKEN).`;
  if (process.argv.includes('--warn')) {
    console.log(`::warning::${message}`);
    process.exit(0);
  }
  console.error(`\n✗ ${message}`);
  process.exit(1);
}
for (const app of ['keygen', 'setup']) {
  cpSync(poses, join(root, `apps/${app}/public/nyu`), { recursive: true });
}
