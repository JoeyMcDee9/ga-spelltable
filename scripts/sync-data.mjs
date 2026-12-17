// Copy the latest card index and card details from a ga-scanner checkout (which rebuilds
// them from the Grand Archive API). Usage: npm run sync-data [-- <path to ga-scanner>]
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const src = resolve(process.argv[2] ?? '../ga-scanner', 'public', 'index');
for (const f of ['cards-v1.json', 'cards-meta-v1.json']) {
  const from = join(src, f);
  if (!existsSync(from)) {
    console.error(`Missing ${from}`);
    process.exit(1);
  }
  copyFileSync(from, join('public', 'index', f));
  console.log(`${f}: ${(statSync(from).size / 1e6).toFixed(1)} MB`);
}
