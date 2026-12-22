import type { MessageRecord } from '@socket-tester/schema';

const MAX_KEPT = 50_000;
/** Removing old messages in blocks keeps adding new ones cheap. */
const TRIM = 5_000;
export const BUCKET_MS = 2_500;
export const BUCKETS = 96;

export interface Bucket {
  sent: number;
  received: number;
}

/** What one line looks like in the table. Worked out once, the first time it is on the screen. */
export interface Summary {
  type: string;
  rest: string;
}

const summaries = new WeakMap<MessageRecord, Summary>();
const bodies = new WeakMap<MessageRecord, unknown>();
const MAX_READ = 64 * 1024;

/** The message as an object, or undefined when it is not JSON. */
export function bodyOf(message: MessageRecord): unknown {
  if (message.kind === 'binary' || message.data.length > MAX_READ) return undefined;
  if (bodies.has(message)) return bodies.get(message);
  let body: unknown;
  try {
    body = JSON.parse(message.data);
  } catch {
    body = undefined;
  }
  bodies.set(message, body);
  return body;
}

export function summaryOf(message: MessageRecord): Summary {
  const known = summaries.get(message);
  if (known) return known;
  const summary = summarize(message);
  summaries.set(message, summary);
  return summary;
}

function summarize(message: MessageRecord): Summary {
  const name = message.topic ?? message.event ?? '';
  if (message.kind === 'binary') return { type: name, rest: `${message.size} bytes` };
  const body = bodyOf(message);
  const value = message.kind === 'event' && Array.isArray(body) && body.length === 1 ? body[0] : body;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { type: name, rest: message.data.slice(0, 300).replace(/\s+/g, ' ') };
  }
  const { type, ...others } = value as Record<string, unknown>;
  const parts = Object.entries(typeof type === 'string' && !name ? others : (value as object)).slice(0, 12);
  return {
    type: name || (typeof type === 'string' ? type : ''),
    rest: parts
      .map(([key, item]) => `${key}=${typeof item === 'object' ? JSON.stringify(item) : item}`)
      .join('  ')
      .slice(0, 300),
  };
}

/**
 * The messages of one session in this browser. The arrays only grow at the end, so a filter looks at the new ones
 * and never goes back to the old ones.
 */
export class MessageList {
  items: MessageRecord[] = [];
  /** Last number received, to continue from there. */
  cursor = 0;
  /** Messages that left the memory of the server before this browser could read them. */
  missed = 0;
  /** Changes when old messages are removed, because positions move. */
  epoch = 0;
  version = 0;
  readonly topics = new Map<string, { last: MessageRecord; count: number; values: number[] }>();
  readonly #buckets = new Map<number, Bucket>();
  readonly #listeners = new Set<() => void>();
  #frame = 0;

  add(messages: MessageRecord[], missed: number): void {
    this.missed += missed;
    for (const message of messages) {
      this.items.push(message);
      this.#count(message);
    }
    this.cursor = messages.at(-1)?.seq ?? this.cursor;
    if (this.items.length > MAX_KEPT + TRIM) {
      this.items = this.items.slice(-MAX_KEPT);
      this.epoch++;
    }
    this.#notify();
  }

  clear(): void {
    this.items = [];
    this.missed = 0;
    this.topics.clear();
    this.#buckets.clear();
    this.epoch++;
    this.#notify();
  }

  bucket(start: number): Bucket | undefined {
    return this.#buckets.get(start);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  #count(message: MessageRecord): void {
    if (message.direction === 'system') return;
    const start = Math.floor(message.at / BUCKET_MS) * BUCKET_MS;
    const bucket = this.#buckets.get(start) ?? { sent: 0, received: 0 };
    bucket[message.direction === 'out' ? 'sent' : 'received'] += message.size;
    this.#buckets.set(start, bucket);
    if (this.#buckets.size > BUCKETS * 4) {
      const [oldest] = this.#buckets.keys();
      if (oldest !== undefined) this.#buckets.delete(oldest);
    }
    if (message.topic === undefined || message.direction !== 'in') return;
    const topic = this.topics.get(message.topic) ?? { last: message, count: 0, values: [] };
    topic.last = message;
    topic.count++;
    const number = message.kind === 'text' && message.data !== '' ? Number(message.data) : Number.NaN;
    if (Number.isFinite(number)) {
      topic.values.push(number);
      if (topic.values.length > 40) topic.values.shift();
    }
    this.topics.set(message.topic, topic);
  }

  /** At most once per frame, however many messages arrive. A hidden tab has no frames and does no work. */
  #notify(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.version++;
      for (const listener of this.#listeners) listener();
    });
  }
}

export type Direction = 'all' | 'out' | 'in';
export interface Filter {
  text: string;
  direction: Direction;
  range: [number, number] | null;
}

/** `type:order.updated`, `topic:greenhouse/north` or any text. Several words have to match all. */
export function matcher({ text, direction, range }: Filter): (message: MessageRecord) => boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return (message) => {
    if (direction !== 'all' && message.direction !== direction) return false;
    if (range && (message.at < range[0] || message.at > range[1])) return false;
    return words.every((word) => {
      if (word.startsWith('type:')) return summaryOf(message).type.toLowerCase().startsWith(word.slice(5));
      if (word.startsWith('topic:')) return (message.topic ?? '').toLowerCase().startsWith(word.slice(6));
      return (
        message.data.toLowerCase().includes(word) ||
        (message.event ?? '').toLowerCase().includes(word) ||
        (message.topic ?? '').toLowerCase().includes(word)
      );
    });
  };
}
