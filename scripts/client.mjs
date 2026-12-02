import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
export const proofDirectory = (env = process.env) =>
  resolve(
    env.NEON_PROOF_DIR ?? resolve(env.NEON_DATA_DIR ?? '.local', 'proof'),
  );
export async function localClient() {
  const dir = resolve(process.env.NEON_DATA_DIR ?? '.local');
  const instance = JSON.parse(
    await readFile(resolve(dir, 'instance.json'), 'utf8'),
  );
  const access = JSON.parse(
    await readFile(resolve(dir, 'access.json'), 'utf8'),
  );
  const response = await fetch(`${instance.appUrl}/api/login`, {
    method: 'POST',
    headers: { origin: instance.appUrl, 'content-type': 'application/json' },
    body: JSON.stringify({ password: access.password }),
  });
  if (!response.ok)
    throw new Error('Could not sign in to this local demo instance.');
  const cookie = response.headers.get('set-cookie').split(';')[0];
  async function api(path, body) {
    const response = await fetch(instance.appUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        origin: instance.appUrl,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${data.error}`);
    return data;
  }
  return { api, instance, dir };
}
export async function until(action, check, description, timeoutMs = 50_000) {
  const deadline = Date.now() + timeoutMs;
  let result;
  while (Date.now() < deadline) {
    result = await action();
    if (check(result)) return result;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Timed out waiting for ${description}. Last status: ${result?.status ?? 'unavailable'}.`,
  );
}
