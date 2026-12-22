import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo, Socket, Server as TcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ConnectionConfigInput, connectionConfigSchema } from '@socket-tester/schema';
import { afterEach, vi } from 'vitest';
import { Connection, type ConnectionOptions, type EngineLimits, type NetworkPolicy } from '../src/index.ts';

const cleanups: (() => unknown)[] = [];
export const cleanup = (run: () => unknown) => cleanups.push(run);
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

const open = new WeakMap<TcpServer, Set<Socket>>();

export async function listen(server: TcpServer, port = 0): Promise<number> {
  const sockets = new Set<Socket>();
  open.set(server, sockets);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  cleanup(() => stop(server));
  return (server.address() as AddressInfo).port;
}

/** Cuts every connection, also the ones that became WebSockets. */
export function stop(server: TcpServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    for (const socket of open.get(server) ?? []) socket.destroy();
  });
}

export async function http(listener?: RequestListener): Promise<{ server: Server; port: number }> {
  const server = createServer(listener);
  return { server, port: await listen(server) };
}

export async function https(): Promise<{ server: Server; port: number }> {
  const directory = mkdtempSync(join(tmpdir(), 'st-cert-'));
  const [key, cert] = [join(directory, 'key.pem'), join(directory, 'cert.pem')];
  const args =
    'req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj /CN=localhost';
  execFileSync('openssl', [...args.split(' '), '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const server = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) });
  rmSync(directory, { recursive: true });
  return { server, port: await listen(server) };
}

export function connect(
  config: ConnectionConfigInput,
  policy: NetworkPolicy = { allowPrivate: true },
  limits?: EngineLimits,
  extra: Pick<ConnectionOptions, 'variables' | 'renew'> = {},
): Connection {
  const options = { policy, ...(limits && { limits }), ...extra };
  const connection = new Connection('test', connectionConfigSchema.parse(config), options);
  cleanup(() => connection.dispose());
  connection.open();
  return connection;
}

export const until = (check: () => unknown, timeout = 5_000) =>
  vi.waitFor(
    () => {
      if (!check()) throw new Error(`Still waiting for: ${check}`);
    },
    { timeout, interval: 5 },
  );

export const reaches = (connection: Connection, state: Connection['state']) =>
  until(() => connection.state === state).catch(() => {
    throw new Error(`Expected ${state}, got ${JSON.stringify(connection.snapshot(), null, 1)}`);
  });

export const received = (connection: Connection) =>
  connection.log.after(0, 10_000).filter((message) => message.direction === 'in');

export const notes = (connection: Connection) =>
  connection.log
    .after(0, 10_000)
    .filter((message) => message.direction === 'system')
    .map((message) => message.event);

export const stepsOf = (connection: Connection) =>
  Object.fromEntries(connection.snapshot().steps.map((step) => [step.name, step.status]));
