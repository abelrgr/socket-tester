import {
  type ConnectionConfig,
  connectionConfigSchema,
  type Exchange,
  exchangeSchema,
  type MessageRecord,
} from '@socket-tester/schema';
import { z } from 'zod';

/**
 * First line of the file. The others are the messages, one per line, so it can grow while it is written. Between them
 * there can be lines with the chat with the AI.
 */
const headerSchema = z.object({
  socketTester: z.literal(1),
  name: z.string().max(200),
  startedAt: z.number(),
  config: connectionConfigSchema,
});
export type RecordingHeader = z.output<typeof headerSchema>;

const messageSchema = z.object({
  seq: z.number().int(),
  at: z.number(),
  direction: z.enum(['in', 'out', 'system']),
  kind: z.enum(['text', 'binary', 'event', 'system']),
  data: z.string(),
  event: z.string().optional(),
  topic: z.string().optional(),
  meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  size: z.number(),
  truncated: z.boolean().optional(),
  ack: z.boolean().optional(),
  rttMs: z.number().optional(),
});

export const headerLine = (
  header: Omit<RecordingHeader, 'socketTester' | 'config'> & { config: ConnectionConfig },
) => `${JSON.stringify({ socketTester: 1, ...header })}\n`;

export function readHeader(line: string): RecordingHeader | null {
  const result = headerSchema.safeParse(parse(line));
  return result.success ? result.data : null;
}

/** Null for a line that was cut, which happens at the end when the computer turned off while recording. */
export function readMessage(line: string): MessageRecord | null {
  const result = messageSchema.safeParse(parse(line));
  return result.success ? (result.data as MessageRecord) : null;
}

const CHAT = '{"chat":';
export const chatLine = (exchange: Exchange) => `${CHAT}${JSON.stringify(exchange)}}\n`;

export function readChat(line: string): Exchange | null {
  // Most lines are messages, and reading them twice would make a long recording slower.
  if (!line.startsWith(CHAT)) return null;
  const result = z.object({ chat: exchangeSchema }).safeParse(parse(line));
  return result.success ? result.data.chat : null;
}

function parse(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
