import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import {
  type ConnectionConfig,
  type ConnectionSnapshot,
  type ConnectionState,
  type Failure,
  isAddressFor,
  MAX_MESSAGE_BYTES,
  type MessageRecord,
  type Outgoing,
  type Step,
  type StepName,
} from '@socket-tester/schema';
import type { Adapter, AdapterContext, AdapterHooks, Incoming } from './adapter.ts';
import { openAmqp } from './amqp.ts';
import { Dialer } from './dialer.ts';
import { EngineError, isPermanent } from './failure.ts';
import { MessageLog } from './message-log.ts';
import { openMqtt } from './mqtt.ts';
import type { NetworkPolicy } from './policy.ts';
import { RoundTrips } from './round-trips.ts';
import type { Session, SessionEvents } from './session.ts';
import type { NetworkConditions } from './slow-socket.ts';
import { openSocketIo } from './socketio.ts';
import { openSse, type SseMemory } from './sse.ts';
import { fillConfig, filler, fillMessage, type VariableSource, visibleFiller } from './variables.ts';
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

export interface ConnectionOptions {
  policy: NetworkPolicy;
  limits?: EngineLimits;
  /** Read again on every attempt, so a renewed token is used. */
  variables?: VariableSource;
  /** Makes the network worse on purpose. */
  network?: NetworkConditions | undefined;
  /** Name of the source, only to show it. */
  environment?: string | null;
  /** Asked when the server refuses our credentials. True means there are new ones and it is worth another try. */
  renew?: () => Promise<boolean>;
}

const NO_VARIABLES: VariableSource = { get: () => undefined };
const SECURE = ['wss:', 'https:', 'mqtts:', 'amqps:'];

/** One session: it connects, keeps the messages, and connects again when the link breaks. */
export class Connection extends EventEmitter<SessionEvents> implements Session {
  readonly id: string;
  readonly config: ConnectionConfig;
  readonly environment: string | null;
  readonly log: MessageLog;
  readonly createdAt = Date.now();
  readonly #policy: NetworkPolicy;
  readonly #limits: EngineLimits;
  readonly #variables: VariableSource;
  readonly #renew: (() => Promise<boolean>) | undefined;
  readonly #network: NetworkConditions | undefined;
  readonly #sse: SseMemory = { lastEventId: '' };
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
  #recording: string | null = null;
  /** The network is cut on purpose until this moment, in milliseconds since 1970. */
  #cutUntil = 0;
  /** New credentials are tried once per connection, not forever. */
  #renewed = false;
  #adapter: Adapter | null = null;
  #dialer: Dialer | null = null;
  #timer: NodeJS.Timeout | undefined;

  constructor(id: string, config: ConnectionConfig, options: ConnectionOptions) {
    super();
    const { policy, limits = DEFAULT_LIMITS, variables = NO_VARIABLES, environment = null, renew } = options;
    this.id = id;
    this.config = config;
    this.environment = environment;
    this.#policy = policy;
    this.#limits = limits;
    this.#variables = variables;
    this.#renew = renew;
    this.#network = options.network;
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
      environment: this.environment,
      recording: this.#recording,
      proxy: null,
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
    this.#renewed = false;
    this.#connect('connecting');
  }

