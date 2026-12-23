import { request } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { Browser, signedIn, start } from './helpers.ts';

const KEY = 'sk-ant-only-for-tests';
const real = globalThis.fetch;
const asked: { url: string; headers: Record<string, string>; body: string; redirect: string | undefined }[] =
  [];

/** The provider. The rest of the calls are the ones of the test to our own server. */
function provider(answer: (init: RequestInit) => Response | Promise<Response>) {
  asked.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (!String(url).startsWith('https://')) return real(url, init);
    const headers = Object.fromEntries(new Headers(init.headers));
    asked.push({ url, headers, body: String(init.body), redirect: init.redirect });
    return answer(init);
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HEADERS = { 'x-ai-key': `Bearer ${KEY}`, 'content-type': 'application/json', 'anthropic-beta': 'one' };

it('passes the question and the answer, and nothing else', async () => {
  const log = ['log', 'warn', 'error'].map((name) => vi.spyOn(console, name as 'log'));
  provider(
    () =>
      new Response('data: 1\n\n', {
        status: 429,
        headers: { 'content-type': 'text/event-stream', 'retry-after': '3', 'set-cookie': 'a=b' },
      }),
  );
  const { origin } = await start();
  const browser = await signedIn(origin);
  const { status, headers, body } = await browser.fetch('/api/ai/claude', 'POST', { q: 1 }, HEADERS);
  expect({ status, body }).toEqual({ status: 429, body: 'data: 1\n\n' });
  expect(headers.get('x-ai-relayed')).toBe('1');
  expect(headers.get('retry-after')).toBe('3');
  expect(headers.get('set-cookie')).toBeNull();
  expect(asked).toEqual([
    {
      url: 'https://api.anthropic.com/v1/messages?beta=true',
      headers: {
        authorization: `Bearer ${KEY}`,
        'content-type': 'application/json',
        'anthropic-beta': 'one',
      },
      body: '{"q":1}',
      redirect: 'error',
    },
  ]);
  await browser.fetch('/api/ai/openai', 'POST', {}, HEADERS);
  expect(asked[1]?.url).toBe('https://api.openai.com/v1/chat/completions');
  // The key is not in the log, and neither is it when something goes wrong.
  provider(() => Promise.reject(new TypeError(`fetch failed ${KEY}`)));
  const failed = await browser.fetch('/api/ai/claude', 'POST', {}, HEADERS);
  expect(failed).toMatchObject({ status: 502, body: { error: { code: 'UNREACHABLE' } } });
  expect(failed.headers.get('x-ai-relayed')).toBeNull();
  expect(JSON.stringify(log.map((one) => one.mock.calls))).not.toContain(KEY);
});

it('is only for a page of this same computer, to a provider that we know', async () => {
  provider(() => new Response('{}'));
  const { origin, port } = await start();
  const browser = await signedIn(origin);
  const from = (host: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const headers = { ...HEADERS, host, cookie: browser.cookie };
      request({ port, host: '127.0.0.1', path: '/api/ai/claude', method: 'POST', headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on('error', reject)
        .end('{}');
    });
  expect(await from(`localhost:${port}`)).toBe(200);
  expect(await from('tester.example.com')).toBe(403);
  expect(await from(`192.168.1.20:${port}`)).toBe(403);
  expect(await from('localhost.example.com')).toBe(403);
  expect(asked).toHaveLength(1);

  expect((await browser.fetch('/api/ai/toString', 'POST', {}, HEADERS)).status).toBe(404);
  expect((await new Browser(origin).fetch('/api/ai/claude', 'POST', {}, HEADERS)).status).toBe(401);
  const { body } = await browser.fetch('/api/access/keys', 'POST', { name: 'ci' });
  const key = { ...HEADERS, authorization: `Bearer ${body.token}` };
  expect((await new Browser(origin).fetch('/api/ai/claude', 'POST', {}, key)).status).toBe(403);

  const open = await start({ SOCKET_TESTER_MODE: 'public' });
  const visitor = await signedIn(open.origin);
  expect((await visitor.fetch('/api/ai/claude', 'POST', {}, HEADERS)).status).toBe(403);
  expect(asked).toHaveLength(1);
});

it('stops asking the provider when the page goes away', async () => {
  let signal: AbortSignal | null | undefined;
  provider((init) => {
    signal = init.signal;
    return new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(new TextEncoder().encode('data: 1\n\n')),
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  const { origin } = await start();
  const browser = await signedIn(origin);
  const stop = new AbortController();
  const response = await real(`${origin}/api/ai/claude`, {
    method: 'POST',
    headers: { ...HEADERS, cookie: browser.cookie },
    body: '{}',
    signal: stop.signal,
  });
  // The first piece arrives while the answer is still open.
  const first = await response.body?.getReader().read();
  expect(new TextDecoder().decode(first?.value)).toBe('data: 1\n\n');
  expect(signal?.aborted).toBe(false);
  stop.abort();
  await vi.waitFor(() => expect(signal?.aborted).toBe(true));
});
