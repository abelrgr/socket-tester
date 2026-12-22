import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConnectionSnapshot, LiveEvent } from '@socket-tester/schema';
import { afterEach, vi } from 'vitest';
import { WebSocket } from 'ws';
import { readEnv } from '../src/env.ts';
import { startServer } from '../src/server.ts';

const cleanups: (() => unknown)[] = [];
export const cleanup = (run: () => unknown) => cleanups.push(run);
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

export const PASSWORD = 'only-for-tests';

export function tempDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'st-server-'));
  cleanup(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

export async function start(settings: Record<string, string> = {}) {
  const directory = settings.DATA_DIR ?? tempDir();
  const server = await startServer(
    readEnv({ PORT: '0', DATA_DIR: directory, SOCKET_TESTER_PASSWORD: PASSWORD, ...settings }),
  );
  let stopped = false;
  const stop = async () => {
    if (!stopped) await server.close();
    stopped = true;
  };
  cleanup(stop);
  const { port } = new URL(server.url);
  return { ...server, stop, directory, origin: `http://127.0.0.1:${port}`, port };
}

/** A small browser: it keeps its cookie and nothing else. */
export class Browser {
  readonly origin: string;
  cookie = '';

  constructor(origin: string) {
    this.origin = origin;
  }

  async fetch(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(this.origin + path, {
      method,
      headers: { ...(this.cookie && { cookie: this.cookie }), ...headers },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const [cookie] = response.headers.getSetCookie();
    if (cookie) this.cookie = cookie.split(';')[0] ?? '';
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      // biome-ignore lint/suspicious/noExplicitAny: each test knows what it asked for
      body: (text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text) as any,
    };
  }

  async signIn(password = PASSWORD, headers: Record<string, string> = {}) {
    return this.fetch('/api/session', 'POST', { password }, headers);
  }

  async connect(config: object, environment: string | null = null): Promise<ConnectionSnapshot> {
    const { status, body } = await this.fetch('/api/connections', 'POST', { config, environment });
    if (status !== 201) throw new Error(JSON.stringify(body));
    return body;
  }

  live(headers: Record<string, string> = {}) {
    const socket = new WebSocket(`${this.origin.replace('http', 'ws')}/api/live`, {
      headers: { cookie: this.cookie, ...headers },
    });
    cleanup(() => socket.terminate());
    const events: LiveEvent[] = [];
    socket.on('message', (data) => events.push(JSON.parse(data.toString())));
    socket.on('error', () => {});
    const status = new Promise<number>((resolve) => {
      socket.once('open', () => resolve(101));
      socket.once('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
    });
    const closed = new Promise<number>((resolve) => socket.once('close', resolve));
    const messages = (id: string) =>
      events.flatMap((event) => (event.type === 'messages' && event.id === id ? event.messages : []));
    const latest = (id: string) =>
      events.findLast((event) => event.type === 'connection' && event.connection.id === id) as
        | Extract<LiveEvent, { type: 'connection' }>
        | undefined;
    return { socket, events, status, closed, messages, latest };
  }
}

export async function signedIn(origin: string): Promise<Browser> {
  const browser = new Browser(origin);
  const { status } = await browser.signIn();
  if (status !== 201) throw new Error(`Sign in gave ${status}`);
  return browser;
}

export const until = (check: () => unknown, timeout = 5_000) =>
  vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`Still waiting for: ${check}`);
    },
    { timeout, interval: 10 },
  );

export const testServer = async (browser: Browser, id: string) => {
  const { body } = await browser.fetch('/api/test-servers');
  return body.find((one: { id: string }) => one.id === id);
};
