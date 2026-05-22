import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const publicDir = path.join(projectRoot, '.output', 'public');
const outputZip = path.join(projectRoot, '.output', 'bybit-trading-panel-extension.zip');

if (!existsSync(path.join(publicDir, 'manifest.json'))) {
  console.error('[extension:package] Missing extension build. Run `pnpm run build:extension` first.');
  process.exit(1);
}

rmSync(outputZip, { force: true });

const result = spawnSync('zip', ['-qr', outputZip, '.'], {
  cwd: publicDir,
  stdio: 'inherit'
});

if (result.error) {
  console.error(`[extension:package] Failed to start zip: ${result.error.message}`);
  process.exit(1);
}

if (result.status !== 0) {
  console.error('[extension:package] zip failed.');
  process.exit(result.status ?? 1);
}

console.log(`[extension:package] Created ${path.relative(projectRoot, outputZip)}`);
