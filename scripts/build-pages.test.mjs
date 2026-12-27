import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, fetchPreviousVersions, isSafeRel, main, resolveSha, sha256, DEFAULT_FETCH_TIMEOUT_MS } from './build-pages.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const BASE = 'https://example.test/board-json';

const tmp = () => mkdtemp(path.join(tmpdir(), 'board-json-pages-'));

// Fake Pages site: url -> Buffer/string body, or a number HTTP status.
function site(pages) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const v = pages[url];
    if (v === undefined) return { ok: false, status: 404 };
    if (typeof v === 'number') return { ok: v >= 200 && v < 300, status: v };
    if (v instanceof Error) throw v;
    const buf = Buffer.isBuffer(v) ? v : Buffer.from(typeof v === 'string' ? v : JSON.stringify(v));
    return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  };
  return { fetchImpl, calls };
}

// Serve a built dist/ directory as a fake Pages site.
async function serveDist(dist) {
  const pages = {};
  const walk = async (dir, rel = '') => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(dir, e.name), r);
      else pages[`${BASE}/${r}`] = await readFile(path.join(dir, e.name));
    }
  };
  await walk(dist);
  return pages;
}

function legacyVersion(sha, extra = {}) {
  return {
    [`${BASE}/versions.json`]: [sha],
    [`${BASE}/versions/${sha}/manifest.json`]: { commit: sha, files: ['demo.html', 'index.mjs', 'manifest.json'] },
    [`${BASE}/versions/${sha}/index.mjs`]: 'export const old = true;\n',
    [`${BASE}/versions/${sha}/demo.html`]: '<p>old</p>\n',
    ...extra,
  };
}

test('preview build is SHA-pinned with manifest and demo', async () => {
  const outDir = await tmp();
  const { manifest } = await build({ sha: SHA, outDir, srcDir: path.join(outDir, 'no-src') });
  assert.equal(manifest.commit, SHA);
  assert.equal(manifest.entrySource, 'preview');
  const entry = await readFile(path.join(outDir, 'versions', SHA, 'index.mjs'), 'utf8');
  assert.match(entry, /demoBoard/);
  const demo = await readFile(path.join(outDir, 'versions', SHA, 'demo.html'), 'utf8');
  assert.match(demo, new RegExp(SHA));
  assert.doesNotMatch(demo, /__COMMIT_SHA__/);
  // CSP script-src 'self' requires an external demo script, not inline code.
  assert.match(demo, /<script type="module" src="\.\/demo\.mjs"><\/script>/);
  const demoScript = await readFile(path.join(outDir, 'versions', SHA, 'demo.mjs'), 'utf8');
  assert.match(demoScript, /import\('\.\/index\.mjs'\)/);
  assert(manifest.files.includes('demo.mjs'));
});

test('manifest records sha256 of every file except itself', async () => {
  const outDir = await tmp();
  const { manifest } = await build({ sha: SHA, outDir, srcDir: path.join(outDir, 'no-src') });
  assert.deepEqual(Object.keys(manifest.hashes).sort(), manifest.files.filter(f => f !== 'manifest.json'));
  for (const [rel, h] of Object.entries(manifest.hashes)) {
    assert.equal(h, sha256(await readFile(path.join(outDir, 'versions', SHA, rel))));
  }
  const written = JSON.parse(await readFile(path.join(outDir, 'versions', SHA, 'manifest.json'), 'utf8'));
  assert.deepEqual(written.hashes, manifest.hashes);
});

test('src modules are copied verbatim when present', async () => {
  const t = await tmp();
  const srcDir = path.join(t, 'src');
  await mkdir(path.join(srcDir, 'lib'), { recursive: true });
  await writeFile(path.join(srcDir, 'index.mjs'), "export * from './lib/x.mjs';\n");
  await writeFile(path.join(srcDir, 'lib', 'x.mjs'), 'export const x = 1;\n');
  const { manifest } = await build({ sha: SHA, outDir: path.join(t, 'dist'), srcDir });
  assert.equal(manifest.entrySource, 'src');
  assert.deepEqual(manifest.files.filter(f => f.endsWith('.mjs')), ['demo.mjs', 'index.mjs', 'lib/x.mjs']);
  assert.ok(manifest.hashes['lib/x.mjs']);
});

test('unexpected src read errors are not mistaken for a missing src', async () => {
  const t = await tmp();
  const srcFile = path.join(t, 'src-is-a-file');
  await writeFile(srcFile, '');
  await assert.rejects(() => build({ sha: SHA, outDir: path.join(t, 'dist'), srcDir: srcFile }), { code: 'ENOTDIR' });
});

test('short SHA is rejected', async () => {
  await assert.rejects(() => build({ sha: 'abc123' }), /full commit SHA/);
});

