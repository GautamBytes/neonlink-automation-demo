import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { Store } from '../src/store.mjs';
import { Processor } from '../src/processor.mjs';
import { createProviders } from '../src/providers.mjs';
import { createProviderServer } from '../fixtures/providers.mjs';
import { createApp } from '../src/server.mjs';
import { lockDirectory } from './lock.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
if (process.env.NEON_ENV_FILE) process.loadEnvFile(process.env.NEON_ENV_FILE);
const dir = resolve(process.env.NEON_DATA_DIR ?? '.local');
await mkdir(dir, { recursive: true, mode: 0o700 });
await chmod(dir, 0o700);
const releaseLock = lockDirectory(dir);
const appPort = Number(process.env.NEON_APP_PORT ?? 8790),
  providerPort = Number(process.env.NEON_PROVIDER_PORT ?? 8791),
  n8nPort = Number(process.env.NEON_N8N_PORT ?? 5689);
if (new Set([appPort, providerPort, n8nPort, n8nPort + 1]).size !== 4)
  throw new Error('Choose four distinct demo ports.');
for (const port of [appPort, providerPort, n8nPort, n8nPort + 1]) {
  if (!Number.isInteger(port) || port < 1024 || port > 65534)
    throw new Error('Demo ports must be integers between 1024 and 65534.');
  await new Promise((accept, reject) => {
    const probe = createServer();
    probe.once('error', () =>
      reject(
        new Error(
          `Port ${port} is already in use. Choose isolated demo ports.`,
        ),
      ),
    );
    probe.listen(port, '127.0.0.1', () => probe.close(accept));
  });
}
const accessPath = resolve(dir, 'access.json');
let access;
try {
  access = JSON.parse(await readFile(accessPath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  access = Object.fromEntries(
    ['password', 'workerToken', 'providerToken', 'encryptionKey'].map((key) => [
      key,
      randomBytes(24).toString('hex'),
    ]),
  );
  await writeFile(accessPath, JSON.stringify(access, null, 2) + '\n', {
    mode: 0o600,
  });
}
for (const value of Object.values(access))
  if (typeof value !== 'string' || value.length < 32)
    throw new Error('Invalid private access file.');
const appUrl = `http://127.0.0.1:${appPort}`,
  providerUrl = `http://127.0.0.1:${providerPort}`,
  n8nUrl = `http://127.0.0.1:${n8nPort}`;
const rates = {
  input: Number(process.env.NEON_INPUT_USD_PER_MILLION ?? 0.15),
  output: Number(process.env.NEON_OUTPUT_USD_PER_MILLION ?? 0.6),
};
const budgetUsd = Number(process.env.NEON_MODEL_BUDGET_USD ?? 0.01);
const timeoutMs = Number(process.env.NEON_PROVIDER_TIMEOUT_MS ?? 4000);
const retryBaseMs = Number(process.env.NEON_RETRY_BASE_MS ?? 1000);
if (
  !Number.isInteger(timeoutMs) ||
  timeoutMs < 100 ||
  timeoutMs > 20_000 ||
  !Number.isInteger(retryBaseMs) ||
  retryBaseMs < 100 ||
  retryBaseMs > 10_000
)
  throw new Error(
    'Use provider timeouts from 100 to 20000 ms and retry delays from 100 to 10000 ms.',
  );
if (
  !Object.values(rates).every(
    (value) => Number.isFinite(value) && value >= 0,
  ) ||
  !Number.isFinite(budgetUsd) ||
  budgetUsd < 0 ||
  budgetUsd > 1
)
  throw new Error('Check model rate and budget settings.');
const modelUrl =
    process.env.NEON_MODEL_URL ?? `${providerUrl}/v1/chat/completions`,
  modelName = process.env.NEON_MODEL_NAME ?? 'deterministic-provider-fixture';
const store = new Store(resolve(dir, 'desk.sqlite'));
const providers = createProviders({
  providerUrl,
  providerToken: access.providerToken,
  modelUrl,
  modelName,
  modelToken: process.env.NEON_MODEL_TOKEN ?? access.providerToken,
  rates,
  timeoutMs,
});
const processor = new Processor(store, providers, {
  retryBaseMs,
});
const fixture = createProviderServer({
  dbPath: resolve(dir, 'providers.sqlite'),
  token: access.providerToken,
});
const app = createApp({
  store,
  processor,
  ...access,
  providerUrl,
  n8nUrl: `${n8nUrl}/webhook/neonlink-enquiry`,
  budgetUsd,
  modelName,
  rates,
});
await new Promise((resolve) =>
  fixture.listen(providerPort, '127.0.0.1', resolve),
);
await new Promise((resolve) => app.listen(appPort, '127.0.0.1', resolve));
const env = {
  ...process.env,
  N8N_USER_FOLDER: resolve(dir, 'n8n'),
  N8N_ENCRYPTION_KEY: access.encryptionKey,
  N8N_PORT: String(n8nPort),
  N8N_LISTEN_ADDRESS: '127.0.0.1',
  N8N_HOST: '127.0.0.1',
  N8N_PROTOCOL: 'http',
  N8N_RUNNERS_BROKER_PORT: String(n8nPort + 1),
  N8N_BLOCK_ENV_ACCESS_IN_NODE: 'false',
  N8N_DIAGNOSTICS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
  N8N_PERSONALIZATION_ENABLED: 'false',
  N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
  N8N_SECURE_COOKIE: 'false',
  N8N_LOG_LEVEL: 'warn',
  NEON_APP_URL: appUrl,
  NEON_WORKER_TOKEN: access.workerToken,
};
const binary = process.env.NEON_N8N_BIN ?? 'n8n';
const children = new Set();
function launch(args) {
  const log = createWriteStream(resolve(dir, 'n8n.log'), {
    flags: 'a',
    mode: 0o600,
  });
  const child = spawn(binary, args, {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  children.add(child);
  child.once('close', () => {
    log.end();
    children.delete(child);
  });
  return child;
}
async function command(args) {
  const child = launch(args);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  if (code !== 0)
    throw new Error(`n8n setup failed. Read ${resolve(dir, 'n8n.log')}.`);
}
let n8n,
  stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
    await exited;
    clearTimeout(timer);
  }
  app.closeAllConnections();
  fixture.closeAllConnections();
  await Promise.all([
    new Promise((resolve) => app.close(resolve)),
    new Promise((resolve) => fixture.close(resolve)),
  ]);
  store.close();
  releaseLock();
  process.exitCode = code;
}
process.once('SIGINT', () => shutdown());
process.once('SIGTERM', () => shutdown());
try {
  const credentials = resolve(dir, 'credentials.json');
  await writeFile(
    credentials,
    JSON.stringify([
      {
        id: 'neonlink-intake-auth',
        name: 'Neon Link local intake',
        type: 'httpHeaderAuth',
        data: { name: 'x-neonlink-worker-token', value: access.workerToken },
      },
    ]),
    { mode: 0o600 },
  );
  await command(['import:credentials', `--input=${credentials}`]);
  await command([
    'import:workflow',
    '--separate',
    `--input=${resolve(root, 'workflows/exports')}`,
  ]);
  for (const id of ['NeonEnquiryIntake', 'NeonQueueSchedule'])
    await command(['publish:workflow', `--id=${id}`]);
  n8n = launch(['start']);
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (n8n.exitCode !== null || n8n.signalCode !== null)
      throw new Error('n8n stopped during startup. Read the private n8n log.');
    try {
      const r = await fetch(`${n8nUrl}/healthz/readiness`, {
        signal: AbortSignal.timeout(1000),
      });
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready)
    throw new Error('n8n did not become ready. Read the private n8n log.');
  await writeFile(
    resolve(dir, 'instance.json'),
    JSON.stringify(
      {
        appUrl,
        providerUrl,
        n8nUrl,
        modelName,
        pid: process.pid,
        startedAt: Date.now(),
      },
      null,
      2,
    ) + '\n',
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      event: 'ready',
      appUrl,
      n8nUrl,
      modelName,
      reviewCodeFile: accessPath,
    }),
  );
  n8n.once('exit', (code) => {
    if (!stopping) {
      console.error(JSON.stringify({ event: 'n8n_stopped', code }));
      shutdown(1);
    }
  });
} catch (error) {
  console.error(error.message);
  await shutdown(1);
}
