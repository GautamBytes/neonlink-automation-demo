import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const dir = resolve(process.env.NEON_DATA_DIR ?? '.local');
const instance = JSON.parse(
  await readFile(resolve(dir, 'instance.json'), 'utf8'),
);
const access = JSON.parse(await readFile(resolve(dir, 'access.json'), 'utf8'));
const checks = [];
for (const [name, url, headers] of [
  ['application', `${instance.appUrl}/healthz`, {}],
  ['n8n readiness', `${instance.n8nUrl}/healthz/readiness`, {}],
  [
    'provider state',
    `${instance.providerUrl}/state`,
    { authorization: `Bearer ${access.providerToken}` },
  ],
]) {
  try {
    const result = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(3000),
    });
    const data = await result.json();
    const expected =
      name === 'application'
        ? data.app === 'neonlink-automation-demo' && data.pid === instance.pid
        : name === 'provider state'
          ? Array.isArray(data.crm) && Array.isArray(data.inbox)
          : true;
    checks.push({ name, passed: result.ok && expected });
  } catch {
    checks.push({ name, passed: false });
  }
}
try {
  process.kill(instance.pid, 0);
  checks.push({ name: 'owned launcher process', passed: true });
} catch {
  checks.push({ name: 'owned launcher process', passed: false });
}
console.log(
  JSON.stringify(
    {
      passed: checks.every((check) => check.passed),
      modelMode: instance.modelName,
      checks,
    },
    null,
    2,
  ),
);
if (checks.some((check) => !check.passed)) process.exitCode = 1;
