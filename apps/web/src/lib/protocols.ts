import type { ConnectionConfigInput, Protocol } from '@socket-tester/schema';

export const PROTOCOLS: Record<
  Protocol,
  { name: string; schemes: string[]; example: string; handshake: string }
> = {
  websocket: {
    name: 'WebSocket',
    schemes: ['ws:', 'wss:'],
    example: 'wss://example.com/socket',
    handshake: 'Upgrade to WebSocket',
  },
  socketio: {
    name: 'Socket.IO',
    schemes: ['http:', 'https:', 'ws:', 'wss:'],
    example: 'https://example.com',
    handshake: 'Socket.IO handshake',
  },
  sse: {
    name: 'SSE',
    schemes: ['http:', 'https:'],
    example: 'https://example.com/events',
    handshake: 'Open the event stream',
  },
  mqtt: {
    name: 'MQTT',
    schemes: ['mqtt:', 'mqtts:', 'ws:', 'wss:'],
    example: 'mqtts://example.com:8883',
    handshake: 'MQTT session',
  },
  amqp: {
    name: 'AMQP',
    schemes: ['amqp:', 'amqps:'],
    example: 'amqps://example.com',
    handshake: 'AMQP session',
  },
};

/** Best guess from the address alone. The person can always choose another one. */
export function detect(address: string): Protocol {
  const url = address.trim().toLowerCase();
  if (/^mqtts?:/.test(url)) return 'mqtt';
  if (/^amqps?:/.test(url)) return 'amqp';
  if (/^wss?:/.test(url))
    return /\/mqtt\b/.test(url) ? 'mqtt' : /socket\.io/.test(url) ? 'socketio' : 'websocket';
  if (/^https?:/.test(url))
    return /events?|stream|sse/.test(url.replace(/^https?:\/\/[^/]*/, '')) ? 'sse' : 'socketio';
  return 'websocket';
}

export const fits = (protocol: Protocol, address: string) => {
  const scheme = /^[a-z]+:/i.exec(address.trim())?.[0].toLowerCase();
  return !scheme || PROTOCOLS[protocol].schemes.includes(scheme);
};

/** Adds what people leave out: the scheme. */
export function complete(protocol: Protocol, address: string): string {
  const text = address.trim();
  if (text === '' || /^[a-z]+:\/\//i.test(text)) return text;
  const isLocal = /^(localhost|127\.|\[::1\])/.test(text);
  const [plain, secure] = {
    websocket: ['ws', 'wss'],
    socketio: ['http', 'https'],
    sse: ['http', 'https'],
    mqtt: ['mqtt', 'mqtts'],
    amqp: ['amqp', 'amqps'],
  }[protocol];
  return `${isLocal ? plain : secure}://${text}`;
}

export function nameOf(config: Pick<ConnectionConfigInput, 'name' | 'url'>): string {
  if (config.name) return config.name;
  const url = URL.parse(config.url);
  return url ? url.host + (url.pathname === '/' ? '' : url.pathname) : config.url;
}

/** The address without what comes after `?`, which often has a key in it. */
export const shortAddress = (url: string) => url.replace(/\?.*/, '');

/**
 * The address of a test server for another program. The app connects to it by an inner name, `localhost` and its own
 * port, that from the outside is somewhere else. What people have in the address bar is what works for them.
 */
export const fromOutside = (address: string, origin: string) =>
  address.replace(/^http:\/\/[^/]+/, origin).replace(/^ws:\/\/[^/]+/, origin.replace(/^http/, 'ws'));
