import { z } from 'zod';

/** Most a caller may ask to keep or send in one message. */
export const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;

const headerName = z.string().regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/, 'Not a valid header name');
const headerValue = z.string().regex(/^[\t\x20-\x7e\x80-\xff]*$/, 'Not a valid header value');
const headers = z.record(headerName, headerValue).default({});
const base64 = z.base64();

const qosSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);

export const outgoingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), data: z.string() }),
  z.object({ kind: z.literal('binary'), data: base64 }),
  z.object({
    kind: z.literal('event'),
    event: z.string().min(1),
    args: z.array(z.json()).default([]),
    /** Ask the server to acknowledge, which also gives an exact round trip. */
    ack: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('publish'),
    /** MQTT topic, or AMQP routing key. */
    topic: z.string().max(65_535),
    data: z.string(),
    encoding: z.enum(['text', 'base64']).default('text'),
    qos: qosSchema.default(0),
    retain: z.boolean().default(false),
    /** AMQP only. Empty is the default exchange, which delivers to the queue named like the topic. */
    exchange: z.string().max(255).default(''),
    contentType: z.string().max(255).default(''),
    /** MQTT 5 user properties, or AMQP headers. */
    properties: z.record(z.string(), z.string()).default({}),
  }),
  z.object({ kind: z.literal('subscribe'), topic: z.string().min(1).max(65_535), qos: qosSchema.default(0) }),
  z.object({ kind: z.literal('unsubscribe'), topic: z.string().min(1).max(65_535) }),
]);

const common = {
  name: z.string().max(200).default(''),
  headers,
  /** Turn off only for servers with a self-signed certificate. */
  verifyTls: z.boolean().default(true),
  timeoutMs: z.number().int().min(100).max(120_000).default(10_000),
  reconnect: z
    .object({
      enabled: z.boolean().default(true),
      baseDelayMs: z.number().int().min(10).max(60_000).default(1_000),
      maxDelayMs: z.number().int().min(10).max(600_000).default(30_000),
      /** 0 means keep trying. */
      maxAttempts: z.number().int().min(0).default(0),
    })
    .prefault({}),
  /** Sent after every successful connection, so subscriptions survive a reconnect. */
  onOpen: z.array(outgoingSchema).max(100).default([]),
  /** 0 turns pings off. Socket.IO ignores it, because its server does the pinging. */
  pingIntervalMs: z.number().int().min(0).max(600_000).default(15_000),
  /** Field that links a reply to its request. Empty turns matching off. */
  matchBy: z.string().max(100).default('id'),
};

const SCHEMES = {
  websocket: ['ws:', 'wss:'],
  socketio: ['http:', 'https:', 'ws:', 'wss:'],
  sse: ['http:', 'https:'],
  mqtt: ['mqtt:', 'mqtts:', 'ws:', 'wss:'],
  amqp: ['amqp:', 'amqps:'],
} as const;

/** Checked when it is written, and again when its variables have their values. */
export function isAddressFor(protocol: keyof typeof SCHEMES, address: string): boolean {
  const url = URL.parse(address);
  const schemes: readonly string[] = SCHEMES[protocol];
  return url !== null && schemes.includes(url.protocol) && url.hostname !== '' && url.port !== '0';
}

const addressFor = (protocol: keyof typeof SCHEMES) =>
  z.string().refine(
    // One that begins with a variable, such as $SERVER/orders, cannot be checked yet.
    (value) => /^\$[A-Z]/.test(value) || isAddressFor(protocol, value),
    `Use an address that starts with ${SCHEMES[protocol].map((one) => `${one}//`).join(' or ')}`,
  );

export const websocketConfigSchema = z.object({
  protocol: z.literal('websocket'),
  url: addressFor('websocket'),
  subprotocols: z.array(headerName).max(20).default([]),
  ...common,
});

export const socketioConfigSchema = z.object({
  protocol: z.literal('socketio'),
  url: addressFor('socketio'),
  namespace: z.string().startsWith('/').default('/'),
  path: z.string().startsWith('/').default('/socket.io/'),
  auth: z.record(z.string(), z.json()).default({}),
  transports: z
    .array(z.enum(['polling', 'websocket']))
    .min(1)
    .default(['polling', 'websocket']),
  ...common,
});

export const sseConfigSchema = z.object({
  protocol: z.literal('sse'),
  url: addressFor('sse'),
  /** Asks the server to continue after this event. A reconnect fills it in by itself. */
  lastEventId: z.string().max(1_000).default(''),
  /** Only these event names. Empty means all. */
  events: z.array(z.string()).max(100).default([]),
  ...common,
});

