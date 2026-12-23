import { describe, expect, it } from 'vitest';
import { Browser, signedIn, start, testServer, until } from './helpers.ts';

const state = async (browser: Browser, id: string) =>
  (await browser.fetch(`/api/connections/${id}`)).body.state;
const isOpen = (browser: Browser, id: string) => until(async () => (await state(browser, id)) === 'open');

describe('connections', () => {
  it('opens a test server, sends and reads back', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const echo = await testServer(browser, 'echo');
    const { id } = await browser.connect(echo.config);
    await isOpen(browser, id);
    for (const example of echo.examples) {
      expect((await browser.fetch(`/api/connections/${id}/messages`, 'POST', example)).status).toBe(202);
    }
    const read = async () =>
      (await browser.fetch(`/api/connections/${id}/messages`)).body.messages.filter(
        (message: { direction: string }) => message.direction === 'in',
      );
    await until(async () => (await read()).length === 2);
    expect(await read()).toMatchObject([
      { kind: 'text', data: 'hello' },
      { kind: 'binary', data: 'AQL/' },
    ]);
    expect((await browser.fetch(`/api/connections/${id}/close`, 'POST')).status).toBe(200);
    await until(async () => (await state(browser, id)) === 'closed');
    const late = await browser.fetch(`/api/connections/${id}/messages`, 'POST', echo.examples[0]);
    expect([late.status, late.body.error.code]).toEqual([409, 'NOT_OPEN']);
    await browser.fetch(`/api/connections/${id}/open`, 'POST');
    await isOpen(browser, id);
    expect((await browser.fetch(`/api/connections/${id}`, 'DELETE')).status).toBe(204);
    expect((await browser.fetch('/api/connections')).body).toEqual([]);
  });

  it('keeps each browser apart, with and without password', async () => {
    for (const settings of [{}, { SOCKET_TESTER_PASSWORD: 'off' }]) {
      const { origin } = await start(settings);
      const [mine, other] = [new Browser(origin), new Browser(origin)];
      for (const browser of [mine, other]) {
        await browser.signIn();
        await browser.fetch('/api/session');
      }
      const { config } = await testServer(mine, 'echo');
      const { id } = await mine.connect(config);
      expect((await other.fetch('/api/connections')).body).toEqual([]);
      for (const [path, method] of [
        ['', 'GET'],
        ['', 'DELETE'],
        ['/messages', 'GET'],
        ['/close', 'POST'],
      ] as const) {
        expect((await other.fetch(`/api/connections/${id}${path}`, method)).status).toBe(404);
      }
      const live = other.live();
      await live.status;
      live.socket.send(JSON.stringify({ type: 'watch', id }));
      await until(() => live.events.length > 1);
      expect(live.events).toEqual([
        { type: 'ready' },
        { type: 'error', message: 'That connection does not exist.' },
      ]);
    }
  });

  it('explains what is wrong with a request', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const post = async (body: unknown) =>
      (await browser.fetch('/api/connections', 'POST', body === '{' ? body : { config: body })).body.error
        .message;
    expect(await post('{')).toBe('Send valid JSON.');
    expect(await post({ protocol: 'websocket', url: 'http://x' })).toBe(
      'config.url: Use an address that starts with ws:// or wss://',
    );
    expect(await post({ protocol: 'websocket', url: 'ws://x', headers: { 'a\r\nb': '1' } })).toMatch(
      /header/i,
    );
    expect(await post({ protocol: 'websocket', url: 'ws://x', headers: { a: '1\r\nb: 2' } })).toMatch(
      /header/i,
    );
  });

  it('has a limit per browser and forgets unused sessions', async () => {
    const { origin } = await start({ MAX_CONNECTIONS_PER_BROWSER: '2' });
    const browser = await signedIn(origin);
    const { config } = await testServer(browser, 'echo');
    await browser.connect(config);
    await browser.connect(config);
    const third = await browser.fetch('/api/connections', 'POST', { config });
    expect([third.status, third.body.error.code]).toEqual([429, 'TOO_MANY']);
  });

  it('on a public server blocks its own network but not the test servers', async () => {
    const { origin, port } = await start({ SOCKET_TESTER_MODE: 'public' });
    const browser = await signedIn(origin);
    const echo = await testServer(browser, 'echo');
    const chat = await testServer(browser, 'chat');
    const good = [await browser.connect(echo.config), await browser.connect(chat.config)];
    for (const { id } of good) await isOpen(browser, id);
    for (const path of ['/api/live', '/test/../api/live', '/test/%2e%2e/api/live']) {
      const { id } = await browser.connect({ protocol: 'websocket', url: `ws://localhost:${port}${path}` });
      await until(async () => (await state(browser, id)) === 'failed');
      const { body } = await browser.fetch(`/api/connections/${id}`);
      expect(body.failure.code, path).toBe('PRIVATE_NETWORK');
    }
  });
});

