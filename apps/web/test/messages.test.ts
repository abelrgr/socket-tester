import type { MessageRecord } from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import { matcher, summaryOf } from '../src/lib/messages.ts';
import { complete, detect } from '../src/lib/protocols.ts';
import { compareLines } from '../src/session/compare-lines.ts';
import { EMPTY, fromMessage, toMessage } from '../src/session/draft.ts';

let seq = 0;
const record = (data: string, more: Partial<MessageRecord> = {}): MessageRecord => ({
  seq: ++seq,
  at: 1_000,
  direction: 'in',
  kind: 'text',
  data,
  size: data.length,
  ...more,
});

it('summarizes each kind of message', () => {
  expect(summaryOf(record('{"type":"order.paid","total":5,"tags":["a"]}'))).toEqual({
    type: 'order.paid',
    rest: 'total=5  tags=["a"]',
  });
  expect(summaryOf(record('24.5', { topic: 'a/b' }))).toEqual({ type: 'a/b', rest: '24.5' });
  expect(summaryOf(record('[{"room":"x"}]', { kind: 'event', event: 'join' }))).toEqual({
    type: 'join',
    rest: 'room=x',
  });
  expect(summaryOf(record('AQI=', { kind: 'binary', size: 2 }))).toEqual({ type: '', rest: '2 bytes' });
  expect(summaryOf(record('not json\n at all'))).toEqual({ type: '', rest: 'not json at all' });
});

it('filters by type, topic, text, direction and time', () => {
  const all = [
    record('{"type":"order.paid"}'),
    record('{"type":"ping","note":"order"}', { direction: 'out' }),
    record('7', { topic: 'home/door', at: 5_000 }),
  ];
  const found = (filter: Partial<Parameters<typeof matcher>[0]>) =>
    all
      .filter(matcher({ text: '', direction: 'all', range: null, ...filter }))
      .map((one) => all.indexOf(one));
  expect(found({})).toEqual([0, 1, 2]);
  expect(found({ text: 'ORDER' })).toEqual([0, 1]);
  expect(found({ text: 'type:order' })).toEqual([0]);
  expect(found({ text: 'topic:home' })).toEqual([2]);
  expect(found({ text: 'order note' })).toEqual([1]);
  expect(found({ direction: 'out' })).toEqual([1]);
  expect(found({ range: [4_000, 6_000] })).toEqual([2]);
});

it('compares line by line, without counting a comma as a change', () => {
  const lines = compareLines(
    ['{', '  "a": 1,', '  "b": 2', '}'],
    ['{', '  "a": 1,', '  "b": "2",', '  "c": 3', '}'],
  );
  expect(lines.map((line) => line.kind[0] + line.text.trim())).toEqual([
    's{',
    's"a": 1,',
    'r"b": 2',
    'a"b": "2",',
    'a"c": 3',
    's}',
  ]);
  expect(compareLines(['a'], ['a'])).toEqual([{ kind: 'same', text: 'a' }]);
});

describe('addresses', () => {
  it.each([
    ['wss://x/socket', 'websocket'],
    ['ws://x/mqtt', 'mqtt'],
    ['https://x/', 'socketio'],
    ['https://x/v1/events', 'sse'],
    ['https://events.example.com/', 'socketio'],
    ['MQTTS://x', 'mqtt'],
    ['amqp://x', 'amqp'],
    ['example.com', 'websocket'],
  ])('%s is %s', (address, protocol) => expect(detect(address)).toBe(protocol));

  it('get the scheme people leave out', () => {
    expect(complete('websocket', 'example.com/x')).toBe('wss://example.com/x');
    expect(complete('websocket', 'localhost:8080')).toBe('ws://localhost:8080');
    expect(complete('mqtt', ' mqtt://a ')).toBe('mqtt://a');
  });
});

it('turns what is written into a message and back', () => {
  expect(toMessage('websocket', { ...EMPTY, kind: 'binary', data: '01 FF, 0xa0' })).toEqual({
    kind: 'binary',
    data: 'Af+g',
  });
  expect(fromMessage({ kind: 'binary', data: 'Af+g' }).data).toBe('01 ff a0');
  expect(toMessage('socketio', { ...EMPTY, name: 'join', data: '{"a":1}' })).toMatchObject({
    args: [{ a: 1 }],
  });
  expect(toMessage('socketio', { ...EMPTY, name: 'join', data: '[1,2]' })).toMatchObject({ args: [1, 2] });
  expect(() => toMessage('websocket', { ...EMPTY, kind: 'binary', data: '0' })).toThrow('hexadecimal');
  expect(() => toMessage('mqtt', EMPTY)).toThrow('topic');
  const publish = toMessage('mqtt', { ...EMPTY, name: 'a/b', data: 'on', qos: 1, retain: true });
  expect(toMessage('mqtt', fromMessage(publish))).toEqual(publish);
});
