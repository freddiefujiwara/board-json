// Distribution preflight checks for board-json (03A2, wiring PR #16 into CI).
// Verifies the tree is safe to ship; never publishes anything.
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

export function checkPackageJson(pkg) {
  const errors = [];
  if (pkg.name !== 'board-json') errors.push(`package.json name must be board-json, got ${pkg.name}`);
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version ?? '')) errors.push(`package.json version is not semver: ${pkg.version}`);
  if (pkg.license !== 'MIT') errors.push(`package.json license must be MIT, got ${pkg.license}`);
  if (pkg.private) errors.push('package.json private must not be true for publishing');
  if (pkg.exports?.['.']?.import !== './src/index.mjs') errors.push('package.json exports["."].import must be ./src/index.mjs');
  if (pkg.exports?.['.']?.types !== './src/index.d.mts') errors.push('package.json exports["."].types must be ./src/index.d.mts');
  const repoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  if (repoUrl !== 'git+https://github.com/freddiefujiwara/board-json.git') {
    errors.push(`package.json repository.url must match the GitHub repo for trusted publishing, got ${repoUrl}`);
  }
  if (pkg.publishConfig?.access !== 'public') errors.push('package.json publishConfig.access must be public');
  const deps = Object.keys(pkg.dependencies ?? {});
  if (deps.length) errors.push(`package.json must stay dependency-free, got: ${deps.join(', ')}`);
  return errors;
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
    // This script and its test intentionally contain secret-like patterns.
    if (path.relative(root, p) === 'scripts/verify-distribution.mjs') continue;
    if (path.relative(root, p) === 'test/verify-distribution.test.mjs') continue;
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
  if (!(await exists(path.join(root, 'LICENSE')))) errors.push('LICENSE missing');
  const pkgPath = path.join(root, 'package.json');
  if (!(await exists(pkgPath))) {
    errors.push('package.json missing');
  } else {
    try {
      errors.push(...checkPackageJson(JSON.parse(await readFile(pkgPath, 'utf8'))));
    } catch (err) {
      errors.push(`package.json is not valid JSON: ${err.message}`);
    }
  }
  const entry = path.join(root, 'src/index.mjs');
  if (!(await exists(entry))) {
    errors.push('src/index.mjs missing');
  } else {
    const mod = await import(pathToFileURL(entry).href);
    for (const name of missingExports(Object.keys(mod))) {
      errors.push(`src/index.mjs missing export: ${name}`);
    }
  }
  if (!(await exists(path.join(root, 'src/index.d.mts')))) errors.push('src/index.d.mts missing');
  for (const dir of ['src', 'scripts', 'docs', 'demo', '.github']) {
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
