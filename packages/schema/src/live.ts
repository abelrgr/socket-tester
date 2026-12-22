import { z } from 'zod';
import type { ConnectionSnapshot, MessageRecord } from './connection.ts';
import type { MockInfo } from './mock.ts';
import type { Job } from './results.ts';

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
  /** Sent once, after the sessions that already existed. */
  | { type: 'ready' }
  | { type: 'removed'; id: string }
  /** Saved connections, environments or sign-ins changed. Ask for them again. */
  | { type: 'workspace' }
  /** A recording, a scenario or a mock server was added, changed or deleted. */
  | { type: 'library' }
  | { type: 'job'; job: Job }
  | { type: 'mock'; mock: MockInfo }
  /** `missed` counts messages that left memory before this browser could read them. */
  | { type: 'messages'; id: string; messages: MessageRecord[]; missed: number }
  | { type: 'error'; message: string };
