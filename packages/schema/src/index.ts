import { z } from 'zod';

/** Most a caller may ask to keep or send in one message. */
export const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;

const headerName = z.string().regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/, 'Not a valid header name');
const headerValue = z.string().regex(/^[\t\x20-\x7e\x80-\xff]*$/, 'Not a valid header value');
const headers = z.record(headerName, headerValue).default({});
const base64 = z.base64();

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

const urlWith = (...protocols: string[]) =>
  z.string().refine(
    (value) => {
      const url = URL.parse(value);
      return url !== null && protocols.includes(url.protocol) && url.hostname !== '';
    },
    `Use an address that starts with ${protocols.map((p) => `${p}//`).join(' or ')}`,
  );

export const websocketConfigSchema = z.object({
  protocol: z.literal('websocket'),
  url: urlWith('ws:', 'wss:'),
  subprotocols: z.array(headerName).max(20).default([]),
  ...common,
});

export const socketioConfigSchema = z.object({
  protocol: z.literal('socketio'),
  url: urlWith('http:', 'https:', 'ws:', 'wss:'),
  namespace: z.string().startsWith('/').default('/'),
  path: z.string().startsWith('/').default('/socket.io/'),
  auth: z.record(z.string(), z.json()).default({}),
  transports: z
    .array(z.enum(['polling', 'websocket']))
    .min(1)
    .default(['polling', 'websocket']),
  ...common,
});

export const connectionConfigSchema = z.discriminatedUnion('protocol', [
  websocketConfigSchema,
  socketioConfigSchema,
]);

export type Outgoing = z.infer<typeof outgoingSchema>;
export type WebSocketConfig = z.infer<typeof websocketConfigSchema>;
export type SocketIoConfig = z.infer<typeof socketioConfigSchema>;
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

export interface ConnectionSnapshot {
  id: string;
  config: ConnectionConfig;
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

/** Client to server, over /api/live. */
export const liveCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('watch'),
    id: z.string(),
    after: z.number().int().min(0).default(0),
  }),
  z.object({ type: z.literal('unwatch'), id: z.string() }),
]);
export type LiveCommand = z.infer<typeof liveCommandSchema>;

/** Server to client, over /api/live. */
export type LiveEvent =
  | { type: 'connection'; connection: ConnectionSnapshot }
  | { type: 'removed'; id: string }
  /** `missed` counts messages that left memory before this browser could read them. */
  | { type: 'messages'; id: string; messages: MessageRecord[]; missed: number }
  | { type: 'error'; message: string };
