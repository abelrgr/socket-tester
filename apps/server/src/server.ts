import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRequestListener } from '@hono/node-server';
import { DEFAULT_LIMITS, type EngineLimits, type NetworkPolicy, Registry } from '@socket-tester/engine';
import { refuse, TEST_PREFIX, TestServers } from '@socket-tester/mock';
import { Access } from './access.ts';
import { createApp } from './app.ts';
import type { Env } from './env.ts';
import { Doorman } from './identity.ts';
import { LIVE_PATH, Live } from './live.ts';
import { readWeb } from './web.ts';
import { Workspaces } from './workspace.ts';

const PUBLIC_LIMITS: EngineLimits = {
  maxMessages: 10_000,
  maxLogBytes: 8 * 1024 * 1024,
  maxPayloadBytes: 2 * 1024 * 1024,
  maxStoredBytes: 1024 * 1024,
};

const SWEEP_MS = 1_000;

export interface RunningServer {
  url: string;
  /** The password made on the first start, to be shown once. */
  createdPassword: string | null;
  close(): Promise<void>;
}

export async function startServer(env: Env): Promise<RunningServer> {
  const isPublic = env.SOCKET_TESTER_MODE === 'public';
  const { access, created } = await Access.open(env.DATA_DIR, env.SOCKET_TESTER_PASSWORD);
  const doorman = new Doorman(access, env);
  const testServers = new TestServers({
    key: access.testKey,
    maxClients: isPublic ? 100 : 1_000,
    amqpUrl: env.AMQP_TEST_URL,
  });
  let port = env.PORT;
  const origin = () => `http://localhost:${port}`;
  const policy: NetworkPolicy = {
    allowPrivate: !isPublic,
    isTrusted: (url) =>
      (url.host === `localhost:${port}` && url.pathname.startsWith(TEST_PREFIX)) || testServers.trusts(url),
    ...(env.LOCALHOST_ALIAS && { localhostAlias: env.LOCALHOST_ALIAS }),
  };
  const workspaces = new Workspaces(isPublic ? null : env.DATA_DIR, policy);
  const registry = new Registry({
    policy,
    limits: isPublic ? PUBLIC_LIMITS : DEFAULT_LIMITS,
    maxPerOwner: env.MAX_CONNECTIONS_PER_BROWSER,
    maxTotal: env.MAX_CONNECTIONS,
    idleMs: (env.IDLE_MINUTES ?? (isPublic ? 30 : 24 * 60)) * 60_000,
  });
  const live = new Live(registry, doorman, workspaces);
  access.on('revoked', (owner) => {
    registry.removeOwner(owner);
    workspaces.removeOwner(owner);
    live.signOut(owner);
  });

  const sweeper = setInterval(() => access.sweep(), SWEEP_MS).unref();

  const app = createApp({
    env,
    access,
    doorman,
    registry,
    testServers,
    workspaces,
    web: readWeb(env.WEB_DIR),
    origin,
  });
  const listener = getRequestListener(app.fetch);
  const server = createServer((request, response) => {
    if (!testServers.handleRequest(request, response)) void listener(request, response);
  });
  server.on('upgrade', (request, socket, head) => {
    if (testServers.handleUpgrade(request, socket, head)) return;
    const path = URL.parse(request.url ?? '/', 'http://internal')?.pathname;
    if (path === LIVE_PATH) live.handleUpgrade(request, socket, head);
    else refuse(socket, 404, 'Not Found');
  });

  await listen(server, env.HOST, env.PORT);
  ({ port } = server.address() as AddressInfo);
  return {
    url: env.PUBLIC_URL || `http://${env.HOST === '0.0.0.0' ? 'localhost' : env.HOST}:${port}`,
    createdPassword: created,
    close: async () => {
      clearInterval(sweeper);
      live.close();
      registry.dispose();
      workspaces.dispose();
      testServers.close();
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      setTimeout(() => server.closeAllConnections(), 1_000).unref();
      await closed;
    },
  };
}

function listen(server: Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}
