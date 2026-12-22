import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { performance } from 'node:perf_hooks';
import type { Duplex } from 'node:stream';
import {
  type AppProxy,
  type ConnectionConfig,
  type ConnectionSnapshot,
  type ConnectionState,
  connectionConfigSchema,
  type Failure,
  type HeldMessage,
  type MessageRecord,
  type Step,
} from '@socket-tester/schema';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import { MAX_QUEUED_BYTES } from './adapter.ts';
import { DEFAULT_LIMITS, type EngineLimits } from './connection.ts';
import { Dialer } from './dialer.ts';
import { EngineError, fromHttpStatus, fromNetworkError } from './failure.ts';
import { MessageLog } from './message-log.ts';
import type { NetworkPolicy } from './policy.ts';
import { RoundTrips } from './round-trips.ts';
import type { Session, SessionEvents } from './session.ts';

const TIMEOUT_MS = 10_000;
/** With more than this waiting, the next ones pass. Nobody is looking at them one by one. */
const MAX_HELD = 100;
/** They belong to one connection and not to the message, or we write our own. */
const NOT_FORWARDED =
  /^(host|connection|upgrade|keep-alive|transfer-encoding|te|trailer|content-length|sec-websocket-.*|x-forwarded-.*|forwarded)$/;

type Direction = 'out' | 'in';
type Fate = 'passed' | 'released' | 'edited' | 'dropped' | 'delayed';

interface Waiting {
  id: string;
  direction: Direction;
  data: Buffer;
  isBinary: boolean;
  at: number;
}

export interface InterceptOptions {
  /** Read for each message, so a change works at once. */
  proxy: () => AppProxy;
  policy: NetworkPolicy;
  limits?: EngineLimits;
}

/**
 * A connection of your app that passes through here. It first connects to the real server and only then answers the
 * app, with the same subprotocol or the same refusal. For both sides it is as if we were not there.
 */
