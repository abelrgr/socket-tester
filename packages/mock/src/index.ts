import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { ConnectionConfigInput, Outgoing, Protocol } from '@socket-tester/schema';
import { Server as Engine } from 'engine.io';
import { Server as SocketIo } from 'socket.io';
import { createWebSocketStream, type WebSocket, WebSocketServer } from 'ws';
import { BILLING_EXCHANGE, Billing, type BillingOptions } from './billing.ts';
import { serveChat } from './chat.ts';
import { serveEcho } from './echo.ts';
import { serveEvents } from './events.ts';
import { readingEverything, serveGreenhouse } from './greenhouse.ts';
import { readOptions, type TestOptions, Trouble } from './options.ts';
import { serveOrders } from './orders.ts';

export { readingEverything };
export const TEST_PREFIX = '/test/';
const EVENTS_PATH = `${TEST_PREFIX}events`;
const CHAT_PATH = `${TEST_PREFIX}socket.io`;
/** Long enough to come back after a cut, and short enough not to use up a free plan. */
const IDLE_MS = 60_000;
const MAX_BROKERS = 50;
const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;

export interface TestServerInfo {
  id: string;
  name: string;
  protocol: Protocol;
  about: string;
  /** False when it needs something that is not running. */
  available: boolean;
  /** Ready to connect with. Add `rate` and `fault` (one or several, with commas) to its address to change how it behaves. */
  config: ConnectionConfigInput;
  examples: Outgoing[];
}

export interface TestServersOptions {
  /** Has to be in the address, because these servers are reachable without the password. */
  key: string;
  maxClients: number;
  /** RabbitMQ for the AMQP test. Empty when there is none, and then each person uses their own. */
  amqpUrl: string;
  connectBroker: (address: string) => ReturnType<BillingOptions['connect']>;
}

const HANDLERS: Record<string, (socket: WebSocket, options: TestOptions) => void> = {
  [`${TEST_PREFIX}orders`]: serveOrders,
  [`${TEST_PREFIX}echo`]: serveEcho,
  [`${TEST_PREFIX}mqtt`]: (socket, options) => {
    const stream = createWebSocketStream(socket);
    stream.on('error', () => socket.terminate());
    serveGreenhouse(stream, options).catch(() => socket.terminate());
  },
};

const json = (body: object): Outgoing => ({ kind: 'text', data: JSON.stringify(body) });

const publish = (message: Partial<Extract<Outgoing, { kind: 'publish' }>>): Outgoing => ({
  kind: 'publish',
  topic: '',
  data: '',
  encoding: 'text',
  qos: 0,
  retain: false,
  exchange: '',
  contentType: '',
  properties: {},
  ...message,
});

