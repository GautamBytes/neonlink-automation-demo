import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localClient, until } from './client.mjs';

const { api, instance } = await localClient();
const prefix = `proof-${Date.now()}`,
  checks = [],
  runs = [];
const wait = (id, status) =>
  until(
    () => api(`/api/enquiries/${id}`),
    (row) => row.status === status,
    status,
  );
async function submit(scenario, suffix) {
  const input = {
    key: `${prefix}-${suffix}`,
    name: 'Alex Morgan',
    email: 'alex@example.test',
    notes: 'I need office cleaning twice a week.',
    scenario,
  };
  const result = await api('/api/enquiries', input);
  runs.push(result.enquiry.id);
  return { id: result.enquiry.id, input };
}
async function approve(id) {
  const row = await api(`/api/enquiries/${id}`);
  await api(`/api/enquiries/${id}/decision`, {
    revision: row.revision,
    decision: 'approve',
  });
  return row.revision;
}
const normal = await submit('normal', 'approved');
await wait(normal.id, 'awaiting_approval');
const duplicate = await api('/api/enquiries', normal.input);
assert.equal(duplicate.enquiry.id, normal.id);
const revision = await approve(normal.id);
await api(`/api/enquiries/${normal.id}/decision`, {
  revision,
  decision: 'approve',
});
await wait(normal.id, 'completed');
checks.push(
  'Repeated enquiry and repeated approval produced one completed run.',
);
const reject = await submit('normal', 'rejected');
const rejectedDraft = await wait(reject.id, 'awaiting_approval');
await api(`/api/enquiries/${reject.id}/decision`, {
  revision: rejectedDraft.revision,
  decision: 'reject',
});
checks.push('Rejected draft stopped without delivery.');
const rate = await submit('crm-transient', 'rate-limit');
const recovered = await wait(rate.id, 'awaiting_approval');
assert.equal(
  recovered.events.filter((event) => event.kind === 'retry_scheduled').length,
  2,
);
checks.push(
  'Two CRM rate limits recovered automatically through the n8n schedule.',
);
const outage = await submit('crm-outage', 'outage');
const failed = await wait(outage.id, 'needs_review');
assert.equal(failed.attempts, 3);
checks.push(
  'Persistent CRM outage stopped after three attempts in the review queue.',
);
const invalid = await submit('invalid-model', 'invalid-model');
if (instance.modelName === 'deterministic-provider-fixture') {
  const review = await wait(invalid.id, 'needs_review');
  assert.equal(review.draft, null);
  checks.push('Invalid model output was quarantined and not delivered.');
} else {
  await wait(invalid.id, 'awaiting_approval');
  checks.push(
    'Real local model produced a grounded draft; invalid-output injection is covered separately by deterministic-provider tests.',
  );
}
const uncertain = await submit('delivery-uncertain', 'lost-response');
await wait(uncertain.id, 'awaiting_approval');
await approve(uncertain.id);
const delivered = await wait(uncertain.id, 'completed');
assert.ok(delivered.events.some((event) => event.kind === 'retry_scheduled'));
checks.push(
  'Lost delivery acknowledgement recovered with one local inbox receipt.',
);
const onboarding = await submit('onboarding-transient', 'onboarding');
await wait(onboarding.id, 'awaiting_approval');
await approve(onboarding.id);
await wait(onboarding.id, 'completed');
const effects = await api('/api/inbox');
const owned = effects.inbox.filter((message) =>
  runs.includes(message.enquiryId),
);
assert.equal(owned.length, 3);
assert.equal(new Set(owned.map((message) => message.enquiryId)).size, 3);
assert.equal(
  owned.some((message) => message.enquiryId === reject.id),
  false,
);
checks.push(
  'Onboarding recovery did not resend a follow-up. Three approved scenarios produced exactly three local messages.',
);
const details = await Promise.all(
  runs.map((id) => api(`/api/enquiries/${id}`)),
);
const output = resolve(process.env.NEON_PROOF_DIR ?? '.local/proof');
await mkdir(output, { recursive: true });
const proof = {
  passed: true,
  generatedAt: new Date().toISOString(),
  modelMode: instance.modelName,
  orchestration:
    'Real n8n webhook and five-second schedule; verifier never calls the worker endpoint.',
  externalProviders:
    'Local CRM simulator and local test inbox. No live CRM or SMTP claim.',
  checks,
  runs: details.map((row) => ({
    key: row.key,
    status: row.status,
    stage: row.stage,
    revision: row.revision,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    estimatedCostUsd: row.estimatedCostUsd,
    events: row.events.map(({ kind, message, details }) => ({
      kind,
      message,
      details,
    })),
  })),
};
await writeFile(
  resolve(output, 'integration-proof.json'),
  JSON.stringify(proof, null, 2) + '\n',
);
console.log(
  JSON.stringify(
    {
      passed: true,
      modelMode: instance.modelName,
      checks,
      proof: resolve(output, 'integration-proof.json'),
    },
    null,
    2,
  ),
);
