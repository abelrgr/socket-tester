import { isUtf8 } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Duplex } from 'node:stream';
import type { MqttConfig, Outgoing } from '@socket-tester/schema';
import { type IPublishPacket, MqttClient } from 'mqtt';
import { createWebSocketStream, WebSocket } from 'ws';
import { type Adapter, type AdapterContext, limitUnfinished } from './adapter.ts';
import { EngineError, fromHttpStatus, fromNetworkError } from './failure.ts';

/** The broker answered with one of these because it only knows an older version. */
const WRONG_VERSION = [1, 132];
const UNAUTHORIZED = [4, 5, 134, 135];
const REFUSED: Record<number, string> = {
  2: 'The broker does not accept this client id.',
  3: 'The broker is not available right now.',
  4: 'The user or the password is not right.',
  5: 'This user is not allowed to connect.',
  133: 'The broker does not accept this client id.',
  134: 'The user or the password is not right.',
  135: 'This user is not allowed to connect.',
  136: 'The broker is not available right now.',
  137: 'The broker is busy.',
  138: 'The broker has banned this client.',
};

export function openMqtt(config: MqttConfig, context: AdapterContext): Adapter {
  const { dialer, hooks, maxPayloadBytes } = context;
  const clientId = config.clientId || `socket-tester-${randomBytes(4).toString('hex')}`;
  let client: MqttClient | undefined;
  let stream: Duplex | undefined;
  let opened = false;
  let ended = false;

  const end = (reason: string, error?: EngineError, code?: number) => {
    if (ended) return;
    ended = true;
    client?.end(true);
    stream?.destroy();
    hooks.onEnd({ reason, ...(error && { error }), ...(code !== undefined && { code }) });
  };

  const start = async (version: 4 | 5) => {
    const current = await openStream(config, context);
    if (ended) return void current.destroy();
    stream = current;
    const finished = limitUnfinished(current, maxPayloadBytes);
    const mqtt = new MqttClient(() => current as never, {
      protocolVersion: version,
      clientId,
      clean: config.cleanStart,
      keepalive: Math.round(config.pingIntervalMs / 1_000),
      connectTimeout: config.timeoutMs,
      // Reconnecting is ours, so every protocol does it the same way.
      reconnectPeriod: 0,
      resubscribe: false,
      ...(config.username && { username: config.username }),
      ...(config.password && { password: config.password }),
      ...(version === 5 && !config.cleanStart && { properties: { sessionExpiryInterval: 3_600 } }),
    });
    client = mqtt;
    let failure: EngineError | undefined;
    let closing: number | undefined;
    let older = false;

    mqtt.on('connect', (packet) => {
      opened = true;
      const session = packet.sessionPresent ? ', the broker remembered this client' : '';
      hooks.onOpen(`MQTT ${version === 5 ? '5' : '3.1.1'}${session}`);
      for (const { topic, qos } of config.subscriptions) {
        subscribe(topic, qos).catch(() => {});
      }
    });
    mqtt.on('message', (topic, payload, packet) => {
      finished();
      const text = isUtf8(payload);
      hooks.onMessage({ kind: text ? 'text' : 'binary', data: payload, topic, meta: describe(packet) });
    });
    mqtt.on('disconnect', (packet) => {
      closing = packet.reasonCode ?? 0;
    });
    mqtt.on('error', (cause) => {
      const code = (cause as { code?: unknown }).code;
      if (typeof code !== 'number') {
        failure ??=
          cause instanceof EngineError ? cause : fromNetworkError(cause, opened ? undefined : 'handshake');
        return;
      }
      if (version === 5 && config.version === 'auto' && WRONG_VERSION.includes(code)) older = true;
      failure ??= new EngineError(`MQTT_${code}`, REFUSED[code] ?? cause.message, {
        step: 'handshake',
        unauthorized: UNAUTHORIZED.includes(code),
      });
    });
    // A WebSocket that ends leaves the stream half open, and MQTT would keep waiting.
    current.on('end', () => current.destroy());
    current.on('error', (cause) => {
      failure ??= fromNetworkError(cause);
    });
    mqtt.on('close', () => {
      if (ended || client !== mqtt) return;
      // An old broker answers with an error or just hangs up when it sees version 5.
      if (!opened && version === 5 && config.version === 'auto' && (older || !failure)) {
        mqtt.end(true);
        start(4).catch(failed);
        return;
      }
      end('', failure, closing);
    });
  };
  const failed = (cause: unknown) => end('', dialer.failure ?? fromNetworkError(cause, 'handshake'));

  const subscribe = async (topic: string, qos: 0 | 1 | 2) => {
    try {
      const [granted] = (await client?.subscribeAsync(topic, { qos })) ?? [];
      hooks.onNote('subscribed', { topic, qos: granted?.qos ?? qos });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      hooks.onNote('notSubscribed', { topic, reason });
      throw new EngineError('NOT_SUBSCRIBED', `The broker did not accept ${topic}: ${reason}`);
    }
  };

  start(config.version === '3.1.1' ? 4 : 5).catch(failed);

  return {
    async send(message: Outgoing) {
      if (!client) throw new EngineError('NOT_OPEN', 'The connection is not open.');
      if (message.kind === 'subscribe') return subscribe(message.topic, message.qos);
      if (message.kind === 'unsubscribe') {
        await client.unsubscribeAsync(message.topic);
        hooks.onNote('unsubscribed', { topic: message.topic });
        return;
      }
      if (message.kind !== 'publish') {
        throw new EngineError('WRONG_KIND', 'MQTT publishes to a topic. Choose one.');
      }
      if (message.topic === '' || /[+#]/.test(message.topic)) {
        throw new EngineError('BAD_TOPIC', 'Publish to one exact topic, without + or #.');
      }
      const isV5 = client.options.protocolVersion === 5;
      const start = performance.now();
      await client.publishAsync(message.topic, Buffer.from(message.data, encodingOf(message.encoding)), {
        qos: message.qos,
        retain: message.retain,
        ...(isV5 && {
          properties: {
            ...(message.contentType && { contentType: message.contentType }),
            ...(Object.keys(message.properties).length > 0 && { userProperties: message.properties }),
          },
        }),
      });
      if (message.qos > 0) hooks.onConfirmed(performance.now() - start);
    },
    close: () => {
      if (client && opened) client.end(false, {}, () => end(''));
      else end('');
    },
    destroy: () => end(''),
  };
}

export const encodingOf = (encoding: 'text' | 'base64') => (encoding === 'text' ? 'utf8' : 'base64');

async function openStream(config: MqttConfig, { dialer, maxPayloadBytes }: AdapterContext): Promise<Duplex> {
  const url = new URL(config.url);
  if (url.protocol === 'mqtt:' || url.protocol === 'mqtts:') {
    return dialer.dial({ host: url.hostname, port: url.port || (url.protocol === 'mqtts:' ? 8883 : 1883) });
  }
  const socket = new WebSocket(url, 'mqtt', {
    agent: dialer,
    headers: config.headers,
    maxPayload: maxPayloadBytes,
    followRedirects: false,
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
    socket.once('unexpected-response', (request, response) => {
      reject(fromHttpStatus(response.statusCode ?? 0));
      request.destroy();
    });
  });
  return createWebSocketStream(socket);
}

function describe(packet: IPublishPacket): Record<string, string | number | boolean> {
  const { contentType, responseTopic, messageExpiryInterval, userProperties } = packet.properties ?? {};
  return {
    qos: packet.qos,
    retain: packet.retain,
    ...(contentType && { contentType }),
    ...(responseTopic && { responseTopic }),
    ...(messageExpiryInterval !== undefined && { expiresInS: messageExpiryInterval }),
    ...Object.fromEntries(
      Object.entries(userProperties ?? {}).map(([name, value]) => [`user.${name}`, String(value)]),
    ),
  };
}
