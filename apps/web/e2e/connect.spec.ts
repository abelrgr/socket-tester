import { readdirSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { editor, expect, rows, startTestServer, test } from './app.ts';

/** Gives a token to who signs in, and opens a socket only to who has it. */
async function shop() {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      if (!body.includes('"pw-1"')) return response.writeHead(401).end('{"error":"wrong user"}');
      response.end(
        JSON.stringify({ expires_in: 900, access_token: 'token-token-token-token', token_type: 'Bearer' }),
      );
    });
  });
  const sockets = new WebSocketServer({
    server,
    verifyClient: ({ req }: { req: IncomingMessage }) =>
      req.headers.authorization === 'Bearer token-token-token-token',
  });
  sockets.on('connection', (socket) => socket.send('welcome'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => {
    for (const client of sockets.clients) client.terminate();
    server.close();
  };
  return { port: (server.address() as AddressInfo).port, close };
}

test('from a refused connection to a token that is used', async ({ inside: page }) => {
  const { port, close } = await shop();
  await page.goto(`${page.url().split('/new')[0]}/new?settings=variables`);
  for (const [name, value] of [
    ['USER', 'ana'],
    ['PASSWORD', 'pw-1'],
  ] as const) {
    await page.getByRole('button', { name: 'Add variable' }).click();
    await page.getByLabel('Variable name').last().fill(name);
    await page.getByLabel(`Value of ${name}`).fill(value);
  }
  await page.getByLabel('Secret').last().check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Value of PASSWORD')).toHaveAttribute(
    'placeholder',
    'Saved. Write to replace it',
  );
  await expect(page.getByLabel('Value of PASSWORD')).toHaveValue('');
  await page.keyboard.press('Escape');

  await page.getByLabel('Server address').fill(`localhost:${port}/orders`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Stopped at step 4 of 5' })).toBeVisible();
  await expect(page.getByText('The server wants credentials.').first()).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to get a new one' }).click();

  await page.getByLabel('Address to sign in').fill(`http://localhost:${port}/login`);
  await page.getByRole('button', { name: 'Try it now' }).click();
  await expect(page.getByRole('heading', { name: 'Signed in' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /access_token/ })).toBeChecked();
  await expect(page.locator('body')).not.toContainText('token-token-token-token');
  await page.getByRole('radio', { name: /token_type/ }).check();
  await expect(page.getByText('That does not look like a token')).toBeVisible();
  await page.getByRole('radio', { name: /access_token/ }).check();
  await page.getByRole('button', { name: 'Save and use it' }).click();

  await page.getByLabel('Server address').fill(`ws://localhost:${port}/orders`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Use TOKEN' }).click();
  await expect(page.getByRole('heading', { name: /^Connected in/ })).toBeVisible();
  await page.getByRole('link', { name: 'Open session' }).click();
  await expect(rows(page).filter({ hasText: 'welcome' })).toBeVisible();
  close();
});

test('saves a connection with its messages', async ({ inside: page, app }) => {
  await startTestServer(page, app, 'Echo');
  await editor(page).fill('{"type":"hi"}');
  await page.getByRole('button', { name: 'Save message' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save message' });
  await dialog.getByLabel('Name').fill('Greeting');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Greeting' })).toBeVisible();
  expect(readdirSync(join(app.directory, 'collections'))).toEqual(['echo.ws.yaml']);

  await page.reload();
  await page.getByRole('navigation', { name: 'Saved' }).getByRole('link', { name: /Echo/ }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('link', { name: 'Open session' }).click();
  await page.getByRole('button', { name: 'Greeting' }).click();
  await expect(editor(page)).toContainText('"hi"');

  await page.getByRole('navigation', { name: 'Saved' }).getByRole('link', { name: /Echo/ }).click();
  page.once('dialog', (question) => question.accept());
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('heading', { name: 'Paste an address to connect' })).toBeVisible();
  expect(readdirSync(join(app.directory, 'collections'))).toEqual([]);
});

test('guesses the protocol and explains what is missing', async ({ inside: page }) => {
  const address = page.getByLabel('Server address');
  await address.fill('mqtts://broker.example.com');
  await expect(page.getByRole('radio', { name: 'MQTT' })).toBeChecked();
  await expect(page.getByLabel('Subscribe to')).toHaveValue('#');
  await address.fill('amqp://localhost');
  await expect(page.getByRole('radio', { name: 'AMQP' })).toBeChecked();
  await page.getByText('A queue', { exact: true }).click();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Write the name of the exchange or the queue.');
  await address.fill('wss://example.com');
  await expect(page.getByRole('radio', { name: 'WebSocket' })).toBeChecked();
  await page.getByLabel('Headers').fill('nonsense');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Write each header like Name: value.');
});

test('the test servers say that they are loading', async ({ inside: page, app }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/api/test-servers', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${app.url}/test-servers`);
  await expect(page.getByText('Loading the test servers…')).toBeVisible();
  answer();
  await expect(page.getByRole('button', { name: 'Start and connect' })).toBeVisible();
  await expect(page.getByText('Loading the test servers…')).toHaveCount(0);
});
