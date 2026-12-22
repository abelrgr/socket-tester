import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Browser, PASSWORD, signedIn, start, tempDir } from './helpers.ts';

const MAIN = new URL('../src/main.ts', import.meta.url).pathname;

describe('password', () => {
  it('makes one on the first start and shows it only then', async () => {
    const DATA_DIR = tempDir();
    const first = await start({ DATA_DIR, SOCKET_TESTER_PASSWORD: '' });
    expect(first.createdPassword).toMatch(/^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
    expect((await new Browser(first.origin).signIn(first.createdPassword ?? '')).status).toBe(201);
    await first.stop();
    const second = await start({ DATA_DIR, SOCKET_TESTER_PASSWORD: '' });
    expect(second.createdPassword).toBeNull();
    expect((await new Browser(second.origin).signIn(first.createdPassword ?? '')).status).toBe(201);
  });

  it('never writes it, nor the tokens, to the disk', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const { body } = await browser.fetch('/api/access/keys', 'POST', { name: 'ci' });
    const path = join(directory, 'access.json');
    const file = readFileSync(path, 'utf8');
    expect(file).not.toContain(PASSWORD);
    expect(file).not.toContain(body.token);
    expect(file).not.toContain(browser.cookie.split('=')[1]);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('is asked for everywhere except health', async () => {
    const { origin } = await start();
    const visitor = new Browser(origin);
    expect((await visitor.fetch('/api/health')).status).toBe(200);
    for (const path of ['connections', 'test-servers', 'access/keys', 'access/browsers', 'nothing']) {
      expect((await visitor.fetch(`/api/${path}`)).status, path).toBe(401);
    }
    expect(await visitor.live().status).toBe(401);
    expect((await visitor.fetch('/api/session')).body).toMatchObject({
      signedIn: false,
      passwordRequired: true,
    });
    visitor.cookie = 'socket_tester=guest_'.padEnd(63, 'a');
    expect((await visitor.fetch('/api/connections')).status).toBe(401);
  });

  it('makes an address wait after five wrong tries, even when they come together', async () => {
    const { origin } = await start();
    const visitor = new Browser(origin);
    const tries = await Promise.all(Array.from({ length: 4 }, () => visitor.signIn('wrong')));
    expect(tries.map((one) => one.status)).toEqual([401, 401, 401, 401]);
    expect((await visitor.signIn('wrong')).status).toBe(401);
    const blocked = await visitor.signIn();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(50);
  });

  it('lets many people in at the same moment', async () => {
    const { origin } = await start({ TRUST_PROXY: '1' });
    const people = Array.from({ length: 12 }, (_, index) =>
      new Browser(origin).signIn(PASSWORD, { 'x-forwarded-for': `7.7.7.${index}` }),
    );
    expect((await Promise.all(people)).map((one) => one.status)).toEqual(Array(12).fill(201));
  });

  it('cannot be tricked with X-Forwarded-For', async () => {
    const plain = await start();
    const visitor = new Browser(plain.origin);
    for (let i = 0; i < 5; i++) await visitor.signIn('wrong', { 'x-forwarded-for': `1.1.1.${i}` });
    expect((await visitor.signIn('wrong', { 'x-forwarded-for': '1.1.1.9' })).status).toBe(429);

    const behindProxy = await start({ TRUST_PROXY: '1' });
    const other = new Browser(behindProxy.origin);
    for (let i = 0; i < 5; i++) await other.signIn('wrong', { 'x-forwarded-for': `9.9.9.${i}, 5.5.5.5` });
    expect((await other.signIn(PASSWORD, { 'x-forwarded-for': '5.5.5.5' })).status).toBe(429);
    const fine = await other.signIn(PASSWORD, { 'x-forwarded-for': '6.6.6.6', 'x-forwarded-proto': 'https' });
    expect(fine.status).toBe(201);
    expect(fine.headers.get('set-cookie')).toMatch(/; Secure/);
  });

  it('gives a cookie that scripts and other sites cannot use', async () => {
    const { origin } = await start();
    const { headers } = await new Browser(origin).signIn();
    expect(headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(headers.get('set-cookie')).toMatch(/SameSite=Strict/);
    expect(headers.get('set-cookie')).not.toMatch(/Max-Age/);
  });

  it('signs everyone else out when it changes', async () => {
    const DATA_DIR = tempDir();
    const { origin, createdPassword } = await start({ DATA_DIR, SOCKET_TESTER_PASSWORD: '' });
    const [mine, other] = [new Browser(origin), new Browser(origin)];
    await mine.signIn(createdPassword ?? '');
    await other.signIn(createdPassword ?? '');
    const change = { current: 'wrong', next: 'a-new-password' };
    expect((await mine.fetch('/api/access/password', 'PUT', change)).status).toBe(401);
    change.current = createdPassword ?? '';
    expect((await mine.fetch('/api/access/password', 'PUT', { ...change, next: 'short' })).status).toBe(400);
    expect((await mine.fetch('/api/access/password', 'PUT', change)).status).toBe(204);
    expect((await mine.fetch('/api/connections')).status).toBe(200);
    expect((await other.fetch('/api/connections')).status).toBe(401);
    expect((await other.signIn('a-new-password')).status).toBe(201);
  });

  it('can be replaced from the command line while the server runs', async () => {
    const DATA_DIR = tempDir();
    const { origin, createdPassword } = await start({ DATA_DIR, SOCKET_TESTER_PASSWORD: '' });
    const browser = new Browser(origin);
    await browser.signIn(createdPassword ?? '');
    const live = browser.live();
    expect(await live.status).toBe(101);
    const output = execFileSync(process.execPath, [MAIN, 'password', '--new'], {
      env: { ...process.env, DATA_DIR, SOCKET_TESTER_PASSWORD: '' },
      encoding: 'utf8',
    });
    const next = /New password: (\S+)/.exec(output)?.[1] ?? '';
    // The open screen goes first, without asking anything.
    expect(await live.closed).toBe(4401);
    expect((await browser.fetch('/api/connections')).status).toBe(401);
    expect((await browser.signIn(createdPassword ?? '')).status).toBe(401);
    expect((await browser.signIn(next)).status).toBe(201);
  });

  it('follows the setting when it changes between starts', async () => {
    const DATA_DIR = tempDir();
    const first = await start({ DATA_DIR });
    const browser = await signedIn(first.origin);
    const fixed = await browser.fetch('/api/access/password', 'PUT', {
      current: PASSWORD,
      next: 'another-one',
    });
    expect(fixed.status).toBe(409);
    await first.stop();
    const second = await start({ DATA_DIR, SOCKET_TESTER_PASSWORD: 'changed-in-env' });
    const again = new Browser(second.origin);
    again.cookie = browser.cookie;
    expect((await again.fetch('/api/connections')).status).toBe(401);
    expect((await again.signIn('changed-in-env')).status).toBe(201);
  });

  it('does not start over when the file is damaged', async () => {
    const DATA_DIR = tempDir();
    writeFileSync(join(DATA_DIR, 'access.json'), '{"version":1');
    await expect(start({ DATA_DIR })).rejects.toThrow('is damaged');
  });
});

describe('other browsers and keys', () => {
  it('lists the browsers and can sign one out, with everything it had open', async () => {
    const { origin } = await start();
    const [mine, other] = [await signedIn(origin), await signedIn(origin)];
    const live = other.live();
    await live.status;
    const { body } = await mine.fetch('/api/access/browsers');
    expect(body).toHaveLength(2);
    expect(JSON.stringify(body)).not.toContain('tokenHash');
    const target = body.find((browser: { current: boolean }) => !browser.current);
    expect((await mine.fetch(`/api/access/browsers/${target.id}`, 'DELETE')).status).toBe(204);
    expect(await live.closed).toBe(4401);
    expect((await other.fetch('/api/connections')).status).toBe(401);
  });

  it('lets a key run tests but not manage access', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { body } = await browser.fetch('/api/access/keys', 'POST', { name: 'ci' });
    const tool = new Browser(origin);
    const auth = { authorization: `Bearer ${body.token}` };
    expect((await tool.fetch('/api/connections', 'GET', undefined, auth)).status).toBe(200);
    expect((await tool.fetch('/api/access/keys', 'GET', undefined, auth)).status).toBe(403);
    await browser.fetch(`/api/access/keys/${body.key.id}`, 'DELETE');
    expect((await tool.fetch('/api/connections', 'GET', undefined, auth)).status).toBe(401);
  });

  it('signs a browser out when its time is up', async () => {
    const { origin, directory } = await start();
    const browser = await signedIn(origin);
    const live = browser.live();
    await live.status;
    const path = join(directory, 'access.json');
    const file = JSON.parse(readFileSync(path, 'utf8'));
    file.browsers[0].expiresAt = Date.now() - 1;
    writeFileSync(path, JSON.stringify(file));
    expect(await live.closed).toBe(4401);
    expect((await browser.fetch('/api/connections')).status).toBe(401);
  });

  it('forgets the cookie on sign out', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const { cookie } = browser;
    expect((await browser.fetch('/api/session', 'DELETE')).status).toBe(204);
    browser.cookie = cookie;
    expect((await browser.fetch('/api/connections')).status).toBe(401);
  });
});

describe('other websites', () => {
  it('are refused, also over WebSocket', async () => {
    const { origin } = await start();
    const browser = await signedIn(origin);
    const evil = { origin: 'https://evil.example' };
    expect((await browser.fetch('/api/connections', 'GET', undefined, evil)).status).toBe(403);
    expect((await browser.fetch('/api/connections', 'GET', undefined, { origin: 'null' })).status).toBe(403);
    expect(await browser.live(evil).status).toBe(403);
    expect(await browser.live({ origin }).status).toBe(101);
  });

  it('cannot use a server without password through a name of their own', async () => {
    const { port, origin } = await start({ SOCKET_TESTER_PASSWORD: 'off' });
    const status = (host: string) =>
      new Promise((resolve, reject) => {
        request({ port, host: '127.0.0.1', path: '/api/session', headers: { host } }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
          .on('error', reject)
          .end();
      });
    expect(await status(`evil.example:${port}`)).toBe(403);
    expect(await status(`localhost:${port}`)).toBe(200);
    expect(await status(`[::1]:${port}`)).toBe(200);
    expect((await new Browser(origin).fetch('/api/session')).body.signedIn).toBe(true);
  });
});

it('does not repeat the password when a setting is wrong', async () => {
  await expect(start({ SOCKET_TESTER_PASSWORD: 'short' })).rejects.toThrow('at least 8 characters');
  await expect(start({ PORT: 'abc' })).rejects.toThrow('PORT');
});
