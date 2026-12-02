import { test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { proofDirectory } from '../../scripts/client.mjs';

test('real n8n webhook and schedule pass the automation scenario matrix', async ({}, info) => {
  test.setTimeout(120_000);
  const result = await promisify(execFile)(
    process.execPath,
    ['scripts/verify.mjs'],
    { env: process.env, timeout: 110_000 },
  );
  const proof = resolve(proofDirectory(), 'integration-proof.json');
  await info.attach('Real n8n scenario proof', {
    body: await readFile(proof),
    contentType: 'application/json',
  });
  if (JSON.parse(result.stdout).passed !== true)
    throw new Error('The scenario verifier did not report a passing proof.');
});
