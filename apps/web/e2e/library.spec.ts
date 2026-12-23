import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { WebSocket } from 'ws';
import { type App, editor, expect, rows, startTestServer, test } from './app.ts';

/** Orders with a ping, recorded as "Orders feed". */
async function record(page: Page, app: App) {
  await startTestServer(page, app, 'Orders feed');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByRole('button', { name: 'ping', exact: true }).click();
  await editor(page).press('Control+Enter');
  await page.getByLabel('Filter messages').fill('type:pong');
  await expect(rows(page).filter({ hasText: 'pong' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  const link = page
    .getByRole('navigation', { name: 'Recordings' })
    .getByRole('link', { name: /Orders feed/ });
  await expect(link).toBeVisible();
  return link;
}

test('records a session and opens it again', async ({ inside: page, app }) => {
  const link = await record(page, app);
  expect(readdirSync(join(app.directory, 'recordings'))).toEqual(['orders-feed.session.jsonl']);
  await link.click();
  await expect(page.getByRole('heading', { name: 'Orders feed', level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Orders feed', level: 1 })).toBeVisible();
  await expect(rows(page).filter({ hasText: 'pong' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await rows(page).filter({ hasText: 'pong' }).click();
  await expect(page.getByRole('complementary', { name: 'Selected message' })).toContainText('"p-1"');
  const waiting = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download' }).click();
  const text = readFileSync(await (await waiting).path(), 'utf8');
  expect(text).toContain('"socketTester":1');

  await page.goto(`${app.url}/new?settings=data`);
  await page
    .getByLabel('Add a recording')
    .setInputFiles({ name: 'x.jsonl', mimeType: '', buffer: Buffer.from(text) });
  await expect(page.getByText('Recording added.')).toBeVisible();
  await page
    .getByLabel('Add a recording')
    .setInputFiles({ name: 'x.jsonl', mimeType: '', buffer: Buffer.from('no') });
  await expect(page.getByRole('alert')).toHaveText('That file is not a recording.');
});

test('compares a recording with the same server and with another one', async ({ inside: page, app }) => {
  await (await record(page, app)).click();
  await page.getByRole('link', { name: 'Compare with another server' }).click();
  const address = page.getByLabel('Server', { exact: true });
  await expect(address).toHaveValue(/test\/orders/);
  await page.getByText('Only the shape').click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No differences' })).toBeVisible({ timeout: 15_000 });
  await address.fill((await address.inputValue()).replace('orders', 'echo'));
  await page.getByRole('button', { name: 'Compare again' }).click();
  await expect(page.getByRole('heading', { name: /\d+ differences/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: /pong.*Missing/ })).toBeVisible();
  await expect(page.getByText('Nothing arrived')).toBeVisible();
});

test('a scenario from a recording: passes, fails and accepts the new value', async ({
  inside: page,
  app,
}) => {
  await (await record(page, app)).click();
  await page.getByRole('button', { name: 'Make a scenario' }).click();
  await expect(page.getByRole('heading', { name: 'Orders feed', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Passed/ })).toBeVisible({ timeout: 15_000 });

  const file = page.getByRole('textbox', { name: 'Scenario file' });
  const url = /url: (\S+)/.exec(
    readFileSync(join(app.directory, 'scenarios/orders-feed.scenario.yaml'), 'utf8'),
  )?.[1];
  await file.fill(
    `connect: { protocol: websocket, url: "${url}" }\nsteps:\n  - send: { type: ping, id: "7" }\n  - expect: { type: pong, id: "8" }\n    within: 200ms\n  - wait: 1s`,
  );
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByText('Expected id to be "8", and it is "7".')).toBeVisible();
  await expect(page.getByText('Not run')).toBeVisible();
  await page.getByRole('button', { name: 'Accept "7" in id' }).click();
  await expect(page.getByRole('heading', { name: /^Passed/ })).toBeVisible();
  await expect(file).toContainText('id: "7" }');
  await page.getByRole('link', { name: 'See the messages' }).click();
  await expect(rows(page).filter({ hasText: 'pong' })).toHaveCount(1);
});

test('writes a scenario, explains the mistakes and adds a message', async ({ inside: page, app }) => {
  await page.goto(`${app.url}/scenarios`);
  await page.getByLabel('Name of a new scenario').fill('Greeting');
  await page.getByRole('button', { name: 'Create' }).click();
  const file = page.getByRole('textbox', { name: 'Scenario file' });
  await expect(file).toContainText('connect: my-server.ws.yaml');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'There is no saved connection called my-server.ws.yaml',
  );
  await file.fill('connect: x\nsteps:\n  - sned: hi');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Line 3: Each step is')).toBeVisible();

  await startTestServer(page, app, 'Echo');
  await editor(page).fill('{"type":"hi"}');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await rows(page).filter({ hasText: 'Received' }).click();
  await page.getByRole('button', { name: 'Add to a scenario' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to a scenario' });
  await dialog.getByLabel('Name').fill('From a message');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(file).toContainText('type: hi');
  await page.getByRole('link', { name: 'All scenarios' }).click();
  await expect(page.getByRole('link', { name: /From a message/ })).toBeVisible();
});

test('your own app: sees it, stops a message, changes it and drops it', async ({ inside: page, app }) => {
  await page.goto(`${app.url}/test-servers`);
  await page.getByText('Echo', { exact: true }).first().click();
  const api = await page.evaluate(async () => (await fetch('/api/test-servers')).json());
  const target = api.find((one: { id: string }) => one.id === 'echo').config.url;

  await page.getByRole('link', { name: 'My app' }).click();
  await page.getByLabel('Real server').fill(target);
  await page.getByLabel('Name').fill('My shop');
  await page.getByRole('button', { name: 'Make the address' }).click();
  await expect(page.getByText('Waiting for your app')).toBeVisible();
  const address = await page.getByText(/\/via\//).textContent();
  const mine = new WebSocket(address ?? '');
  const got: string[] = [];
  mine.on('message', (data) => got.push(data.toString()));
  await new Promise((resolve) => mine.once('open', resolve));
  await expect(page.getByText('1 app connected')).toBeVisible();
  await page.getByRole('link', { name: 'See its messages' }).click();
  mine.send('{"type":"hello"}');
  await expect(rows(page).filter({ hasText: 'App' })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: 'Server' })).toHaveCount(1);

  await page.getByText('What my app sends with this text').click();
  await page.getByLabel('Text to look for').fill('cancel');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled();
  mine.send('{"type":"cancel","order":1}');
  await expect(page.getByRole('heading', { name: 'A message is waiting for you' })).toBeVisible();
  await page.getByLabel('Message that is waiting').fill('{"type":"cancel","order":2}');
  await page.getByRole('button', { name: 'Send edited' }).click();
  await expect.poll(() => got).toEqual(['{"type":"hello"}', '{"type":"cancel","order":2}']);
  await expect(rows(page).filter({ hasText: 'edited by you' })).toHaveCount(1);
  mine.send('{"type":"cancel","order":3}');
  await page.getByRole('button', { name: 'Drop it' }).click();
  await expect(rows(page).filter({ hasText: 'dropped' })).toHaveCount(1);
  expect(got).toHaveLength(2);
  mine.close();
  await expect(rows(page).filter({ hasText: 'Your app closed it.' })).toHaveCount(1);
});

test('a recording is renamed and deleted from its menu', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Orders feed');
  await expect(rows(page).nth(3)).toBeVisible();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  const list = page.getByRole('navigation', { name: 'Recordings' });
  await list.getByRole('button', { name: 'Options for Orders feed' }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await list.getByRole('link').click();
  await expect(page.getByRole('button', { name: 'Make a scenario' })).toBeVisible();

  // With the keyboard only. The old name is selected, so writing replaces it.
  await list.getByRole('button', { name: 'Options for Orders feed' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Rename the recording' });
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await page.keyboard.type('Total as text');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(list.getByRole('link')).toContainText('Total as text');
  await expect(page.getByRole('heading', { name: 'Total as text', level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Total as text', level: 1 })).toBeVisible();

  await list.getByRole('button', { name: 'Options for Total as text' }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Download' }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('total-as-text.session.jsonl');

  await list.getByRole('button', { name: 'Options for Total as text' }).click();
  page.once('dialog', (question) => question.accept());
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(list).toHaveCount(0);
  // It was open, so it goes back to the session.
  await expect(page.getByRole('heading', { name: 'Orders feed', level: 1 })).toBeVisible();
});
