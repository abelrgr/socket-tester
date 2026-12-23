import { isUtf8 } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import type { AmqpConfig, Outgoing } from '@socket-tester/schema';
import {
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
  connect,
  type SocketOptions,
} from 'amqplib';
import { type Adapter, type AdapterContext, limitUnfinished } from './adapter.ts';
import { Dialer } from './dialer.ts';
import { EngineError, fromNetworkError } from './failure.ts';
import { encodingOf } from './mqtt.ts';
import type { NetworkPolicy } from './policy.ts';

/** How many messages the broker may send before we confirm. */
const PREFETCH = 100;

export function openAmqp(config: AmqpConfig, context: AdapterContext): Adapter {
  const { dialer, hooks, maxPayloadBytes } = context;
  const url = new URL(config.url);
  let model: ChannelModel | undefined;
  let channel: ConfirmChannel | undefined;
  let failure: EngineError | undefined;
  let opened = false;
  let ended = false;

  const end = (reason: string, error?: EngineError) => {
    if (ended) return;
    ended = true;
    dialer.destroy();
    hooks.onEnd({ reason, ...(error && { error }) });
  };

  const start = async () => {
    const secure = url.protocol === 'amqps:';
    const stream = await dialer.dial({ host: url.hostname, port: url.port || (secure ? 5671 : 5672) });
    const finished = limitUnfinished(stream, maxPayloadBytes);
    model = await connect(
      {
        protocol: secure ? 'amqps' : 'amqp',
        hostname: url.hostname,
        username: config.username || decodeURIComponent(url.username) || 'guest',
        password: config.password || decodeURIComponent(url.password) || 'guest',
        vhost: decodeURIComponent(url.pathname.slice(1)) || '/',
        heartbeat: Math.ceil(config.pingIntervalMs / 1_000),
      },
      // `stream` comes from our patch: the connection was already opened and checked by the dialer.
      { stream, clientProperties: { product: 'Socket Tester' } } as SocketOptions,
    );
    if (ended) return;
    model.on('error', (cause) => {
      failure ??= explainAmqp(cause, opened ? undefined : 'handshake');
    });
    model.on('close', () => end('', failure));
    channel = await model.createConfirmChannel();
    channel.on('error', (cause) => {
      failure ??= explainAmqp(cause, opened ? undefined : 'handshake');
    });
    // The broker closes the channel after a mistake, and without it this session cannot do anything.
    channel.on('close', () => end('', failure));
    channel.on('return', (message) => {
      hooks.onNote('returned', { topic: message.fields.routingKey, exchange: message.fields.exchange });
    });
    await channel.prefetch(PREFETCH);
    for (const source of config.consume) {
      let { queue, temporary } = { queue: 'queue' in source ? source.queue : '', temporary: false };
      if ('exchange' in source) {
        temporary = true;
        ({ queue } = await channel.assertQueue('', { exclusive: true, autoDelete: true }));
        await channel.bindQueue(queue, source.exchange, source.routingKey);
      }
      await channel.consume(
        queue,
        (message) => {
          finished();
          if (!message) {
            hooks.onNote('queueDeleted', { queue });
            return;
          }
          receive(message);
          if (!temporary) channel?.ack(message);
        },
        { noAck: temporary },
      );
      hooks.onNote(
        'subscribed',
        'exchange' in source ? { topic: source.routingKey, exchange: source.exchange } : { queue },
      );
    }
    opened = true;
    const { product, version } = (model.connection.serverProperties ?? {}) as Record<string, unknown>;
    hooks.onOpen([product, version].filter(Boolean).join(' ') || 'AMQP 0-9-1');
  };

  const receive = ({ content, fields, properties }: ConsumeMessage) => {
    const headers = Object.entries((properties.headers ?? {}) as Record<string, unknown>);
    hooks.onMessage({
      kind: isUtf8(content) ? 'text' : 'binary',
      data: content,
      topic: fields.routingKey,
      meta: {
        exchange: fields.exchange,
        redelivered: fields.redelivered,
        ...(properties.contentType && { contentType: String(properties.contentType) }),
        ...(properties.correlationId && { correlationId: String(properties.correlationId) }),
        ...Object.fromEntries(
          headers.map(([name, value]) => [
            `header.${name}`,
            typeof value === 'object' ? JSON.stringify(value) : String(value),
          ]),
        ),
      },
    });
  };

  start().catch((cause) => end('', dialer.failure ?? failure ?? explainAmqp(cause, 'handshake')));

  return {
    async send(message: Outgoing) {
      if (!channel) throw new EngineError('NOT_OPEN', 'The connection is not open.');
      if (message.kind !== 'publish') {
        throw new EngineError('WRONG_KIND', 'AMQP publishes to an exchange or a queue. Choose one.');
      }
      const start = performance.now();
      const open = channel;
      await new Promise<void>((resolve, reject) => {
        open.publish(
          message.exchange,
          message.topic,
          Buffer.from(message.data, encodingOf(message.encoding)),
          {
            // Tells us when no queue wanted it, instead of losing it in silence.
            mandatory: true,
            persistent: message.retain,
            headers: message.properties,
            ...(message.contentType && { contentType: message.contentType }),
          },
          (cause: unknown) => (cause ? reject(explainAmqp(cause)) : resolve()),
        );
      });
      hooks.onConfirmed(performance.now() - start);
    },
    close: () => {
      if (model)
        model.close().then(
          () => end(''),
          () => end(''),
        );
      else end('');
    },
    destroy: () => end(''),
  };
}

