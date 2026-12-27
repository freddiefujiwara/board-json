// Verify `npm pack` output for board-json (03A2).
// Checks the tarball file list against an allowlist and, with --consumer,
// installs the real tarball into a throwaway consumer and smoke-tests it.
// Never publishes anything.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const REQUIRED_PACK_FILES = [
  'LICENSE',
  'README.md',
  'package.json',
  'src/index.mjs',
  'src/index.d.mts',
];

const ALLOWED_PACK_FILE = /^(LICENSE|README\.md|package\.json|src\/[A-Za-z0-9._-]+\.mjs|src\/index\.d\.mts|docs\/[A-Za-z0-9._-]+\.md)$/;

export function checkPackFiles(paths) {
  const errors = [];
  const set = new Set(paths);
  for (const required of REQUIRED_PACK_FILES) {
    if (!set.has(required)) errors.push(`pack is missing required file: ${required}`);
  }
  for (const p of paths) {
    if (!ALLOWED_PACK_FILE.test(p)) errors.push(`pack contains unexpected file: ${p}`);
  }
  return errors;
}

export function checkPackMeta(pack, pkg) {
  const errors = [];
  if (pack.name !== pkg.name) errors.push(`pack name ${pack.name} != package.json name ${pkg.name}`);
  if (pack.version !== pkg.version) errors.push(`pack version ${pack.version} != package.json version ${pkg.version}`);
  if ((pack.bundled ?? []).length) errors.push(`pack must not bundle dependencies: ${pack.bundled.join(', ')}`);
  return errors;
}

async function npm(args, cwd) {
  const { stdout } = await execFileAsync('npm', args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

export async function packDryRun(root) {
  const stdout = await npm(['pack', '--dry-run', '--json'], root);
  const [pack] = JSON.parse(stdout);
  return pack;
}

const CONSUMER_SMOKE = `
import assert from 'node:assert/strict';
import {
  validateBoard, normalizeAnimation, evaluateAnimation, staticAnimationState,
} from 'board-json';

// Fictional demo data only.
const v1 = validateBoard({ demo: true, schema: 1, objects: [
  { id: 'a', type: 'rect', x: 0, y: 0, w: 10, h: 10 },
] });
assert.equal(v1.objects.length, 1);

const v2 = validateBoard({ demo: true, schema: 2, objects: [
  { id: 'b', type: 'ellipse', x: 0, y: 0, w: 10, h: 10,
    animation: { durationMs: 1000, keyframes: [{ t: 0, opacity: 0 }, { t: 1000, opacity: 1 }] } },
] });
assert.equal(v2.objects[0].animation.durationMs, 1000);

const anim = normalizeAnimation({ durationMs: 1000, keyframes: [{ t: 0, opacity: 0 }, { t: 1000, opacity: 1 }] });
assert.equal(evaluateAnimation(anim, 0).opacity, 0);
assert.equal(evaluateAnimation(anim, 1000).opacity, 1);
assert.equal(staticAnimationState({}).opacity, 1);
console.log('consumer smoke OK');
`;

export async function consumerSmoke(root) {
  const packStdout = await npm(['pack', '--json'], root);
  const [pack] = JSON.parse(packStdout);
  const tarball = path.join(root, pack.filename);
  const consumer = await mkdtemp(path.join(tmpdir(), 'board-json-consumer-'));
  await writeFile(path.join(consumer, 'package.json'),
    JSON.stringify({ name: 'fictional-consumer', private: true, type: 'module' }));
  await npm(['install', '--offline', '--no-audit', '--no-fund', tarball], consumer);
  await writeFile(path.join(consumer, 'smoke.mjs'), CONSUMER_SMOKE);
  const { stdout } = await execFileAsync(process.execPath, ['smoke.mjs'], { cwd: consumer });
  return { pack, smoke: stdout.trim() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const errors = [];
  let pack;
  if (process.argv.includes('--consumer')) {
    const result = await consumerSmoke(root);
    pack = result.pack;
    console.log(result.smoke);
  } else {
    pack = await packDryRun(root);
  }
  errors.push(...checkPackMeta(pack, pkg));
  errors.push(...checkPackFiles(pack.files.map((f) => f.path)));
  console.log(`pack: ${pack.id} ${pack.entryCount} files, ${pack.size} bytes`);
  for (const f of pack.files) console.log(`  ${f.path}`);
  for (const e of errors) console.error(`error: ${e}`);
  console.log(errors.length ? `FAILED (${errors.length})` : 'OK');
  process.exitCode = errors.length ? 1 : 0;
}