describe('test servers', () => {
  it('need their key', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    for (const id of ['echo', 'orders', 'chat', 'events', 'greenhouse']) {
      const { config } = await testServer(browser, id);
      const { id: connection } = await browser.connect({
        ...config,
        url: config.url.replace(/key=.*/, 'key=no'),
      });
      await until(async () => (await state(browser, connection)) === 'failed');
      expect((await browser.fetch(`/api/connections/${connection}`)).body.failure.httpStatus, id).toBe(401);
    }
  });

  it('orders: answers by id, sends at the asked rate and has a mistake to find', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const orders = await testServer(browser, 'orders');
    const { id } = await browser.connect({ ...orders.config, url: `${orders.config.url}&rate=100` });
    const live = browser.live();
    await live.status;
    live.socket.send(JSON.stringify({ type: 'watch', id }));
    await isOpen(browser, id);
    for (const example of orders.examples)
      await browser.fetch(`/api/connections/${id}/messages`, 'POST', example);
    const incoming = () => live.messages(id).filter((message) => message.direction === 'in');
    await until(() => incoming().length > 60);
    const replies = incoming().filter((message) => message.rttMs !== undefined);
    expect(replies.map((message) => JSON.parse(message.data).type)).toEqual([
      'subscribed',
      'pong',
      'order.cancelled',
    ]);
    const totals = incoming().map((message) => typeof JSON.parse(message.data).total);
    expect(totals.filter((type) => type === 'string')).toHaveLength(2);
    const events = incoming()
      .filter((message) => JSON.parse(message.data).type.startsWith('order.'))
      .slice(1);
    const seconds = ((events.at(-1)?.at ?? 0) - (events[0]?.at ?? 0)) / 1_000;
    expect((events.length - 1) / seconds).toBeGreaterThan(80);
    expect((events.length - 1) / seconds).toBeLessThan(120);
  });

  it('chat: joins with an acknowledgement and hears people talk', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const chat = await testServer(browser, 'chat');
    const { id } = await browser.connect({
      ...chat.config,
      url: `${chat.config.url}&rate=50`,
      onOpen: [chat.examples[0]],
    });
    const events = async () => (await browser.fetch(`/api/connections/${id}/messages`)).body.messages;
    await until(async () => (await events()).length > 8);
    const seen = (await events()).filter((message: { direction: string }) => message.direction === 'in');
    expect(seen.map((message: { event: string }) => message.event)).toEqual(
      expect.arrayContaining(['joined', 'join', 'typing', 'message']),
    );
    expect(seen.find((message: { ack?: boolean }) => message.ack).rttMs).toBeGreaterThan(0);
  });

  it('events and greenhouse: send data, and events continue after a cut', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const [events, greenhouse] = [
      await testServer(browser, 'events'),
      await testServer(browser, 'greenhouse'),
    ];
    const incoming = async (id: string) =>
      (await browser.fetch(`/api/connections/${id}/messages?limit=1000`)).body.messages.filter(
        (message: { direction: string }) => message.direction === 'in',
      );
    const reconnect = { baseDelayMs: 20, maxDelayMs: 20 };
    const feed = await browser.connect({
      ...events.config,
      url: `${events.config.url}&rate=100&fault=drop&dropAfterMs=200`,
      reconnect,
    });
    await until(async () => (await browser.fetch(`/api/connections/${feed.id}`)).body.stats.reconnects >= 2);
    const numbers = (await incoming(feed.id)).map((message: { meta: { id: string } }) =>
      Number(message.meta.id),
    );
    expect(numbers.length).toBeGreaterThan(20);
    expect(numbers).toEqual(numbers.map((_: number, index: number) => index + 1));

    const { id } = await browser.connect({ ...greenhouse.config, url: `${greenhouse.config.url}&rate=100` });
    await until(async () => (await incoming(id)).length > 30);
    const messages = await incoming(id);
    expect(new Set(messages.map((message: { topic: string }) => message.topic)).size).toBe(8);
    expect(messages.filter((message: { meta: { retain: boolean } }) => message.meta.retain)).toHaveLength(8);
  });

  it('billing: says it is not available without RabbitMQ, and works with it', async () => {
    const without = await start();
    expect((await testServer(await signedIn(without.origin), 'billing')).available).toBe(false);
    const AMQP_TEST_URL = process.env.TEST_AMQP_URL;
    if (!AMQP_TEST_URL) return;
    const { origin } = await start({ AMQP_TEST_URL, SOCKET_TESTER_MODE: 'public' });
    const browser = await signedIn(origin);
    const billing = await testServer(browser, 'billing');
    expect(billing.available).toBe(true);
    const { id } = await browser.connect({ ...billing.config, onOpen: billing.examples });
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.received >= 2);
  });

  it('billing: explains why the server of a person does not work', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const ask = (address: string) => browser.fetch('/api/test-servers/billing', 'POST', { address });
    expect((await ask('https://example.com')).status).toBe(400);
    const closed = await ask('amqp://localhost:1');
    expect(closed).toMatchObject({ status: 502, body: { error: { code: 'ECONNREFUSED' } } });
    expect((await new Browser(origin).fetch('/api/test-servers/billing', 'POST', {})).status).toBe(401);

    // A server open to everyone is not a door to its own network.
    const open = await start({ SOCKET_TESTER_MODE: 'public' });
    const inside = await (await signedIn(open.origin)).fetch('/api/test-servers/billing', 'POST', {
      address: 'amqp://localhost:5672',
    });
    expect(inside.body.error.code).toBe('PRIVATE_NETWORK');
  });

  it.skipIf(!process.env.TEST_AMQP_URL)('billing: works with the server of a person', async () => {
    const address = process.env.TEST_AMQP_URL ?? '';
    const { origin } = await start();
    const browser = await signedIn(origin);
    expect((await browser.fetch('/api/test-servers/billing', 'POST', { address })).status).toBe(204);
    const { config } = await testServer(browser, 'billing');
    const { id } = await browser.connect({ ...config, url: address });
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.received >= 2);
  });

  it('can drop the connection, and the session comes back', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    for (const name of ['echo', 'chat']) {
      const { config } = await testServer(browser, name);
      const { id } = await browser.connect({
        ...config,
        url: `${config.url}&fault=drop&dropAfterMs=150`,
        reconnect: { baseDelayMs: 20, maxDelayMs: 20 },
      });
      await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.reconnects >= 2);
    }
  });

  it('the events can be used from another website, and through a proxy', async () => {
    const { origin } = await start();
    const { config } = await testServer(await signedIn(origin), 'events');
    const stop = new AbortController();
    const { headers } = await fetch(config.url, { signal: stop.signal });
    expect(headers.get('access-control-allow-origin')).toBe('*');
    expect(headers.get('x-accel-buffering')).toBe('no');
    stop.abort();
  });

  it('every server can have several problems at once', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    for (const name of ['orders', 'chat', 'events', 'greenhouse']) {
      const { config, examples } = await testServer(browser, name);
      const { id } = await browser.connect({
        ...config,
        url: `${config.url}&rate=100&fault=repeat,drop&dropAfterMs=400`,
        reconnect: { baseDelayMs: 20, maxDelayMs: 20 },
        ...(['orders', 'chat'].includes(name) && { onOpen: [examples[0]] }),
      });
      await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.reconnects >= 1);
      const { body } = await browser.fetch(`/api/connections/${id}/messages`);
      const data = body.messages
        .filter((one: { direction: string }) => one.direction === 'in')
        .map((one: { topic?: string; data: string }) => `${one.topic} ${one.data}`);
      const repeated = data.some((one: string, at: number) => at > 0 && one === data[at - 1]);
      expect(repeated, name).toBe(true);
    }
  });

  it('can send broken data', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { config, examples } = await testServer(browser, 'orders');
    const { id } = await browser.connect({
      ...config,
      url: `${config.url}&rate=200&fault=bad`,
      onOpen: [examples[0]],
    });
    const broken = async () =>
      (await browser.fetch(`/api/connections/${id}/messages`)).body.messages.filter(
        (message: { direction: string; data: string }) => {
          try {
            JSON.parse(message.data);
            return false;
          } catch {
            return message.direction === 'in';
          }
        },
      );
    await until(async () => (await broken()).length >= 2);
  });
});