export interface Broker {
  model: ChannelModel;
  /** Call it when a whole message arrived. */
  finished: () => void;
}

/** A connection of our own to the broker of a person, with the same checks as the ones of a session. */
export async function connectBroker(
  address: string,
  policy: NetworkPolicy,
  { timeoutMs, maxPayloadBytes }: { timeoutMs: number; maxPayloadBytes: number },
): Promise<Broker> {
  const url = new URL(address);
  const secure = url.protocol === 'amqps:';
  const trusted = policy.isTrusted?.(url) ?? false;
  const dialer = new Dialer({ secure, verifyTls: true, policy, trusted, onStep: () => {} });
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    dialer.destroy();
  }, timeoutMs);
  try {
    const stream = await dialer.dial({ host: url.hostname, port: url.port || (secure ? 5671 : 5672) });
    const finished = limitUnfinished(stream, maxPayloadBytes);
    const model = await connect(
      {
        protocol: secure ? 'amqps' : 'amqp',
        hostname: url.hostname,
        username: decodeURIComponent(url.username) || 'guest',
        password: decodeURIComponent(url.password) || 'guest',
        vhost: decodeURIComponent(url.pathname.slice(1)) || '/',
        heartbeat: 15,
      },
      { stream, clientProperties: { product: 'Socket Tester' } } as SocketOptions,
    );
    model.on('close', () => dialer.destroy());
    return { model, finished };
  } catch (cause) {
    dialer.destroy();
    if (isLate) throw new EngineError('ETIMEDOUT', 'The server did not answer in time.');
    throw dialer.failure ?? explainAmqp(cause, 'handshake');
  } finally {
    clearTimeout(timer);
  }
}

export function explainAmqp(cause: unknown, step?: 'handshake'): EngineError {
  if (cause instanceof EngineError) return cause;
  const { code, message = '' } = cause as { code?: unknown; message?: string };
  const extra = step ? { step } : {};
  if (/ACCESS_REFUSED|ACCESS-REFUSED|403/.test(message)) {
    return new EngineError('AMQP_403', 'The user or the password is not right, or it has no permission.', {
      ...extra,
      unauthorized: true,
    });
  }
  // The broker explains itself well: "NOT_FOUND - no exchange 'orders' in vhost '/'".
  const said = /[A-Z_]{5,} - [^"]+/.exec(message)?.[0];
  if (typeof code === 'number' || said)
    return new EngineError(`AMQP_${code ?? 'ERROR'}`, said ?? message, extra);
  return fromNetworkError(cause, step);
}
