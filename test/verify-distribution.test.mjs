import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findSecretLike, missingExports, runChecks, REQUIRED_EXPORTS } from '../scripts/verify-distribution.mjs';

test('secret-like patterns are detected, plain text is not', () => {
  assert.ok(findSecretLike('-----BEGIN PRIVATE KEY-----').length);
  assert.ok(findSecretLike('https://example.invalid/app/#share=abcdefgh1234').length);
  assert.equal(findSecretLike('fictional demo board').length, 0);
});

test('missingExports reports only absent names', () => {
  assert.deepEqual(missingExports(REQUIRED_EXPORTS), []);
  assert.ok(missingExports([]).includes('validateBoard'));
});

test('runChecks passes a fictional minimal tree and warns on package.json', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'board-json-verify-'));
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'README.md'), '# fictional\n');
  await writeFile(path.join(root, 'src/index.mjs'),
    REQUIRED_EXPORTS.map((n) => `export const ${n} = () => {};`).join('\n'));
  const { errors, warnings } = await runChecks(root);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => w.includes('package.json')));
});
