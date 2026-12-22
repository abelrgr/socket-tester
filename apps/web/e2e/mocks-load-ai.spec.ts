import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { answerWith, editor, expect, rows, startTestServer, test } from './app.ts';

test('a mock server answers, changes and breaks', async ({ inside: page, app }) => {
  await page.getByRole('link', { name: 'Mocks' }).click();
  await page.getByLabel('Name of a new mock server').fill('Orders mock');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { name: 'Orders mock', level: 1 })).toBeVisible();
  const rules = page.getByRole('list', { name: 'Rules' }).getByRole('listitem');
  await expect(rules).toHaveCount(3);
  const address = await page.locator('code').filter({ hasText: '/mock/' }).textContent();
  const socket = new WebSocket(address ?? '');
  const got: string[] = [];
  socket.on('message', (data) => got.push(data.toString()));
  await new Promise((resolve) => socket.once('open', resolve));
  await expect(page.getByText('1 client', { exact: false }).first()).toBeVisible();
  socket.send('{"type":"ping","id":"7"}');
  await expect.poll(() => got).toContain('{"type":"pong","id":"7"}');
  await expect(rules.nth(1)).toContainText('Used: 1');
  socket.send('{"type":"nobody"}');
  await expect(page.getByText('No rule for this:')).toBeVisible();

  await page.getByRole('button', { name: 'Rule 2' }).click();
  await expect(page.getByRole('button', { name: 'Rule 2' })).toHaveAttribute('aria-pressed', 'false');
  const file = join(app.directory, 'mocks/orders-mock.mock.yaml');
  expect(readFileSync(file, 'utf8')).toContain('off: true');
  expect(readFileSync(file, 'utf8')).toContain('# The first rule that fits');
  const closed = new Promise((resolve) => socket.once('close', resolve));
  await page.getByRole('button', { name: 'Drop every client' }).click();
  expect(await closed).toBe(1006);
  await expect(page.getByText('Clients dropped: 1')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Orders mock', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Connect to it' }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('link', { name: 'Open session' }).click();
  await expect(rows(page).filter({ hasText: 'order.created' }).first()).toBeVisible();
});

