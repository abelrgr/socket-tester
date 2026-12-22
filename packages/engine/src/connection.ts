import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import {
  type ConnectionConfig,
  type ConnectionSnapshot,
  type ConnectionState,
  type Failure,
  MAX_MESSAGE_BYTES,
  type MessageRecord,
  type Outgoing,
  type Step,
  type StepName,
} from '@socket-tester/schema';
import type { Adapter, AdapterHooks, Incoming } from './adapter.ts';
import { Dialer } from './dialer.ts';
import { EngineError, isPermanent } from './failure.ts';
import { MessageLog } from './message-log.ts';
import type { NetworkPolicy } from './policy.ts';
import { RoundTrips } from './round-trips.ts';
import { openSocketIo } from './socketio.ts';
import { openWebSocket } from './websocket.ts';

export interface EngineLimits {
  maxMessages: number;
  maxLogBytes: number;
  /** Bigger than this ends the connection. */
  maxPayloadBytes: number;
  /** Bigger than this is kept cut and marked. */
  maxStoredBytes: number;
}

export const DEFAULT_LIMITS: EngineLimits = {
  maxMessages: 100_000,
  maxLogBytes: 64 * 1024 * 1024,
  maxPayloadBytes: 100 * 1024 * 1024,
  maxStoredBytes: MAX_MESSAGE_BYTES,
};

const STEP_ORDER: StepName[] = ['resolve', 'tcp', 'tls', 'handshake', 'firstMessage'];
/** A connection that lasted less than this keeps the previous retry count, so a flapping server gets rest. */
const STABLE_MS = 5_000;
/** How long the server has to answer our goodbye. */
const CLOSE_GRACE_MS = 2_000;

interface Events {
  /** State, steps or failure changed. */
  change: [];
  /** There is at least one new line in the log. */
  message: [];
}

/** One session: it connects, keeps the messages, and connects again when the link breaks. */
export class Connection extends EventEmitter<Events> {
  readonly id: string;
  readonly config: ConnectionConfig;
  readonly log: MessageLog;
  readonly createdAt = Date.now();
  readonly #policy: NetworkPolicy;
  readonly #limits: EngineLimits;
  readonly #roundTrips: RoundTrips;
  readonly #stats = { sent: 0, received: 0, sentBytes: 0, receivedBytes: 0, reconnects: 0 };
  #state: ConnectionState = 'closed';
  #steps: Step[] = [];
  #failure: Failure | null = null;
  #retryAt: number | null = null;
  #pingMs: number | null = null;
  #attempts = 0;
  #openedBefore = false;
  #openedAt = 0;
  /** Set while the person wants this closed, so nothing reconnects behind their back. */
  #leaving = false;
  #adapter: Adapter | null = null;
  #dialer: Dialer | null = null;
  #timer: NodeJS.Timeout | undefined;

  constructor(
    id: string,
    config: ConnectionConfig,
    policy: NetworkPolicy,
    limits: EngineLimits = DEFAULT_LIMITS,
  ) {
    super();
    this.id = id;
    this.config = config;
    this.#policy = policy;
    this.#limits = limits;
    this.log = new MessageLog(limits.maxMessages, limits.maxLogBytes);
    this.#roundTrips = new RoundTrips(config.matchBy);
  }

  get state(): ConnectionState {
    return this.#state;
  }

  snapshot(): ConnectionSnapshot {
    const { p50, p99 } = this.#roundTrips.percentiles();
    return {
      id: this.id,
      config: this.config,
      state: this.#state,
      steps: this.#steps,
      failure: this.#failure,
      retryAt: this.#retryAt,
      stats: { ...this.#stats, rttP50Ms: p50, rttP99Ms: p99, pingMs: this.#pingMs },
      createdAt: this.createdAt,
      firstSeq: this.log.firstSeq,
      lastSeq: this.log.lastSeq,
    };
  }

  open(): void {
    if (this.#state === 'connecting' || this.#state === 'open') return;
    this.#leaving = false;
    this.#attempts = 0;
    this.#openedBefore = false;
    this.#connect('connecting');
  }

  async send(message: Outgoing): Promise<void> {
    if (this.#state !== 'open' || !this.#adapter) {
      throw new EngineError('NOT_OPEN', 'The connection is not open.');
    }
    const text = message.kind === 'event' ? JSON.stringify(message.args) : message.data;
    // Before sending, because a fast server can answer before `send` comes back.
    if (message.kind === 'text') this.#roundTrips.sent(text);
    const sending = this.#adapter.send(message);
    const size = message.kind === 'binary' ? Buffer.byteLength(text, 'base64') : Buffer.byteLength(text);
    this.#stats.sent++;
    this.#stats.sentBytes += size;
    this.#record({
      direction: 'out',
      kind: message.kind,
      data: text,
      size,
      ...(message.kind === 'event' && { event: message.event }),
    });
    await sending;
  }

