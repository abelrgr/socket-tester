import { describe, expect, it } from 'vitest';
import { isPublicAddress } from '../src/index.ts';
import { MessageLog } from '../src/message-log.ts';
import { RoundTrips } from '../src/round-trips.ts';
import { decodeArgs, encodeArgs } from '../src/socketio.ts';

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111'])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.100.100.100',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:0:1::1',
    'not an address',
  ])('blocks %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('MessageLog', () => {
  const line = (data: string) => ({
    at: 0,
    direction: 'in' as const,
    kind: 'text' as const,
    data,
    size: data.length,
  });

  it('keeps the newest messages and never repeats a number', () => {
    const log = new MessageLog(3, 1e6);
    expect([log.firstSeq, log.lastSeq, log.length]).toEqual([1, 0, 0]);
    for (let i = 1; i <= 5_000; i++) log.push(line(String(i)));
    expect([log.firstSeq, log.lastSeq, log.length]).toEqual([4_998, 5_000, 3]);
    expect(log.after(0, 10).map((message) => message.data)).toEqual(['4998', '4999', '5000']);
    expect(log.after(4_999, 10).map((message) => message.seq)).toEqual([5_000]);
    expect(log.after(5_000, 10)).toEqual([]);
    expect(log.after(4_997, 2).map((message) => message.seq)).toEqual([4_998, 4_999]);
  });

  it('is limited by memory too, but always keeps the last message', () => {
    const log = new MessageLog(1_000, 1_000);
    for (let i = 0; i < 10; i++) log.push(line('x'.repeat(200)));
    expect(log.length).toBe(2);
    log.push(line('x'.repeat(5_000)));
    expect(log.length).toBe(1);
  });
});

describe('RoundTrips', () => {
  it('matches by id and tells numbers from text', () => {
    const trips = new RoundTrips('id');
    trips.sent('{"id":1}');
    expect(trips.received('{"id":"1"}')).toBeUndefined();
    expect(trips.received('{"other":1}')).toBeUndefined();
    expect(trips.received('{"id":1}')).toBeGreaterThanOrEqual(0);
    expect(trips.received('{"id":1}')).toBeUndefined();
  });

  it('gives percentiles', () => {
    const trips = new RoundTrips('id');
    expect(trips.percentiles()).toEqual({ p50: null, p99: null });
    for (let ms = 1; ms <= 100; ms++) trips.add(ms);
    expect(trips.percentiles()).toEqual({ p50: 50, p99: 99 });
  });
});

it('keeps the bytes inside an event', () => {
  const args = [{ file: Buffer.from([1, 2, 255]), list: [Buffer.from('a')] }, null, 5];
  const text = encodeArgs(args);
  expect(text).toBe('[{"file":{"$binary":"AQL/"},"list":[{"$binary":"YQ=="}]},null,5]');
  expect(decodeArgs(JSON.parse(text))).toEqual(args);
});
