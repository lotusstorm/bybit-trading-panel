import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const publicDir = path.join(projectRoot, '.output', 'public');

const failures = [];
const warnings = [];

const fail = (message) => failures.push(message);
const warn = (message) => warnings.push(message);

const readText = (filePath) => readFileSync(filePath, 'utf8');
const existsFile = (filePath) => existsSync(filePath) && statSync(filePath).isFile();

const manifestPath = path.join(publicDir, 'manifest.json');
const indexPath = path.join(publicDir, 'index.html');
const backgroundPath = path.join(publicDir, 'background.js');

if (!existsSync(publicDir)) {
  fail('Missing .output/public. Run `bun run build:extension` first.');
}

if (!existsFile(manifestPath)) fail('Missing manifest.json in .output/public.');
if (!existsFile(indexPath)) fail('Missing index.html in .output/public.');
if (!existsFile(backgroundPath)) fail('Missing background.js in .output/public.');

let manifest = null;

if (existsFile(manifestPath)) {
  try {
    manifest = JSON.parse(readText(manifestPath));
  } catch (error) {
    fail(`manifest.json is not valid JSON: ${error.message}`);
  }
}

if (manifest) {
  if (manifest.manifest_version !== 3) {
    fail('manifest.json must use manifest_version 3.');
  }

  const sidePanelPath = manifest.side_panel?.default_path;
  if (!sidePanelPath) {
    fail('manifest.json must define side_panel.default_path.');
  } else if (!existsFile(path.join(publicDir, sidePanelPath))) {
    fail(`side_panel.default_path points to a missing file: ${sidePanelPath}`);
  }

  const serviceWorkerPath = manifest.background?.service_worker;
  if (!serviceWorkerPath) {
    fail('manifest.json must define background.service_worker.');
  } else if (!existsFile(path.join(publicDir, serviceWorkerPath))) {
    fail(`background.service_worker points to a missing file: ${serviceWorkerPath}`);
  }

  const hostPermissions = manifest.host_permissions ?? [];
  if (!hostPermissions.some((permission) => permission.startsWith('http://localhost:'))) {
    warn('host_permissions does not include localhost. Local API calls from the extension may fail.');
  }

  const extensionCsp = manifest.content_security_policy?.extension_pages ?? '';
  if (extensionCsp.includes("'unsafe-inline'")) {
    fail('Extension CSP must not allow unsafe-inline scripts.');
  }
}

if (existsFile(indexPath)) {
  const html = readText(indexPath);

  const inlineScripts = html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
  for (const [scriptTag, attrs] of inlineScripts) {
    if (/\bsrc=/i.test(attrs)) continue;

    const typeMatch = attrs.match(/\btype="([^"]+)"/i);
    const type = typeMatch?.[1]?.toLowerCase() ?? 'text/javascript';
    const isBlockedByMv3Csp = [
      '',
      'module',
      'text/javascript',
      'application/javascript',
      'importmap',
      'speculationrules',
    ].includes(type);

    if (isBlockedByMv3Csp) {
      fail(`index.html contains an inline script blocked by Chrome MV3 CSP (type="${type}"): ${scriptTag.slice(0, 100)}...`);
    }
  }

  if (html.includes('/_nuxt/')) {
    fail('index.html references /_nuxt/. Extension builds should use /assets/.');
  }

  const assetReferences = html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g);
  for (const [, assetPath] of assetReferences) {
    if (!existsFile(path.join(publicDir, assetPath))) {
      fail(`index.html references a missing asset: /${assetPath}`);
    }
  }
}

for (const message of warnings) {
  console.warn(`[extension:validate] Warning: ${message}`);
}

if (failures.length > 0) {
  for (const message of failures) {
    console.error(`[extension:validate] Error: ${message}`);
  }
  process.exit(1);
}

console.log('[extension:validate] Extension build looks good: .output/public');
