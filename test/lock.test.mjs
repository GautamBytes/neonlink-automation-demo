import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockDirectory } from '../scripts/lock.mjs';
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
