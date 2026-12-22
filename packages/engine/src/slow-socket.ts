import type { Socket } from 'node:net';
import { Duplex } from 'node:stream';

export interface NetworkConditions {
  /** Added to every round trip, half in each direction. */
  delayMs: number;
  /** Part of the packets that are lost, from 0 to 100. */
  lossPercent: number;
}

/** What TCP waits at least before it sends a lost packet again. */
const RESEND_MS = 200;

/**
 * A socket over a worse network. TCP never loses data: a lost packet arrives later, and everything behind it waits.
 * That is why the loss is a delay here, and why the order never changes.
 */
export class SlowSocket extends Duplex {
  readonly #socket: Socket;
  readonly #conditions: NetworkConditions;
  readonly #lanes = { in: new Lane(), out: new Lane() };

  constructor(socket: Socket, conditions: NetworkConditions) {
    super();
    this.#socket = socket;
    this.#conditions = conditions;
    socket.on('data', (chunk) => this.#later('in', () => this.push(chunk)));
    socket.once('end', () => this.#later('in', () => this.push(null)));
    socket.on('error', (error) => this.destroy(error));
    socket.once('close', () => {
      if (!socket.readableEnded) this.destroy();
    });
  }

  override _read(): void {}

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.#later('out', () => this.#socket.write(chunk));
    done();
  }

  override _final(done: () => void): void {
    this.#later('out', () => this.#socket.end());
    done();
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    this.#lanes.in.stop();
    this.#lanes.out.stop();
    this.#socket.destroy();
    done(error);
  }

  /** What the libraries on top expect from a socket. */
  setTimeout(ms: number, listener?: () => void): this {
    this.#socket.setTimeout(ms, listener);
    return this;
  }
  setNoDelay(): this {
    return this;
  }
  setKeepAlive(): this {
    return this;
  }
  ref(): this {
    this.#socket.ref();
    return this;
  }
  unref(): this {
    this.#socket.unref();
    return this;
  }

  #later(way: 'in' | 'out', run: () => void): void {
    const { delayMs, lossPercent } = this.#conditions;
    const isLost = Math.random() * 100 < lossPercent;
    this.#lanes[way].add(delayMs / 2 + (isLost ? RESEND_MS + delayMs : 0), run);
  }
}

/**
 * One direction of the network. A single queue with a single timer: with one timer for each piece, two that end at the
 * same moment can change places, and the message is broken.
 */
class Lane {
  readonly #queue: { at: number; run: () => void }[] = [];
  #timer: NodeJS.Timeout | undefined;

  add(ms: number, run: () => void): void {
    // It cannot arrive before what was sent before it.
    const at = Math.max(this.#queue.at(-1)?.at ?? 0, performance.now() + ms);
    this.#queue.push({ at, run });
    if (this.#queue.length === 1) this.#wait();
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#queue.length = 0;
  }

  #wait(): void {
    const next = this.#queue[0];
    if (!next) return;
    this.#timer = setTimeout(
      () => {
        while (this.#queue[0] && this.#queue[0].at <= performance.now()) this.#queue.shift()?.run();
        this.#wait();
      },
      Math.max(0, next.at - performance.now()),
    );
  }
}
