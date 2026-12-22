import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Browser, cleanup, signedIn, start, until } from './helpers.ts';

const TEXT = 'name: Orders\nrules:\n  - when: { type: ping }\n    reply: { type: pong, id: $id }\n';
const make = (browser: Browser, text = TEXT) => browser.fetch('/api/mocks', 'POST', { name: 'Orders', text });

it('a mock answers at its address without the password and keeps it after a restart', async () => {
  const { origin, directory, stop } = await start();
  const browser = await signedIn(origin);
  const live = browser.live();
  await live.status;
  const { status, body } = await make(browser);
  expect([status, body.id, body.problem]).toEqual([201, 'orders.mock.yaml', null]);
  expect(body.key).toMatch(/^[\w-]{16}$/);
  expect(readFileSync(join(directory, 'mocks', body.id), 'utf8')).toBe(TEXT);

  const socket = new WebSocket(`${origin.replace('http', 'ws')}/mock/${body.key}/v1/orders`);
  cleanup(() => socket.terminate());
  const got: string[] = [];
  socket.on('message', (data) => got.push(data.toString()));
  await new Promise((resolve) => socket.once('open', resolve));
  socket.send('{"type":"ping","id":1}');
  await until(() => got.length === 1);
  expect(got[0]).toBe('{"type":"pong","id":1}');
  await until(() => live.events.some((one) => one.type === 'mock' && one.mock.rules[0]?.count === 1));

  // A mistake does not stop the server, and the text is kept.
  const wrong = await browser.fetch(`/api/mocks/${body.id}`, 'PUT', { text: 'rules: 3' });
  expect(wrong.body).toMatchObject({ problem: 'Line 1: Write a list of rules', clients: 1 });
  socket.send('{"type":"ping","id":2}');
  await until(() => got.length === 2);
  // A change from outside is seen too.
  writeFileSync(join(directory, 'mocks', body.id), TEXT.replace('pong', 'PONG'));
  expect((await browser.fetch(`/api/mocks/${body.id}`)).body.problem).toBeNull();
  const off = await browser.fetch(`/api/mocks/${body.id}/rules/0`, 'PUT', { off: true });
  expect(off.body.rules[0].isOff).toBe(true);
  expect((await browser.fetch(`/api/mocks/${body.id}/rules/9`, 'PUT', { off: true })).status).toBe(400);
  const dropped = new Promise((resolve) => socket.once('close', resolve));
  await browser.fetch(`/api/mocks/${body.id}/control`, 'POST', { action: 'drop' });
  expect(await dropped).toBe(1006);

  await stop();
  const again = await start({ DATA_DIR: directory });
  const [mock] = (await (await signedIn(again.origin)).fetch('/api/mocks')).body;
  expect(mock.key).toBe(body.key);
});

it('a mock can come from a session, and an address that does not exist is refused', async () => {
  const { origin } = await start();
  const browser = await signedIn(origin);
  const mock = (await make(browser)).body;
  const url = `${origin.replace('http', 'ws')}/mock/${mock.key}`;
  const { id } = await browser.connect({ protocol: 'websocket', url });
  await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.state === 'open');
  await browser.fetch(`/api/connections/${id}/messages`, 'POST', {
    kind: 'text',
    data: '{"type":"ping","id":"x"}',
  });
  await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.received === 1);
  const copy = (await browser.fetch('/api/mocks', 'POST', { name: 'Copy', connection: id })).body;
  expect(copy.rules[0]).toMatchObject({ when: 'type = ping', answer: '{ type: pong, id: $id }' });
  const status = (address: string) =>
    new Promise((resolve) => {
      const socket = new WebSocket(address);
      socket.on('error', () => {});
      socket.on('unexpected-response', (_request, response) => resolve(response.statusCode));
    });
  expect(await status(`${origin.replace('http', 'ws')}/mock/${'x'.repeat(16)}`)).toBe(404);
  await browser.fetch(`/api/mocks/${mock.id}/control`, 'POST', { action: 'stop' });
  expect(await status(url)).toBe(503);
  await browser.fetch(`/api/mocks/${mock.id}`, 'DELETE');
  expect(await status(url)).toBe(404);
});

it('a visitor of a public server only sees their own mocks', async () => {
  const { origin, directory } = await start({ SOCKET_TESTER_MODE: 'public', SOCKET_TESTER_PASSWORD: 'off' });
  const visitors = [new Browser(origin), new Browser(origin)] as const;
  for (const visitor of visitors) await visitor.fetch('/api/session');
  const { body } = await make(visitors[0]);
  expect((await visitors[1].fetch('/api/mocks')).body).toEqual([]);
  expect(() => readFileSync(join(directory, 'mocks', body.id))).toThrow();
  // It is this same server, so it can be tried from here even though private networks are blocked. The address is
  // the one from the outside, which may not work from the inside.
  const url = `wss://sockets.example/mock/${body.key}`;
  const { id } = await visitors[0].connect({ protocol: 'websocket', url });
  await until(async () => (await visitors[0].fetch(`/api/connections/${id}`)).body.state === 'open');
});
