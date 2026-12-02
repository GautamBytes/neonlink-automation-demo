import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { Problem, parseEnquiry } from './domain.mjs';
import { readJson, secureEqual, sendJson } from './http.mjs';

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

export function createApp({
  store,
  processor,
  password,
  workerToken,
  providerUrl,
  providerToken,
  n8nUrl,
  budgetUsd = 0.01,
  modelName = 'deterministic-provider-fixture',
  rates,
}) {
  const sessions = new Map();
  const loginAttempts = new Map();
  return createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader('cache-control', 'no-store');
    try {
      const host = req.headers.host ?? '';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
        throw new Problem(403, 'Open this demo on localhost.');
      const path = new URL(req.url, `http://${host}`).pathname;
      if (req.method === 'GET' && path === '/healthz')
        return sendJson(res, 200, {
          status: 'ready',
          app: 'neonlink-automation-demo',
          storage: 'sqlite',
          model: modelName,
          pid: process.pid,
        });
      if (req.method === 'GET' && path === '/readyz') {
        try {
          const response = await fetch(new URL('/healthz/readiness', n8nUrl), {
            signal: AbortSignal.timeout(1000),
          });
          await response.body?.cancel();
          return sendJson(res, response.ok ? 200 : 503, { ready: response.ok });
        } catch {
          return sendJson(res, 503, { ready: false });
        }
      }
      if (req.method === 'GET' && Object.hasOwn(assets, path)) {
        const [file, type] = assets[path];
        res.setHeader('content-type', type);
        return res.end(
          await readFile(new URL(`../web/${file}`, import.meta.url)),
        );
      }
      if (path === '/internal/tick' && req.method === 'POST') {
        if (!secureEqual(req.headers.authorization, `Bearer ${workerToken}`))
          throw new Problem(401, 'Worker authentication required.');
        return sendJson(res, 200, await processor.tick());
      }
      if (req.method !== 'GET' && req.headers.origin !== `http://${host}`)
        throw new Problem(403, 'This action must come from the local demo.');
      if (path === '/api/login' && req.method === 'POST') {
        const identity = req.socket.remoteAddress;
        const recent = (loginAttempts.get(identity) ?? []).filter(
          (t) => Date.now() - t < 60_000,
        );
        if (recent.length >= 10)
          throw new Problem(
            429,
            'Too many sign-in attempts. Try again in a minute.',
          );
        const body = await readJson(req);
        if (!secureEqual(body.password, password)) {
          loginAttempts.set(identity, [...recent, Date.now()]);
          throw new Problem(
            401,
            'Check the review code in .local/access.json.',
          );
        }
        const session = randomBytes(32).toString('hex');
        sessions.set(session, Date.now() + 8 * 60 * 60_000);
        res.setHeader(
          'set-cookie',
          `cedar_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`,
        );
        return sendJson(res, 200, { authenticated: true });
      }
      const session = /(?:^|;\s*)cedar_session=([a-f0-9]{64})(?:;|$)/.exec(
        req.headers.cookie ?? '',
      )?.[1];
      if (!session || (sessions.get(session) ?? 0) <= Date.now())
        throw new Problem(401, 'Sign in with the local review code.');
      if (path === '/api/logout' && req.method === 'POST') {
        sessions.delete(session);
        res.setHeader(
          'set-cookie',
          'cedar_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
        );
        return sendJson(res, 200, { authenticated: false });
      }
      if (path === '/api/config' && req.method === 'GET')
        return sendJson(res, 200, {
          modelName,
          budgetUsd,
          rates,
          providers: 'Local CRM simulator and test inbox',
          delivery: 'Local inbox only. No email or SMS leaves this machine.',
        });
      if (path === '/api/enquiries' && req.method === 'GET')
        return sendJson(res, 200, store.list());
      if (path === '/api/enquiries' && req.method === 'POST') {
        const result = store.submit(
          parseEnquiry(await readJson(req)),
          budgetUsd,
        );
        let scheduler = 'scheduled';
        try {
          const response = await fetch(n8nUrl, {
            method: 'POST',
            signal: AbortSignal.timeout(1200),
            headers: {
              'content-type': 'application/json',
              'x-neonlink-worker-token': workerToken,
            },
            body: JSON.stringify({ enquiryId: result.enquiry.id }),
          });
          if (!response.ok) scheduler = 'waiting';
          await response.body?.cancel();
        } catch {
          scheduler = 'waiting';
        }
        return sendJson(res, result.replayed ? 200 : 201, {
          ...result,
          scheduler,
        });
      }
      if (path === '/api/inbox' && req.method === 'GET') {
        const response = await fetch(new URL('/state', providerUrl), {
          headers: { authorization: `Bearer ${providerToken}` },
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok)
          throw new Problem(502, 'The local inbox is unavailable.');
        const state = await response.json();
        return sendJson(res, 200, {
          inbox: state.inbox,
          crmCount: state.crm.length,
          onboardingCount: state.onboarding.length,
        });
      }
      const match =
        /^\/api\/enquiries\/([a-f0-9-]{36})(?:\/(draft|decision|retry))?$/.exec(
          path,
        );
      if (!match) throw new Problem(404, 'Route not found.');
      const [, id, action] = match;
      if (!action && req.method === 'GET')
        return sendJson(res, 200, store.detail(id));
      if (req.method !== 'POST') throw new Problem(405, 'Method not allowed.');
      const body = await readJson(req);
      if (
        action !== 'retry' &&
        (!Number.isSafeInteger(body.revision) || body.revision < 0)
      )
        throw new Problem(400, 'Provide the draft revision you reviewed.');
      if (action === 'draft')
        return sendJson(res, 200, store.saveDraft(id, body.revision, body));
      if (action === 'decision')
        return sendJson(
          res,
          200,
          store.decide(id, body.revision, body.decision),
        );
      if (action === 'retry') return sendJson(res, 200, store.requeue(id));
      throw new Problem(404, 'Route not found.');
    } catch (error) {
      if (!error.status)
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'request_failed',
            name: error.name,
          }),
        );
      return sendJson(res, error.status ?? 500, {
        error: error.status
          ? error.message
          : 'The action failed. Check the local service logs and reload the run.',
      });
    }
  });
}