test('resolveSha prefers env, falls back to git, rejects non-full SHAs', () => {
  assert.equal(resolveSha({ BOARD_JSON_SHA: OLD, GITHUB_SHA: SHA }), OLD);
  assert.equal(resolveSha({ GITHUB_SHA: SHA }), SHA);
  assert.match(resolveSha({}), /^[0-9a-f]{40}$/);
  assert.throws(() => resolveSha({ GITHUB_SHA: 'abc' }), /full commit SHA/);
});

test('previous SHA-pinned versions are restored and indexed', async () => {
  const t = await tmp();
  const { restored } = await build({
    sha: SHA, outDir: path.join(t, 'dist'), srcDir: path.join(t, 'no-src'),
    previousVersions: [
      { sha: OLD, files: {
        'index.mjs': 'export const old = true;\n',
        'manifest.json': JSON.stringify({ commit: OLD }) + '\n',
        'demo.html': '<p>old</p>\n',
      } },
      { sha: SHA, files: { 'index.mjs': 'must not overwrite\n' } },
    ],
  });
  assert.deepEqual(restored, [OLD]);
  assert.match(await readFile(path.join(t, 'dist', 'versions', OLD, 'index.mjs'), 'utf8'), /old/);
  assert.doesNotMatch(await readFile(path.join(t, 'dist', 'versions', SHA, 'index.mjs'), 'utf8'), /must not/);
  assert.deepEqual(JSON.parse(await readFile(path.join(t, 'dist', 'versions.json'), 'utf8')), [SHA, OLD]);
  assert.match(await readFile(path.join(t, 'dist', 'index.html'), 'utf8'), new RegExp(OLD));
});

test('build refuses invalid previous versions instead of skipping them', async () => {
  const t = await tmp();
  const opts = { sha: SHA, outDir: path.join(t, 'dist'), srcDir: path.join(t, 'no-src') };
  await assert.rejects(() => build({ ...opts, previousVersions: [{ sha: 'nope', files: {} }] }), /invalid SHA/);
  await assert.rejects(() => build({ ...opts, previousVersions: [{ sha: OLD, files: { '../x': '' } }] }), /unsafe path/);
});

test('isSafeRel accepts plain relative paths only', () => {
  for (const ok of ['index.mjs', 'lib/x.mjs', 'a-b_c.d/e.json']) assert.equal(isSafeRel(ok), true, ok);
  for (const bad of ['', '/abs', 'a//b', 'a/', '../x', 'a/../b', './a', 'a/.', 'a\\b', 'a b', 1, null]) {
    assert.equal(isSafeRel(bad), false, String(bad));
  }
});