/** Servers with test data that live inside the app. They need no internet and no extra port. */
export class TestServers {
  readonly #options: TestServersOptions;
  readonly #sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  readonly #engine = new Engine({
    maxHttpBufferSize: MAX_PAYLOAD_BYTES,
    // The same as in the events: the address is made to be used from other pages.
    cors: { origin: '*' },
  });
  readonly #chat = new SocketIo({ serveClient: false });
  readonly #streams = new Set<ServerResponse>();
  readonly #billing: Billing;
  /** The ones of people, by address. */
  readonly #brokers = new Map<string, Billing>();

  constructor(options: TestServersOptions) {
    this.#options = options;
    this.#billing = new Billing({ connect: () => options.connectBroker(options.amqpUrl) });
    this.#chat.bind(this.#engine);
    serveChat(this.#chat);
  }

  /** Sends invoices to the broker of a person while somebody listens to them. False when there is no room for more. */
  async startBilling(address: string): Promise<boolean> {
    let billing = this.#brokers.get(address);
    if (!billing) {
      if (this.#brokers.size >= MAX_BROKERS) return false;
      billing = new Billing({
        connect: () => this.#options.connectBroker(address),
        idleMs: IDLE_MS,
        onStop: () => this.#brokers.delete(address),
      });
      this.#brokers.set(address, billing);
    }
    await billing.start();
    return true;
  }

  async list(origin: string): Promise<TestServerInfo[]> {
    const { amqpUrl } = this.#options;
    const ws = origin.replace(/^http/, 'ws');
    const key = `key=${this.#options.key}`;
    return [
      {
        id: 'orders',
        name: 'Orders feed',
        protocol: 'websocket',
        about: 'Live orders, with one wrong message now and then',
        available: true,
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
        available: true,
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
        available: true,
        config: { protocol: 'socketio', url: `${origin}/?${key}`, path: CHAT_PATH },
        examples: [
          { kind: 'event', event: 'join', args: [{ room: 'support' }], ack: true },
          { kind: 'event', event: 'message', args: ['Hello'], ack: true },
        ],
      },
      {
        id: 'events',
        name: 'Notifications',
        protocol: 'sse',
        about: 'Numbered events that continue after a cut',
        available: true,
        config: { protocol: 'sse', url: `${origin}${EVENTS_PATH}?${key}` },
        examples: [],
      },
      {
        id: 'greenhouse',
        name: 'Greenhouse sensors',
        protocol: 'mqtt',
        about: 'A tree of topics with retained values and an alarm',
        available: true,
        config: {
          protocol: 'mqtt',
          url: `${ws}${TEST_PREFIX}mqtt?${key}`,
          subscriptions: [{ topic: 'greenhouse/#', qos: 1 }],
        },
        examples: [
          publish({ topic: 'greenhouse/south/fan/set', data: 'on', qos: 1 }),
          publish({ topic: 'greenhouse/alarm', data: 'none', retain: true }),
        ],
      },
      {
        id: 'billing',
        name: 'Billing queue',
        protocol: 'amqp',
        about: 'Invoices, some of them failed',
        available: amqpUrl !== '' && (await this.#billing.isReadySoon()),
        config: {
          protocol: 'amqp',
          url: amqpUrl || 'amqp://localhost',
          consume: [{ exchange: BILLING_EXCHANGE, routingKey: 'invoice.#' }],
        },
        examples: [
          publish({
            exchange: BILLING_EXCHANGE,
            topic: 'invoice.created',
            data: '{"invoice":"F-1","total":20}',
            contentType: 'application/json',
          }),
        ],
      },
    ];
  }

  /** True when the request was for a test server, even if it was refused. */
  handleRequest(request: IncomingMessage, response: ServerResponse): boolean {
    const url = parse(request);
    if (!url?.pathname.startsWith(TEST_PREFIX)) return false;
    const isEvents = url.pathname === EVENTS_PATH;
    const isKnown = isEvents || isChatPath(url.pathname);
    const status = !isKnown ? 404 : !this.#hasKey(url) ? 401 : this.#isFull(url) ? 503 : 0;
    if (status) {
      response.writeHead(status).end();
    } else if (isEvents) {
      this.#streams.add(response);
      response.on('close', () => this.#streams.delete(response));
      serveEvents(request, response, readOptions(url.searchParams));
    } else this.#engine.handleRequest(request as Parameters<Engine['handleRequest']>[0], response);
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
        client.on(
          'close',
          new Trouble(options).dropLater(() => client.terminate()),
        );
        handler(client, options);
      });
    }
    return true;
  }

  close(): void {
    for (const client of this.#sockets.clients) client.terminate();
    this.#sockets.close();
    this.#engine.close();
    for (const stream of this.#streams) stream.destroy();
    this.#billing.close();
    for (const billing of [...this.#brokers.values()]) billing.close();
  }

  #hasKey(url: URL): boolean {
    const digest = (text: string) => createHash('sha256').update(text).digest();
    return timingSafeEqual(digest(url.searchParams.get('key') ?? ''), digest(this.#options.key));
  }

  /** A client that is already in keeps polling and upgrading even when there is no more room. */
  #isFull(url: URL): boolean {
    if (url.searchParams.has('sid')) return false;
    return (
      this.#sockets.clients.size + this.#engine.clientsCount + this.#streams.size >= this.#options.maxClients
    );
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