export const mqttConfigSchema = z.object({
  protocol: z.literal('mqtt'),
  url: addressFor('mqtt'),
  /** "auto" starts with 5 and falls back to 3.1.1 when the broker does not know it. */
  version: z.enum(['auto', '5', '3.1.1']).default('auto'),
  /** Empty makes a random one. */
  clientId: z.string().max(256).default(''),
  username: z.string().default(''),
  password: z.string().default(''),
  /** Off asks the broker to remember this client between connections. */
  cleanStart: z.boolean().default(true),
  subscriptions: z
    .array(z.object({ topic: z.string().min(1).max(65_535), qos: qosSchema.default(0) }))
    .max(100)
    .default([]),
  ...common,
});

export const amqpConfigSchema = z.object({
  protocol: z.literal('amqp'),
  url: addressFor('amqp'),
  username: z.string().default(''),
  password: z.string().default(''),
  consume: z
    .array(
      z.union([
        /** A copy of what goes through an exchange, in a temporary queue. Nobody else loses a message. */
        z.object({ exchange: z.string().min(1).max(255), routingKey: z.string().max(255).default('#') }),
        /** Takes messages out of a real queue, so other consumers do not get them. */
        z.object({ queue: z.string().min(1).max(255) }),
      ]),
    )
    .max(20)
    .default([]),
  ...common,
});

export const connectionConfigSchema = z.discriminatedUnion('protocol', [
  websocketConfigSchema,
  socketioConfigSchema,
  sseConfigSchema,
  mqttConfigSchema,
  amqpConfigSchema,
]);

export type Outgoing = z.infer<typeof outgoingSchema>;
export type WebSocketConfig = z.infer<typeof websocketConfigSchema>;
export type SocketIoConfig = z.infer<typeof socketioConfigSchema>;
export type SseConfig = z.infer<typeof sseConfigSchema>;
export type MqttConfig = z.infer<typeof mqttConfigSchema>;
export type AmqpConfig = z.infer<typeof amqpConfigSchema>;
export type Protocol = ConnectionConfig['protocol'];
export type ConnectionConfig = z.infer<typeof connectionConfigSchema>;
export type ConnectionConfigInput = z.input<typeof connectionConfigSchema>;

export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed' | 'failed';

export type StepName = 'resolve' | 'tcp' | 'tls' | 'handshake' | 'firstMessage';

export interface Step {
  name: StepName;
  status: 'waiting' | 'passed' | 'failed' | 'skipped';
  ms?: number;
  detail?: string;
}

/** One line of a session. `seq` never repeats and never goes back. */
export interface MessageRecord {
  seq: number;
  /** Milliseconds since 1970, with fractions. */
  at: number;
  direction: 'in' | 'out' | 'system';
  kind: 'text' | 'binary' | 'event' | 'system';
  /** Text as it came, base64 for binary, a JSON array for events, a JSON object for system lines. */
  data: string;
  event?: string;
  /** MQTT topic, or AMQP routing key. */
  topic?: string;
  /** What came with the message, such as qos, retain, contentType or the id of an SSE event. */
  meta?: Record<string, string | number | boolean>;
  /** Bytes on arrival, even when `data` was cut. */
  size: number;
  truncated?: boolean;
  /** This is the acknowledgement of the event with the same name. */
  ack?: boolean;
  /** Only present when the reply was matched to its request, never guessed. */
  rttMs?: number;
}

export interface Stats {
  sent: number;
  received: number;
  sentBytes: number;
  receivedBytes: number;
  reconnects: number;
  rttP50Ms: number | null;
  rttP99Ms: number | null;
  /** Last protocol ping, which measures the network and not the server's work. */
  pingMs: number | null;
}

export interface Failure {
  code: string;
  message: string;
  step?: StepName;
  httpStatus?: number;
}

/** A message of your app that waits for you to decide. */
export interface HeldMessage {
  id: string;
  at: number;
  direction: 'in' | 'out';
  kind: 'text' | 'binary';
  data: string;
}

export interface ConnectionSnapshot {
  id: string;
  config: ConnectionConfig;
  /** Where its variables come from. */
  environment: string | null;
  /** The file this session is being recorded to. */
  recording: string | null;
  /** Set when it is a connection of your own app that passes through here. */
  proxy: { key: string; held: HeldMessage[] } | null;
  state: ConnectionState;
  steps: Step[];
  failure: Failure | null;
  /** When the next reconnect runs, in milliseconds since 1970. */
  retryAt: number | null;
  stats: Stats;
  createdAt: number;
  /** Oldest message still kept. Bigger than `lastSeq` when there is none. */
  firstSeq: number;
  lastSeq: number;
}
