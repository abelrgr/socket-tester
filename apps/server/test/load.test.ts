import type { Job, LoadResult } from '@socket-tester/schema';
import { expect, it } from 'vitest';
import { Browser, signedIn, start, until } from './helpers.ts';

type LoadJob = Extract<Job, { kind: 'load' }>;

/** A mock server and a scenario for it. The address goes in a variable, to see that the thread gets it. */
async function prepare(browser: Browser, origin: string) {
  const text = 'rules:\n  - when: { type: ping }\n    reply: { type: pong, id: $id }\n';
  const { key } = (await browser.fetch('/api/mocks', 'POST', { name: 'Pong', text })).body;
  const variables = [
    { name: 'SERVER', value: `ws://localhost:${new URL(origin).port}/mock/${key}`, secret: true },
  ];
  const environment = (await browser.fetch('/api/environments', 'POST', { name: 'Test', variables })).body.id;
  const scenario = await browser.fetch('/api/scenarios', 'POST', {
    name: 'Ping',
    text: 'connect: { protocol: websocket, url: $SERVER }\nsteps:\n  - send: { type: ping, id: $turn }\n  - expect: { type: pong, id: $turn }\n',
  });
  return { environment, path: `/api/scenarios/${scenario.body.id}/load` };
}
const QUICK = { upMs: 200, holdMs: 1_000, downMs: 200, everyMs: 100 };

it('runs in its own thread, shows how it goes and keeps the results', async () => {
  const { origin } = await start();
  const browser = await signedIn(origin);
  const live = browser.live();
  await live.status;
  const { environment, path } = await prepare(browser, origin);
  const first = await browser.fetch(path, 'POST', { ...QUICK, clients: 200, environment });
  expect(first.status).toBe(201);
  // Two at once would measure each other.
  expect((await browser.fetch(path, 'POST', { ...QUICK, environment })).status).toBe(429);
  const jobs = () =>
    live.events.flatMap((event) => (event.type === 'job' && event.job.kind === 'load' ? [event.job] : []));
  await until(() => jobs().some((job) => job.result.status !== 'running'));
  expect(jobs().at(-1)?.result).toMatchObject({ status: 'passed', connected: 200, failed: 0 });
  const [saved] = (await browser.fetch(path)).body as LoadResult[];
  expect(saved?.answered).toBeGreaterThan(1_500);

  const second = (await browser.fetch(path, 'POST', { ...QUICK, holdMs: 60_000, environment }))
    .body as LoadJob;
  await until(() => jobs().some((job) => job.id === second.id && job.result.connected > 0));
  await browser.fetch(`/api/jobs/${second.id}`, 'DELETE');
  await until(() => jobs().some((job) => job.id === second.id && job.result.status === 'stopped'));
  expect((await browser.fetch(path)).body).toHaveLength(1);
});

it('a visitor can only do a small one', async () => {
  const { origin } = await start({ SOCKET_TESTER_MODE: 'public', SOCKET_TESTER_PASSWORD: 'off' });
  const visitor = new Browser(origin);
  await visitor.fetch('/api/session');
  const { environment, path } = await prepare(visitor, origin);
  expect((await visitor.fetch(path, 'POST', { ...QUICK, clients: 51, environment })).status).toBe(400);
  expect((await visitor.fetch(path, 'POST', { ...QUICK, holdMs: 200_000, environment })).status).toBe(400);
  expect((await visitor.fetch(path, 'POST', { ...QUICK, clients: 50, environment })).status).toBe(201);
  await until(async () => (await visitor.fetch(path)).body[0]?.status === 'passed');
});