  /** Ends the session on purpose. It can be opened again. */
  close(code = 1000, reason = ''): void {
    if (this.#state === 'closed' || this.#state === 'failed') return;
    this.#leaving = true;
    clearTimeout(this.#timer);
    if (this.#state === 'open' && this.#adapter) {
      this.#adapter.close(code, reason);
      this.#timer = setTimeout(() => this.#adapter?.destroy(), CLOSE_GRACE_MS);
      return;
    }
    const adapter = this.#adapter;
    this.#release();
    adapter?.destroy();
    this.#note('closed', { reason: 'cancelled' });
    this.#setState('closed');
  }

  /** Ends at once and forgets the listeners. Used when the session is deleted. */
  dispose(): void {
    this.#leaving = true;
    clearTimeout(this.#timer);
    const adapter = this.#adapter;
    this.#release();
    adapter?.destroy();
    this.#state = 'closed';
    this.removeAllListeners();
  }

  #connect(state: 'connecting' | 'reconnecting'): void {
    const { config } = this;
    this.#failure = null;
    this.#retryAt = null;
    this.#steps = STEP_ORDER.map((name) => ({ name, status: 'waiting' }));
    this.#setState(state);

    const url = new URL(config.url);
    const target = config.protocol === 'socketio' ? new URL(config.path, url) : url;
    let current = true;
    let handshakeStart = performance.now();
    const dialer = new Dialer({
      secure: url.protocol === 'wss:' || url.protocol === 'https:',
      verifyTls: config.verifyTls,
      policy: this.#policy,
      trusted: this.#policy.isTrusted?.(target) ?? false,
      onStep: (step) => {
        // Socket.IO opens more than one connection. The first one is the diagnosis.
        if (!current || this.#steps.find((one) => one.name === step.name)?.status !== 'waiting') return;
        handshakeStart = performance.now();
        this.#step(step);
      },
    });
    const hooks: AdapterHooks = {
      onOpen: (detail) => {
        if (!current) return;
        clearTimeout(this.#timer);
        this.#step({ name: 'handshake', status: 'passed', ms: performance.now() - handshakeStart, detail });
        this.#opened();
      },
      onMessage: (message) => {
        if (current) this.#received(message);
      },
      onPing: (ms) => {
        if (current) this.#pingMs = ms;
      },
      onEnd: (end) => {
        if (!current) return;
        current = false;
        this.#ended(end);
      },
    };
    this.#dialer = dialer;
    this.#timer = setTimeout(() => {
      dialer.failure ??= new EngineError('ETIMEDOUT', 'The server did not answer in time.', {
        step: this.#steps.find((step) => step.status === 'waiting')?.name ?? 'handshake',
      });
      const error = dialer.failure;
      const adapter = this.#adapter;
      hooks.onEnd({ reason: '', error });
      adapter?.destroy();
    }, config.timeoutMs);
    const context = { dialer, hooks, maxPayloadBytes: this.#limits.maxPayloadBytes };
    this.#adapter =
      config.protocol === 'websocket' ? openWebSocket(config, context) : openSocketIo(config, context);
  }

  #opened(): void {
    if (this.#openedBefore) this.#stats.reconnects++;
    this.#openedBefore = true;
    this.#openedAt = performance.now();
    this.#note('opened', {});
    this.#setState('open');
    for (const message of this.config.onOpen) {
      this.send(message).catch((error: Error) => this.#note('notSent', { reason: error.message }));
    }
  }

  #ended(end: { code?: number; reason: string; error?: EngineError }): void {
    const wasOpen = this.#state === 'open';
    this.#release();
    this.#roundTrips.forget();
    this.#pingMs = null;
    if (this.#leaving) {
      this.#note('closed', { code: end.code, reason: end.reason });
      this.#setState('closed');
      return;
    }
    if (wasOpen) {
      this.#note('lost', { code: end.code, reason: end.error?.message ?? end.reason });
      if (performance.now() - this.#openedAt > STABLE_MS) this.#attempts = 0;
    } else {
      const error =
        end.error ??
        new EngineError('CLOSED_EARLY', 'The server closed before opening the socket.', {
          step: 'handshake',
        });
      this.#fail(error);
      if (!this.#openedBefore || isPermanent(error)) {
        this.#giveUp(error);
        return;
      }
    }
    const { enabled, maxAttempts, baseDelayMs, maxDelayMs } = this.config.reconnect;
    if (!enabled) {
      this.#setState('closed');
      return;
    }
    if (maxAttempts > 0 && this.#attempts >= maxAttempts) {
      this.#giveUp(new EngineError('GAVE_UP', `It did not come back after ${maxAttempts} tries.`));
      return;
    }
    // Random part, so many clients do not come back at the same instant.
    const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(this.#attempts, 20));
    const delay = Math.round(ceiling * (0.5 + Math.random() * 0.5));
    this.#attempts++;
    this.#retryAt = Date.now() + delay;
    this.#note('retrying', { inMs: delay, attempt: this.#attempts });
    this.#setState('reconnecting');
    this.#timer = setTimeout(() => this.#connect('reconnecting'), delay);
  }

  #giveUp(error: EngineError): void {
    this.#failure = error.toFailure();
    this.#note('failed', { code: error.code, reason: error.message });
    this.#setState('failed');
  }

  #fail(error: EngineError): void {
    this.#failure = error.toFailure();
    const step = this.#steps.find((one) => one.name === error.step);
    if (step?.status === 'waiting') this.#step({ name: step.name, status: 'failed', detail: error.message });
  }

  #release(): void {
    clearTimeout(this.#timer);
    this.#dialer?.destroy();
    this.#dialer = null;
    this.#adapter = null;
  }

  #received(message: Incoming): void {
    const bytes = typeof message.data === 'string' ? Buffer.from(message.data) : message.data;
    const size = bytes.length;
    const truncated = size > this.#limits.maxStoredBytes;
    const kept = truncated ? bytes.subarray(0, this.#limits.maxStoredBytes) : bytes;
    const data = kept.toString(message.kind === 'binary' ? 'base64' : 'utf8');
    let { rttMs } = message;
    if (message.kind === 'text') rttMs = this.#roundTrips.received(data);
    else if (rttMs !== undefined) this.#roundTrips.add(rttMs);
    this.#stats.received++;
    this.#stats.receivedBytes += size;
    this.#record({
      direction: 'in',
      kind: message.kind,
      data,
      size,
      ...(message.event !== undefined && { event: message.event }),
      ...(message.ack && { ack: true }),
      ...(truncated && { truncated }),
      ...(rttMs !== undefined && { rttMs }),
    });
    const first = this.#steps.at(-1);
    if (first?.status === 'waiting') {
      this.#step({ name: 'firstMessage', status: 'passed', ms: performance.now() - this.#openedAt });
    }
  }

  #record(message: Omit<MessageRecord, 'seq' | 'at'>): void {
    this.log.push({ at: performance.timeOrigin + performance.now(), ...message });
    this.emit('message');
  }

  /** A line about the connection itself. Structured, so the screen can say it in any language. */
  #note(event: string, details: object): void {
    this.#record({ direction: 'system', kind: 'system', event, data: JSON.stringify(details), size: 0 });
  }

  #step(step: Step): void {
    this.#steps = this.#steps.map((one) => (one.name === step.name ? step : one));
    this.emit('change');
  }

  #setState(state: ConnectionState): void {
    this.#state = state;
    this.emit('change');
  }
}