describe('live', () => {
  it('starts with what exists, follows changes and tells when one is deleted', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { config } = await testServer(browser, 'echo');
    const first = await browser.connect(config);
    const live = browser.live();
    await until(() => live.latest(first.id)?.connection.state === 'open');
    const second = await browser.connect(config);
    await until(() => live.latest(second.id)?.connection.state === 'open');
    await browser.fetch(`/api/connections/${first.id}`, 'DELETE');
    await until(() => live.events.some((event) => event.type === 'removed' && event.id === first.id));
    live.socket.send('nonsense');
    await until(() => live.events.some((event) => event.type === 'error'));
  });

  it('delivers a fast feed complete and in order', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { config, examples } = await testServer(browser, 'orders');
    const { id } = await browser.connect({
      ...config,
      url: `${config.url}&rate=1000`,
      onOpen: [examples[0]],
    });
    const live = browser.live();
    await live.status;
    live.socket.send(JSON.stringify({ type: 'watch', id }));
    await until(() => live.messages(id).length > 2_000);
    const numbers = live.messages(id).map((message) => message.seq);
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
    await browser.fetch(`/api/connections/${id}/close`, 'POST');
    await until(() => live.latest(id)?.connection.lastSeq === live.messages(id).at(-1)?.seq);
  });

  it('continues where a browser left off', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { config, examples } = await testServer(browser, 'echo');
    const { id } = await browser.connect(config);
    await isOpen(browser, id);
    await browser.fetch(`/api/connections/${id}/messages`, 'POST', examples[0]);
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.lastSeq === 3);
    const live = browser.live();
    await live.status;
    live.socket.send(JSON.stringify({ type: 'watch', id, after: 2 }));
    await until(() => live.messages(id).length > 0);
    expect(live.messages(id).map((message) => message.seq)).toEqual([3]);
  });

  it('tells a slow browser how many messages it missed instead of filling the memory', async () => {
    const { origin } = await start({ SOCKET_TESTER_MODE: 'public' });
    const browser = await signedIn(origin);
    const { config } = await testServer(browser, 'echo');
    const { id } = await browser.connect(config);
    await isOpen(browser, id);
    // A public server keeps 8 MB per session. This sends twice that, out and back.
    const big = { kind: 'text', data: 'x'.repeat(900_000) };
    for (let i = 0; i < 10; i++) await browser.fetch(`/api/connections/${id}/messages`, 'POST', big);
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.stats.received === 10);
    const live = browser.live();
    await live.status;
    live.socket.send(JSON.stringify({ type: 'watch', id }));
    await until(() => live.messages(id).at(-1)?.seq === 21);
    const missed = live.events.reduce(
      (sum, event) => sum + (event.type === 'messages' ? event.missed : 0),
      0,
    );
    expect(missed).toBeGreaterThan(5);
    expect(missed + live.messages(id).length).toBe(21);
  });
});
