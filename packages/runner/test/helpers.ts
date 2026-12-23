import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Connection } from '@socket-tester/engine';
import { TestServers } from '@socket-tester/mock';
import { type ConnectionConfigInput, connectionConfigSchema } from '@socket-tester/schema';
import { afterEach } from 'vitest';
import { type WebSocket, WebSocketServer } from 'ws';

const cleanups: (() => unknown)[] = [];
export const cleanup = (run: () => unknown) => cleanups.push(run);
afterEach(async () => {
  for (const run of cleanups.splice(0).reverse()) await run();
});

export function open(config: ConnectionConfigInput): Connection {
  const connection = new Connection('test', connectionConfigSchema.parse(config), {
    policy: { allowPrivate: true },
  });
  cleanup(() => connection.dispose());
  connection.open();
  return connection;
}

/** The test servers of the app: orders, echo, chat and greenhouse. */
export async function testServers() {
  const servers = new TestServers({
    key: 'k',
    maxClients: 100,
    amqpUrl: '',
    connectBroker: () => Promise.reject(new Error('no broker')),
  });
  const server = createServer((request, response) => servers.handleRequest(request, response));
  server.on('upgrade', (request, socket, head) => servers.handleUpgrade(request, socket, head));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(() => {
    servers.close();
    server.closeAllConnections();
    server.close();
  });
  const list = await servers.list(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return (id: string, options = '') => {
    const { config } = list.find((one) => one.id === id) ??
      list[0] ?? { config: { protocol: 'sse', url: '' } };
    return { ...config, url: config.url + options } as ConnectionConfigInput;
  };
}

/** A server that answers each JSON message with what the function says. */
export async function shop(answer: (message: { type: string; id?: string }, socket: WebSocket) => object[]) {
  const sockets = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => sockets.once('listening', resolve));
  sockets.on('connection', (socket) =>
    socket.on('message', (data) => {
      for (const reply of answer(JSON.parse(data.toString()), socket)) socket.send(JSON.stringify(reply));
    }),
  );
  cleanup(() => {
    for (const client of sockets.clients) client.terminate();
    sockets.close();
  });
  return {
    protocol: 'websocket' as const,
    url: `ws://127.0.0.1:${(sockets.address() as AddressInfo).port}/`,
  };
}
