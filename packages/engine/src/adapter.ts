import type { Outgoing } from '@socket-tester/schema';
import type { Dialer } from './dialer.ts';
import type { EngineError } from './failure.ts';

export interface Incoming {
  kind: 'text' | 'binary' | 'event';
  /** Raw bytes for text and binary, a JSON array for events. */
  data: Buffer | string;
  event?: string;
  ack?: boolean;
  rttMs?: number;
}

export interface AdapterHooks {
  onOpen(detail: string): void;
  onMessage(message: Incoming): void;
  onPing(ms: number): void;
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
