import type { MessageRecord } from '@socket-tester/schema';
import { expect, it } from 'vitest';
import {
  chatLine,
  compareMessages,
  headerLine,
  parseScenario,
  readChat,
  readHeader,
  readMessage,
  replay,
  runScenario,
  scenarioFrom,
} from '../src/index.ts';
import { makePlan } from '../src/replay.ts';
import { open, shop, testServers } from './helpers.ts';

let seq = 0;
const received = (body: unknown, more: Partial<MessageRecord> = {}): MessageRecord => {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  return { seq: ++seq, at: seq, direction: 'in', kind: 'text', data, size: data.length, ...more };
};
const values = { look: 'values' as const, ignore: [] };

it('pairs messages by kind and tells what changed', () => {
  const before = [
    received({ type: 'paid', id: 1, total: 84.5, items: [{ sku: 'a' }] }, { rttMs: 10 }),
    received({ type: 'pong', id: 2 }, { rttMs: 40 }),
    received({ type: 'stock', left: 2, createdAt: 'x' }),
    received({ type: 'gone' }),
  ];
  const after = [
    received({ type: 'stock', left: 2, createdAt: 'y' }),
    received({ type: 'pong', id: 2 }, { rttMs: 1_200 }),
    received({ type: 'paid', id: 9, total: '84.50', items: [{ sku: 'b' }], carrier: 'DHL' }),
    received({ type: 'new' }),
  ];
  const rows = compareMessages(before, after, values);
  expect(rows.map((row) => `${row.type} ${row.kind}`)).toEqual([
    'paid changed',
    'pong slower',
    'stock same',
    'gone missing',
    'new extra',
  ]);
  expect(rows[0]?.changes).toEqual([
    { path: 'total', kind: 'type', before: 84.5, after: '84.50' },
    { path: 'items[0].sku', kind: 'value', before: 'a', after: 'b' },
    { path: 'carrier', kind: 'added', after: 'DHL' },
  ]);
  const shape = compareMessages(before, after, { look: 'shape', ignore: ['carrier'] });
  expect(shape[0]?.changes.map((change) => change.path)).toEqual(['total']);
});

it('answers are paired with their own request', () => {
  const pair = (first: number, second: number) => [
    received({ type: 'pong', id: first, n: first }, { rttMs: 1 }),
    received({ type: 'pong', id: second, n: second }, { rttMs: 1 }),
  ];
  expect(compareMessages(pair(1, 2), pair(2, 1), values).map((row) => row.kind)).toEqual(['same', 'same']);
});

it('replays a recording against another server', async () => {
  const good = await shop(({ type, id }) =>
    type === 'buy' ? [{ type: 'paid', id, total: 5 }] : [{ type: 'pong', id }],
  );
  const bad = await shop(({ type, id }) => (type === 'buy' ? [{ type: 'paid', id, total: '5' }] : []));
  const first = open({ ...good, onOpen: [{ kind: 'text', data: '{"type":"ping","id":"0"}' }] });
  await expect.poll(() => first.log.lastSeq).toBe(3);
  await first.send({ kind: 'text', data: '{"type":"buy","id":"1"}' });
  await expect.poll(() => first.log.lastSeq).toBe(5);
  const recorded = first.log.after(0, 100);

  const { plan } = makePlan(recorded, first.config);
  expect(plan.map((one) => one.message)).toEqual([{ kind: 'text', data: '{"type":"buy","id":"1"}' }]);

  const again = await replay(recorded, open({ ...good, onOpen: first.config.onOpen }), values);
  expect(again.rows.map((row) => row.kind)).toEqual(['same', 'same']);
  const other = await replay(recorded, open({ ...bad, onOpen: first.config.onOpen }), values);
  expect(other.rows.map((row) => `${row.type} ${row.kind}`)).toEqual(['pong missing', 'paid changed']);
  await expect(
    replay(recorded, open({ protocol: 'websocket', url: 'ws://127.0.0.1:1/' }), values),
  ).rejects.toThrow('listening');
}, 15_000);

it('makes a scenario from a recording, and it passes', async () => {
  const servers = await testServers();
  const config = servers('orders', '&rate=50');
  const connection = open(config);
  await expect.poll(() => connection.state).toBe('open');
  await connection.send({ kind: 'text', data: '{"type":"subscribe","id":"s"}' });
  await expect.poll(() => connection.log.lastSeq).toBeGreaterThan(12);
  await connection.send({ kind: 'text', data: '{"type":"ping","id":"p"}' });
  await expect.poll(() => connection.log.lastSeq).toBeGreaterThan(20);
  const text = scenarioFrom(
    'From a recording',
    connection.config,
    connection.log.after(0, 100),
    connection.config,
  );
  const scenario = parseScenario(text, 'x');
  expect(scenario.steps.map((step) => step.kind)).toEqual([
    'send',
    'expect',
    'expect',
    'expect',
    'send',
    ...scenario.steps.slice(5).map(() => 'expect'),
  ]);
  const result = await runScenario(scenario, { open: () => open(config) });
  expect(result).toMatchObject({ status: 'passed', name: 'From a recording' });
});

it('reads its own files and forgives a line that was cut', () => {
  const connection = open({ protocol: 'websocket', url: 'ws://127.0.0.1:1/' });
  const line = headerLine({ name: 'x', startedAt: 5, config: connection.config });
  expect(readHeader(line)).toMatchObject({ name: 'x', config: { protocol: 'websocket' } });
  expect(readHeader('{}')).toBeNull();
  const message = received({ a: 1 }, { rttMs: 2, meta: { qos: 1 } });
  const text = JSON.stringify(message);
  expect(readMessage(text)).toEqual(message);
  expect(readMessage(text.slice(0, -5))).toBeNull();
  // The chat with the AI goes in lines of its own, and one kind is never taken for the other.
  const exchange = {
    at: 5,
    model: 'm',
    question: 'Why?\nReally?',
    answer: { title: 'T', answer: 'A', basedOn: [1], kind: 'none' as const, name: '', content: '' },
  };
  const said = chatLine(exchange);
  expect(said.trimEnd()).not.toContain('\n');
  expect(readChat(said)).toEqual(exchange);
  expect(readMessage(said)).toBeNull();
  expect(readChat(text)).toBeNull();
  expect(readChat(said.slice(0, -5))).toBeNull();
});
