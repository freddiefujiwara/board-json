import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, fetchPreviousVersions } from './build-pages.mjs';

const SHA = 'a'.repeat(40);

test('preview build is SHA-pinned with manifest and demo', async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), 'board-json-pages-'));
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

test('src modules are copied verbatim when present', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'board-json-pages-'));
  const srcDir = path.join(tmp, 'src');
  await mkdir(path.join(srcDir, 'lib'), { recursive: true });
  await writeFile(path.join(srcDir, 'index.mjs'), "export * from './lib/x.mjs';\n");
  await writeFile(path.join(srcDir, 'lib', 'x.mjs'), 'export const x = 1;\n');
  const { manifest } = await build({ sha: SHA, outDir: path.join(tmp, 'dist'), srcDir });
  assert.equal(manifest.entrySource, 'src');
  assert.deepEqual(manifest.files.filter(f => f.endsWith('.mjs')), ['demo.mjs', 'index.mjs', 'lib/x.mjs']);
});

test('short SHA is rejected', async () => {
  await assert.rejects(() => build({ sha: 'abc123' }), /full commit SHA/);
});

test('previous SHA-pinned versions are restored and indexed', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'board-json-pages-'));
  const old = 'b'.repeat(40);
  const { restored } = await build({
    sha: SHA, outDir: path.join(tmp, 'dist'), srcDir: path.join(tmp, 'no-src'),
    previousVersions: [{sha: old, files: {
      'index.mjs': 'export const old = true;\n',
      'manifest.json': JSON.stringify({commit: old}) + '\n',
      'demo.html': '<p>old</p>\n',
    }}],
  });
  assert.deepEqual(restored, [old]);
  assert.match(await readFile(path.join(tmp, 'dist', 'versions', old, 'index.mjs'), 'utf8'), /old/);
  assert.deepEqual(JSON.parse(await readFile(path.join(tmp, 'dist', 'versions.json'), 'utf8')), [SHA, old]);
  assert.match(await readFile(path.join(tmp, 'dist', 'index.html'), 'utf8'), new RegExp(old));
});

test('fetchPreviousVersions reads versions.json and manifests, skipping bad entries', async () => {
  const old = 'c'.repeat(40);
  const pages = {
    'https://example.test/board-json/versions.json': [old, 'not-a-sha'],
    [`https://example.test/board-json/versions/${old}/manifest.json`]:
      {commit: old, files: ['index.mjs', 'manifest.json', '../evil']},
  };
  const fetchImpl = async url => ({
    ok: url in pages || url.endsWith('/index.mjs'),
    json: async () => pages[url],
    text: async () => url.endsWith('manifest.json') ? JSON.stringify(pages[url]) : 'export {};\n',
  });
  const versions = await fetchPreviousVersions('https://example.test/board-json/', fetchImpl);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].sha, old);
  assert.ok(versions[0].files['index.mjs']);
  const missing = await fetchPreviousVersions('https://example.test/none',
    async () => ({ok: false, json: async () => null, text: async () => ''}));
  assert.deepEqual(missing, []);
});
