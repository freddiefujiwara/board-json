// Build a SHA-pinned preview for GitHub Pages.
// Output: dist/versions/<full-commit-sha>/{index.mjs,manifest.json,demo.html,demo-board.json}
// If src/index.mjs exists it (and sibling .mjs modules) is copied verbatim;
// otherwise a preview entry exporting only fictional demo data is generated,
// so the Pages pipeline can be verified before src lands. No validation
// logic lives here.
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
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

// Fetch previously published versions so old SHA-pinned URLs keep working
// after a new deploy replaces the whole Pages artifact. The published
// versions.json lists prior SHAs; each version's manifest lists its files.
export async function fetchPreviousVersions(baseUrl, fetchImpl = fetch) {
  const base = baseUrl.replace(/\/+$/, '');
  const indexRes = await fetchImpl(`${base}/versions.json`);
  if (!indexRes.ok) return [];
  const shas = await indexRes.json();
  const versions = [];
  for (const sha of Array.isArray(shas) ? shas : []) {
    if (!SHA_RE.test(sha)) continue;
    const manifestRes = await fetchImpl(`${base}/versions/${sha}/manifest.json`);
    if (!manifestRes.ok) continue;
    const manifest = await manifestRes.json();
    const files = {};
    for (const rel of manifest.files ?? []) {
      if (typeof rel !== 'string' || rel.includes('..')) continue;
      const res = await fetchImpl(`${base}/versions/${sha}/${rel}`);
      if (res.ok) files[rel] = await res.text();
    }
    if (files['index.mjs'] && files['manifest.json']) versions.push({sha, files});
  }
  return versions;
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

  files.push('manifest.json');
  const manifest = {
    name: 'board-json', commit: sha, entry: 'index.mjs', entrySource,
    demo: 'demo.html', demoBoard: 'demo-board.json', files: files.sort(),
  };
  await writeFile(path.join(versionDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const restored = [];
  for (const prev of previousVersions) {
    if (!SHA_RE.test(prev.sha) || prev.sha === sha) continue;
    for (const [rel, content] of Object.entries(prev.files)) {
      if (rel.includes('..')) continue;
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // On a real deploy (not PR CI), carry forward previously published
  // SHA-pinned versions; a fetch failure must not block the new version.
  let previousVersions = [];
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_EVENT_NAME !== 'pull_request') {
    const base = process.env.BOARD_JSON_PAGES_URL || 'https://freddiefujiwara.com/board-json';
    try { previousVersions = await fetchPreviousVersions(base); }
    catch (e) { console.warn(`previous versions not restored: ${e.message}`); }
  }
  const r = await build({ previousVersions });
  console.log(`built versions/${r.sha}/ (${r.manifest.entrySource}), restored ${r.restored.length} previous`);
}
