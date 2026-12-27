// Distribution preflight checks for board-json.
// Deliberately does NOT read or modify package configuration beyond
// reporting whether package.json exists yet (that work is separate).
// No publishing happens here: this only verifies the tree is safe to ship.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REQUIRED_EXPORTS = [
  'validateBoard', 'parseBoard', 'prepareBoard', 'renderBoard',
  'normalizeAnimation', 'evaluateAnimation', 'staticAnimationState',
];

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /#share=[A-Za-z0-9_-]{8,}/,
  /#magic=[A-Za-z0-9_-]{8,}/,
  /\b(?:api[_-]?key|access[_-]?token|secret|password)\s*[:=]\s*['"][^'"]{8,}['"]/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{20,}\b/,
];

export function findSecretLike(text) {
  return SECRET_PATTERNS.filter((re) => re.test(text)).map((re) => re.source);
}

export function missingExports(names) {
  const set = new Set(names);
  return REQUIRED_EXPORTS.filter((n) => !set.has(n));
}

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function scanDir(dir, root, errors) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { await scanDir(p, root, errors); continue; }
    if (!/\.(mjs|js|json|md|html|yml|yaml)$/.test(e.name)) continue;
    const text = await readFile(p, 'utf8');
    for (const hit of findSecretLike(text)) {
      errors.push(`secret-like pattern in ${path.relative(root, p)}: ${hit}`);
    }
  }
}

export async function runChecks(root) {
  const errors = [];
  const warnings = [];
  if (!(await exists(path.join(root, 'README.md')))) errors.push('README.md missing');
  const entry = path.join(root, 'src/index.mjs');
  if (!(await exists(entry))) {
    errors.push('src/index.mjs missing');
  } else {
    const mod = await import(pathToFileURL(entry).href);
    for (const name of missingExports(Object.keys(mod))) {
      errors.push(`src/index.mjs missing export: ${name}`);
    }
  }
  if (!(await exists(path.join(root, 'package.json')))) {
    warnings.push('package.json not present yet (separate npm configuration work)');
  }
  if (!(await exists(path.join(root, 'LICENSE')))) {
    warnings.push('LICENSE not present yet; decide before publishing');
  }
  for (const dir of ['src', 'scripts', 'docs', 'demo']) {
    await scanDir(path.join(root, dir), root, errors);
  }
  return { errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { errors, warnings } = await runChecks(root);
  for (const w of warnings) console.log(`warning: ${w}`);
  for (const e of errors) console.error(`error: ${e}`);
  console.log(errors.length ? `FAILED (${errors.length})` : 'OK');
  process.exitCode = errors.length ? 1 : 0;
}
