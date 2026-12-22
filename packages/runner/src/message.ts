import type { MessageRecord } from '@socket-tester/schema';

const MAX_READ_CHARS = 1024 * 1024;

/** What is inside a message: an object when it is JSON, or the text as it came. */
export function bodyOf(message: MessageRecord): unknown {
  if (message.kind === 'binary' || message.data.length > MAX_READ_CHARS) return message.data;
  try {
    const body: unknown = JSON.parse(message.data);
    // Socket.IO sends a list of arguments, and almost always it is only one.
    return message.kind === 'event' && Array.isArray(body) && body.length === 1 ? body[0] : body;
  } catch {
    return message.data;
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The kind of a message, to compare it only with others like it. */
export function typeOf(message: MessageRecord): string {
  const name = message.topic ?? message.event;
  if (name !== undefined) return message.ack ? `${name} (ack)` : name;
  const body = bodyOf(message);
  if (isObject(body)) {
    for (const key of ['type', 'event', 'action', 'op']) if (typeof body[key] === 'string') return body[key];
  }
  return '';
}

/**
 * What an expectation is compared with: the fields of the message, plus `event` and `topic` when the protocol has them.
 * A message that is not an object is under `data`.
 */
export function subjectOf(message: MessageRecord): Record<string, unknown> {
  const body = bodyOf(message);
  return {
    ...(isObject(body) ? body : { data: body }),
    ...(message.event !== undefined && { event: message.event }),
    ...(message.topic !== undefined && { topic: message.topic }),
  };
}
