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

test('the address for another app works from another website', async ({ inside: page, app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const addressOf = async (name: string) => {
    await page.goto(`${app.url}/test-servers`);
    await page.getByText(name, { exact: true }).first().click();
    await page.getByRole('button', { name: 'Copy the address for your app' }).click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  // The one of the address bar, and not the inner name of the server.
  await page.goto(app.url.replace('localhost', '127.0.0.1'));
  const [orders, events] = [await addressOf('Orders feed'), await addressOf('Notifications')];
  expect(orders).toContain(`${app.url.replace('http', 'ws')}/test/orders?key=`);
  const website = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' }).end('<title>Another website</title>');
  });
  await new Promise<void>((resolve) => website.listen(0, '127.0.0.1', resolve));
  const other = await context.newPage();
  await other.goto(`http://127.0.0.1:${(website.address() as AddressInfo).port}/`);
  const heard = await other.evaluate(
    ([orders, events]) =>
      Promise.all([
        new Promise((resolve, reject) => {
          const socket = new WebSocket(orders ?? '');
          socket.onopen = () => socket.send('{"type":"ping","id":"1"}');
          socket.onmessage = ({ data }) => resolve(data);
          socket.onerror = () => reject(new Error('WebSocket'));
        }),
        new Promise((resolve, reject) => {
          const source = new EventSource(events ?? '');
          for (const kind of ['payment.received', 'order.shipped', 'stock.low', 'message'])
            source.addEventListener(kind, () => resolve(kind));
          source.onerror = () => reject(new Error('SSE'));
        }),
      ]),
    [orders, events],
  );
  expect(heard[0]).toBe('{"type":"pong","id":"1"}');
  website.close();
});

test('several problems can be simulated at once', async ({ inside: page, app }) => {
  await page.goto(`${app.url}/test-servers`);
  await page.getByText('Echo', { exact: true }).click();
  const problems = page.getByRole('group', { name: 'Problems to simulate' });
  await expect(problems.getByRole('checkbox')).toHaveCount(5);
  await expect(problems.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await problems.getByLabel('Repeated messages').check();
  await problems.getByLabel('Slow replies').focus();
  await page.keyboard.press('Space');
  await expect(problems).toContainText('one of every 10 messages arrives twice.');
  await expect(problems).toContainText('each reply takes 2 s more.');
  await problems.getByLabel('Broken data').check();
  await problems.getByLabel('Broken data').uncheck();
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(page.getByRole('heading', { name: 'Echo', level: 1 })).toBeVisible();
  const connections = await page.evaluate(() => fetch('/api/connections').then((answer) => answer.json()));
  expect(JSON.stringify(connections)).toContain('fault=slow,repeat');
});

test('the AMQP test explains how to get a server, and says why one does not work', async ({
  inside: page,
  app,
}) => {
  await page.goto(`${app.url}/test-servers`);
  await page.getByText('Billing queue', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'On your computer' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'CloudAMQP' })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('docker compose');
  const address = page.getByLabel('Address of your AMQP server');
  const start = page.getByRole('button', { name: 'Start and connect' });
  await address.fill('localhost:1');
  await start.click();
  await expect(page.getByRole('alert')).toHaveText('Write an address that starts with amqp:// or amqps://');
  await address.fill('amqp://localhost:1');
  await start.click();
  await expect(page.getByRole('alert')).toHaveText('Nothing is listening on that port.');
  await page.reload();
  await page.getByText('Billing queue', { exact: true }).click();
  await expect(address).toHaveValue('amqp://localhost:1');
  await page.getByRole('button', { name: 'Write it above' }).click();
  await expect(address).toHaveValue('amqp://localhost:5672');
  await page.getByRole('link', { name: 'Other ways and problems' }).click();
  await expect(page.getByRole('heading', { name: 'Get an AMQP server to test with' })).toBeVisible();
});

test('the AMQP test works with a server of your own', async ({ inside: page, app }) => {
  const own = URL.parse(process.env.TEST_AMQP_URL ?? '');
  test.skip(own === null, 'It needs a real RabbitMQ in TEST_AMQP_URL');
  if (!own) return;
  own.username ||= 'guest';
  own.password ||= 'guest';
  await page.goto(`${app.url}/test-servers`);
  await page.getByText('Billing queue', { exact: true }).click();
  await page.getByLabel('Address of your AMQP server').fill(own.href);
  await page.getByRole('button', { name: 'Start and connect' }).click();
  await expect(rows(page).filter({ hasText: 'invoice.created' }).first()).toBeVisible({ timeout: 10_000 });
  // The user and the password are not part of the address on the screen.
  await expect(page.locator('body')).not.toContainText('guest');
});

test.describe('on a server open to everyone', () => {
  test.use({ settings: { SOCKET_TESTER_MODE: 'public' } });
  test('the AMQP test only offers a server on the internet', async ({ inside: page, app }) => {
    await page.goto(`${app.url}/test-servers`);
    await page.getByText('Billing queue', { exact: true }).click();
    await expect(page.getByRole('link', { name: 'CloudAMQP' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'On your computer' })).toHaveCount(0);
  });
});
