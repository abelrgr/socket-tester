import { expect, it } from 'vitest';
import { readOptions } from '../src/options.ts';

const read = (query: string) => readOptions(new URLSearchParams(query));

it('sends one message per second unless the address asks for more', () => {
  expect(read('').rate).toBe(1);
  expect(read('rate=').rate).toBe(1);
  expect(read('rate=many').rate).toBe(1);
  expect(read('rate=10').rate).toBe(10);
  expect(read('rate=5000').rate).toBe(1_000);
});
