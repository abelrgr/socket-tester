import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { getRequestListener } from '@hono/node-server';
import {
  connectBroker,
  DEFAULT_LIMITS,
  type EngineLimits,
  InterceptedSession,
  Registry,
  SHARED,
} from '@socket-tester/engine';
import { refuse, TestServers } from '@socket-tester/mock';
import { Access } from './access.ts';
import { createApp } from './app.ts';
import type { Env } from './env.ts';
import { Doorman } from './identity.ts';
import { Jobs } from './jobs.ts';
import { Libraries } from './library.ts';
import { LIVE_PATH, Live } from './live.ts';
import { startLoad } from './load-worker.ts';
import { createPolicy, MOCK_PATH } from './policy.ts';
import { Recordings } from './recordings.ts';
import { readWeb } from './web.ts';
import { Workspaces } from './workspace.ts';

const PUBLIC_LIMITS: EngineLimits = {
  maxMessages: 10_000,
  maxLogBytes: 8 * 1024 * 1024,
  maxPayloadBytes: 2 * 1024 * 1024,
  maxStoredBytes: 1024 * 1024,
};

const SWEEP_MS = 1_000;
/** The address for your own app: /via/<key> */
const VIA = /^\/via\/([\w-]{16})(\/|$)/;
/** Old connections of an app are deleted, because an app that reconnects would leave one each time. */
const MAX_SESSIONS_PER_PROXY = 20;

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
  // Enough for the biggest load test on a server of your own.
  const maxClients = isPublic ? 100 : 5_000;
  const testServers = new TestServers({
    key: access.testKey,
    maxClients,
    amqpUrl: env.AMQP_TEST_URL,
    connectBroker: (address) =>
      connectBroker(address, policy, { timeoutMs: 10_000, maxPayloadBytes: 1024 * 1024 }),
  });
  let port = env.PORT;
  const origin = () => `http://localhost:${port}`;
  const settings = { isPublic, localhostAlias: env.LOCALHOST_ALIAS, amqpUrl: env.AMQP_TEST_URL };
  const policy = createPolicy(
    settings,
    () => port,
    (key) => libraries.findMock(key) !== undefined,
  );
  const workspaces = new Workspaces(isPublic ? null : env.DATA_DIR, policy);
  const limits = isPublic ? PUBLIC_LIMITS : DEFAULT_LIMITS;
  const registry = new Registry({
    policy,
    limits,
    maxPerOwner: env.MAX_CONNECTIONS_PER_BROWSER,
    maxTotal: env.MAX_CONNECTIONS,
    idleMs: (env.IDLE_MINUTES ?? (isPublic ? 30 : 24 * 60)) * 60_000,
  });
  const live = new Live(registry, doorman, workspaces);
  const recordings = new Recordings(isPublic ? null : env.DATA_DIR);
  const jobs = new Jobs();
  live.follow(jobs);
  const libraries = new Libraries(isPublic ? null : env.DATA_DIR, access.mockSecret);
  libraries.on('mock', (owner, mock) => live.mockChanged(owner, mock));
  // A session that is deleted stops being recorded, and its file is finished properly.
  registry.on('removing', (session) => {
    void recordings.stop(session).then((file) => file && live.libraryChanged(null));
  });
  access.on('revoked', (owner) => {
    registry.removeOwner(owner);
    workspaces.removeOwner(owner);
    jobs.removeOwner(owner);
    libraries.removeOwner(owner);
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
    recordings,
    libraryOf: (owner) => libraries.for(owner),
    jobs,
    live,
    startLoad: (task, ...rest) =>
      startLoad({ ...task, policy: settings, port, mocks: libraries.mockKeys() }, ...rest),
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
    const key = VIA.exec(path ?? '')?.[1];
    const mock = MOCK_PATH.exec(path ?? '')?.[1];
    if (path === LIVE_PATH) live.handleUpgrade(request, socket, head);
    else if (key) intercept(key, request, socket, head);
    else if (mock) answer(mock, request, socket, head);
    else refuse(socket, 404, 'Not Found');
  });
  /** The same as a test server: whoever has the address can use it. */
  const answer = (key: string, request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const server = libraries.findMock(key);
    if (!server) return refuse(socket, 404, 'Not Found');
    if (libraries.mockClients >= maxClients || !server.handleUpgrade(request, socket, head)) {
      refuse(socket, 503, 'Service Unavailable');
    }
  };
  /** No password and no check of the website it comes from: it is for your app, and its address is the secret. */
  const intercept = (key: string, request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const found = workspaces.findProxy(key);
    if (!found) return refuse(socket, 404, 'Not Found');
    if (registry.size >= env.MAX_CONNECTIONS) return refuse(socket, 503, 'Service Unavailable');
    const { workspace } = found;
    const owner = isPublic ? found.owner : SHARED;
    const last = workspace.proxy(key);
    const session = new InterceptedSession(request, socket, head, {
      // Kept after it is deleted, for the moment between that and the cut.
      proxy: () => workspace.proxy(key) ?? (last as NonNullable<typeof last>),
      policy,
      limits,
    });
    registry.adopt(owner, session);
    const old = registry.list(owner).filter((one) => one.snapshot().proxy?.key === key);
    for (const one of old.slice(0, -MAX_SESSIONS_PER_PROXY)) registry.remove(owner, one.id);
  };

  await listen(server, env.HOST, env.PORT);
  ({ port } = server.address() as AddressInfo);
  return {
    url: env.PUBLIC_URL || `http://${env.HOST === '0.0.0.0' ? 'localhost' : env.HOST}:${port}`,
    createdPassword: created,
    close: async () => {
      clearInterval(sweeper);
      live.close();
      jobs.dispose();
      await recordings.dispose();
      registry.dispose();
      workspaces.dispose();
      libraries.dispose();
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
