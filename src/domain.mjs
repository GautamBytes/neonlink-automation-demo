import { createHash } from 'node:crypto';

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export class ProviderFailure extends Error {
  constructor(message, { temporary = false, retryAfterMs = 0 } = {}) {
    super(message);
    this.temporary = temporary;
    this.retryAfterMs = retryAfterMs;
  }
}
export const scenarios = [
  'normal',
  'crm-transient',
  'crm-outage',
  'invalid-model',
  'delivery-uncertain',
  'onboarding-transient',
];
export const stages = ['crm', 'draft', 'delivery', 'onboarding'];
export const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function parseEnquiry(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Problem(400, 'Send an enquiry object.');
  const text = (name, limit) => {
    const item = value[name];
    if (
      typeof item !== 'string' ||
      !item.trim() ||
      item.trim().length > limit ||
      /[\u0000-\u001f]/.test(item)
    )
      throw new Problem(400, `Check ${name}.`);
    return item.trim();
  };
  const key = text('key', 80);
  if (!/^[\w-]{8,80}$/.test(key))
    throw new Problem(
      400,
      'Use an enquiry key with 8–80 letters, digits, hyphens or underscores.',
    );
  const email = text('email', 254).toLowerCase();
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@example\.(?:test|com|org|net)$/.test(email)
  )
    throw new Problem(
      400,
      'Use a synthetic example.test, example.com, example.org or example.net address.',
    );
  const scenario = value.scenario ?? 'normal';
  if (!scenarios.includes(scenario))
    throw new Problem(400, 'Choose a supported demo scenario.');
  return {
    key,
    name: text('name', 80),
    email,
    notes: text('notes', 1200),
    scenario,
  };
}

export function parseDraft(value) {
  if (!value || typeof value !== 'object')
    throw new Problem(400, 'Send a draft object.');
  const { subject, body } = value;
  if (
    typeof subject !== 'string' ||
    subject.trim().length < 3 ||
    subject.length > 150 ||
    /[\r\n\u0000]/.test(subject)
  )
    throw new Problem(400, 'Use a subject between 3 and 150 characters.');
  if (
    typeof body !== 'string' ||
    body.trim().length < 10 ||
    body.length > 2500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body)
  )
    throw new Problem(400, 'Use a message between 10 and 2,500 characters.');
  return { subject: subject.trim(), body: body.trim() };
}

export function validateExtraction(content, notes) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ProviderFailure(
      'The model returned invalid JSON. Review the enquiry and write a draft manually.',
    );
  }
  if (
    !parsed ||
    Array.isArray(parsed) ||
    typeof parsed !== 'object' ||
    Object.keys(parsed).sort().join(',') !== 'requestExcerpt,service' ||
    !['home cleaning', 'office cleaning', 'other'].includes(parsed.service) ||
    typeof parsed.requestExcerpt !== 'string' ||
    parsed.requestExcerpt.length < 3 ||
    parsed.requestExcerpt.length > 240 ||
    !notes.includes(parsed.requestExcerpt) ||
    /[\r\n]/.test(parsed.requestExcerpt)
  )
    throw new ProviderFailure(
      'The model output was not supported by the enquiry. Review it and write a draft manually.',
    );
  return parsed;
}

export function followup(name, extraction) {
  return {
    subject: 'Your service enquiry',
    body: `Hi ${name},\n\nThanks for contacting Cedar Service Co. We received your request: “${extraction.requestExcerpt}”\n\nA member of our team will confirm the scope, availability and price with you. No booking or price is confirmed by this message.\n\nThanks,\nCedar Service Co.`,
  };
}

export function estimateCost(usage, rates) {
  return (
    (usage.inputTokens * rates.input + usage.outputTokens * rates.output) /
    1_000_000
  );
}
