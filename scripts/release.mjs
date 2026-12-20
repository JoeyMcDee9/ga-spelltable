// npm run release:win — builds the Windows installer, then publishes it as a GitHub release
// (tag v<version> from package.json) with latest.yml and the blockmap, which installed apps
// read to update themselves. Bump "version" in package.json first. Needs the gh CLI, logged in.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = `v${version}`;
const exe = `release/Archived-Historia-Setup-${version}.exe`;
const files = [exe, `${exe}.blockmap`, 'release/latest.yml'];
for (const f of files) if (!existsSync(f)) throw new Error(`Missing ${f}: run npm run dist:win first.`);
if (!readFileSync('release/latest.yml', 'utf8').includes(`version: ${version}`)) throw new Error('release/latest.yml is for another version.');

const gh = (...args) => execFileSync('gh', args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
let exists = true;
try {
  gh('release', 'view', tag);
} catch {
  exists = false;
}
if (exists) throw new Error(`Release ${tag} already exists: bump "version" in package.json.`);

const url = gh('release', 'create', tag, ...files, '--title', `Archived Historia ${version}`, '--notes', `Windows installer: Archived-Historia-Setup-${version}.exe. Installed copies update themselves on their next start.`, '--target', 'main');
console.log(`Published ${tag}: ${url}`);