test('a load test shows how it goes and compares with the last one', async ({ inside: page }) => {
  await page.getByRole('link', { name: 'Mocks' }).click();
  await page.getByLabel('Name of a new mock server').fill('Pong');
  await page.getByRole('button', { name: 'Create' }).click();
  const address = await page.locator('code').filter({ hasText: '/mock/' }).textContent();
  await page.getByRole('link', { name: 'Load' }).click();
  await page.getByRole('link', { name: 'Go to the scenarios' }).click();
  await page.getByLabel('Name of a new scenario').fill('Ping');
  await page.getByRole('button', { name: 'Create' }).click();
  const file = page.getByRole('textbox', { name: 'Scenario file' });
  await file.fill(
    `connect: { protocol: websocket, url: "${address}" }\nsteps:\n  - send: { type: ping, id: $turn }\n  - expect: { type: pong, id: $turn }\n`,
  );
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('link', { name: 'Load test' }).click();
  for (const [label, value] of [
    ['Come in, s', '1'],
    ['Stay, s', '2'],
    ['Leave, s', '1'],
  ] as const)
    await page.getByLabel(label).fill(value);
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByRole('heading', { name: 'Passed' })).toBeVisible({ timeout: 15_000 });
  const row = (name: string) => page.getByRole('row', { name });
  await expect(row('Clients connected')).toContainText('100 of 100');
  await page.getByText('Mobile 4G').click();
  await page.getByLabel('p95, in ms').fill('20');
  await page.getByRole('button', { name: 'Run test' }).click();
  await expect(page.getByRole('heading', { name: 'Failed', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/reached \d+ ms, over the limit of 20 ms/)).toBeVisible();
  // A bad network makes messages late. It never loses them.
  await expect(page.getByText('Why some failed')).toHaveCount(0);
  await page.getByRole('img', { name: /Line chart/ }).hover();
  await expect(page.getByText(/in this run, .* in the last one/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Failed', exact: true })).toBeVisible();
});

test('the AI answers with the key of the person, and the server never sees it', async ({
  inside: page,
  app,
}) => {
  const KEY = `sk-ant-${'test'.repeat(5)}`;
  const seen: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(app.url))
      seen.push(`${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`);
  });
  await startTestServer(page, app, 'Echo');
  await editor(page).fill('{"type":"login","token":"very-private","user":"ana"}');
  await editor(page).press('Control+Enter');
  await expect(rows(page).filter({ hasText: 'login' })).toHaveCount(2);

  const asked = await answerWith(page, {
    title: 'The server repeats the login',
    answer: 'It sends back the same message.',
    basedOn: [2, 3, 999],
    kind: 'message',
    name: '',
    content: '{"type":"logout"}',
  });
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByLabel('Your Anthropic API key').fill('nonsense');
  await panel.getByRole('button', { name: 'Use key' }).click();
  await expect(panel.getByText('A key of Anthropic starts with sk-ant-.')).toBeVisible();
  await panel.getByLabel('Your Anthropic API key').fill(KEY);
  await panel.getByRole('button', { name: 'Use key' }).click();
  await panel.getByRole('button', { name: 'Draft a message' }).click();
  await expect(panel.getByText('The server repeats the login')).toBeVisible();
  await expect(panel.getByText(/Messages shared: \d+\. Secrets hidden: [1-9]/)).toBeVisible();
  await expect(panel.getByText('1,500 tokens used', { exact: false })).toBeVisible();
  // A message that does not exist cannot be opened.
  await expect(panel.getByRole('button', { name: /^Message \d+$/ })).toHaveCount(2);

  expect(asked).toHaveLength(1);
  expect(asked[0]?.key).toBe(`Bearer ${KEY}`);
  expect(asked[0]?.body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default' });
  const sent = JSON.stringify(asked[0]?.body);
  expect(sent).toContain('ana');
  expect(sent).not.toContain('very-private');
  await panel.getByRole('button', { name: 'See what' }).click();
  await expect(panel.getByRole('region', { name: 'What is shared' })).toContainText('[hidden]');

  await panel.getByRole('button', { name: 'Put in the editor' }).click();
  await expect(editor(page)).toContainText('logout');
  await expect(rows(page).filter({ hasText: 'logout' })).toHaveCount(0);
  expect(seen.join('\n')).not.toContain(KEY);
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain('sk-ant');
  await page.reload();
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await expect(panel.getByLabel('Your Anthropic API key')).toBeVisible();
});

test('the AI writes a mock, and says it plainly when the key is wrong', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByLabel('Your Anthropic API key').fill(`sk-ant-${'test'.repeat(5)}`);
  await panel.getByRole('button', { name: 'Use key' }).click();
  await page.route('https://api.anthropic.com/**', (route) =>
    route.fulfill({
      status: 401,
      headers: { 'access-control-allow-origin': '*' },
      json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } },
    }),
  );
  await panel.getByRole('button', { name: 'Build a mock' }).click();
  await expect(panel.getByRole('alert')).toHaveText(
    'Anthropic does not accept this key. Check it and add it again.',
  );
  await page.unroute('https://api.anthropic.com/**');
  await answerWith(page, {
    title: 'One rule',
    answer: 'It answers ping.',
    basedOn: [],
    kind: 'mock',
    name: 'From AI',
    content: 'rules:\n  - when: { type: ping }\n    reply: { type: pong }\n',
  });
  await panel.getByRole('button', { name: 'Build a mock' }).click();
  await panel.getByRole('button', { name: 'Create mock' }).click();
  await expect(page.getByRole('heading', { name: 'From AI', level: 1 })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Rules' }).getByRole('listitem')).toHaveCount(1);
});

test('a local model needs no key', async ({ inside: page, app }) => {
  await page.route('http://localhost:11434/**', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ model: 'gemma', stream: false });
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        message: {
          content: JSON.stringify({
            title: 'All good',
            answer: 'Yes.',
            basedOn: [],
            kind: 'none',
            name: '',
            content: '',
          }),
        },
      },
    });
  });
  await startTestServer(page, app, 'Echo');
  await page.getByRole('button', { name: 'Ask AI' }).click();
  await page.getByRole('link', { name: 'Use a local model instead' }).click();
  await page.getByRole('dialog').getByLabel('Model', { exact: true }).fill('gemma');
  await page.keyboard.press('Escape');
  const panel = page.getByRole('complementary', { name: 'AI assistant' });
  await panel.getByLabel('Your question').fill('Is it fine?');
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel.getByText('All good')).toBeVisible();
});
