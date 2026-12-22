import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ConnectionConfigInput, Outgoing } from '@socket-tester/schema';
import { Server as Engine } from 'engine.io';
import { Server as SocketIo } from 'socket.io';
import { type WebSocket, WebSocketServer } from 'ws';
import { serveChat } from './chat.ts';
import { serveEcho } from './echo.ts';
import { readOptions, type TestOptions } from './options.ts';
import { serveOrders } from './orders.ts';

export const TEST_PREFIX = '/test/';
const CHAT_PATH = `${TEST_PREFIX}socket.io`;
const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;

export interface TestServerInfo {
  id: string;
  name: string;
  protocol: 'websocket' | 'socketio';
  about: string;
  /** Ready to connect with. Add `rate` and `fault` to its address to change how it behaves. */
  config: ConnectionConfigInput;
  examples: Outgoing[];
}

export interface TestServersOptions {
  /** Has to be in the address, because these servers are reachable without the password. */
  key: string;
  maxClients: number;
}

const HANDLERS: Record<string, (socket: WebSocket, options: TestOptions) => void> = {
  [`${TEST_PREFIX}orders`]: serveOrders,
  [`${TEST_PREFIX}echo`]: serveEcho,
};

const json = (body: object): Outgoing => ({ kind: 'text', data: JSON.stringify(body) });

/** Servers with test data that live inside the app. They need no internet and no extra port. */
export class TestServers {
  readonly #options: TestServersOptions;
  readonly #sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  readonly #engine = new Engine({ maxHttpBufferSize: MAX_PAYLOAD_BYTES });
  readonly #chat = new SocketIo({ serveClient: false });

  constructor(options: TestServersOptions) {
    this.#options = options;
    this.#chat.bind(this.#engine);
    serveChat(this.#chat);
  }

  list(origin: string): TestServerInfo[] {
    const ws = origin.replace(/^http/, 'ws');
    const key = `key=${this.#options.key}`;
    return [
      {
        id: 'orders',
        name: 'Orders feed',
        protocol: 'websocket',
        about: 'Live orders, with one wrong message now and then',
        config: { protocol: 'websocket', url: `${ws}${TEST_PREFIX}orders?${key}` },
        examples: [
          json({ type: 'subscribe', id: 's-1', channel: 'orders' }),
          json({ type: 'ping', id: 'p-1' }),
          json({ type: 'order.cancel', id: 'c-1', order: 'A-7731' }),
        ],
      },
      {
        id: 'echo',
        name: 'Echo',
        protocol: 'websocket',
        about: 'Returns whatever you send, text or binary',
        config: { protocol: 'websocket', url: `${ws}${TEST_PREFIX}echo?${key}` },
        examples: [
          { kind: 'text', data: 'hello' },
          { kind: 'binary', data: 'AQL/' },
        ],
      },
      {
        id: 'chat',
        name: 'Support chat',
        protocol: 'socketio',
        about: 'Typing events, messages and acknowledgements',
        config: { protocol: 'socketio', url: `${origin}/?${key}`, path: CHAT_PATH },
        examples: [
          { kind: 'event', event: 'join', args: [{ room: 'support' }], ack: true },
          { kind: 'event', event: 'message', args: ['Hello'], ack: true },
        ],
      },
    ];
  }

  /** True when the request was for a test server, even if it was refused. */
  handleRequest(request: IncomingMessage, response: ServerResponse): boolean {
    const url = parse(request);
    if (!url?.pathname.startsWith(TEST_PREFIX)) return false;
    const isChat = isChatPath(url.pathname);
    const status = !isChat ? 404 : !this.#hasKey(url) ? 401 : this.#isFull(url) ? 503 : 0;
    if (status) response.writeHead(status).end();
    else this.#engine.handleRequest(request as Parameters<Engine['handleRequest']>[0], response);
    return true;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = parse(request);
    if (!url?.pathname.startsWith(TEST_PREFIX)) return false;
    const isChat = isChatPath(url.pathname);
    const handler = HANDLERS[url.pathname];
    if (!isChat && !handler) refuse(socket, 404, 'Not Found');
    else if (!this.#hasKey(url)) refuse(socket, 401, 'Unauthorized');
    else if (this.#isFull(url)) refuse(socket, 503, 'Service Unavailable');
    else if (isChat) {
      this.#engine.handleUpgrade(request as Parameters<Engine['handleUpgrade']>[0], socket, head);
    } else if (handler) {
      this.#sockets.handleUpgrade(request, socket, head, (client) => {
        // Without a listener an error here would stop the whole server.
        client.on('error', () => client.terminate());
        const options = readOptions(url.searchParams);
        if (options.fault === 'drop') {
          const timer = setTimeout(() => client.terminate(), options.dropAfterMs);
          client.on('close', () => clearTimeout(timer));
        }
        handler(client, options);
      });
    }
    return true;
  }

  close(): void {
    for (const client of this.#sockets.clients) client.terminate();
    this.#sockets.close();
    this.#engine.close();
  }

  #hasKey(url: URL): boolean {
    const digest = (text: string) => createHash('sha256').update(text).digest();
    return timingSafeEqual(digest(url.searchParams.get('key') ?? ''), digest(this.#options.key));
  }

  /** A client that is already in keeps polling and upgrading even when there is no more room. */
  #isFull(url: URL): boolean {
    if (url.searchParams.has('sid')) return false;
    return this.#sockets.clients.size + this.#engine.clientsCount >= this.#options.maxClients;
  }
}

function isChatPath(path: string): boolean {
  return path === CHAT_PATH || path === `${CHAT_PATH}/`;
}

function parse(request: IncomingMessage): URL | null {
  return URL.parse(request.url ?? '/', 'http://internal');
}

export function refuse(socket: Duplex, status: number, reason: string): void {
  socket.on('error', () => socket.destroy());
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
