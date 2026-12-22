import type { MessageRecord } from '@socket-tester/schema';

/** What one kept message costs besides its text. */
const OVERHEAD_BYTES = 200;

/**
 * The latest messages of a session, limited by count and by memory.
 * Sequence numbers have no gaps, so finding one is a subtraction and not a search.
 */
export class MessageLog {
  readonly #maxCount: number;
  readonly #maxBytes: number;
  #items: MessageRecord[] = [];
  #head = 0;
  #bytes = 0;
  #lastSeq = 0;

  constructor(maxCount: number, maxBytes: number) {
    this.#maxCount = maxCount;
    this.#maxBytes = maxBytes;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

  get firstSeq(): number {
    return this.#lastSeq - this.length + 1;
  }

  get length(): number {
    return this.#items.length - this.#head;
  }

  push(message: Omit<MessageRecord, 'seq'>): MessageRecord {
    const record = { seq: ++this.#lastSeq, ...message };
    this.#items.push(record);
    this.#bytes += cost(record);
    while (this.length > 1 && (this.length > this.#maxCount || this.#bytes > this.#maxBytes)) {
      const oldest = this.#items[this.#head];
      if (oldest) this.#bytes -= cost(oldest);
      // Free the message now. The empty slots go away in blocks, so adding stays cheap.
      this.#items[this.#head++] = undefined as unknown as MessageRecord;
    }
    if (this.#head > 1024 && this.#head * 2 > this.#items.length) {
      this.#items = this.#items.slice(this.#head);
      this.#head = 0;
    }
    return record;
  }

  /** Messages after `seq`, oldest first. */
  after(seq: number, limit: number): MessageRecord[] {
    const start = this.#head + Math.max(0, seq + 1 - this.firstSeq);
    return this.#items.slice(start, start + limit);
  }
}

function cost(record: MessageRecord): number {
  return record.data.length + OVERHEAD_BYTES;
}
