import type { EventEmitter } from 'node:events';
import type { ConnectionConfig, ConnectionSnapshot, ConnectionState } from '@socket-tester/schema';
import type { MessageLog } from './message-log.ts';

export interface SessionEvents {
  /** State, steps or failure changed. */
  change: [];
  /** There is at least one new line in the log. */
  message: [];
}

/** What the screen can follow: a connection we open, or one of your app that passes through here. */
export interface Session extends EventEmitter<SessionEvents> {
  readonly id: string;
  readonly config: ConnectionConfig;
  readonly log: MessageLog;
  readonly state: ConnectionState;
  snapshot(): ConnectionSnapshot;
  setRecording(file: string | null): void;
  close(code?: number, reason?: string): void;
  dispose(): void;
}
