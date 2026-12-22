import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MessageRecord } from '@socket-tester/schema';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { fillAnswer, parseMock, switchRule } from '../src/mock-file.ts';
import { mockFrom } from '../src/mock-from-recording.ts';
import { MockServer } from '../src/mock-server.ts';
import { cleanup } from './helpers.ts';

const FILE = `
# The orders of the shop
name: Orders
rules:
  - when: connect
    reply: { type: welcome }
  - when: { type: subscribe }
    reply: { type: subscribed, id: $id, channel: $channel }
  - when: { type: ping } # comes every second
    reply: { type: pong, id: $id }
    after: 30ms
  - when: { type: twice }
    replies: [{ n: 1 }, hello]
  - every: 20ms
    send: { type: tick, n: <count> }
    off: true
`;

async function serve(text: string) {
  const mock = new MockServer(parseMock(text, 'test'));
  const server = createServer();
  server.on('upgrade', (request, socket, head) => {
    if (!mock.handleUpgrade(request, socket, head)) socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(() => {
    mock.dispose();
    server.close();
  });
  const connect = async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/`, ['orders.v1']);
    const got: string[] = [];
    const closed = new Promise<number>((resolve) => socket.once('close', resolve));
    socket.on('message', (data) => got.push(data.toString()));
    await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
    cleanup(() => socket.terminate());
    const says = (count: number) => vi.waitFor(() => expect(got.length).toBeGreaterThanOrEqual(count));
    return { socket, got, closed, says, send: (body: unknown) => socket.send(JSON.stringify(body)) };
  };
  return { mock, connect };
}

describe('a mock server', () => {
  it('answers with the first rule that fits and fills in the values', async () => {
    const { mock, connect } = await serve(FILE);
    const { send, got, says, socket } = await connect();
    expect(socket.protocol).toBe('orders.v1');
    send({ type: 'subscribe', id: 7, channel: 'orders' });
    send({ type: 'subscribe' });
    send({ type: 'twice' });
    send({ type: 'what' });
    send({ type: 'what' });
    await says(5);
    expect(got.map((one) => (one.startsWith('{') ? JSON.parse(one) : one))).toEqual([
      { type: 'welcome' },
      { type: 'subscribed', id: 7, channel: 'orders' },
      { type: 'subscribed' },
      { n: 1 },
      'hello',
    ]);
    const start = performance.now();
    send({ type: 'ping', id: 'a' });
    await says(6);
    expect(performance.now() - start).toBeGreaterThan(25);
    expect(got[5]).toBe('{"type":"pong","id":"a"}');
    const { rules, events, clients } = mock.snapshot();
    expect(rules.map((rule) => rule.count)).toEqual([1, 2, 1, 1, 0]);
    expect(rules[2]).toMatchObject({ when: 'type = ping', answer: '{ type: pong, id: $id }', isOff: false });
    expect(clients).toBe(1);
    expect(events[0]).toMatchObject({ kind: 'unanswered', text: '{"type":"what"}', count: 2 });
  });

  it('changes its rules without losing the clients', async () => {
    const { mock, connect } = await serve(FILE);
    const { got, says, send } = await connect();
    await says(1);
    const on = switchRule(FILE, 4, false);
    expect(on).toContain('# comes every second');
    mock.load(parseMock(on, 'test'));
    await says(4);
    expect(got.slice(1, 4).map((one) => JSON.parse(one).n)).toEqual([1, 2, 3]);
    mock.load(parseMock(switchRule(FILE, 1, true), 'test'));
    send({ type: 'subscribe' });
    await vi.waitFor(() => expect(mock.snapshot().events[0]?.kind).toBe('unanswered'));
    expect(got.join()).not.toContain('subscribed');
  });

  it('breaks on purpose', async () => {
    const { mock, connect } = await serve(FILE);
    const first = await connect();
    await first.says(1);
    mock.break('silent');
    first.send({ type: 'subscribe' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(first.got).toHaveLength(1);
    mock.break('answer');
    mock.break('broken');
    await first.says(4);
    expect(first.got.slice(1)).toEqual(['{"type":"', '{"type":7}', '']);
    mock.break('flood');
    await vi.waitFor(() => expect(first.got.length).toBe(5_004), 3_000);
    mock.break('drop');
    expect(await first.closed).toBe(1006);
    const second = await connect();
    mock.break('restart');
    expect(await second.closed).toBe(1012);
    await expect(connect()).rejects.toThrow();
    mock.start();
    const third = await connect();
    mock.stop();
    expect(await third.closed).toBe(1001);
  });
});

describe('the file of a mock', () => {
  it.each([
    ['rules:\n  - reply: hi', 'Line 2: Each rule starts with when or every'],
    ['rules:\n  - when: { a: 1 }', 'Line 2: Write reply or replies'],
    ['rules:\n  - every: 1ms\n    send: hi', 'Line 2: The shortest time is 10ms'],
    ['rules:\n  - when: { a: "/(/" }\n    reply: hi', 'Line 2: '],
    ['rules: 3', 'Line 1: Write a list of rules'],
  ])('says where the mistake is in %j', (text, message) => {
    expect(() => parseMock(text, 'x')).toThrow(message);
  });

  it('makes up data', () => {
    const filled = fillAnswer(
      {
        id: '<uuid>',
        price: '<number 1.50 9.99>',
        state: '<one of paid, shipped>',
        text: 'n <count> of $user.name',
      },
      { user: { name: 'Ana' } },
      3,
    ) as Record<string, unknown>;
    expect(filled.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(filled.price).toBeGreaterThanOrEqual(1.5);
    expect(filled.price).toBeLessThanOrEqual(9.99);
    expect(['paid', 'shipped']).toContain(filled.state);
    expect(filled.text).toBe('n 3 of Ana');
    // Nothing of the object itself can be reached.
    expect(fillAnswer({ a: '$constructor', b: '$user.length' }, { user: 'x' }, 1)).toEqual({});
  });

  it('comes from a recording', () => {
    let seq = 0;
    const line = (at: number, direction: 'in' | 'out', body: object): MessageRecord => ({
      seq: ++seq,
      at,
      direction,
      kind: 'text',
      data: JSON.stringify(body),
      size: 1,
    });
    const text = mockFrom('Shop', [
      line(0, 'out', { type: 'subscribe', id: 's-1', channel: 'orders' }),
      line(5, 'in', { type: 'order', total: 3 }),
      line(20, 'in', { type: 'subscribed', id: 's-1', channel: 'orders' }),
      line(1_005, 'in', { type: 'order', total: 4 }),
      line(2_005, 'in', { type: 'order', total: 5 }),
      line(2_100, 'out', { type: 'subscribe', id: 's-2', channel: 'other' }),
      line(2_101, 'in', { type: 'subscribed', id: 's-2', channel: 'other' }),
    ]);
    expect(parseMock(text, 'x')).toEqual({
      name: 'Shop',
      rules: [
        {
          kind: 'when',
          when: { type: 'subscribe' },
          replies: [{ type: 'subscribed', id: '$id', channel: '$channel' }],
          after: 20,
          sometimes: null,
          isOff: false,
        },
        { kind: 'every', every: 1_000, send: { type: 'order', total: 3 }, isOff: false },
      ],
    });
  });
});
