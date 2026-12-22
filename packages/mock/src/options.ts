export type Fault = 'none' | 'drop' | 'slow' | 'bad';

export interface TestOptions {
  /** Messages per second. One, unless the address asks for more, so a person can read them. */
  rate: number;
  fault: Fault;
  dropAfterMs: number;
}

const FAULTS: readonly string[] = ['none', 'drop', 'slow', 'bad'];
export const SLOW_MS = 2_000;
/** With broken data on, one of every this many messages is wrong. */
const BAD_EVERY = 20;

export function readOptions(query: URLSearchParams): TestOptions {
  const fault = query.get('fault') ?? 'none';
  return {
    rate: clamp(query.get('rate'), 1, 1_000, 1),
    fault: FAULTS.includes(fault) ? (fault as Fault) : 'none',
    dropAfterMs: clamp(query.get('dropAfterMs'), 100, 600_000, 30_000),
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

export function isBadTurn(options: TestOptions, count: number): boolean {
  return options.fault === 'bad' && count % BAD_EVERY === 0;
}