  async send(message: Outgoing): Promise<void> {
    if (this.#state !== 'open' || !this.#adapter) {
      throw new EngineError('NOT_OPEN', 'The connection is not open.');
    }
    const real = fillMessage(message, filler(this.#variables));
    // Before sending, because a fast server can answer before `send` comes back.
    if (real.kind === 'text') this.#roundTrips.sent(real.data);
    const sending = this.#adapter.send(real);
    if (real.kind !== 'subscribe' && real.kind !== 'unsubscribe') {
      this.#sent(fillMessage(message, visibleFiller(this.#variables)), sizeOf(real));
    }
    await sending;
  }

  /** `shown` still has the names of the secrets, never their values. */
  #sent(shown: Outgoing, size: number): void {
    this.#stats.sent++;
    this.#stats.sentBytes += size;
    if (shown.kind === 'publish') {
      const { topic, encoding, data, qos, retain, exchange, contentType } = shown;
      const extra = this.config.protocol === 'mqtt' ? { qos, retain } : { exchange };
      this.#record({
        direction: 'out',
        kind: encoding === 'text' ? 'text' : 'binary',
        data,
        size,
        topic,
        meta: { ...extra, ...(contentType && { contentType }) },
      });
    } else if (shown.kind === 'event') {
      this.#record({
        direction: 'out',
        kind: 'event',
        event: shown.event,
        data: JSON.stringify(shown.args),
        size,
        // Kept to be able to send it again the same way.
        ...(shown.ack && { meta: { ack: true } }),
      });
    } else if (shown.kind === 'text' || shown.kind === 'binary') {
      this.#record({ direction: 'out', kind: shown.kind, data: shown.data, size });
    }
  }

  /** Only to show it. Who writes the file is somebody else. */
  setRecording(file: string | null): void {
    this.#recording = file;
    this.emit('change');
  }

  /** As if the cable was pulled out: no goodbye, and nothing gets through for a while. */
  cutNetwork(ms: number): void {
    this.#cutUntil = Date.now() + ms;
    this.#adapter?.destroy();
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
    this.#failure = null;
    this.#retryAt = null;
    this.#steps = STEP_ORDER.map((name) => ({ name, status: 'waiting' }));
    this.#setState(state);

    let config: ConnectionConfig;
    let url: URL;
    try {
      config = fillConfig(this.config, this.#variables);
      const parsed = URL.parse(config.url);
      if (!parsed || !isAddressFor(config.protocol, config.url))
        throw new EngineError('BAD_ADDRESS', 'The address is not valid once its variables are in place.');
      url = this.#policy.shortcut?.(parsed) ?? parsed;
      if (url !== parsed) config = { ...config, url: url.href };
    } catch (error) {
      this.#ended({ reason: '', error: error as EngineError });
      return;
    }
    const target = config.protocol === 'socketio' ? new URL(config.path, url) : url;
    let current = true;
    let handshakeStart = performance.now();
    const dialer = new Dialer({
      secure: SECURE.includes(url.protocol),
      ...(!/^(mqtt|amqp)/.test(url.protocol) && { alpn: ['http/1.1'] }),
      verifyTls: config.verifyTls,
      policy: this.#policy,
      network: this.#network,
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
      onConfirmed: (ms) => {
        if (current) this.#roundTrips.add(ms);
      },
      onNote: (event, details) => {
        if (current) this.#note(event, details);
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
    this.#adapter = this.#start(config, context);
  }

  #start(config: ConnectionConfig, context: AdapterContext): Adapter {
    switch (config.protocol) {
      case 'websocket':
        return openWebSocket(config, context);
      case 'socketio':
        return openSocketIo(config, context);
      case 'sse':
        return openSse(config, context, this.#sse);
      case 'mqtt':
        return openMqtt(config, context);
      case 'amqp':
        return openAmqp(config, context);
    }
  }

  #opened(): void {
    if (this.#openedBefore) this.#stats.reconnects++;
    this.#openedBefore = true;
    this.#openedAt = performance.now();
    this.#renewed = false;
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
      if (error.unauthorized && this.#renew && !this.#renewed) {
        this.#tryNewCredentials(error);
        return;
      }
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
    const delay = Math.max(this.#cutUntil - Date.now(), Math.round(ceiling * (0.5 + Math.random() * 0.5)));
    this.#attempts++;
    this.#retryAt = Date.now() + delay;
    this.#note('retrying', { inMs: delay, attempt: this.#attempts });
    this.#setState('reconnecting');
    this.#timer = setTimeout(() => this.#connect('reconnecting'), delay);
  }

  #tryNewCredentials(error: EngineError): void {
    this.#renewed = true;
    // `#leaving` can change while we wait, and then nobody wants this connection any more.
    this.#renew?.().then(
      (renewed) => {
        if (this.#leaving) return;
        if (renewed) this.#connect(this.#openedBefore ? 'reconnecting' : 'connecting');
        else this.#giveUp(error);
      },
      () => {
        if (!this.#leaving) this.#giveUp(error);
      },
    );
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
    if (message.kind === 'text' && !truncated) rttMs = this.#roundTrips.received(data);
    else if (rttMs !== undefined) this.#roundTrips.add(rttMs);
    this.#stats.received++;
    this.#stats.receivedBytes += size;
    this.#record({
      direction: 'in',
      kind: message.kind,
      data,
      size,
      ...(message.event !== undefined && { event: message.event }),
      ...(message.topic !== undefined && { topic: message.topic }),
      ...(message.meta && { meta: message.meta }),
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

function sizeOf(message: Outgoing): number {
  if (message.kind === 'event') return Buffer.byteLength(JSON.stringify(message.args));
  if (message.kind === 'text') return Buffer.byteLength(message.data);
  if (message.kind === 'binary') return Buffer.byteLength(message.data, 'base64');
  if (message.kind === 'publish')
    return Buffer.byteLength(message.data, message.encoding === 'text' ? 'utf8' : 'base64');
  return 0;
}
