import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPackFiles, checkPackMeta, REQUIRED_PACK_FILES } from '../scripts/verify-pack.mjs';

test('checkPackFiles accepts the allowlisted tarball contents', () => {
  assert.deepEqual(checkPackFiles([
    ...REQUIRED_PACK_FILES,
    'docs/core-api.md',
    'src/animation.mjs',
    'src/validation.mjs',
  ]), []);
});

test('checkPackFiles rejects tests, workflows, scripts and missing files', () => {
  const errors = checkPackFiles(['README.md', 'test/core.test.mjs', '.github/workflows/publish.yml', 'scripts/verify-pack.mjs']);
  assert.ok(errors.some((e) => e.includes('missing required file: LICENSE')));
  assert.ok(errors.some((e) => e.includes('unexpected file: test/core.test.mjs')));
  assert.ok(errors.some((e) => e.includes('unexpected file: .github/workflows/publish.yml')));
  assert.ok(errors.some((e) => e.includes('unexpected file: scripts/verify-pack.mjs')));
});

test('checkPackMeta matches name/version and rejects bundled deps', () => {
  const pkg = { name: 'board-json', version: '1.0.0' };
  assert.deepEqual(checkPackMeta({ name: 'board-json', version: '1.0.0', bundled: [] }, pkg), []);
  assert.ok(checkPackMeta({ name: 'board-json', version: '9.9.9', bundled: [] }, pkg).length);
  assert.ok(checkPackMeta({ name: 'board-json', version: '1.0.0', bundled: ['leftpad'] }, pkg).length);
});
