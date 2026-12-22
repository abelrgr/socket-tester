import { Connection, type NetworkConditions } from '@socket-tester/engine';
import {
  type ConnectionConfigInput,
  connectionConfigSchema,
  type LoadResult,
  loadOptionsSchema,
} from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import { Histogram } from '../src/histogram.ts';
import { parseScenario, runLoad } from '../src/index.ts';
import { shop } from './helpers.ts';

const STEPS = `
connect: { protocol: websocket, url: ws://localhost }
steps:
  - send: { type: ping, id: $client-$turn }
  - expect: { type: pong, id: $client-$turn }
    within: 500ms
`;
const load = (
  config: ConnectionConfigInput,
  options: object,
  extra: { signal?: AbortSignal; onProgress?: (result: LoadResult) => void } = {},
) =>
  runLoad({
    scenario: parseScenario(STEPS, 'test'),
    options: loadOptionsSchema.parse({ upMs: 300, holdMs: 1_000, downMs: 300, everyMs: 100, ...options }),
    open: (network: NetworkConditions | undefined) => {
      const connection = new Connection('c', connectionConfigSchema.parse(config), {
        policy: { allowPrivate: true },
        network,
      });
      connection.open();
      return connection;
    },
    ...extra,
  });

describe('a load test', () => {
  it('counts what every client did and passes', async () => {
    const seen = new Set<string>();
    const server = await shop(({ id }) => {
      seen.add(id ?? '');
      return [{ type: 'pong', id }];
    });
    const progress: LoadResult[] = [];
    const result = await load(server, { clients: 50 }, { onProgress: (one) => progress.push(one) });
    expect(result).toMatchObject({ status: 'passed', problem: null, connected: 50, failed: 0 });
    expect(result.answered).toBe(seen.size);
    // 50 clients, 1.3 seconds each, ten times per second.
    expect(result.answered).toBeGreaterThan(450);
    expect(result.answered).toBeLessThan(750);
    expect(result.p95Ms).toBeLessThan(100);
    expect(result.points.reduce((sum, point) => sum + point.answered, 0)).toBe(result.answered);
    expect(progress.some((one) => one.status === 'running')).toBe(true);
  });

  it('says why it failed', async () => {
    let count = 0;
    const flaky = await shop(({ id }) => (++count % 3 === 0 ? [] : [{ type: 'pong', id }]));
    const result = await load(flaky, { clients: 5 });
    expect(result.status).toBe('failed');
    expect(result.reasons[0]?.message).toBe('No message like that arrived in time.');
    const nobody = await load({ protocol: 'websocket', url: 'ws://127.0.0.1:1/' }, { clients: 3 });
    expect(nobody).toMatchObject({ status: 'failed', connected: 0, failed: 3, answered: 0 });
    const slow = await load(await shop(({ id }) => [{ type: 'pong', id }]), {
      clients: 2,
      network: 'mobile',
      maxP95Ms: 20,
    });
    expect(slow.status).toBe('failed');
    expect(slow.p50Ms).toBeGreaterThan(55);
    expect(slow.p50Ms).toBeLessThan(110);
  });

  it('stops when it is told to', async () => {
    const stop = new AbortController();
    const server = await shop(({ id }) => [{ type: 'pong', id }]);
    setTimeout(() => stop.abort(), 200);
    const start = performance.now();
    const result = await load(server, { clients: 10, holdMs: 60_000 }, { signal: stop.signal });
    expect(result.status).toBe('stopped');
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

it('a histogram is close to the real times', () => {
  const times = new Histogram();
  expect(times.at(0.5)).toBeNull();
  for (let ms = 1; ms <= 1_000; ms++) times.add(ms);
  expect(Math.abs((times.at(0.5) ?? 0) - 500)).toBeLessThan(15);
  expect(Math.abs((times.at(0.95) ?? 0) - 950)).toBeLessThan(25);
});
