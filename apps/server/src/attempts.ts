import { isIPv6 } from 'node:net';

const MAX_WRONG = 5;
const WAIT_MS = 60_000;
const MAX_TRACKED = 10_000;

/** After five wrong passwords an address waits a minute. */
export class Attempts {
  readonly #wrong = new Map<string, { count: number; until: number }>();

  /** Milliseconds left to wait, or 0. */
  waitFor(address: string): number {
    const entry = this.#wrong.get(group(address));
    if (!entry || entry.until <= Date.now()) return 0;
    return entry.count >= MAX_WRONG ? entry.until - Date.now() : 0;
  }

  /** Counted before checking, so sending many guesses at once does not help. */
  start(address: string): void {
    const key = group(address);
    const entry = this.#wrong.get(key);
    const count = entry && entry.until > Date.now() ? entry.count + 1 : 1;
    this.#wrong.delete(key);
    this.#wrong.set(key, { count, until: Date.now() + WAIT_MS });
    if (this.#wrong.size > MAX_TRACKED) {
      const oldest = this.#wrong.keys().next();
      if (!oldest.done) this.#wrong.delete(oldest.value);
    }
  }

  succeeded(address: string): void {
    this.#wrong.delete(group(address));
  }
}

/** One home gets a whole /64 of IPv6 addresses, so they count as one. */
function group(address: string): string {
  if (!isIPv6(address) || address.startsWith('::ffff:')) return address;
  const [head = '', tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).join(':');
}
