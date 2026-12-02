import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { digest, Problem } from '../src/domain.mjs';
import { readJson, sendJson, secureEqual } from '../src/http.mjs';

export function createProviderServer({ dbPath, token }) {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS effects(kind TEXT NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(kind,key));
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, count INTEGER NOT NULL);`);
  function attempt(key) {
    return db
      .prepare(
        'INSERT INTO attempts(key,count) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
      )
      .get(key).count;
  }
  function effect(kind, key, body) {
    const old = db
      .prepare('SELECT hash,data FROM effects WHERE kind=? AND key=?')
      .get(kind, key);
    if (old) {
      if (old.hash !== digest(body))
        throw new Problem(
          409,
          'Idempotency key reused with different content.',
        );
      return JSON.parse(old.data);
    }
    const value = { id: randomUUID(), ...body, createdAt: Date.now() };
    db.prepare('INSERT INTO effects(kind,key,hash,data) VALUES(?,?,?,?)').run(
      kind,
      key,
      digest(body),
      JSON.stringify(value),
    );
    return value;
  }
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (!secureEqual(req.headers.authorization, `Bearer ${token}`))
        return sendJson(res, 401, { error: 'Authentication required.' });
      if (req.method === 'GET' && path === '/state') {
        const rows = db
          .prepare('SELECT kind,data FROM effects ORDER BY rowid')
          .all();
        return sendJson(res, 200, {
          crm: rows
            .filter((r) => r.kind === 'crm')
            .map((r) => JSON.parse(r.data)),
          inbox: rows
            .filter((r) => r.kind === 'inbox')
            .map((r) => JSON.parse(r.data)),
          onboarding: rows
            .filter((r) => r.kind === 'onboarding')
            .map((r) => JSON.parse(r.data)),
          attempts: db
            .prepare('SELECT key,count FROM attempts ORDER BY key')
            .all(),
        });
      }
      if (req.method !== 'POST')
        return sendJson(res, 404, { error: 'Provider route not found.' });
      const body = await readJson(req);
      if (path === '/v1/chat/completions') {
        attempt(`model-${body.metadata?.enquiryId ?? 'unknown'}`);
        const quoted = JSON.parse(
          body.messages?.find((m) => m.role === 'user')?.content ?? '{}',
        );
        const excerpt = String(quoted.notes ?? '').slice(0, 180);
        const content =
          body.metadata?.scenario === 'invalid-model'
            ? '{"service":"office cleaning","requestExcerpt":"invented detail"}'
            : JSON.stringify({
                service: /office/i.test(excerpt)
                  ? 'office cleaning'
                  : 'home cleaning',
                requestExcerpt: excerpt,
              });
        return sendJson(res, 200, {
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 180, completion_tokens: 45 },
          model: 'deterministic-provider-fixture',
        });
      }
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !/^[\w-]{8,120}$/.test(key))
        throw new Problem(400, 'Provide a valid idempotency key.');
      const count = attempt(key);
      if (path === '/crm/enquiries') {
        if (
          body.scenario === 'crm-outage' ||
          (body.scenario === 'crm-transient' && count < 3)
        ) {
          res.setHeader('retry-after', '0.15');
          return sendJson(res, body.scenario === 'crm-outage' ? 503 : 429, {
            error: 'Simulated CRM outage.',
          });
        }
        return sendJson(res, 200, effect('crm', key, body));
      }
      if (path === '/inbox/messages') {
        if (
          !/^[^@]+@example\.(test|com|org|net)$/.test(body.to) ||
          !Number.isInteger(body.approvedRevision)
        )
          throw new Problem(
            400,
            'Only approved synthetic messages are accepted.',
          );
        const saved = effect('inbox', key, body);
        if (body.scenario === 'delivery-uncertain' && count === 1)
          return sendJson(res, 503, {
            error: 'Simulated lost acknowledgement after delivery.',
          });
        return sendJson(res, 200, saved);
      }
      if (path === '/crm/onboarding') {
        if (body.scenario === 'onboarding-transient' && count === 1)
          return sendJson(res, 503, { error: 'Simulated onboarding outage.' });
        return sendJson(res, 200, effect('onboarding', key, body));
      }
      return sendJson(res, 404, { error: 'Provider route not found.' });
    } catch (error) {
      return sendJson(res, error.status ?? 500, {
        error: error.status ? error.message : 'Provider fixture failed.',
      });
    }
  });
  server.on('close', () => db.close());
  return server;
}
