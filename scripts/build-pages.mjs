// Build a SHA-pinned preview for GitHub Pages.
// Output: dist/versions/<full-commit-sha>/{index.mjs,manifest.json,demo.html,demo-board.json}
// If src/index.mjs exists it (and sibling .mjs modules) is copied verbatim;
// otherwise a preview entry exporting only fictional demo data is generated,
// so the Pages pipeline can be verified before src lands. No validation
// logic lives here.
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveSha(env = process.env) {
  const sha = env.BOARD_JSON_SHA || env.GITHUB_SHA ||
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`not a full commit SHA: ${sha}`);
  return sha;
}

async function listMjs(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await listMjs(p, base));
    else if (e.name.endsWith('.mjs')) out.push(path.relative(base, p));
  }
  return out.sort();
}

const SHA_RE = /^[0-9a-f]{40}$/;
// A relative file path inside versions/<sha>/: plain segments only
// (no "." / ".." segments, no absolute path, no backslash, no empty segment).
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const HEX256_RE = /^[0-9a-f]{64}$/;
export const DEFAULT_FETCH_TIMEOUT_MS = 15000;

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

export function isSafeRel(rel) {
  return typeof rel === 'string' &&
    rel.split('/').every(seg => SEGMENT_RE.test(seg) && seg !== '.' && seg !== '..');
}

// One GET with a per-request timeout. Network errors and timeouts reject.
async function fetchBytes(url, fetchImpl, timeoutMs) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, status: res.status, body: Buffer.from(await res.arrayBuffer()) };
}

// Fetch previously published versions so old SHA-pinned URLs keep working
// after a new deploy replaces the whole Pages artifact. The published
// versions.json lists prior SHAs; each version's manifest lists its files
// and, for builds since 01-2B, their sha256 hashes.
//
// Fail closed: only a 404 on versions.json (first deploy, no index yet)
// means "nothing to restore". Any other failure (non-404 status, timeout,
// network error, malformed index or manifest, a listed file missing, a hash
// mismatch) throws, so the build fails, the deploy job does not run, and
// the currently published site keeps all of its old versions.
export async function fetchPreviousVersions(baseUrl, { fetchImpl = fetch, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS } = {}) {
  const base = baseUrl.replace(/\/+$/, '');
  const index = await fetchBytes(`${base}/versions.json`, fetchImpl, timeoutMs);
  if (index.status === 404) return [];
  if (!index.ok) throw new Error(`versions.json: HTTP ${index.status}`);
  const shas = JSON.parse(index.body.toString('utf8'));
  if (!Array.isArray(shas)) throw new Error('versions.json: not an array');
  const versions = [];
  for (const sha of shas) {
    if (!SHA_RE.test(sha)) throw new Error(`versions.json: invalid SHA ${JSON.stringify(sha)}`);
    versions.push(await fetchVersion(base, sha, fetchImpl, timeoutMs));
  }
  return versions;
}

async function fetchVersion(base, sha, fetchImpl, timeoutMs) {
  const get = async rel => {
    const r = await fetchBytes(`${base}/versions/${sha}/${rel}`, fetchImpl, timeoutMs);
    if (!r.ok) throw new Error(`${sha}/${rel}: HTTP ${r.status}`);
    return r.body;
  };
  const manifestBytes = await get('manifest.json');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest?.commit !== sha) throw new Error(`${sha}/manifest.json: commit mismatch`);
  const list = manifest.files;
  if (!Array.isArray(list) || !list.every(isSafeRel) || new Set(list).size !== list.length ||
      !list.includes('index.mjs') || !list.includes('manifest.json')) {
    throw new Error(`${sha}/manifest.json: invalid file list`);
  }
  // Versions published before 01-2B carry no hashes; they stay restorable
  // as-is (every listed file must still be present).
  const hashes = manifest.hashes;
  if (hashes !== undefined) {
    const valid = hashes !== null && typeof hashes === 'object' && !Array.isArray(hashes) &&
      Object.keys(hashes).sort().join('\n') === list.filter(f => f !== 'manifest.json').sort().join('\n') &&
      Object.values(hashes).every(h => typeof h === 'string' && HEX256_RE.test(h));
    if (!valid) throw new Error(`${sha}/manifest.json: invalid hashes`);
  }
  const files = { 'manifest.json': manifestBytes };
  for (const rel of list) {
    if (rel === 'manifest.json') continue;
    const body = await get(rel);
    if (hashes && sha256(body) !== hashes[rel]) throw new Error(`${sha}/${rel}: sha256 mismatch`);
    files[rel] = body;
  }
  return { sha, files };
}

