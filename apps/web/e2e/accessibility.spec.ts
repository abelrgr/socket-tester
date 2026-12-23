import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { type App, answerWith, expect, rows, startTestServer, test, useClaudeKey } from './app.ts';

/** Every screen, with a message chosen in the session. */
async function visit(page: Page, app: App, look: (name: string) => Promise<void>) {
  await startTestServer(page, app, 'Greenhouse sensors', '10');
  await expect(rows(page).nth(5)).toBeVisible();
  await rows(page).nth(4).click();
  await look('session');
  await page.getByText('Topics', { exact: true }).click();
  await look('topics');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await look('AI without a key');
  await useClaudeKey(page);
  await look('AI before the first question');
  await page.getByRole('link', { name: 'Change in Settings' }).click();
  await page.getByText('Claude Haiku 4.5', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();
  await look('models');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  const content = `rules:\n  - reply: ${'long '.repeat(80)}`;
  await answerWith(page, { title: 'Fine', answer: 'Yes.', basedOn: [2], kind: 'mock', name: 'x', content });
  await page.getByRole('button', { name: 'Explain error' }).click();
  await page.getByRole('button', { name: 'See what' }).click();
  await expect(page.getByRole('button', { name: 'Create mock' })).toBeVisible();
  await look('AI');
  await page
    .getByRole('complementary', { name: 'AI assistant' })
    .getByRole('button', { name: 'Close' })
    .click();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('navigation', { name: 'Recordings' }).getByRole('link').click();
  await expect(rows(page).nth(5)).toBeVisible();
  await expect(page.getByText('This chat is saved with the recording.')).toBeVisible();
  await look('recording');
  await page.getByRole('button', { name: /^Options for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await look('recording menu');
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(page.getByRole('dialog', { name: 'Rename the recording' })).toBeVisible();
  await look('rename');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Make a scenario' }).click();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Passed|Failed)/ })).toBeVisible({ timeout: 15_000 });
  await look('scenario');
  await page.getByRole('link', { name: 'Load test' }).click();
  await page.getByLabel('Come in, s').fill('0');
  await page.getByLabel('Stay, s').fill('2');
  await page.getByLabel('Leave, s').fill('0');
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByRole('heading', { name: /^(Passed|Failed)$/ })).toBeVisible({ timeout: 15_000 });
  await look('load test');
  await page.goto(`${app.url}/mocks`);
  await look('mocks');
  await page.getByLabel('Name of a new mock server').fill('Orders');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('textbox', { name: 'Mock server file' })).toBeVisible();
  await page.getByRole('button', { name: 'Restart' }).click();
  await look('mock');
  await page.goto(`${app.url}/my-app`);
  await page.getByLabel('Real server').fill('ws://localhost:1/');
  await page.getByRole('button', { name: 'Make the address' }).click();
  await expect(page.getByText('Waiting for your app')).toBeVisible();
  await look('my app');
  await page.goto(`${app.url}/test-servers`);
  await page.getByLabel('Drop every 30 s').check();
  await page.getByLabel('Silences of 10 s').check();
  await look('problems');
  await page.getByText('Billing queue', { exact: true }).click();
  await expect(page.getByLabel('Address of your AMQP server')).toBeVisible();
  await look('AMQP server');
  for (const path of [
    '/new',
    '/test-servers',
    '/token',
    '/docs/api',
    '/scenarios',
    '/recordings/greenhouse-sensors.session.jsonl/compare',
    ...['general', 'connections', 'variables', 'data', 'ai', 'access', 'shortcuts', 'about'].map(
      (one) => `/new?settings=${one}`,
    ),
  ]) {
    await page.goto(app.url + path);
    await expect(page.getByRole('banner').or(page.getByRole('dialog')).first()).toBeVisible();
    await look(path);
  }
}

for (const theme of ['signal', 'grove', 'dusk']) {
  for (const mode of ['light', 'dark']) {
    test(`no accessibility problems in ${theme} ${mode}`, async ({ inside: page, app }) => {
      test.setTimeout(90_000);
      await page.evaluate(
        ([theme, mode]) => {
          const kept = JSON.parse(localStorage.getItem('socket-tester') ?? '{"version":1}');
          localStorage.setItem(
            'socket-tester',
            JSON.stringify({ ...kept, state: { ...kept.state, theme, mode } }),
          );
        },
        [theme, mode],
      );
      const found: string[] = [];
      await visit(page, app, async (name) => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        for (const one of violations) found.push(`${name}: ${one.id} ${one.nodes[0]?.html.slice(0, 140)}`);
      });
      expect(found).toEqual([]);
    });
  }
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('nothing goes past the edge', async ({ inside: page, app }) => {
    test.setTimeout(60_000);
    const wide: string[] = [];
    await visit(page, app, async (name) => {
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      if (width > 390) wide.push(`${name}: ${width}`);
      const main = await page.evaluate(() => {
        const box = document.querySelector('header + div, header ~ div:last-of-type');
        return box ? box.scrollWidth - box.clientWidth : 0;
      });
      if (main > 0) wide.push(`${name}: the page scrolls ${main} px sideways`);
    });
    expect(wide).toEqual([]);
  });
});
