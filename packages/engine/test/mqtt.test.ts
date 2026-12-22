import { createServer } from 'node:net';
import { readingEverything } from '@socket-tester/mock';
import { Aedes } from 'aedes';
import { expect, it } from 'vitest';
import { createWebSocketStream, WebSocketServer } from 'ws';
import { cleanup, connect, http, listen, reaches, received, stepsOf, until } from './helpers.ts';

type BrokerOptions = Parameters<typeof Aedes.createBroker>[0];

async function broker(options?: BrokerOptions) {
  const aedes = await Aedes.createBroker(options);
  cleanup(() => new Promise<void>((resolve) => aedes.close(() => resolve())));
  const port = await listen(createServer(aedes.handle));
  return { aedes, url: `mqtt://127.0.0.1:${port}` };
}

const publish = (topic: string, data: string, more = {}) =>
  ({
    kind: 'publish',
    topic,
    data,
    encoding: 'text',
    qos: 0,
    retain: false,
    exchange: '',
    contentType: '',
    properties: {},
    ...more,
  }) as const;

const noteOf = (connection: ReturnType<typeof connect>, event: string) => {
  const line = connection.log.after(0, 1_000).find((message) => message.event === event);
  return line && JSON.parse(line.data);
};

it.each([
  ['5', 'MQTT 5'],
  ['3.1.1', 'MQTT 3.1.1'],
] as const)('subscribes and publishes with version %s', async (version, detail) => {
  const { url } = await broker();
  const connection = connect({
    protocol: 'mqtt',
    url,
    version,
    subscriptions: [{ topic: 'home/#', qos: 1 }],
  });
  await until(() => noteOf(connection, 'subscribed'));
  expect(connection.snapshot().steps[3]?.detail).toBe(detail);
  expect(stepsOf(connection)).toMatchObject({ resolve: 'passed', tcp: 'passed', tls: 'skipped' });
  await connection.send(publish('home/door', 'open', { qos: 1, retain: true, properties: { from: 'test' } }));
  await connection.send(publish('home/bytes', '/wD/', { encoding: 'base64' }));
  await connection.send(publish('other/door', 'open'));
  await until(() => received(connection).length === 2);
  expect(received(connection)).toMatchObject([
    { kind: 'text', topic: 'home/door', data: 'open', meta: { qos: 1 } },
    { kind: 'binary', topic: 'home/bytes', data: '/wD/' },
  ]);
  if (version === '5') expect(received(connection)[0]?.meta?.['user.from']).toBe('test');
  expect(connection.snapshot().stats.rttP50Ms).toBeGreaterThan(0);

  await connection.send({ kind: 'subscribe', topic: 'other/#', qos: 0 });
  await connection.send({ kind: 'unsubscribe', topic: 'home/#' });
  await connection.send(publish('home/door', 'no'));
  await connection.send(publish('other/door', 'yes'));
  await until(() => received(connection).length === 3);
  expect(received(connection)[2]).toMatchObject({ topic: 'other/door', data: 'yes' });
  await expect(connection.send(publish('home/+', 'x'))).rejects.toMatchObject({ code: 'BAD_TOPIC' });
  await expect(connection.send({ kind: 'text', data: 'x' })).rejects.toMatchObject({ code: 'WRONG_KIND' });
});

it('falls back when the broker only knows the old version', async () => {
  const versions: number[] = [];
  const { url } = await broker({
    preConnect: (_client, packet, done) => {
      versions.push(packet.protocolVersion ?? 0);
      // What an old broker does: it hangs up.
      done(packet.protocolVersion === 5 ? new Error('unknown version') : null, packet.protocolVersion !== 5);
    },
  });
  const connection = connect({ protocol: 'mqtt', url });
  await reaches(connection, 'open');
  expect(versions).toEqual([5, 4]);
  expect(connection.snapshot().steps[3]?.detail).toBe('MQTT 3.1.1');
});

it('explains a wrong password', async () => {
  const { url } = await broker({
    authenticate: (_client, username, password, done) =>
      done(null, username === 'ana' && password?.toString() === 'secret'),
  });
  const wrong = connect({ protocol: 'mqtt', url, username: 'ana', password: 'no' });
  await reaches(wrong, 'failed');
  expect(wrong.snapshot().failure).toMatchObject({ step: 'handshake' });
  expect(wrong.snapshot().failure?.code).toMatch(/^MQTT_/);
  const right = connect({ protocol: 'mqtt', url, username: 'ana', password: 'secret' });
  await reaches(right, 'open');
});

it('says when a subscription is refused', async () => {
  const { url } = await broker({
    authorizeSubscribe: (_client, subscription, done) =>
      done(null, subscription.topic === 'ok' ? subscription : null),
  });
  const connection = connect({ protocol: 'mqtt', url, subscriptions: [{ topic: 'forbidden' }] });
  await until(() => noteOf(connection, 'notSubscribed'));
  expect(noteOf(connection, 'notSubscribed')).toMatchObject({ topic: 'forbidden' });
  expect(connection.state).toBe('open');
});

it('works over WebSocket and subscribes again after a cut', async () => {
  const aedes = await Aedes.createBroker();
  cleanup(() => aedes.close());
  const { server, port } = await http();
  const sockets = new WebSocketServer({ server });
  sockets.on('connection', (socket) => {
    const stream = createWebSocketStream(socket);
    stream.on('error', () => {});
    aedes.handle(readingEverything(stream));
  });
  const connection = connect({
    protocol: 'mqtt',
    url: `ws://127.0.0.1:${port}/mqtt`,
    subscriptions: [{ topic: 'a' }],
    reconnect: { baseDelayMs: 20, maxDelayMs: 40 },
  });
  // The cut has to come after the first subscription, or there would only be one to see.
  await until(() => noteOf(connection, 'subscribed'));
  for (const client of sockets.clients) client.terminate();
  await until(() => connection.snapshot().stats.reconnects === 1);
  await until(() => connection.log.after(0, 100).filter((one) => one.event === 'subscribed').length === 2);
  await connection.send(publish('a', 'hi'));
  await until(() => received(connection).length === 1);
});

it('stops at the right step and respects a public server', async () => {
  const { url } = await broker();
  const blocked = connect({ protocol: 'mqtt', url }, { allowPrivate: false });
  await reaches(blocked, 'failed');
  expect(blocked.snapshot().failure).toMatchObject({ code: 'PRIVATE_NETWORK', step: 'resolve' });
  const silent = createServer(() => {});
  const port = await listen(silent);
  const waiting = connect({ protocol: 'mqtt', url: `mqtt://127.0.0.1:${port}`, timeoutMs: 200 });
  await reaches(waiting, 'failed');
  expect(waiting.snapshot().failure).toMatchObject({ code: 'ETIMEDOUT', step: 'handshake' });
});