export async function build({ sha = resolveSha(), outDir = path.join(root, 'dist'), srcDir = path.join(root, 'src'), previousVersions = [] } = {}) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`not a full commit SHA: ${sha}`);
  const versionDir = path.join(outDir, 'versions', sha);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(versionDir, { recursive: true });

  const files = [];
  let entrySource = 'preview';
  try {
    await stat(path.join(srcDir, 'index.mjs'));
    for (const rel of await listMjs(srcDir)) {
      await mkdir(path.dirname(path.join(versionDir, rel)), { recursive: true });
      await cp(path.join(srcDir, rel), path.join(versionDir, rel));
      files.push(rel);
    }
    entrySource = 'src';
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    await writeFile(path.join(versionDir, 'index.mjs'),
      `// Preview entry generated for ${sha}; src/index.mjs was not present at build time.\n` +
      `export const buildInfo = Object.freeze({ commit: ${JSON.stringify(sha)}, entrySource: "preview" });\n` +
      `export const demoBoard = Object.freeze({ schema: 1, demo: true, objects: [\n` +
      `  { id: "card", type: "rect", x: 60, y: 60, w: 460, h: 120, color: "#E8F1FB" },\n` +
      `  { id: "label", type: "text", x: 88, y: 96, w: 404, h: 34, text: "点検：3件中2件完了" }\n]});\n`);
    files.push('index.mjs');
  }

  const demoBoard = await readFile(path.join(root, 'demo', 'demo-board.json'), 'utf8');
  JSON.parse(demoBoard);
  await writeFile(path.join(versionDir, 'demo-board.json'), demoBoard);
  files.push('demo-board.json');

  const demoHtml = (await readFile(path.join(root, 'demo', 'index.html'), 'utf8'))
    .replaceAll('__COMMIT_SHA__', sha);
  await writeFile(path.join(versionDir, 'demo.html'), demoHtml);
  files.push('demo.html');

  // The demo script is a separate file so the demo page CSP
  // (script-src 'self') allows it; an inline module would be blocked.
  const demoScript = await readFile(path.join(root, 'demo', 'demo.mjs'), 'utf8');
  await writeFile(path.join(versionDir, 'demo.mjs'), demoScript);
  files.push('demo.mjs');

  // sha256 of every published file except the manifest itself, so the next
  // deploy can verify integrity before carrying this version forward.
  const hashes = {};
  for (const rel of [...files].sort()) hashes[rel] = sha256(await readFile(path.join(versionDir, rel)));
  files.push('manifest.json');
  const manifest = {
    name: 'board-json', commit: sha, entry: 'index.mjs', entrySource,
    demo: 'demo.html', demoBoard: 'demo-board.json', files: files.sort(), hashes,
  };
  await writeFile(path.join(versionDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const restored = [];
  for (const prev of previousVersions) {
    if (!SHA_RE.test(prev.sha)) throw new Error(`previous version: invalid SHA ${JSON.stringify(prev.sha)}`);
    if (prev.sha === sha) continue;
    for (const [rel, content] of Object.entries(prev.files)) {
      if (!isSafeRel(rel)) throw new Error(`previous version ${prev.sha}: unsafe path ${JSON.stringify(rel)}`);
      const dest = path.join(outDir, 'versions', prev.sha, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, content);
    }
    restored.push(prev.sha);
  }
  const allShas = [sha, ...restored.sort()];
  await writeFile(path.join(outDir, 'versions.json'), JSON.stringify(allShas, null, 2) + '\n');

  await writeFile(path.join(outDir, '.nojekyll'), '');
  await writeFile(path.join(outDir, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>Board JSON preview</title>` +
    `<p>Board JSON preview build <code>${sha}</code></p>` +
    `<p><a href="versions/${sha}/demo.html">demo</a> · <a href="versions/${sha}/manifest.json">manifest</a></p>` +
    (restored.length ? `<p>Previous: ${restored.map(s => `<a href="versions/${s}/demo.html">${s.slice(0, 7)}</a>`).join(' · ')}</p>` : '') + '\n');
  return { sha, versionDir, manifest, restored };
}

// On a real deploy (not PR CI), carry forward previously published
// SHA-pinned versions. A fetch or integrity failure is fatal: the build
// fails, the deploy job does not run, and the published site is untouched.
export async function main(env = process.env, { fetchImpl = fetch, buildImpl = build, log = console.log } = {}) {
  let previousVersions = [];
  if (env.GITHUB_ACTIONS && env.GITHUB_EVENT_NAME !== 'pull_request') {
    const base = env.BOARD_JSON_PAGES_URL || 'https://freddiefujiwara.com/board-json';
    const timeoutMs = Number(env.BOARD_JSON_FETCH_TIMEOUT_MS) || DEFAULT_FETCH_TIMEOUT_MS;
    previousVersions = await fetchPreviousVersions(base, { fetchImpl, timeoutMs });
  }
  const r = await buildImpl({ previousVersions });
  log(`built versions/${r.sha}/ (${r.manifest.entrySource}), restored ${r.restored.length} previous`);
  return r;
}

// CLI entry; main() itself is covered by tests with injected env/fetch.
/* node:coverage ignore next */
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
