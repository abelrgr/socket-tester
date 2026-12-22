import {
  type ConnectionConfig,
  type ConnectionConfigInput,
  connectionConfigSchema,
  type Protocol,
} from '@socket-tester/schema';
import { complete } from '../lib/protocols.ts';
import type { Settings } from '../lib/settings.ts';

/** Everything as it is written on the screen. Lists have one item per line. */
export interface Form {
  protocol: Protocol;
  url: string;
  headers: string;
  verifyTls: boolean;
  reconnect: boolean;
  subprotocols: string;
  namespace: string;
  path: string;
  auth: string;
  onlyWebSocket: boolean;
  lastEventId: string;
  events: string;
  version: 'auto' | '5' | '3.1.1';
  clientId: string;
  username: string;
  password: string;
  cleanStart: boolean;
  topics: string;
  consume: 'nothing' | 'exchange' | 'queue';
  exchange: string;
  routingKey: string;
  queue: string;
}

export const emptyForm = (settings: Pick<Settings, 'reconnect'>): Form => ({
  protocol: 'websocket',
  url: '',
  headers: '',
  verifyTls: true,
  reconnect: settings.reconnect,
  subprotocols: '',
  namespace: '/',
  path: '/socket.io/',
  auth: '',
  onlyWebSocket: false,
  lastEventId: '',
  events: '',
  version: 'auto',
  clientId: '',
  username: '',
  password: '',
  cleanStart: true,
  topics: '#',
  consume: 'nothing',
  exchange: '',
  routingKey: '#',
  queue: '',
});

const lines = (text: string) =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);

function readHeaders(text: string): Record<string, string> {
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return Object.fromEntries(
    rows.map((row) => {
      const cut = row.indexOf(':');
      if (cut < 1) throw new Error('Write each header like Name: value.');
      return [row.slice(0, cut).trim(), row.slice(cut + 1).trim()];
    }),
  );
}

function readAuth(text: string): Record<string, never> {
  if (text.trim() === '') return {};
  try {
    const value = JSON.parse(text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
  } catch {}
  throw new Error('The credentials have to be a JSON object, like {"token":"$TOKEN"}.');
}

/** Throws with something a person can act on. `base` keeps what this form does not show. */
export function toConfig(
  form: Form,
  settings: Pick<Settings, 'timeoutMs' | 'pingIntervalMs'>,
  base?: ConnectionConfig,
): ConnectionConfig {
  const { protocol } = form;
  if (form.url.trim() === '') throw new Error('Write the address of the server.');
  if (protocol === 'amqp' && form.consume !== 'nothing' && form[form.consume].trim() === '') {
    throw new Error('Write the name of the exchange or the queue.');
  }
  const common = {
    timeoutMs: settings.timeoutMs,
    pingIntervalMs: settings.pingIntervalMs,
    ...(base?.protocol === protocol && base),
    url: complete(protocol, form.url),
    headers: protocol === 'amqp' ? {} : readHeaders(form.headers),
    verifyTls: form.verifyTls,
    reconnect: { ...(base?.reconnect ?? {}), enabled: form.reconnect },
  };
  const config = ((): ConnectionConfigInput => {
    switch (protocol) {
      case 'websocket':
        return { ...common, protocol, subprotocols: lines(form.subprotocols) };
      case 'socketio':
        return {
          ...common,
          protocol,
          namespace: form.namespace.trim() || '/',
          path: form.path.trim() || '/socket.io/',
          auth: readAuth(form.auth),
          transports: form.onlyWebSocket ? ['websocket'] : ['polling', 'websocket'],
        };
      case 'sse':
        return { ...common, protocol, lastEventId: form.lastEventId.trim(), events: lines(form.events) };
      case 'mqtt':
        return {
          ...common,
          protocol,
          version: form.version,
          clientId: form.clientId.trim(),
          username: form.username,
          password: form.password,
          cleanStart: form.cleanStart,
          subscriptions: lines(form.topics).map((topic) => ({ topic, qos: 1 as const })),
        };
      case 'amqp':
        return {
          ...common,
          protocol,
          username: form.username,
          password: form.password,
          consume:
            form.consume === 'exchange'
              ? [{ exchange: form.exchange.trim(), routingKey: form.routingKey.trim() || '#' }]
              : form.consume === 'queue'
                ? [{ queue: form.queue.trim() }]
                : [],
        };
    }
  })();
  const result = connectionConfigSchema.safeParse(config);
  if (result.success) return result.data;
  throw new Error(result.error.issues[0]?.message ?? 'Not valid');
}

export function toForm(config: ConnectionConfig, settings: Pick<Settings, 'reconnect'>): Form {
  const form: Form = {
    ...emptyForm(settings),
    protocol: config.protocol,
    url: config.url,
    headers: Object.entries(config.headers)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n'),
    verifyTls: config.verifyTls,
    reconnect: config.reconnect.enabled,
  };
  switch (config.protocol) {
    case 'websocket':
      return { ...form, subprotocols: config.subprotocols.join(', ') };
    case 'socketio':
      return {
        ...form,
        namespace: config.namespace,
        path: config.path,
        auth: Object.keys(config.auth).length > 0 ? JSON.stringify(config.auth) : '',
        onlyWebSocket: !config.transports.includes('polling'),
      };
    case 'sse':
      return { ...form, lastEventId: config.lastEventId, events: config.events.join(', ') };
    case 'mqtt': {
      const { version, clientId, username, password, cleanStart, subscriptions } = config;
      const topics = subscriptions.map((one) => one.topic).join('\n');
      return { ...form, version, clientId, username, password, cleanStart, topics };
    }
    case 'amqp': {
      const [source] = config.consume;
      const { username, password } = config;
      if (!source) return { ...form, username, password, consume: 'nothing' };
      if ('queue' in source) return { ...form, username, password, consume: 'queue', queue: source.queue };
      return { ...form, username, password, consume: 'exchange', ...source };
    }
  }
}
