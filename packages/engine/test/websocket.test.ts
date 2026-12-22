import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { DEFAULT_LIMITS } from '../src/index.ts';
import {
  cleanup,
  connect,
  http,
  https,
  listen,
  notes,
  reaches,
  received,
  stepsOf,
  stop,
  until,
} from './helpers.ts';

const fast = { baseDelayMs: 20, maxDelayMs: 40 };

async function echo() {
  const { server, port } = await http();
  const sockets = new WebSocketServer({ server, handleProtocols: (offered) => [...offered][0] ?? false });
  const requests: { headers: Record<string, unknown> }[] = [];
  sockets.on('connection', (socket, request) => {
    requests.push({ headers: request.headers });
    socket.on('message', (data, binary) => socket.send(data, { binary }));
  });
  return { server, port, sockets, requests, url: `ws://127.0.0.1:${port}/` };
}

it('connects, explains each step and sends what was asked', async () => {
  const { url, requests } = await echo();
  const connection = connect({
    protocol: 'websocket',
    url,
    subprotocols: ['orders.v1', 'other'],
    headers: { Authorization: 'Bearer abc' },
  });
  await reaches(connection, 'open');
  expect(stepsOf(connection)).toEqual({
    resolve: 'passed',
    tcp: 'passed',
    tls: 'skipped',
    handshake: 'passed',
    firstMessage: 'waiting',
  });
  expect(requests[0]?.headers).toMatchObject({
    authorization: 'Bearer abc',
    'sec-websocket-protocol': 'orders.v1,other',
  });
  expect(connection.snapshot().steps[3]?.detail).toBe('Subprotocol orders.v1');

  await connection.send({ kind: 'text', data: '{"id":7,"ñ":"é"}' });
  await connection.send({ kind: 'binary', data: 'AQL/' });
  await until(() => received(connection).length === 2);
  const [text, binary] = received(connection);
  expect(text).toMatchObject({ kind: 'text', data: '{"id":7,"ñ":"é"}', size: 18 });
  expect(text?.rttMs).toBeGreaterThan(0);
  expect(binary).toMatchObject({ kind: 'binary', data: 'AQL/', size: 3 });
  expect(binary?.rttMs).toBeUndefined();
  expect(stepsOf(connection).firstMessage).toBe('passed');
  expect(connection.snapshot().stats).toMatchObject({
    sent: 2,
    received: 2,
    sentBytes: 21,
    receivedBytes: 21,
  });
});

it('stops at the step that failed and does not insist', async () => {
  const { server, port } = await http();
  await stop(server);
  const connection = connect({ protocol: 'websocket', url: `ws://127.0.0.1:${port}/`, reconnect: fast });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ code: 'ECONNREFUSED', step: 'tcp' });
  expect(stepsOf(connection)).toMatchObject({ resolve: 'passed', tcp: 'failed', handshake: 'waiting' });
  expect(notes(connection)).toEqual(['failed']);
});

it('says so when the name does not exist', async () => {
  const connection = connect({ protocol: 'websocket', url: 'ws://nothing.invalid/' });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ step: 'resolve' });
});

it.each([
  [401, 'The server wants credentials.'],
  [302, 'The server redirects to another address. Use that one instead.'],
])('explains an answer of %i', async (status, message) => {
  const { port } = await http((_request, response) =>
    response.writeHead(status, { location: 'http://127.0.0.1:1/' }).end(),
  );
  const connection = connect({ protocol: 'websocket', url: `ws://127.0.0.1:${port}/` });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ step: 'handshake', httpStatus: status, message });
  expect(stepsOf(connection)).toMatchObject({ tcp: 'passed', handshake: 'failed' });
});

it('gives up on a server that accepts and says nothing', async () => {
  const server = createTcpServer(() => {});
  const port = await listen(server);
  const connection = connect({ protocol: 'websocket', url: `ws://127.0.0.1:${port}/`, timeoutMs: 200 });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ code: 'ETIMEDOUT', step: 'handshake' });
});

