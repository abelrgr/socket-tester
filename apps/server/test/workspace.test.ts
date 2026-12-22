import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Environment, SignInInput } from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { Browser, cleanup, signedIn, start, tempDir, until } from './helpers.ts';

const orders = {
  name: 'Órders feed!',
  config: { protocol: 'websocket', url: 'wss://$HOST/orders', headers: { Authorization: 'Bearer $TOKEN' } },
  messages: [{ name: 'Subscribe', message: { kind: 'text', data: '{"type":"subscribe"}' } }],
};

const workspace = async (browser: Browser) => (await browser.fetch('/api/workspace')).body;
const firstEnvironment = async (browser: Browser): Promise<Environment> =>
  (await workspace(browser)).environments[0];

const jwt = (claims: object) =>
  ['{"alg":"none"}', JSON.stringify(claims), 'sig']
    .map((part) => Buffer.from(part).toString('base64url'))
    .join('.');

/** A login that gives a new token each time, and a socket that only takes the last one. */
async function shop(lifeSeconds = 900) {
  const seen: { type: string; body: string }[] = [];
  let logins = 0;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      seen.push({ type: String(request.headers['content-type']), body });
      if (request.url === '/redirect') return response.writeHead(302, { location: '/login' }).end();
      if (/wrong/.test(body)) return response.writeHead(401).end('{"error":"nope"}');
      logins++;
      const token = jwt({ sub: 'u1', email: 'tester@example.dev', scope: 'read cancel', n: logins });
      response.end(
        JSON.stringify({
          data: { access_token: token },
          refresh_token: 'r'.repeat(30),
          expires_in: lifeSeconds,
        }),
      );
    });
  });
  const sockets = new WebSocketServer({
    server,
    verifyClient: ({ req }: { req: { headers: Record<string, unknown> } }) => {
      const token = String(req.headers.authorization).replace('Bearer ', '');
      return (
        logins > 0 &&
        token === jwt({ sub: 'u1', email: 'tester@example.dev', scope: 'read cancel', n: logins })
      );
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(() => {
    for (const client of sockets.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, seen, logins: () => logins, sockets };
}

const login = (port: number, environment: string, more: Partial<SignInInput> = {}) => ({
  kind: 'login',
  url: `http://127.0.0.1:${port}/login`,
  body: '{"user":"ana","password":"$PASSWORD"}',
  environment,
  variable: 'TOKEN',
  field: 'data.access_token',
  ...more,
});

describe('saved connections', () => {
  it('are short YAML files that can be renamed, edited by hand and deleted', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const { status, body } = await browser.fetch('/api/saved', 'POST', orders);
    expect([status, body.id]).toEqual([201, 'orders-feed.ws.yaml']);
    const path = join(directory, 'collections', 'orders-feed.ws.yaml');
    expect(readFileSync(path, 'utf8')).toBe(
      [
        'name: Órders feed!',
        'config:',
        '  protocol: websocket',
        '  url: wss://$HOST/orders',
        '  headers:',
        '    Authorization: Bearer $TOKEN',
        'messages:',
        '  - name: Subscribe',
        '    message:',
        '      kind: text',
        '      data: \'{"type":"subscribe"}\'',
        '',
      ].join('\n'),
    );
    expect((await browser.fetch('/api/saved', 'POST', orders)).body.id).toBe('orders-feed-2.ws.yaml');
    const renamed = await browser.fetch('/api/saved/orders-feed-2.ws.yaml', 'PUT', {
      ...orders,
      name: 'Copy',
    });
    expect(renamed.body.id).toBe('copy.ws.yaml');
    writeFileSync(
      join(directory, 'collections', 'mine.mqtt.yaml'),
      'name: Mine\nconfig: { protocol: mqtt, url: "mqtt://x" }\n',
    );
    writeFileSync(
      join(directory, 'collections', 'broken.ws.yaml'),
      'name: Broken\nconfig: { protocol: websocket }\n',
    );
    const view = await workspace(browser);
    expect(view.saved.map((one: { id: string }) => one.id)).toEqual([
      'copy.ws.yaml',
      'mine.mqtt.yaml',
      'orders-feed.ws.yaml',
    ]);
    expect(view.saved[1].config.version).toBe('auto');
    expect(view.problems).toMatchObject([{ file: 'broken.ws.yaml' }]);
    expect((await browser.fetch('/api/saved/copy.ws.yaml', 'DELETE')).status).toBe(204);
    expect(readdirSync(join(directory, 'collections')).sort()).toEqual([
      'broken.ws.yaml',
      'mine.mqtt.yaml',
      'orders-feed.ws.yaml',
    ]);
  });

  it('cannot reach other files', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    for (const id of ['..%2Faccess.json', '..%2F..%2Fx.ws.yaml', 'access.json']) {
      expect((await browser.fetch(`/api/saved/${id}`, 'DELETE')).status).toBe(404);
      expect((await browser.fetch(`/api/saved/${id}`, 'PUT', orders)).status).toBe(404);
    }
    expect(readdirSync(directory)).toContain('access.json');
  });
});

describe('environments', () => {
  it('never give a secret back, and keep it when it is not written again', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const { id } = await firstEnvironment(browser);
    const save = (variables: object[]) =>
      browser.fetch(`/api/environments/${id}`, 'PUT', { name: 'Staging', variables });
    await save([
      { name: 'HOST', value: 'example.dev' },
      { name: 'TOKEN', value: 'very-secret', secret: true },
    ]);
    const view = await firstEnvironment(browser);
    expect(view).toEqual({
      id,
      name: 'Staging',
      variables: [
        { name: 'HOST', secret: false, value: 'example.dev' },
        { name: 'TOKEN', secret: true, value: null },
      ],
    });
    await save([{ name: 'TOKEN', secret: true }]);
    const path = join(directory, 'environments.json');
    expect(readFileSync(path, 'utf8')).toContain('very-secret');
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect((await save([{ name: 'TOKEN', secret: false }])).body.error.code).toBe('SECRET');
    expect((await save([{ name: 'lower', value: '' }])).status).toBe(400);
    expect((await save([{ name: 'A' }, { name: 'A' }])).status).toBe(400);
    expect((await browser.fetch(`/api/environments/${id}`, 'DELETE')).status).toBe(409);
  });

  it('survive a restart, and stay in memory on a public server', async () => {
    const DATA_DIR = tempDir();
    const first = await start({ DATA_DIR });
    await (await signedIn(first.origin)).fetch('/api/environments', 'POST', { name: 'Production' });
    await first.stop();
    const second = await start({ DATA_DIR });
    expect((await workspace(await signedIn(second.origin))).environments).toHaveLength(2);
    await second.stop();

    const open = await start({ SOCKET_TESTER_MODE: 'public', SOCKET_TESTER_PASSWORD: 'off' });
    const [mine, other] = [new Browser(open.origin), new Browser(open.origin)];
    for (const browser of [mine, other]) await browser.fetch('/api/session');
    await mine.fetch('/api/saved', 'POST', orders);
    expect((await workspace(mine)).saved).toHaveLength(1);
    expect((await workspace(other)).saved).toHaveLength(0);
    expect(readdirSync(open.directory)).toEqual(['access.json']);
  });
});

describe('sign-ins', () => {
  async function ready(life?: number) {
    const target = await shop(life);
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const { id } = await firstEnvironment(browser);
    const setPassword = (value: string) =>
      browser.fetch(`/api/environments/${id}`, 'PUT', {
        name: 'Staging',
        variables: [{ name: 'PASSWORD', value, secret: true }],
      });
    await setPassword('p"1');
    return { ...target, browser, environment: id, setPassword, directory };
  }

  it('show the reply without the token, and what the token says', async () => {
    const { browser, environment, port, seen } = await ready();
    const { body } = await browser.fetch('/api/sign-ins/try', 'POST', login(port, environment));
    expect(body.status).toBe(200);
    expect(body.fields[0]).toMatchObject({
      path: 'data.access_token',
      looksLikeToken: true,
      user: 'tester@example.dev',
      scopes: 'read cancel',
    });
    expect(body.fields[0].preview.length).toBeLessThan(12);
    expect(body.fields.find((one: { path: string }) => one.path === 'refresh_token').looksLikeToken).toBe(
      false,
    );
    expect(seen[0]).toEqual({ type: 'application/json', body: '{"user":"ana","password":"p\\"1"}' });
    expect((await workspace(browser)).signIns).toEqual([]);
  });

  it('keep the token in a variable and use it to connect', async () => {
    const { browser, environment, port } = await ready();
    const live = browser.live();
    await live.status;
    expect((await browser.fetch('/api/sign-ins', 'POST', login(port, environment))).status).toBe(201);
    await until(() => live.events.some((event) => event.type === 'workspace'));
    const view = await workspace(browser);
    expect(view.environments[0].variables[1]).toEqual({ name: 'TOKEN', secret: true, value: null });
    expect(view.signIns[0].expiresAt).toBeGreaterThan(Date.now() + 800_000);
    const config = {
      protocol: 'websocket',
      url: `ws://127.0.0.1:${port}/`,
      headers: { Authorization: 'Bearer $TOKEN' },
    };
    const { id } = await browser.connect(config, environment);
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.state === 'open');
    const without = await browser.connect(config);
    await until(async () => (await browser.fetch(`/api/connections/${without.id}`)).body.state === 'failed');
    const { failure } = (await browser.fetch(`/api/connections/${without.id}`)).body;
    expect(failure.code).toBe('MISSING_VARIABLE');
  });

  it('get a new token when the server rejects the old one', async () => {
    const { browser, environment, port, logins } = await ready();
    await browser.fetch('/api/sign-ins', 'POST', login(port, environment, { renew: 'rejected' }));
    // Someone else signs in, so our token stops being the last one.
    await browser.fetch('/api/sign-ins/try', 'POST', login(port, environment));
    expect(logins()).toBe(2);
    const config = {
      protocol: 'websocket',
      url: `ws://127.0.0.1:${port}/`,
      headers: { Authorization: 'Bearer $TOKEN' },
    };
    const { id } = await browser.connect(config, environment);
    await until(async () => (await browser.fetch(`/api/connections/${id}`)).body.state === 'open');
    expect(logins()).toBe(3);
  });

  it('renew the token before it expires', async () => {
    const { browser, environment, port, logins } = await ready(1);
    await browser.fetch('/api/sign-ins', 'POST', login(port, environment));
    await until(() => logins() >= 3);
  });

  it('are not saved when they fail, and explain why', async () => {
    const { browser, environment, port, setPassword } = await ready();
    const post = async (more: object) =>
      (await browser.fetch('/api/sign-ins', 'POST', login(port, environment, more))).body.error;
    expect(await post({ field: 'token' })).toMatchObject({
      code: 'NO_TOKEN',
      message: 'The reply has no token.',
    });
    expect(await post({ url: `http://127.0.0.1:${port}/redirect` })).toMatchObject({
      message: 'The server answered 302.',
    });
    expect(await post({ body: '$NOPE' })).toMatchObject({ code: 'MISSING_VARIABLE' });
    await setPassword('wrong');
    expect(await post({})).toMatchObject({ code: 'SIGN_IN_FAILED', message: 'The server answered 401.' });
    expect((await workspace(browser)).signIns).toEqual([]);
  });

  it('support OAuth, and do not reach private networks on a public server', async () => {
    const { browser, environment, port, seen } = await ready();
    const oauth = {
      ...login(port, environment),
      kind: 'oauth',
      clientId: 'app',
      clientSecret: '$PASSWORD',
      scope: 'orders',
    };
    expect((await browser.fetch('/api/sign-ins/try', 'POST', oauth)).body.status).toBe(200);
    expect(seen.at(-1)).toEqual({
      type: 'application/x-www-form-urlencoded',
      body: 'grant_type=client_credentials&client_id=app&client_secret=p%221&scope=orders',
    });
    const open = await start({ SOCKET_TESTER_MODE: 'public' });
    const visitor = await signedIn(open.origin);
    const { id } = await firstEnvironment(visitor);
    const blocked = await visitor.fetch('/api/sign-ins/try', 'POST', login(port, id, { body: '' } as never));
    expect(blocked.body.error.code).toBe('PRIVATE_NETWORK');
  });
});
