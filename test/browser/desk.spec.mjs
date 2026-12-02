import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

test.beforeEach(async ({ page }) => {
  const access = JSON.parse(
    await readFile(
      resolve(process.env.NEON_DATA_DIR ?? '.local', 'access.json'),
      'utf8',
    ),
  );
  await page.goto('/');
  await page.getByLabel('Local review code').fill(access.password);
  await page.getByRole('button', { name: 'Open service desk' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your review desk' }),
  ).toBeVisible();
});
async function create(page, scenario = 'normal') {
  const key = `browser-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByRole('button', { name: '+ New test enquiry' }).click();
  await page.getByLabel('Reference', { exact: true }).fill(key);
  await page.getByLabel('Demonstration scenario').selectOption(scenario);
  await page.getByRole('button', { name: 'Save enquiry', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.locator('#detail .badge')).toHaveText('Awaiting approval');
  return key;
}
test('reviewer edits an exact draft, approves it and sees one local message and history', async ({
  page,
}, info) => {
  await create(page, 'delivery-uncertain');
  await page
    .getByLabel('Subject', { exact: true })
    .fill('We received your cleaning enquiry');
  await expect(
    page.getByRole('button', { name: 'Approve for test inbox' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Save edits' }).click();
  await expect(page.locator('.revision')).toHaveText('Revision 2');
  await page.getByRole('button', { name: 'Approve for test inbox' }).click();
  await expect(page.locator('#detail .badge')).toHaveText('Completed');
  await expect(page.locator('.timeline')).toContainText(
    'Provider returned HTTP 503.',
  );
  await expect(page.locator('.timeline')).toContainText(
    'Delivered the approved draft to the local test inbox.',
  );
  const screenshot = info.outputPath('completed-desk.png');
  await page.screenshot({ path: screenshot, fullPage: true });
  await info.attach('Completed service desk', {
    path: screenshot,
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: /Test inbox/ }).click();
  await expect(
    page
      .getByRole('heading', { name: 'We received your cleaning enquiry' })
      .last(),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test('rejection stops delivery and the search and filter still find the run', async ({
  page,
}) => {
  const key = await create(page);
  await page.getByRole('button', { name: 'Reject draft' }).click();
  await expect(page.locator('#detail .badge')).toHaveText('Rejected');
  await page.getByLabel('Find an enquiry').fill(key);
  await page
    .getByRole('combobox', { name: 'Show', exact: true })
    .selectOption('rejected');
  await expect(page.locator('.run-card')).toHaveCount(1);
  await page.locator('.run-card').focus();
  await page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/enquiries') &&
      response.request().method() === 'GET',
  );
  await expect(page.locator('.run-card')).toBeFocused();
  await expect(page.locator('.timeline')).toContainText(
    'No follow-up will be delivered.',
  );
});
test('invalid model output supports a manual draft and keyboard dialog dismissal', async ({
  page,
}) => {
  if (
    process.env.NEON_MODEL_NAME &&
    process.env.NEON_MODEL_NAME !== 'deterministic-provider-fixture'
  )
    test.skip(true, 'Failure injection is a deterministic-provider check.');
  await page.getByRole('button', { name: '+ New test enquiry' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '+ New test enquiry' }).click();
  await page
    .getByLabel('Reference', { exact: true })
    .fill(`invalid-${crypto.randomUUID().slice(0, 8)}`);
  await page.getByLabel('Demonstration scenario').selectOption('invalid-model');
  await page.getByRole('button', { name: 'Save enquiry', exact: true }).click();
  await expect(page.locator('#detail .badge')).toHaveText('Needs attention');
  await page
    .getByLabel('Message', { exact: true })
    .fill(
      'Hi Alex, our team received your enquiry. We will confirm the scope and availability with you.',
    );
  await page.getByRole('button', { name: 'Save edits' }).click();
  await expect(page.locator('#detail .badge')).toHaveText('Awaiting approval');
  await page
    .getByRole('button', { name: 'How this works', exact: true })
    .click();
  await expect(
    page.getByText('The business, customers and records are fictional.', {
      exact: false,
    }),
  ).toBeVisible();
});
