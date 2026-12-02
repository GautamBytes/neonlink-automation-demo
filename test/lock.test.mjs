import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockDirectory } from '../scripts/lock.mjs';
import { proofDirectory } from '../scripts/client.mjs';
test('two instances cannot share one directory and shutdown permits the next instance', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neonlink-lock-'));
  try {
    const release = lockDirectory(dir);
    assert.throws(() => lockDirectory(dir), /already has a running instance/);
    release();
    const releaseNext = lockDirectory(dir);
    releaseNext();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('isolated data directories keep their proof apart unless explicitly overridden', () => {
  assert.equal(
    proofDirectory({ NEON_DATA_DIR: '/tmp/cedar-one' }),
    '/tmp/cedar-one/proof',
  );
  assert.equal(
    proofDirectory({ NEON_DATA_DIR: '/tmp/cedar-two' }),
    '/tmp/cedar-two/proof',
  );
  assert.equal(
    proofDirectory({
      NEON_DATA_DIR: '/tmp/cedar-two',
      NEON_PROOF_DIR: '/tmp/cedar-export',
    }),
    '/tmp/cedar-export',
  );
});
