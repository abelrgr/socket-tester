const FAULTS = ['drop', 'slow', 'bad', 'silent', 'repeat'] as const;
export type Fault = (typeof FAULTS)[number];

export interface TestOptions {
  /** Messages per second. One, unless the address asks for more, so a person can read them. */
  rate: number;
  /** In the address, separated by commas: `fault=slow,drop`. */
  faults: ReadonlySet<Fault>;
  dropAfterMs: number;
  silentAfterMs: number;
}

const SLOW_MS = 2_000;
/** With broken data on, one of every this many messages is wrong. */
const BAD_EVERY = 20;
const REPEAT_EVERY = 10;
const SILENCE_MS = 10_000;

export function readOptions(query: URLSearchParams): TestOptions {
  const asked = query.getAll('fault').join().split(',');
  return {
    rate: clamp(query.get('rate'), 1, 1_000, 1),
    faults: new Set(FAULTS.filter((fault) => asked.includes(fault))),
    dropAfterMs: clamp(query.get('dropAfterMs'), 100, 600_000, 30_000),
    // Before the cut, so with both on it goes quiet first and then falls, like a network that dies.
    silentAfterMs: clamp(query.get('silentAfterMs'), 100, 600_000, 20_000),
  };
}

function clamp(value: string | null, min: number, max: number, fallback: number): number {
  const number = value === null || value === '' ? Number.NaN : Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/**
 * Calls `run` about `rate` times per second until the returned function is called.
 * It counts by the clock, so a late timer sends what is missing and the rate stays right.
 */
export function everySecond(rate: number, run: (count: number) => void): () => void {
  const start = performance.now();
  let count = 0;
  const timer = setInterval(
    () => {
      const due = Math.floor(((performance.now() - start) / 1_000) * rate);
      // After a long pause, continue from now instead of sending everything at once.
      if (due - count > rate) count = due - 1;
      while (count < due) run(++count);
    },
    Math.max(10, 1_000 / rate / 2),
  );
  return () => clearInterval(timer);
}

/** The problems of one connection. Any of them can be on at the same time. */
export class Trouble {
  readonly #options: TestOptions;
  readonly #start = performance.now();

  constructor(options: TestOptions) {
    this.#options = options;
  }

  isBad(count: number): boolean {
    return this.#options.faults.has('bad') && count % BAD_EVERY === 0;
  }

  /** How many times a message is sent. */
  times(count: number): number {
    return this.#options.faults.has('repeat') && count % REPEAT_EVERY === 0 ? 2 : 1;
  }

  /** The connection stays open, but nothing comes out, and what had to be sent is lost. */
  get isSilent(): boolean {
    const { faults, silentAfterMs } = this.#options;
    if (!faults.has('silent')) return false;
    return (performance.now() - this.#start) % (silentAfterMs + SILENCE_MS) >= silentAfterMs;
  }

  /** For what answers to the client. */
  answer(run: () => void): void {
    const send = () => {
      if (!this.isSilent) run();
    };
    if (this.#options.faults.has('slow')) setTimeout(send, SLOW_MS);
    else send();
  }

  /** For what the server sends by itself, until the returned function is called. */
  feed(send: (count: number, isBad: boolean) => void): () => void {
    return everySecond(this.#options.rate, (count) => {
      if (this.isSilent) return;
      for (let time = 0; time < this.times(count); time++) send(count, this.isBad(count));
    });
  }

  /** The same, for the servers that start by themselves. There, being slow is starting late. */
  lateFeed(send: (count: number, isBad: boolean) => void): () => void {
    if (!this.#options.faults.has('slow')) return this.feed(send);
    let stop = () => {};
    const timer = setTimeout(() => {
      stop = this.feed(send);
    }, SLOW_MS);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }

  /** Cuts the connection after a while. The returned function forgets about it. */
  dropLater(cut: () => void): () => void {
    if (!this.#options.faults.has('drop')) return () => {};
    const timer = setTimeout(cut, this.#options.dropAfterMs);
    return () => clearTimeout(timer);
  }
}
