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

const readPngDimensions = (filePath) => {
  const buf = readFileSync(filePath);
  if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};

const validateIconMap = (label, iconMap) => {
  if (!iconMap || typeof iconMap !== 'object') return;
  for (const [sizeKey, relPath] of Object.entries(iconMap)) {
    const expected = Number(sizeKey);
    const fullPath = path.join(publicDir, String(relPath));
    if (!existsFile(fullPath)) {
      fail(`${label}.${sizeKey} points to a missing file: ${relPath}`);
      continue;
    }
    if (String(relPath).toLowerCase().endsWith('.png')) {
      const dims = readPngDimensions(fullPath);
      if (!dims) {
        fail(`${label}.${sizeKey} is not a valid PNG file: ${relPath}`);
      } else if (Number.isFinite(expected) && (dims.width !== expected || dims.height !== expected)) {
        fail(`${label}.${sizeKey} has dimensions ${dims.width}x${dims.height}, expected ${expected}x${expected}: ${relPath}`);
      }
    }
  }
};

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

  validateIconMap('manifest.icons', manifest.icons);
  validateIconMap('manifest.action.default_icon', manifest.action?.default_icon);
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

  const inlineConfigScript = path.join(publicDir, 'assets', 'inline-script-0.js');
  if (existsFile(inlineConfigScript)) {
    const configJs = readText(inlineConfigScript);
    if (/apiBase\s*:\s*["']\s*["']/.test(configJs)) {
      fail('public.apiBase is empty in extension build. Set API_BASE=http://localhost:3000 before building.');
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
