import { type ConnectionConfig, connectionConfigSchema } from '@socket-tester/schema';
import { expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { fillConfig, filler, visibleFiller } from '../src/variables.ts';
import { connect, http, reaches, received, until } from './helpers.ts';

const values = new Map([
  ['HOST', { value: 'example.dev', secret: false }],
  ['TOKEN', { value: 'a&b=c', secret: true }],
]);

it('replaces only the names that exist', () => {
  expect(filler(values)('$HOST $TOKEN $SYS/# $5 $host')).toBe('example.dev a&b=c $SYS/# $5 $host');
  expect(visibleFiller(values)('$HOST $TOKEN')).toBe('example.dev $TOKEN');
});

it('escapes values in the query and complains about missing ones', () => {
  const config = connectionConfigSchema.parse({ protocol: 'websocket', url: 'wss://$HOST/x?t=$TOKEN' });
  expect(fillConfig(config, values).url).toBe('wss://example.dev/x?t=a%26b%3Dc');
  const whole = connectionConfigSchema.parse({ protocol: 'websocket', url: '$HOST/x' });
  expect(fillConfig(whole, values).url).toBe('example.dev/x');
  const missing = { ...config, headers: { a: '$NOPE' } } as ConnectionConfig;
  expect(() => fillConfig(missing, values)).toThrow('$NOPE has no value');
  const mqtt = connectionConfigSchema.parse({
    protocol: 'mqtt',
    url: 'mqtt://x',
    subscriptions: [{ topic: '$SYS/#' }],
  });
  expect(fillConfig(mqtt, values)).toMatchObject({ subscriptions: [{ topic: '$SYS/#' }] });
});

it('checks again an address that was only a variable', async () => {
  const variables = { get: () => ({ value: 'https://example.dev', secret: false }) };
  const connection = connect({ protocol: 'websocket', url: '$HOST' }, undefined, undefined, { variables });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure?.code).toBe('BAD_ADDRESS');
});

it('sends secrets but never keeps them, and asks for new ones once', async () => {
  let token = 'old';
  let renewals = 0;
  const { server, port } = await http();
  const sockets = new WebSocketServer({
    server,
    verifyClient: ({ req }: { req: { headers: Record<string, unknown> } }) =>
      req.headers.authorization === 'Bearer new',
  });
  sockets.on('connection', (socket) =>
    socket.on('message', (data) => socket.send(`got ${data.toString().length}`)),
  );
  const config = {
    protocol: 'websocket' as const,
    url: `ws://127.0.0.1:${port}/`,
    headers: { Authorization: 'Bearer $TOKEN' },
  };
  const variables = {
    get: (name: string) => (name === 'TOKEN' ? { value: token, secret: true } : undefined),
  };
  const connection = connect(config, undefined, undefined, {
    variables,
    renew: async () => {
      renewals++;
      token = 'new';
      return true;
    },
  });
  await reaches(connection, 'open');
  expect(renewals).toBe(1);
  await connection.send({ kind: 'text', data: 'my $TOKEN' });
  await until(() => received(connection).length === 1);
  expect(received(connection)[0]?.data).toBe('got 6');
  expect(JSON.stringify([connection.snapshot(), connection.log.after(0, 100)])).not.toMatch(
    /"new"|my new|Bearer new/,
  );

  const hopeless = connect(config, undefined, undefined, {
    variables,
    renew: async () => {
      renewals++;
      token = 'wrong';
      return true;
    },
  });
  await reaches(hopeless, 'open');
  hopeless.close();
  await reaches(hopeless, 'closed');
  token = 'wrong';
  hopeless.open();
  await reaches(hopeless, 'failed');
  expect(renewals).toBe(2);
  expect(hopeless.snapshot().failure?.httpStatus).toBe(401);
});
