import type { Readable } from 'node:stream';
import type { MessageRecord, Outgoing } from '@socket-tester/schema';
import type { Dialer } from './dialer.ts';
import { EngineError } from './failure.ts';

export interface Incoming {
  kind: 'text' | 'binary' | 'event';
  /** Raw bytes for text and binary, a JSON array for events. */
  data: Buffer | string;
  event?: string;
  topic?: string;
  meta?: MessageRecord['meta'];
  ack?: boolean;
  rttMs?: number;
}

export interface AdapterHooks {
  onOpen(detail: string): void;
  onMessage(message: Incoming): void;
  onPing(ms: number): void;
  /** The server confirmed something we sent. */
  onConfirmed(ms: number): void;
  /** A line about the session, such as an accepted subscription. */
  onNote(event: string, details: object): void;
  /** Called once, whatever the end was. `error` is missing on a normal close. */
  onEnd(end: { code?: number; reason: string; error?: EngineError }): void;
}

/** What each protocol has to provide. Everything else is shared by all of them. */
export interface Adapter {
  /** Resolves once the message is handed to the system, not when the server gets it. */
  send(message: Outgoing): Promise<void>;
  /** Says goodbye to the server and then ends. */
  close(code: number, reason: string): void;
  /** Ends at once. */
  destroy(): void;
}

export interface AdapterContext {
  dialer: Dialer;
  hooks: AdapterHooks;
  maxPayloadBytes: number;
}

/** Data waiting to leave. Past this the server is not reading and we stop adding more. */
export const MAX_QUEUED_BYTES = 16 * 1024 * 1024;

/**
 * Ends the connection when too much arrives without a complete message. The libraries for MQTT, AMQP and SSE keep
 * what they receive in memory until a message is whole, and a hostile server could just never finish it.
 */
export function limitUnfinished(stream: Readable, maxBytes: number): () => void {
  let pending = 0;
  stream.on('data', (chunk: Buffer) => {
    pending += chunk.length;
    if (pending > maxBytes + chunk.length) {
      stream.destroy(new EngineError('TOO_BIG', 'The server sent a message that is too big.'));
    }
  });
  return () => {
    pending = 0;
  };
}
