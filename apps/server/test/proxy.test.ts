import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConnectionSnapshot } from '@socket-tester/schema';
import { expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { Browser, cleanup, signedIn, start, testServer, until } from './helpers.ts';

/** The real server of the app. It repeats what it hears, and remembers who came. */
async function realServer() {
  const visits: { url: string; headers: IncomingHttpHeaders }[] = [];
  const closes: [number, string][] = [];
  const server = createServer((_request, response) => response.writeHead(403).end());
  const sockets = new WebSocketServer({
    server,
    path: '/live',
    handleProtocols: (offered) => (offered.has('v2') ? 'v2' : false),
  });
  sockets.on('connection', (socket, request) => {
    visits.push({ url: request.url ?? '', headers: request.headers });
    socket.on('message', (data, binary) => {
      const text = data.toString();
      if (text === 'close me') socket.close(4001, 'bye');
      else socket.send(binary ? data : text.replace('ask', 'answer'), { binary });
    });
    socket.on('close', (code, reason) => closes.push([code, reason.toString()]));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(() => {
    for (const client of sockets.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/live`, visits, closes };
}

function connectApp(url: string, protocols: string[] = [], headers = {}) {
  const socket = new WebSocket(url, protocols, { headers });
  cleanup(() => socket.terminate());
  const got: (string | Buffer)[] = [];
  socket.on('message', (data, binary) => got.push(binary ? (data as Buffer) : data.toString()));
  socket.on('error', () => {});
  const opened = new Promise<number>((resolve) => {
    socket.once('open', () => resolve(101));
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
  });
  const closed = new Promise<[number, string]>((resolve) =>
    socket.once('close', (code, reason) => resolve([code, reason.toString()])),
  );
  return { socket, got, opened, closed };
}

async function setup(settings = {}, rules = {}) {
  const real = await realServer();
  const { origin } = await start(settings);
  const browser = await signedIn(origin);
  const save = (more: object, key = '') =>
    browser.fetch(`/api/proxies${key && `/${key}`}`, key ? 'PUT' : 'POST', {
      name: 'My app',
      target: real.url,
      ...more,
    });
  const { key } = (await save(rules)).body;
  const session = async (): Promise<ConnectionSnapshot> =>
    (await browser.fetch('/api/connections')).body.find((one: ConnectionSnapshot) => one.proxy?.key === key);
  const log = async () =>
    (await browser.fetch(`/api/connections/${(await session()).id}/messages`)).body.messages as {
      direction: string;
      data: string;
      event?: string;
      meta?: object;
      rttMs?: number;
    }[];
  return {
    real,
    origin,
    browser,
    key,
    save,
    session,
    log,
    address: `${origin.replace('http', 'ws')}/via/${key}`,
  };
}

it('passes everything along and both sides notice nothing', async () => {
  const { real, address, session, log } = await setup();
  const app = connectApp(`${address}?token=abc`, ['v1', 'v2'], {
    Authorization: 'Bearer x',
    Cookie: 'a=1',
    Origin: 'https://my.app',
  });
  expect(await app.opened).toBe(101);
  expect(app.socket.protocol).toBe('v2');
  expect(real.visits[0]?.url).toBe('/live?token=abc');
  expect(real.visits[0]?.headers).toMatchObject({
    authorization: 'Bearer x',
    cookie: 'a=1',
    origin: 'https://my.app',
  });
  app.socket.send('{"id":1,"do":"ask"}');
  app.socket.send(Buffer.from([1, 2, 255]));
  await until(() => app.got.length === 2);
  expect(app.got).toEqual(['{"id":1,"do":"answer"}', Buffer.from([1, 2, 255])]);
  const messages = await log();
  expect(messages.map((one) => one.direction)).toEqual(['system', 'out', 'out', 'in', 'in']);
  expect(messages[3]?.rttMs).toBeGreaterThan(0);
  expect((await session()).steps.map((step) => step.status)).toEqual([
    'passed',
    'passed',
    'skipped',
    'passed',
    'passed',
  ]);
  app.socket.close(4007, 'done');
  await until(() => real.closes.length === 1);
  expect(real.closes[0]).toEqual([4007, 'done']);
  await until(async () => (await session()).state === 'closed');
});

it('gives the app the same goodbye and the same refusal as the real server', async () => {
  const { address, save, key, session } = await setup();
  const app = connectApp(address);
  await app.opened;
  app.socket.send('close me');
  expect(await app.closed).toEqual([4001, 'bye']);

  const { body } = await save({ target: (await session()).config.url.replace('/live', '/other') }, key);
  expect(body.key).toBe(key);
  expect(await connectApp(address).opened).toBe(400);
  await save({ target: 'ws://127.0.0.1:1/' }, key);
  expect(await connectApp(address).opened).toBe(502);
  expect(await connectApp(address.replace(key, 'a'.repeat(16))).opened).toBe(404);
});

it('holds a message to send it, change it or drop it, and lets the others pass', async () => {
  const { address, browser, session, log, save, key } = await setup({}, { hold: 'text', holdText: 'cancel' });
  const app = connectApp(address);
  await app.opened;
  const decide = async (action: string, data?: string) => {
    const { id, proxy } = await session();
    return browser.fetch(`/api/connections/${id}/held/${proxy?.held[0]?.id}`, 'POST', { action, data });
  };
  const held = async () => (await session()).proxy?.held ?? [];
  app.socket.send('cancel 1');
  app.socket.send('ping');
  await until(() => app.got.length === 1);
  expect(app.got).toEqual(['ping']);
  expect(await held()).toMatchObject([{ direction: 'out', kind: 'text', data: 'cancel 1' }]);
  await decide('send', 'cancel 2 ask');
  await until(() => app.got.length === 2);
  expect(app.got[1]).toBe('cancel 2 answer');
  app.socket.send('cancel 3');
  await until(async () => (await held()).length === 1);
  await decide('drop');
  app.socket.send('cancel 4');
  await until(async () => (await held()).length === 1);
  expect((await decide('send')).status).toBe(200);
  await until(() => app.got.length === 3);
  expect(app.got[2]).toBe('cancel 4');
  const fates = (await log()).filter((one) => one.data.startsWith('cancel') && one.direction === 'out');
  expect(fates.map((one) => [one.data, one.meta])).toEqual([
    ['cancel 2 ask', { fate: 'edited' }],
    ['cancel 3', { fate: 'dropped' }],
    ['cancel 4', { fate: 'released' }],
  ]);
  // A change works at once for an app that is already connected.
  await save({ hold: 'nothing' }, key);
  app.socket.send('cancel 5');
  await until(() => app.got.length === 4);
});

it('delays the server without changing the order', async () => {
  const { address, save, key, log } = await setup({}, { delayMs: 300 });
  const app = connectApp(address);
  await app.opened;
  const start = performance.now();
  for (const text of ['1', '2']) app.socket.send(text);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await save({ delayMs: 0 }, key);
  app.socket.send('3');
  await until(() => app.got.length === 3);
  expect(app.got).toEqual(['1', '2', '3']);
  expect(performance.now() - start).toBeGreaterThan(280);
  expect((await log()).at(-1)?.meta).toEqual({ fate: 'delayed' });
});

it('is shared by the people with the password, but not on a public server', async () => {
  const local = await setup();
  await connectApp(local.address).opened;
  const colleague = await signedIn(local.origin);
  const seen = (await colleague.fetch('/api/connections')).body;
  expect(seen).toHaveLength(1);
  expect(
    (await colleague.fetch(`/api/connections/${seen[0].id}/messages`, 'POST', { kind: 'text', data: 'x' }))
      .status,
  ).toBe(400);

  const { origin } = await start({ SOCKET_TESTER_MODE: 'public' });
  const [mine, other] = [await signedIn(origin), await signedIn(origin)];
  const { config } = await testServer(mine, 'echo');
  const { key } = (await mine.fetch('/api/proxies', 'POST', { name: 'x', target: config.url })).body;
  const app = connectApp(`${origin.replace('http', 'ws')}/via/${key}`);
  expect(await app.opened).toBe(101);
  expect((await mine.fetch('/api/connections')).body).toHaveLength(1);
  expect((await other.fetch('/api/connections')).body).toHaveLength(0);
  const { key: inside } = (
    await mine.fetch('/api/proxies', 'POST', { name: 'y', target: 'ws://127.0.0.1:1/' })
  ).body;
  expect(await connectApp(`${origin.replace('http', 'ws')}/via/${inside}`).opened).toBe(502);
  await mine.fetch(`/api/proxies/${key}`, 'DELETE');
  await app.closed;
  expect((await mine.fetch('/api/workspace')).body.proxies).toHaveLength(1);
});

it('can be recorded, and does not need the password', async () => {
  const { address, browser, session, origin } = await setup();
  const app = connectApp(address);
  await app.opened;
  await browser.fetch(`/api/connections/${(await session()).id}/recording`, 'POST', { name: 'My app' });
  app.socket.send('hello');
  await until(() => app.got.length === 1);
  await browser.fetch(`/api/connections/${(await session()).id}/recording`, 'DELETE');
  const messages = (await browser.fetch('/api/recordings/my-app.session.jsonl/messages')).body;
  expect(messages.filter((one: { data: string }) => one.data === 'hello')).toHaveLength(2);
  expect((await new Browser(origin).fetch('/api/connections')).status).toBe(401);
});
