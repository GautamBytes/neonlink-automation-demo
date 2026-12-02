import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.mjs';
import { Processor } from '../src/processor.mjs';
import { createProviders } from '../src/providers.mjs';
import { createApp } from '../src/server.mjs';
import { createProviderServer } from '../fixtures/providers.mjs';
import {
  parseEnquiry,
  validateExtraction,
  ProviderFailure,
} from '../src/domain.mjs';

async function setup(t, { budgetUsd = 0.01 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'neonlink-test-'));
  let clockOffset = 0;
  const store = new Store(join(dir, 'desk.sqlite'));
  const fixture = createProviderServer({
    dbPath: join(dir, 'providers.sqlite'),
    token: 'fixture-only-token',
  });
  await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
  const providerUrl = `http://127.0.0.1:${fixture.address().port}`;
  const rates = { input: 0.15, output: 0.6 };
  const providers = createProviders({
    providerUrl,
    providerToken: 'fixture-only-token',
    modelUrl: `${providerUrl}/v1/chat/completions`,
    modelName: 'fixture',
    modelToken: 'fixture-only-token',
    rates,
  });
  const processor = new Processor(store, providers, {
    retryBaseMs: 100,
    now: () => Date.now() + clockOffset,
  });
  const app = createApp({
    store,
    processor,
    password: 'test-only-review-code',
    workerToken: 'test-only-worker-token',
    providerUrl,
    providerToken: 'fixture-only-token',
    n8nUrl: 'http://127.0.0.1:1/unavailable',
    budgetUsd,
    rates,
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}`;
  const login = await fetch(`${url}/api/login`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-only-review-code' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = async (path, body, extra = {}) => {
    const response = await fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        origin: url,
        'content-type': 'application/json',
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const tick = () =>
    api(
      '/internal/tick',
      {},
      { authorization: 'Bearer test-only-worker-token' },
    );
  const state = async () =>
    (
      await fetch(`${providerUrl}/state`, {
        headers: { authorization: 'Bearer fixture-only-token' },
      })
    ).json();
  const submit = async (scenario = 'normal', key = 'sample-enquiry-001') => {
    const result = await api('/api/enquiries', {
      key,
      name: 'Alex Morgan',
      email: 'alex@example.test',
      notes: 'I need office cleaning twice a week.',
      scenario,
    });
    assert.equal(result.status, 201);
    return result.body.enquiry.id;
  };
  const detail = async (id) => (await api(`/api/enquiries/${id}`)).body;
  t.after(async () => {
    app.closeAllConnections();
    fixture.closeAllConnections();
    await Promise.all([
      new Promise((r) => app.close(r)),
      new Promise((r) => fixture.close(r)),
    ]);
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    dir,
    store,
    processor,
    providers,
    api,
    tick,
    state,
    submit,
    detail,
    advance: (ms) => {
      clockOffset += ms;
    },
  };
}

test('a person edits and approves one exact draft, and repeated approval sends once', async (t) => {
  const s = await setup(t),
    id = await s.submit();
  await s.tick();
  let row = await s.detail(id);
  assert.equal(row.status, 'awaiting_approval');
  assert.equal((await s.state()).inbox.length, 0);
  const changed = {
    subject: 'Your cleaning enquiry',
    body: 'Hi Alex, we received your office cleaning enquiry. Our team will contact you to confirm the details.',
  };
  assert.equal(
    (
      await s.api(`/api/enquiries/${id}/draft`, {
        revision: row.revision,
        ...changed,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await s.api(`/api/enquiries/${id}/decision`, {
        revision: row.revision,
        decision: 'approve',
      })
    ).status,
    409,
  );
  row = await s.detail(id);
  assert.equal(
    (
      await s.api(`/api/enquiries/${id}/decision`, {
        revision: row.revision,
        decision: 'approve',
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await s.api(`/api/enquiries/${id}/decision`, {
        revision: row.revision,
        decision: 'approve',
      })
    ).status,
    200,
  );
  await Promise.all([s.tick(), s.tick()]);
  await s.tick();
  row = await s.detail(id);
  const state = await s.state();
  assert.equal(row.status, 'completed');
  assert.equal(state.crm.length, 1);
  assert.equal(state.inbox.length, 1);
  assert.equal(state.onboarding.length, 1);
  assert.equal(state.inbox[0].body, changed.body);
  assert.equal(state.inbox[0].approvedRevision, 2);
});
test('duplicate enquiries reuse a run and changed input cannot reuse its key', async (t) => {
  const s = await setup(t),
    id = await s.submit();
  const row = await s.detail(id);
  const replay = await s.api('/api/enquiries', row.input);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.enquiry.id, id);
  assert.equal(
    (
      await s.api('/api/enquiries', {
        ...row.input,
        email: 'another@example.test',
      })
    ).status,
    409,
  );
  await s.tick();
  assert.equal((await s.state()).crm.length, 1);
});
test('rejection stops all delivery and onboarding', async (t) => {
  const s = await setup(t),
    id = await s.submit();
  await s.tick();
  const row = await s.detail(id);
  await s.api(`/api/enquiries/${id}/decision`, {
    revision: row.revision,
    decision: 'reject',
  });
  await s.tick();
  assert.equal((await s.detail(id)).status, 'rejected');
  assert.equal((await s.state()).inbox.length, 0);
  assert.equal((await s.state()).onboarding.length, 0);
});
test('rate limits retry with a delay and then recover automatically', async (t) => {
  const s = await setup(t),
    id = await s.submit('crm-transient');
  await s.tick();
  assert.equal((await s.detail(id)).status, 'retry_wait');
  await s.tick();
  assert.equal(
    (await s.state()).attempts.find((r) => r.key === `crm-${id}`).count,
    1,
  );
  s.advance(1000);
  await s.tick();
  s.advance(1000);
  await s.tick();
  assert.equal((await s.detail(id)).status, 'awaiting_approval');
  assert.equal((await s.state()).crm.length, 1);
});
test('persistent failure exhausts three attempts and enters the review queue', async (t) => {
  const s = await setup(t),
    id = await s.submit('crm-outage');
  for (let i = 0; i < 4; i++) {
    await s.tick();
    s.advance(10_000);
  }
  const row = await s.detail(id);
  assert.equal(row.status, 'needs_review');
  assert.equal(row.attempts, 3);
  assert.equal(
    (await s.state()).attempts.find((r) => r.key === `crm-${id}`).count,
    3,
  );
  assert.equal((await s.state()).inbox.length, 0);
});
test('invalid model output stays unsent and can be replaced by a human draft', async (t) => {
  const s = await setup(t),
    id = await s.submit('invalid-model');
  await s.tick();
  let row = await s.detail(id);
  assert.equal(row.status, 'needs_review');
  assert.equal(row.draft, null);
  assert.ok(row.inputTokens > 0);
  await s.api(`/api/enquiries/${id}/draft`, {
    revision: row.revision,
    subject: 'Your enquiry',
    body: 'Hi Alex, our team received your enquiry and will contact you to confirm the details.',
  });
  row = await s.detail(id);
  assert.equal(row.status, 'awaiting_approval');
  assert.equal((await s.state()).inbox.length, 0);
});
test('a lost delivery response returns the same inbox receipt on retry', async (t) => {
  const s = await setup(t),
    id = await s.submit('delivery-uncertain');
  await s.tick();
  let row = await s.detail(id);
  await s.api(`/api/enquiries/${id}/decision`, {
    revision: row.revision,
    decision: 'approve',
  });
  await s.tick();
  assert.equal((await s.detail(id)).status, 'retry_wait');
  const firstId = (await s.state()).inbox[0].id;
  s.advance(1000);
  await s.tick();
  row = await s.detail(id);
  assert.equal(row.status, 'completed');
  assert.equal(row.messageId, firstId);
  assert.equal((await s.state()).inbox.length, 1);
});
test('onboarding failure does not resend the approved follow-up', async (t) => {
  const s = await setup(t),
    id = await s.submit('onboarding-transient');
  await s.tick();
  let row = await s.detail(id);
  await s.api(`/api/enquiries/${id}/decision`, {
    revision: row.revision,
    decision: 'approve',
  });
  await s.tick();
  s.advance(1000);
  await s.tick();
  row = await s.detail(id);
  const state = await s.state();
  assert.equal(row.status, 'completed');
  assert.equal(state.inbox.length, 1);
  assert.equal(state.onboarding.length, 1);
  assert.equal(
    state.attempts.find((r) => r.key.startsWith(`followup-${id}`)).count,
    1,
  );
});
test('a budget gate stops the model call before spending', async (t) => {
  const s = await setup(t, { budgetUsd: 0 }),
    id = await s.submit();
  await s.tick();
  const row = await s.detail(id);
  assert.equal(row.status, 'needs_review');
  assert.equal(row.inputTokens, 0);
  assert.equal(
    (await s.state()).attempts.some((r) => r.key.startsWith('model-')),
    false,
  );
});
test('persisted claims recover after worker interruption without a second CRM record', async (t) => {
  const s = await setup(t),
    id = await s.submit();
  const claimed = s.store.claim();
  const crmId = await s.providers.crm(claimed);
  const reopened = new Store(join(s.dir, 'desk.sqlite'));
  t.after(() => reopened.close());
  const resumed = new Processor(reopened, s.providers, {
    now: () => Date.now() + 31_000,
  });
  await resumed.tick();
  const row = reopened.get(id);
  assert.equal(row.status, 'awaiting_approval');
  assert.equal(row.crmId, crmId);
  assert.equal((await s.state()).crm.length, 1);
  assert.ok(reopened.detail(id).events.some((e) => e.kind === 'recovered'));
});
test('API boundaries reject missing auth, cross-origin writes and real recipient addresses', async (t) => {
  const s = await setup(t);
  assert.equal(
    (await s.api('/api/enquiries', undefined, { cookie: '' })).status,
    401,
  );
  assert.equal((await s.api('/internal/tick', {})).status, 401);
  assert.equal(
    (await s.api('/api/enquiries', {}, { origin: 'https://untrusted.example' }))
      .status,
    403,
  );
  assert.equal(
    (
      await s.api('/api/enquiries', {
        key: 'blocked-recipient',
        name: 'Alex',
        email: 'alex@real-business.com',
        notes: 'Please contact me.',
      })
    ).status,
    400,
  );
});
test('model extraction rejects invented details and unknown keys', () => {
  assert.throws(
    () =>
      validateExtraction(
        '{"service":"other","requestExcerpt":"invented"}',
        'Real enquiry notes',
      ),
    ProviderFailure,
  );
  assert.throws(
    () =>
      validateExtraction(
        '{"service":"other","requestExcerpt":"Real enquiry","sendNow":true}',
        'Real enquiry notes',
      ),
    ProviderFailure,
  );
  assert.throws(() =>
    parseEnquiry({
      key: 'test-key-123',
      name: 'Alex',
      email: 'a@example.test',
      notes: 'x'.repeat(1201),
    }),
  );
});
