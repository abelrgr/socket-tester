import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Connection } from '@socket-tester/engine';
import type {
  ComparedMessage,
  CompareOptions,
  ConnectionConfig,
  MessageRecord,
  Outgoing,
} from '@socket-tester/schema';
import { compareMessages } from './compare.ts';

/** Longer silences of the recording are cut to this, because nobody wants to wait for them again. */
const MAX_GAP_MS = 3_000;
const MAX_TOTAL_MS = 60_000;
/** How long to wait for what is missing after the last message was sent. */
const PATIENCE_MS = 5_000;

export interface ReplayResult {
  rows: ComparedMessage[];
  /** The recording was longer than what is replayed at once, so its end was not compared. */
  partial: boolean;
}

/** Sends again what was sent, at the same rhythm, and compares the answers. */
export async function replay(
  recorded: MessageRecord[],
  connection: Connection,
  options: CompareOptions,
  signal?: AbortSignal,
): Promise<ReplayResult> {
  const deadline = performance.now() + connection.config.timeoutMs + 1_000;
  while (connection.state !== 'open') {
    if (connection.state === 'failed' || performance.now() > deadline) {
      throw new Error(connection.snapshot().failure?.message ?? 'It did not connect in time.');
    }
    await sleep(20, undefined, { signal });
  }

  const { plan, compared, partial } = makePlan(recorded, connection.config);
  const start = performance.now();
  for (const { at, message } of plan) {
    const wait = at - (performance.now() - start);
    if (wait > 0) await sleep(wait, undefined, { signal });
    await connection.send(message);
  }
  const expected = compared.filter((message) => message.direction === 'in').length;
  const end = (compared.at(-1)?.at ?? 0) + PATIENCE_MS;
  while (performance.now() - start < end) {
    if (connection.snapshot().stats.received >= expected && missingIn(compared, connection, options) === 0)
      break;
    await sleep(100, undefined, { signal });
  }
  const answers = connection.log.after(0, Number.MAX_SAFE_INTEGER);
  const rows = compareMessages(compared, answers, options);
  // A feed keeps talking after the recording ended. That is not a difference.
  const lastPaired = Math.max(0, ...rows.map((row) => (row.before && row.after ? row.after.seq : 0)));
  return { rows: rows.filter((row) => row.kind !== 'extra' || row.seq < lastPaired), partial };
}

const missingIn = (compared: MessageRecord[], connection: Connection, options: CompareOptions) =>
  compareMessages(compared, connection.log.after(0, Number.MAX_SAFE_INTEGER), options).filter(
    (row) => row.kind === 'missing',
  ).length;

/** When to send each message, counting from the moment the connection opens. */
export function makePlan(recorded: MessageRecord[], config: ConnectionConfig) {
  const plan: { at: number; message: Outgoing }[] = [];
  const compared: MessageRecord[] = [];
  let clock = 0;
  let last = recorded[0]?.at ?? 0;
  /** What the connection sends by itself each time it opens is not sent twice. */
  let automatic = 0;
  let partial = false;
  for (const message of recorded) {
    clock += Math.min(MAX_GAP_MS, Math.max(0, message.at - last));
    last = message.at;
    if (clock > MAX_TOTAL_MS) {
      partial = true;
      break;
    }
    if (message.direction === 'system' && message.event === 'opened') {
      if (plan.length === 0 && compared.length === 0) clock = 0;
      automatic = config.onOpen.length;
    }
    if (message.direction === 'out' && automatic > 0) automatic--;
    else if (message.direction === 'out') plan.push({ at: clock, message: toOutgoing(message) });
    if (message.direction !== 'system') compared.push({ ...message, at: clock });
  }
  return { plan, compared, partial };
}

function toOutgoing(message: MessageRecord): Outgoing {
  if (message.topic !== undefined) {
    const { qos, retain, exchange, contentType } = message.meta ?? {};
    return {
      kind: 'publish',
      topic: message.topic,
      data: message.data,
      encoding: message.kind === 'binary' ? 'base64' : 'text',
      qos: qos === 1 || qos === 2 ? qos : 0,
      retain: retain === true,
      exchange: String(exchange ?? ''),
      contentType: String(contentType ?? ''),
      properties: {},
    };
  }
  if (message.kind === 'event') {
    return {
      kind: 'event',
      event: message.event ?? '',
      args: JSON.parse(message.data),
      ack: message.meta?.ack === true,
    };
  }
  return message.kind === 'binary'
    ? { kind: 'binary', data: message.data }
    : { kind: 'text', data: message.data };
}