it('checks the certificate unless told not to', async () => {
  const { server, port } = await https();
  new WebSocketServer({ server });
  const url = `wss://localhost:${port}/`;
  const strict = connect({ protocol: 'websocket', url });
  await reaches(strict, 'failed');
  expect(strict.snapshot().failure).toMatchObject({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT', step: 'tls' });

  const relaxed = connect({ protocol: 'websocket', url, verifyTls: false });
  await reaches(relaxed, 'open');
  expect(relaxed.snapshot().steps[2]).toMatchObject({
    status: 'passed',
    detail: 'TLSv1.3, certificate not verified',
  });
});

it('comes back after a cut and subscribes again', async () => {
  const { server, port, sockets, url } = await echo();
  const hello = { kind: 'text' as const, data: '{"type":"subscribe"}' };
  const connection = connect({ protocol: 'websocket', url, reconnect: fast, onOpen: [hello] });
  await until(() => received(connection).length === 1);

  for (const client of sockets.clients) client.terminate();
  sockets.close();
  await stop(server);
  await reaches(connection, 'reconnecting');
  await until(() => notes(connection).filter((note) => note === 'retrying').length >= 2);

  const again = createServer();
  const answers = new WebSocketServer({ server: again });
  answers.on('connection', (socket) => socket.on('message', (data) => socket.send(data.toString())));
  await listen(again, port);
  await until(() => received(connection).length === 2);
  expect(connection.state).toBe('open');
  expect(connection.snapshot().stats.reconnects).toBe(1);
  expect(notes(connection).slice(0, 3)).toEqual(['opened', 'lost', 'retrying']);
});

it('stops after the tries it was given', async () => {
  const { server, sockets, url } = await echo();
  const connection = connect({ protocol: 'websocket', url, reconnect: { ...fast, maxAttempts: 2 } });
  await reaches(connection, 'open');
  for (const client of sockets.clients) client.terminate();
  await stop(server);
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure?.code).toBe('GAVE_UP');
  expect(notes(connection).filter((note) => note === 'retrying')).toHaveLength(2);
});

it('closes on purpose without coming back, and can open again', async () => {
  const { url, sockets } = await echo();
  const connection = connect({ protocol: 'websocket', url, reconnect: fast });
  await reaches(connection, 'open');
  const code = new Promise((resolve) => [...sockets.clients][0]?.on('close', resolve));
  connection.close(4001, 'bye');
  await reaches(connection, 'closed');
  expect(await code).toBe(4001);
  await expect(connection.send({ kind: 'text', data: 'x' })).rejects.toMatchObject({ code: 'NOT_OPEN' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(connection.state).toBe('closed');
  connection.open();
  await reaches(connection, 'open');
});

it('can be cancelled while it connects', async () => {
  const server = createTcpServer(() => {});
  const port = await listen(server);
  const connection = connect({ protocol: 'websocket', url: `ws://127.0.0.1:${port}/` });
  await until(() => stepsOf(connection).tcp === 'passed');
  connection.close();
  expect(connection.state).toBe('closed');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(connection.state).toBe('closed');
});

it('notices a server that went silent', async () => {
  const { port, server } = await http();
  const sockets = new WebSocketServer({ server, autoPong: false });
  cleanup(() => sockets.close());
  const connection = connect({
    protocol: 'websocket',
    url: `ws://127.0.0.1:${port}/`,
    pingIntervalMs: 50,
    reconnect: { enabled: false },
  });
  await reaches(connection, 'open');
  await reaches(connection, 'closed');
  expect(connection.log.after(0, 10).find((one) => one.event === 'lost')?.data).toContain(
    'stopped answering',
  );
});

it('measures the network with pings', async () => {
  const { url } = await echo();
  const connection = connect({ protocol: 'websocket', url, pingIntervalMs: 20 });
  await until(() => connection.snapshot().stats.pingMs !== null);
  expect(connection.snapshot().stats.pingMs).toBeGreaterThan(0);
});

it('cuts a big message but remembers its size', async () => {
  const { url } = await echo();
  const connection = connect({ protocol: 'websocket', url }, undefined, {
    ...DEFAULT_LIMITS,
    maxStoredBytes: 10,
  });
  await reaches(connection, 'open');
  await connection.send({ kind: 'text', data: 'a'.repeat(50) });
  await until(() => received(connection).length === 1);
  expect(received(connection)[0]).toMatchObject({ data: 'a'.repeat(10), size: 50, truncated: true });
});

it('does not reach private networks on a public server', async () => {
  const { port, requests } = await echo();
  for (const host of ['127.0.0.1', 'localhost', '[::1]', '0x7f.1', '2130706433']) {
    const connection = connect(
      { protocol: 'websocket', url: `ws://${host}:${port}/` },
      { allowPrivate: false },
    );
    await reaches(connection, 'failed');
    expect(connection.snapshot().failure, host).toMatchObject({ code: 'PRIVATE_NETWORK', step: 'resolve' });
  }
  expect(requests).toHaveLength(0);
});

it('sends localhost to another machine when told to', async () => {
  const { port, requests } = await echo();
  const url = `ws://localhost:${port}/`;
  const connection = connect(
    { protocol: 'websocket', url },
    { allowPrivate: true, localhostAlias: '127.0.0.1' },
  );
  await reaches(connection, 'open');
  expect(connection.snapshot().steps[0]?.detail).toBe('127.0.0.1');
  expect(requests[0]?.headers.host).toBe(`localhost:${port}`);
  const wrong = connect(
    { protocol: 'websocket', url },
    { allowPrivate: true, localhostAlias: 'nothing.invalid' },
  );
  await reaches(wrong, 'failed');
  expect(wrong.snapshot().failure?.step).toBe('resolve');
});
