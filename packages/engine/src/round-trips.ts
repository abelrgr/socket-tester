import { performance } from 'node:perf_hooks';

const MAX_WAITING = 1_000;
const MAX_SAMPLES = 1_000;
/** Longer messages are not read just to find an id. */
const MAX_PARSED_CHARS = 64 * 1024;

/** Measures round trips by matching the id of a reply to the id of its request. */
export class RoundTrips {
  readonly #field: string;
  readonly #waiting = new Map<string, number>();
  readonly #samples: number[] = [];
  #next = 0;

  constructor(field: string) {
    this.#field = field;
  }

  sent(text: string): void {
    const id = this.#idOf(text);
    if (id === undefined) return;
    this.#waiting.delete(id);
    this.#waiting.set(id, performance.now());
    if (this.#waiting.size > MAX_WAITING) {
      const oldest = this.#waiting.keys().next();
      if (!oldest.done) this.#waiting.delete(oldest.value);
    }
  }

  received(text: string): number | undefined {
    if (this.#waiting.size === 0) return undefined;
    const id = this.#idOf(text);
    const start = id === undefined ? undefined : this.#waiting.get(id);
    if (id === undefined || start === undefined) return undefined;
    this.#waiting.delete(id);
    const ms = performance.now() - start;
    this.add(ms);
    return ms;
  }

  add(ms: number): void {
    this.#samples[this.#next] = ms;
    this.#next = (this.#next + 1) % MAX_SAMPLES;
  }

  /** Requests of a dead connection will never be answered. */
  forget(): void {
    this.#waiting.clear();
  }

  percentiles(): { p50: number | null; p99: number | null } {
    const sorted = this.#samples.toSorted((a, b) => a - b);
    const at = (share: number) => sorted[Math.ceil(share * sorted.length) - 1] ?? null;
    return { p50: at(0.5), p99: at(0.99) };
  }

  #idOf(text: string): string | undefined {
    if (!this.#field || text.length > MAX_PARSED_CHARS || !text.trimStart().startsWith('{')) return undefined;
    try {
      const id: unknown = (JSON.parse(text) as Record<string, unknown>)[this.#field];
      return typeof id === 'string' || typeof id === 'number' ? `${typeof id}:${id}` : undefined;
    } catch {
      return undefined;
    }
  }
}
