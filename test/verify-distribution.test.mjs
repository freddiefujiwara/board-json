import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  checkPackageJson, findSecretLike, missingExports, runChecks, REQUIRED_EXPORTS,
} from '../scripts/verify-distribution.mjs';

const VALID_PKG = {
  name: 'board-json',
  version: '1.0.0',
  license: 'MIT',
  private: false,
  exports: { '.': { types: './src/index.d.mts', import: './src/index.mjs' } },
  repository: { type: 'git', url: 'git+https://github.com/freddiefujiwara/board-json.git' },
  publishConfig: { access: 'public' },
};

test('secret-like patterns are detected, plain text is not', () => {
  assert.ok(findSecretLike('-----BEGIN PRIVATE KEY-----').length);
  assert.ok(findSecretLike('https://example.invalid/app/#share=abcdefgh1234').length);
  assert.equal(findSecretLike('fictional demo board').length, 0);
});

test('missingExports reports only absent names', () => {
  assert.deepEqual(missingExports(REQUIRED_EXPORTS), []);
  assert.ok(missingExports([]).includes('validateBoard'));
});

test('checkPackageJson accepts the approved package shape and rejects drift', () => {
  assert.deepEqual(checkPackageJson(VALID_PKG), []);
  assert.ok(checkPackageJson({ ...VALID_PKG, license: 'Apache-2.0' }).length);
  assert.ok(checkPackageJson({ ...VALID_PKG, private: true }).length);
  assert.ok(checkPackageJson({ ...VALID_PKG, dependencies: { leftpad: '1.0.0' } }).length);
  assert.ok(checkPackageJson({ ...VALID_PKG, repository: { url: 'git+https://example.invalid/x.git' } }).length);
});

test('runChecks passes a fictional minimal tree', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'board-json-verify-'));
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'README.md'), '# fictional\n');
  await writeFile(path.join(root, 'LICENSE'), 'MIT\n');
  await writeFile(path.join(root, 'package.json'), JSON.stringify(VALID_PKG));
  await writeFile(path.join(root, 'src/index.mjs'),
    REQUIRED_EXPORTS.map((n) => `export const ${n} = () => {};`).join('\n'));
  await writeFile(path.join(root, 'src/index.d.mts'), 'export {};\n');
  const { errors } = await runChecks(root);
  assert.deepEqual(errors, []);
});

test('runChecks fails when LICENSE or package.json is missing', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'board-json-verify-'));
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'README.md'), '# fictional\n');
  await writeFile(path.join(root, 'src/index.mjs'),
    REQUIRED_EXPORTS.map((n) => `export const ${n} = () => {};`).join('\n'));
  await writeFile(path.join(root, 'src/index.d.mts'), 'export {};\n');
  const { errors } = await runChecks(root);
  assert.ok(errors.some((e) => e.includes('LICENSE')));
  assert.ok(errors.some((e) => e.includes('package.json')));
});
