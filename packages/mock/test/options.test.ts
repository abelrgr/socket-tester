import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readOptions, Trouble } from '../src/options.ts';

const read = (query: string) => readOptions(new URLSearchParams(query));

it('sends one message per second unless the address asks for more', () => {
  expect(read('').rate).toBe(1);
  expect(read('rate=').rate).toBe(1);
  expect(read('rate=many').rate).toBe(1);
  expect(read('rate=10').rate).toBe(10);
  expect(read('rate=5000').rate).toBe(1_000);
});

it('reads one problem or several, and leaves out what it does not know', () => {
  const faults = (query: string) => [...read(query).faults];
  expect(faults('')).toEqual([]);
  expect(faults('fault=none')).toEqual([]);
  expect(faults('fault=slow')).toEqual(['slow']);
  expect(faults('fault=repeat,drop,fire,drop')).toEqual(['drop', 'repeat']);
  expect(faults('fault=slow&fault=silent')).toEqual(['slow', 'silent']);
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The numbers of the messages that come out in some seconds. */
function listen(query: string, seconds: number) {
  const trouble = new Trouble(read(query));
  const seen: number[] = [];
  const bad: number[] = [];
  const stop = trouble.feed((count, isBad) => {
    seen.push(count);
    if (isBad) bad.push(count);
  });
  vi.advanceTimersByTime(seconds * 1_000 + 100);
  stop();
  return { seen, bad };
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at);

it('repeats one of every ten messages', () => {
  expect(listen('fault=repeat', 12).seen).toEqual([...range(1, 10), 10, 11, 12]);
});

it('goes silent for ten seconds, loses what it had to send, and comes back', () => {
  const { seen } = listen('fault=silent', 35);
  expect(seen).toEqual([...range(1, 19), ...range(30, 35)]);
});

it('mixes the problems', () => {
  const { seen, bad } = listen('fault=repeat,bad,silent&silentAfterMs=21000', 21);
  expect(seen).toEqual([...range(1, 10), 10, ...range(11, 20), 20]);
  expect(bad).toEqual([20, 20]);

  // Slow and silent: the answer would come out in the silence, so it is lost.
  const trouble = new Trouble(read('fault=slow,silent'));
  const answered: string[] = [];
  trouble.answer(() => answered.push('early'));
  vi.advanceTimersByTime(19_000);
  trouble.answer(() => answered.push('late'));
  vi.advanceTimersByTime(5_000);
  expect(answered).toEqual(['early']);
});