test('first deploy: versions.json 404 means nothing to restore', async () => {
  const { fetchImpl, calls } = site({});
  assert.deepEqual(await fetchPreviousVersions(`${BASE}/`, { fetchImpl }), []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/versions.json`);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('transient index failures fail the build instead of dropping old versions', async () => {
  for (const status of [500, 502, 503, 403, 429]) {
    const { fetchImpl } = site({ [`${BASE}/versions.json`]: status });
    await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl }), new RegExp(`HTTP ${status}`));
  }
  const { fetchImpl } = site({ [`${BASE}/versions.json`]: new TypeError('fetch failed') });
  await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl }), /fetch failed/);
});

test('fetch timeout aborts and fails the build', async () => {
  const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl: hang, timeoutMs: 20 }), { name: 'TimeoutError' });
  assert.equal(DEFAULT_FETCH_TIMEOUT_MS, 15000);
});

test('malformed versions.json fails closed', async () => {
  for (const body of ['not json', '{"a":1}', JSON.stringify([OLD, 'not-a-sha'])]) {
    const { fetchImpl } = site({ ...legacyVersion(OLD), [`${BASE}/versions.json`]: body });
    await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl }));
  }
});

test('legacy versions without hashes stay restorable when complete', async () => {
  const { fetchImpl } = site(legacyVersion(OLD));
  const [v] = await fetchPreviousVersions(BASE, { fetchImpl });
  assert.equal(v.sha, OLD);
  assert.deepEqual(Object.keys(v.files).sort(), ['demo.html', 'index.mjs', 'manifest.json']);
  assert.equal(v.files['index.mjs'].toString(), 'export const old = true;\n');
});

test('a listed version with a missing or unreadable file fails closed', async () => {
  const cases = [
    { [`${BASE}/versions/${OLD}/manifest.json`]: 404 },
    { [`${BASE}/versions/${OLD}/manifest.json`]: 503 },
    { [`${BASE}/versions/${OLD}/demo.html`]: 404 },
    { [`${BASE}/versions/${OLD}/index.mjs`]: 500 },
  ];
  for (const extra of cases) {
    const { fetchImpl } = site(legacyVersion(OLD, extra));
    await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl }), /HTTP/);
  }
});

test('invalid manifests fail closed', async () => {
  const m = files => ({ [`${BASE}/versions/${OLD}/manifest.json`]: files });
  const cases = [
    m('not json'),
    m('null'),
    m({ commit: 'c'.repeat(40), files: ['index.mjs', 'manifest.json'] }),
    m({ commit: OLD }),
    m({ commit: OLD, files: ['index.mjs'] }),
    m({ commit: OLD, files: ['manifest.json'] }),
    m({ commit: OLD, files: ['index.mjs', 'manifest.json', '../evil'] }),
    m({ commit: OLD, files: ['index.mjs', 'index.mjs', 'manifest.json'] }),
  ];
  for (const extra of cases) {
    const { fetchImpl } = site(legacyVersion(OLD, extra));
    await assert.rejects(() => fetchPreviousVersions(BASE, { fetchImpl }), JSON.stringify(extra));
  }
});

test('hashed versions are verified; bad or mismatched hashes fail closed', async () => {
  const index = 'export const old = true;\n';
  const files = ['index.mjs', 'manifest.json'];
  const page = hashes => site({
    [`${BASE}/versions.json`]: [OLD],
    [`${BASE}/versions/${OLD}/manifest.json`]: { commit: OLD, files, hashes },
    [`${BASE}/versions/${OLD}/index.mjs`]: index,
  });
  const [v] = await fetchPreviousVersions(BASE, page({ 'index.mjs': sha256(index) }));
  assert.equal(v.files['index.mjs'].toString(), index);
  for (const bad of [
    { 'index.mjs': sha256('tampered') },
    null, [], 'x', {},
    { 'index.mjs': 'z'.repeat(64) },
    { 'index.mjs': 1 },
    { 'index.mjs': sha256(index), 'extra.mjs': sha256('') },
  ]) {
    await assert.rejects(() => fetchPreviousVersions(BASE, page(bad)), /sha256 mismatch|invalid hashes/, JSON.stringify(bad));
  }
});

test('round trip: a deployed build is carried forward byte-for-byte, tampering is caught', async () => {
  const t = await tmp();
  const first = path.join(t, 'first');
  await build({ sha: OLD, outDir: first, srcDir: path.join(t, 'no-src') });
  const pages = await serveDist(first);

  const second = path.join(t, 'second');
  const prev = await fetchPreviousVersions(BASE, site(pages));
  const { restored } = await build({ sha: SHA, outDir: second, srcDir: path.join(t, 'no-src'), previousVersions: prev });
  assert.deepEqual(restored, [OLD]);
  for (const rel of await readdir(path.join(first, 'versions', OLD))) {
    assert.deepEqual(await readFile(path.join(second, 'versions', OLD, rel)), await readFile(path.join(first, 'versions', OLD, rel)), rel);
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(second, 'versions.json'), 'utf8')), [SHA, OLD]);

  // Third deploy carries both forward.
  const third = await fetchPreviousVersions(BASE, site(await serveDist(second)));
  assert.deepEqual(third.map(v => v.sha), [SHA, OLD]);

  const tampered = { ...pages, [`${BASE}/versions/${OLD}/index.mjs`]: 'export const evil = 1;\n' };
  await assert.rejects(() => fetchPreviousVersions(BASE, site(tampered)), /sha256 mismatch/);
});

test('main: deploy fetches previous versions; any failure aborts before build', async () => {
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push' };
  const built = [];
  const buildImpl = async ({ previousVersions }) => {
    built.push(previousVersions);
    return { sha: SHA, manifest: { entrySource: 'src' }, restored: previousVersions.map(v => v.sha) };
  };
  const logs = [];
  const log = m => logs.push(m);

  const ok = site({ ...legacyVersion(OLD, {}), [`${BASE}/versions.json`]: [OLD] });
  await main({ ...env, BOARD_JSON_PAGES_URL: BASE }, { fetchImpl: ok.fetchImpl, buildImpl, log });
  assert.deepEqual(built.pop().map(v => v.sha), [OLD]);
  assert.match(logs.pop(), /restored 1 previous/);

  const down = site({ 'https://freddiefujiwara.com/board-json/versions.json': 503 });
  await assert.rejects(() => main(env, { fetchImpl: down.fetchImpl, buildImpl, log }), /HTTP 503/);
  assert.equal(built.length, 0, 'build/deploy must not run after a fetch failure');

  const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(() => main({ ...env, BOARD_JSON_FETCH_TIMEOUT_MS: '20' }, { fetchImpl: hang, buildImpl, log }), { name: 'TimeoutError' });
  assert.equal(built.length, 0);
});

test('main: PR and local builds never fetch', async () => {
  const fetchImpl = async () => { throw new Error('must not fetch'); };
  const buildImpl = async ({ previousVersions }) => ({ sha: SHA, manifest: { entrySource: 'preview' }, restored: previousVersions });
  for (const env of [{}, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request' }]) {
    const r = await main(env, { fetchImpl, buildImpl, log: () => {} });
    assert.deepEqual(r.restored, []);
  }
});
