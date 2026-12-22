import { Server } from 'socket.io';
import { describe, expect, it } from 'vitest';
import { connect, http, https, notes, reaches, received, stepsOf, until } from './helpers.ts';

async function chat() {
  const { server, port } = await http();
  const io = new Server(server);
  io.on('connection', (socket) => {
    socket.on('hello', (data, reply) => reply?.({ got: data }));
    socket.on('file', (data) => socket.emit('file', data));
    socket.on('message', (data) => socket.send(data));
  });
  return { io, port, url: `http://127.0.0.1:${port}` };
}

describe.each([[['polling', 'websocket']], [['polling']], [['websocket']]] as const)(
  'over %s',
  (transports) => {
    it('sends events, gets acknowledgements and keeps bytes', async () => {
      const { url } = await chat();
      const connection = connect({ protocol: 'socketio', url, transports: [...transports] });
      await reaches(connection, 'open');
      expect(stepsOf(connection)).toMatchObject({ resolve: 'passed', tcp: 'passed', handshake: 'passed' });

      await connection.send({ kind: 'event', event: 'hello', args: [{ a: 1 }], ack: true });
      await until(() => received(connection).length === 1);
      expect(received(connection)[0]).toMatchObject({ event: 'hello', ack: true, data: '[{"got":{"a":1}}]' });
      expect(received(connection)[0]?.rttMs).toBeGreaterThan(0);

      await connection.send({
        kind: 'event',
        event: 'file',
        args: [{ body: { $binary: 'AQL/' } }],
        ack: false,
      });
      await connection.send({ kind: 'text', data: 'hi' });
      await until(() => received(connection).length === 3);
      expect(received(connection)[1]).toMatchObject({ event: 'file', data: '[{"body":{"$binary":"AQL/"}}]' });
      expect(received(connection)[2]).toMatchObject({ event: 'message', data: '["hi"]' });
    });
  },
);

it('uses the namespace, the credentials, the query and the headers', async () => {
  const { io, url } = await chat();
  const seen: unknown[] = [];
  io.of('/support').on('connection', (socket) => {
    const { auth, query, headers } = socket.handshake;
    seen.push([auth, query.region, headers['x-team']]);
  });
  const connection = connect({
    protocol: 'socketio',
    url: `${url}/?region=eu`,
    namespace: '/support',
    auth: { token: 'abc' },
    headers: { 'X-Team': 'qa' },
  });
  await until(() => seen.length === 1);
  await reaches(connection, 'open');
  expect(seen).toEqual([[{ token: 'abc' }, 'eu', 'qa']]);
});

it('repeats what the server said when it refuses', async () => {
  const { io, url } = await chat();
  io.use((_socket, next) => next(new Error('bad token')));
  const connection = connect({ protocol: 'socketio', url });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({
    code: 'REFUSED',
    message: 'bad token',
    step: 'handshake',
  });
});

it.each([['polling'], ['websocket']] as const)('explains a wrong path over %s', async (transport) => {
  const { port } = await http((_request, response) => response.writeHead(404).end());
  const connection = connect({
    protocol: 'socketio',
    url: `http://127.0.0.1:${port}`,
    transports: [transport],
  });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ httpStatus: 404, step: 'handshake' });
});

it('never follows a redirect, so headers and private addresses stay safe', async () => {
  let reached = 0;
  const hidden = await http((_request, response) => {
    reached++;
    response.end();
  });
  const { port } = await http((_request, response) =>
    response.writeHead(302, { location: `http://127.0.0.1:${hidden.port}/` }).end(),
  );
  const connection = connect({
    protocol: 'socketio',
    url: `http://127.0.0.1:${port}`,
    headers: { Authorization: 'secret' },
  });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ httpStatus: 302 });
  expect(reached).toBe(0);
});

it('does not reach private networks on a public server', async () => {
  const { url } = await chat();
  for (const transport of ['polling', 'websocket'] as const) {
    const connection = connect(
      { protocol: 'socketio', url, transports: [transport] },
      { allowPrivate: false },
    );
    await reaches(connection, 'failed');
    expect(connection.snapshot().failure).toMatchObject({ code: 'PRIVATE_NETWORK', step: 'resolve' });
  }
});

it('works over TLS', async () => {
  const { server, port } = await https();
  new Server(server);
  const connection = connect({ protocol: 'socketio', url: `https://localhost:${port}`, verifyTls: false });
  await reaches(connection, 'open');
  expect(stepsOf(connection).tls).toBe('passed');
});

it('comes back after a cut', async () => {
  const { io, url } = await chat();
  const connection = connect({ protocol: 'socketio', url, reconnect: { baseDelayMs: 20, maxDelayMs: 40 } });
  await reaches(connection, 'open');
  io.disconnectSockets(true);
  await until(() => connection.snapshot().stats.reconnects === 1);
  await reaches(connection, 'open');
  expect(notes(connection)).toEqual(['opened', 'lost', 'retrying', 'opened']);
});
