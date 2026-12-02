import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const uid = (name) =>
  createHash('sha256').update(name).digest('hex').slice(0, 32);
const node = (name, type, parameters, position, extra = {}) => ({
  id: uid(name),
  name,
  type: `n8n-nodes-base.${type}`,
  typeVersion: type === 'httpRequest' ? 4.2 : type === 'webhook' ? 2.1 : 1,
  position,
  parameters,
  ...extra,
});
const invoke = node(
  'Process saved steps',
  'httpRequest',
  {
    method: 'POST',
    url: '={{ $env.NEON_APP_URL + "/internal/tick" }}',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        {
          name: 'Authorization',
          value: '={{ "Bearer " + $env.NEON_WORKER_TOKEN }}',
        },
      ],
    },
    options: { timeout: 60000 },
  },
  [300, 0],
);
const shared = {
  active: false,
  pinData: {},
  settings: {
    executionOrder: 'v1',
    saveDataErrorExecution: 'all',
    saveDataSuccessExecution: 'none',
    saveManualExecutions: false,
  },
};
const exports = {
  'enquiry-intake.json': {
    ...shared,
    id: 'NeonEnquiryIntake',
    name: 'Cedar demo | Enquiry received',
    nodes: [
      node(
        'Enquiry webhook',
        'webhook',
        {
          httpMethod: 'POST',
          path: 'neonlink-enquiry',
          authentication: 'headerAuth',
          responseMode: 'onReceived',
          options: {},
        },
        [0, 0],
        {
          webhookId: uid('neonlink-enquiry'),
          credentials: {
            httpHeaderAuth: {
              id: 'neonlink-intake-auth',
              name: 'Neon Link local intake',
            },
          },
        },
      ),
      invoke,
    ],
    connections: {
      'Enquiry webhook': {
        main: [[{ node: 'Process saved steps', type: 'main', index: 0 }]],
      },
    },
  },
  'queue-schedule.json': {
    ...shared,
    id: 'NeonQueueSchedule',
    name: 'Cedar demo | Resume due work',
    nodes: [
      node(
        'Every five seconds',
        'scheduleTrigger',
        { rule: { interval: [{ field: 'seconds', secondsInterval: 5 }] } },
        [0, 0],
      ),
      invoke,
    ],
    connections: {
      'Every five seconds': {
        main: [[{ node: 'Process saved steps', type: 'main', index: 0 }]],
      },
    },
  },
};
await mkdir(new URL('exports/', import.meta.url), { recursive: true });
for (const [name, content] of Object.entries(exports)) {
  const path = new URL(`exports/${name}`, import.meta.url),
    text = JSON.stringify(content, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== text)
      throw new Error(`${name} is stale. Run node workflows/build.mjs.`);
  } else await writeFile(path, text);
}