export class InterceptedSession extends EventEmitter<SessionEvents> implements Session {
  readonly id = randomUUID();
  readonly config: ConnectionConfig;
  readonly log: MessageLog;
  readonly #options: InterceptOptions;
  readonly #limits: EngineLimits;
  readonly #createdAt = Date.now();
  readonly #dialer: Dialer;
  readonly #roundTrips = new RoundTrips('id');
  readonly #stats = { sent: 0, received: 0, sentBytes: 0, receivedBytes: 0 };
  readonly #held = new Map<string, Waiting>();
  /** One line with one timer, so nothing can overtake what came before. */
  #delayed: { due: number; message: Waiting }[] = [];
  #timer: NodeJS.Timeout | undefined;
  #state: ConnectionState = 'connecting';
  #steps: Step[] = (['resolve', 'tcp', 'tls', 'handshake', 'firstMessage'] as const).map((name) => ({
    name,
    status: 'waiting',
  }));
  #failure: Failure | null = null;
  #recording: string | null = null;
  #app: WebSocket | null = null;
  readonly #server: WebSocket;

  constructor(request: IncomingMessage, socket: Duplex, head: Buffer, options: InterceptOptions) {
    super();
    this.#options = options;
    this.#limits = options.limits ?? DEFAULT_LIMITS;
    this.log = new MessageLog(this.#limits.maxMessages, this.#limits.maxLogBytes);
    const { name, target, verifyTls } = options.proxy();
    this.config = connectionConfigSchema.parse({ protocol: 'websocket', name, url: target, verifyTls });

    const url = new URL(target);
    // What the app adds to its address goes along, such as a token in the query.
    for (const [key, value] of URL.parse(request.url ?? '', 'http://x')?.searchParams ?? [])
      url.searchParams.set(key, value);
    this.#dialer = new Dialer({
      secure: url.protocol === 'wss:',
      verifyTls,
      policy: options.policy,
      trusted: options.policy.isTrusted?.(url) ?? false,
      onStep: (step) => this.#step(step),
      alpn: ['http/1.1'],
    });
    const offered = String(request.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((one) => one.trim())
      .filter(Boolean);
    this.#server = new WebSocket(url, offered, {
      agent: this.#dialer,
      headers: Object.fromEntries(
        Object.entries(request.headers).filter(([key]) => !NOT_FORWARDED.test(key)),
      ) as Record<string, string>,
      maxPayload: this.#limits.maxPayloadBytes,
      handshakeTimeout: TIMEOUT_MS,
      followRedirects: false,
    });
    this.#connect(request, socket, head);
  }

  get state(): ConnectionState {
    return this.#state;
  }

  snapshot(): ConnectionSnapshot {
    const { p50, p99 } = this.#roundTrips.percentiles();
    return {
      id: this.id,
      config: this.config,
      environment: null,
      recording: this.#recording,
      proxy: { key: this.#options.proxy().key, held: [...this.#held.values()].map(show) },
      state: this.#state,
      steps: this.#steps,
      failure: this.#failure,
      retryAt: null,
      stats: { ...this.#stats, reconnects: 0, rttP50Ms: p50, rttP99Ms: p99, pingMs: null },
      createdAt: this.#createdAt,
      firstSeq: this.log.firstSeq,
      lastSeq: this.log.lastSeq,
    };
  }

  setRecording(file: string | null): void {
    this.#recording = file;
    this.emit('change');
  }

  /** What to do with a message that is waiting. Without `data` it goes as it was. */
  decide(id: string, action: 'send' | 'drop', data?: string): void {
    const message = this.#held.get(id);
    if (!message) throw new EngineError('NOT_FOUND', 'That message is not waiting any more.');
    this.#held.delete(id);
    if (action === 'drop') {
      this.#record(message, 'dropped');
    } else {
      const next =
        data === undefined ? message.data : Buffer.from(data, message.isBinary ? 'base64' : 'utf8');
      this.#forward({ ...message, data: next }, next.equals(message.data) ? 'released' : 'edited');
    }
    this.emit('change');
  }

  close(code = 1000, reason = ''): void {
    if (this.#state === 'closed' || this.#state === 'failed') return;
    this.#end({ code, reason, by: 'you' });
  }

  dispose(): void {
    this.#end({ code: 1001, reason: '', by: 'you' });
    this.#app?.terminate();
    this.#server.terminate();
    this.removeAllListeners();
  }

  #connect(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const refuse = (status: number, text: string) => {
      if (socket.destroyed) return;
      const body = `Socket Tester: ${text}\n`;
      socket.end(
        `HTTP/1.1 ${status} ${status === 502 ? 'Bad Gateway' : 'Refused'}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    };
    let error: EngineError | undefined;
    // The app can give up while we connect.
    const gone = () => {
      if (!this.#app) this.#end({ reason: '', by: 'app' });
    };
    socket.on('error', gone);
    socket.on('close', gone);
    this.#server.on('unexpected-response', (upstream, response) => {
      error = fromHttpStatus(response.statusCode ?? 502);
      upstream.destroy();
      refuse(response.statusCode ?? 502, error.message);
      this.#fail(error);
    });
    this.#server.on('error', (cause) => {
      if (this.#state !== 'connecting') return;
      error ??= this.#dialer.failure ?? fromNetworkError(cause, 'handshake');
      refuse(502, error.message);
      this.#fail(error);
    });
    this.#server.on('open', () => {
      if (this.#state !== 'connecting') return this.#server.terminate();
      const protocol = this.#server.protocol;
      this.#step({
        name: 'handshake',
        status: 'passed',
        detail: protocol ? `Subprotocol ${protocol}` : 'No subprotocol',
      });
      const gate = new WebSocketServer({
        noServer: true,
        maxPayload: this.#limits.maxPayloadBytes,
        handleProtocols: () => protocol || false,
      });
      gate.on('wsClientError', () => this.#end({ reason: '', by: 'app' }));
      gate.handleUpgrade(request, socket, head, (app) => {
        this.#app = app;
        this.#state = 'open';
        this.#note('opened', {});
        this.#listen(app, 'out');
        this.#listen(this.#server, 'in');
        this.emit('change');
      });
    });
  }

  #listen(source: WebSocket, direction: Direction): void {
    source.on('message', (data, isBinary) => {
      if (direction === 'in' && this.#stats.received === 0)
        this.#step({ name: 'firstMessage', status: 'passed' });
      this.#arrived({ id: randomUUID(), direction, data: toBuffer(data), isBinary, at: Date.now() });
    });
    source.on('error', () => source.terminate());
    source.on('close', (code, reason) =>
      this.#end({ code, reason: reason.toString(), by: direction === 'out' ? 'app' : 'server' }),
    );
  }

  #arrived(message: Waiting): void {
    const { hold, holdText, delayMs } = this.#options.proxy();
    if (this.#held.size < MAX_HELD && shouldHold(message, hold, holdText)) {
      this.#held.set(message.id, message);
      this.emit('change');
      return;
    }
    if (message.direction === 'in' && (delayMs > 0 || this.#delayed.length > 0)) {
      this.#delayed.push({ due: performance.now() + delayMs, message });
      this.#timer ??= setTimeout(() => this.#deliver(), delayMs);
      return;
    }
    this.#forward(message, 'passed');
  }

  #deliver(): void {
    this.#timer = undefined;
    for (let [next] = this.#delayed; next; [next] = this.#delayed) {
      const wait = next.due - performance.now();
      if (wait > 1) {
        this.#timer = setTimeout(() => this.#deliver(), wait);
        return;
      }
      this.#delayed.shift();
      this.#forward(next.message, 'delayed');
    }
  }

  #forward(message: Waiting, fate: Fate): void {
    const [source, target] =
      message.direction === 'out' ? [this.#app, this.#server] : [this.#server, this.#app];
    if (target?.readyState !== WebSocket.OPEN) return;
    this.#record(message, fate);
    target.send(message.data, { binary: message.isBinary }, () => {
      if (source?.isPaused && target.bufferedAmount < MAX_QUEUED_BYTES / 2) source.resume();
    });
    // One side reads slower than the other writes. It is told to wait, and nothing piles up here.
    if (target.bufferedAmount > MAX_QUEUED_BYTES) source?.pause();
  }

  #record({ direction, data, isBinary }: Waiting, fate: Fate): void {
    const isCut = data.length > this.#limits.maxStoredBytes;
    const text = (isCut ? data.subarray(0, this.#limits.maxStoredBytes) : data).toString(
      isBinary ? 'base64' : 'utf8',
    );
    let rttMs: number | undefined;
    if (!isBinary && !isCut && fate !== 'dropped') {
      if (direction === 'out') this.#roundTrips.sent(text);
      else rttMs = this.#roundTrips.received(text);
    }
    this.#stats[direction === 'out' ? 'sent' : 'received']++;
    this.#stats[direction === 'out' ? 'sentBytes' : 'receivedBytes'] += data.length;
    this.#push({
      direction,
      kind: isBinary ? 'binary' : 'text',
      data: text,
      size: data.length,
      ...(fate !== 'passed' && { meta: { fate } }),
      ...(isCut && { truncated: true }),
      ...(rttMs !== undefined && { rttMs }),
    });
  }

  #end({ code, reason, by }: { code?: number; reason: string; by: 'app' | 'server' | 'you' }): void {
    if (this.#state === 'closed' || this.#state === 'failed') return;
    const wasOpen = this.#state === 'open';
    // What the server said before leaving still has to arrive.
    clearTimeout(this.#timer);
    if (by === 'server') for (const { message } of this.#delayed) this.#forward(message, 'delayed');
    this.#delayed = [];
    this.#state = 'closed';
    for (const message of this.#held.values()) this.#record(message, 'dropped');
    this.#held.clear();
    if (wasOpen) this.#note('closed', { ...(code !== undefined && { code }), reason, by });
    // The other side hears the same goodbye. 1005 and 1006 mean "nothing was said", and nobody can say them.
    const canSay =
      code !== undefined &&
      (code === 1000 ||
        (code >= 1001 && code <= 1014 && ![1004, 1005, 1006].includes(code)) ||
        (code >= 3000 && code <= 4999));
    for (const socket of [this.#app, this.#server]) {
      if (!socket || socket.readyState === WebSocket.CLOSED) continue;
      if (socket.readyState === WebSocket.CONNECTING || code === 1006) socket.terminate();
      else if (canSay) socket.close(code, reason);
      else socket.close();
    }
    this.emit('change');
  }

  #fail(error: EngineError): void {
    if (this.#state !== 'connecting') return;
    this.#state = 'failed';
    this.#failure = error.toFailure();
    if (error.step) this.#step({ name: error.step, status: 'failed', detail: error.message });
    this.#note('failed', { code: error.code, reason: error.message });
    this.#dialer.destroy();
    this.emit('change');
  }

  #step(step: Step): void {
    this.#steps = this.#steps.map((one) => (one.name === step.name && one.status !== 'failed' ? step : one));
    this.emit('change');
  }

  #note(event: string, details: object): void {
    this.#push({ direction: 'system', kind: 'system', event, data: JSON.stringify(details), size: 0 });
  }

  #push(message: Omit<MessageRecord, 'seq' | 'at'>): void {
    this.log.push({ at: performance.timeOrigin + performance.now(), ...message });
    this.emit('message');
  }
}

function shouldHold({ data, isBinary, direction }: Waiting, hold: AppProxy['hold'], text: string): boolean {
  if (hold === 'nothing') return false;
  if (hold === 'everything') return true;
  // Only what the app sends is searched for the text. It is what people want to change.
  return direction === 'out' && !isBinary && text !== '' && data.includes(text);
}

const show = ({ id, direction, data, isBinary, at }: Waiting): HeldMessage => ({
  id,
  at,
  direction,
  kind: isBinary ? 'binary' : 'text',
  data: data.toString(isBinary ? 'base64' : 'utf8'),
});

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  return Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
}
