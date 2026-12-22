import { connectionConfigSchema } from '@socket-tester/schema';
import { expect, it } from 'vitest';
import { Registry } from '../src/index.ts';
import { cleanup, until } from './helpers.ts';

const config = connectionConfigSchema.parse({ protocol: 'websocket', url: 'ws://nothing.invalid/' });

it('deletes a session nobody looks at, but not one on a screen', async () => {
  const registry = new Registry({ policy: { allowPrivate: true }, maxPerOwner: 5, maxTotal: 5, idleMs: 100 });
  cleanup(() => registry.dispose());
  const forgotten = registry.create('a', config);
  const watched = registry.create('a', config);
  const stop = registry.watch('a', watched.id);
  const removed: string[] = [];
  registry.on('removed', (_owner, id) => removed.push(id));
  await until(() => removed.length === 1);
  expect(removed).toEqual([forgotten.id]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(registry.size).toBe(1);
  stop?.();
  await until(() => registry.size === 0);
});

it('has a limit for the whole server', () => {
  const registry = new Registry({
    policy: { allowPrivate: true },
    maxPerOwner: 5,
    maxTotal: 1,
    idleMs: 60_000,
  });
  cleanup(() => registry.dispose());
  registry.create('a', config);
  expect(() => registry.create('b', config)).toThrow('no room');
  expect(registry.watch('b', registry.list('a')[0]?.id ?? '')).toBeUndefined();
});
