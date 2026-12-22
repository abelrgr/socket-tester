import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Connection, NetworkConditions } from '@socket-tester/engine';
import type { LoadOptions, LoadPoint, LoadResult, NetworkName } from '@socket-tester/schema';
import { Histogram } from './histogram.ts';
import { StepRunner } from './run.ts';
import type { Scenario } from './scenario.ts';

export interface LoadRun {
  scenario: Scenario;
  options: LoadOptions;
  /** A session that is already opening, for one client. */
  open: (network: NetworkConditions | undefined) => Connection;
  onProgress?: (result: LoadResult) => void;
  signal?: AbortSignal;
}

const CONDITIONS: Record<NetworkName, NetworkConditions | undefined> = {
  office: undefined,
  mobile: { delayMs: 60, lossPercent: 0.5 },
  wifi: { delayMs: 120, lossPercent: 3 },
  tunnel: undefined,
};
const TUNNEL_EVERY_MS = 30_000;
const TUNNEL_MS = 2_000;
const TICK_MS = 1_000;
/** More than this cannot be told apart on the screen. */
const MAX_POINTS = 120;
/** With fewer answers one slow message would decide the worst moment of the run. */
const MIN_SAMPLES = 20;
const MAX_REASONS = 5;
/** A pause after a failure, so a server that is down is not hit as fast as possible. */
const REST_MS = 1_000;
/** Above this, part of the times is this computer and not the server. */
const BUSY_MS = 25;
const DELAY_STEP_MS = 10;

/** Many clients that repeat a scenario at the same time. */
export async function runLoad({ scenario, options, open, onProgress, signal }: LoadRun): Promise<LoadResult> {
  const { clients, upMs, holdMs, downMs } = options;
  const load = new Load(scenario, options, open, signal);
  const total = upMs + holdMs + downMs;
  const windowMs = Math.max(TICK_MS, Math.ceil(total / MAX_POINTS / TICK_MS) * TICK_MS);
  let elapsed = 0;
  const timer = setInterval(() => {
    elapsed += TICK_MS;
    if (elapsed % windowMs === 0) load.addPoint();
    onProgress?.(load.result());
  }, TICK_MS);
  try {
    await Promise.all(
      Array.from({ length: clients }, (_, index) => {
        const place = clients === 1 ? 0 : index / (clients - 1);
        // The first one in is the first one out, so every client stays the same time.
        return load.runClient(index + 1, upMs * place, upMs + holdMs + downMs * place);
      }),
    );
  } finally {
    clearInterval(timer);
    load.finish();
  }
  const result = load.result();
  onProgress?.(result);
  return result;
}

class Load {
  readonly #scenario: Scenario;
  readonly #options: LoadOptions;
  readonly #open: LoadRun['open'];
  readonly #signal: AbortSignal | undefined;
  readonly #start = performance.now();
  readonly #startedAt = Date.now();
  readonly #delay = monitorEventLoopDelay({ resolution: DELAY_STEP_MS });
  readonly #all = new Histogram();
  readonly #reconnects = new Histogram();
  readonly #reasons = new Map<string, number>();
  readonly #points: LoadPoint[] = [];
  #window = { times: new Histogram(), answered: 0, failed: 0 };
  #answered = 0;
  #failed = 0;
  #clients = 0;
  #connected = 0;
  #worst: number | null = null;
  #isOver = false;
  #ms = 0;

  constructor(
    scenario: Scenario,
    options: LoadOptions,
    open: LoadRun['open'],
    signal: AbortSignal | undefined,
  ) {
    this.#scenario = scenario;
    this.#options = options;
    this.#open = open;
    this.#signal = signal;
    this.#delay.enable();
  }

  async runClient(number: number, from: number, until: number): Promise<void> {
    const pause = (ms: number) =>
      sleep(Math.max(0, ms), undefined, this.#signal && { signal: this.#signal }).catch(() => {});
    await pause(from);
    if (this.#signal?.aborted) return;
    const connection = this.#open(CONDITIONS[this.#options.network]);
    let isIn = false;
    let cutEnd: number | null = null;
    connection.on('change', () => {
      const isOpen = connection.state === 'open';
      if (isOpen === isIn) return;
      isIn = isOpen;
      this.#clients += isOpen ? 1 : -1;
      this.#connected = Math.max(this.#connected, this.#clients);
      if (isOpen && cutEnd !== null) {
        this.#reconnects.add(performance.now() - cutEnd);
        cutEnd = null;
      }
    });
    const cuts =
      this.#options.network === 'tunnel' && this.#cutNowAndThen(connection, (end) => (cutEnd = end));
    const runner = new StepRunner(connection, this.#signal, { client: number });
    const isTime = () => performance.now() - this.#start >= until || this.#signal?.aborted === true;
    try {
      const isSettled = () => connection.state === 'open' || connection.state === 'failed';
      await runner.waitFor(isSettled, connection.config.timeoutMs + 1_000);
      if (connection.state !== 'open') {
        this.#fail(connection.snapshot().failure?.message ?? 'It did not connect in time.');
        return;
      }
      for (let turn = 1; !isTime(); turn++) {
        // While it is cut there is nothing to ask. What was lost with the cut already counted.
        const left = until - (performance.now() - this.#start);
        await runner.waitFor(() => !['connecting', 'reconnecting'].includes(connection.state), left);
        if (isTime()) break;
        if (connection.state !== 'open') {
          this.#fail(connection.snapshot().failure?.message ?? 'The connection was closed.');
          break;
        }
        const start = performance.now();
        runner.set('turn', turn);
        const isFine = await this.#turn(runner, connection);
        const rest = Math.max(isFine ? 0 : REST_MS, this.#options.everyMs - (performance.now() - start));
        await pause(Math.min(rest, until - (performance.now() - this.#start)));
      }
    } catch (error) {
      if (!this.#signal?.aborted) this.#fail((error as Error).message);
    } finally {
      if (cuts) clearTimeout(cuts.timer);
      if (isIn) this.#clients--;
      connection.removeAllListeners();
      connection.close();
      // A server that never says goodbye does not keep the test waiting.
      setTimeout(() => connection.dispose(), 1_000).unref();
    }
  }

  /** From each `send` to the message that the next `expect` was waiting for. */
  async #turn(runner: StepRunner, connection: Connection): Promise<boolean> {
    let sentAt: number | null = null;
    for (const step of this.#scenario.steps) {
      if (step.kind === 'send') sentAt = performance.timeOrigin + performance.now();
      const { message, seq } = await runner.run(step);
      if (message !== undefined) {
        this.#fail(message);
        return false;
      }
      if (step.kind !== 'expect' || seq === undefined) continue;
      this.#answered++;
      this.#window.answered++;
      const [found] = connection.log.after(seq - 1, 1);
      if (sentAt !== null && found?.seq === seq) {
        const ms = Math.max(0, found.at - sentAt);
        this.#all.add(ms);
        this.#window.times.add(ms);
      }
      sentAt = null;
    }
    return true;
  }

  /** Each client reaches the tunnel at its own moment. */
  #cutNowAndThen(connection: Connection, onCut: (end: number) => void) {
    const cuts: { timer: NodeJS.Timeout | undefined } = { timer: undefined };
    const cut = () => {
      cuts.timer = setTimeout(cut, TUNNEL_EVERY_MS);
      if (connection.state !== 'open') return;
      onCut(performance.now() + TUNNEL_MS);
      connection.cutNetwork(TUNNEL_MS);
    };
    cuts.timer = setTimeout(cut, Math.random() * TUNNEL_EVERY_MS);
    return cuts;
  }

  #fail(message: string): void {
    this.#failed++;
    this.#window.failed++;
    if (this.#reasons.size < 100 || this.#reasons.has(message))
      this.#reasons.set(message, (this.#reasons.get(message) ?? 0) + 1);
  }

  addPoint(): void {
    const { times, answered, failed } = this.#window;
    const p95Ms = times.at(0.95);
    this.#points.push({
      at: performance.now() - this.#start,
      clients: this.#clients,
      answered,
      failed,
      p95Ms,
    });
    if (p95Ms !== null && times.count >= MIN_SAMPLES) this.#worst = Math.max(this.#worst ?? 0, p95Ms);
    this.#window = { times: new Histogram(), answered: 0, failed: 0 };
  }

  finish(): void {
    if (this.#window.answered + this.#window.failed > 0) this.addPoint();
    this.#delay.disable();
    this.#isOver = true;
    this.#ms = performance.now() - this.#start;
  }

  result(): LoadResult {
    const p95Ms = this.#worst ?? this.#all.at(0.95);
    const { maxP95Ms, maxFailedPercent } = this.#options;
    const tries = this.#answered + this.#failed;
    const isSlow = maxP95Ms !== null && p95Ms !== null && p95Ms > maxP95Ms;
    const isFailing = maxFailedPercent !== null && this.#failed > (tries * maxFailedPercent) / 100;
    const isNothing = tries === 0;
    const status = !this.#isOver
      ? 'running'
      : this.#signal?.aborted
        ? 'stopped'
        : isSlow || isFailing || isNothing
          ? 'failed'
          : 'passed';
    return {
      startedAt: this.#startedAt,
      options: this.#options,
      status,
      problem: this.#isOver && isNothing ? 'The scenario never got to wait for an answer.' : null,
      ms: this.#isOver ? this.#ms : performance.now() - this.#start,
      points: this.#points,
      connected: this.#connected,
      answered: this.#answered,
      failed: this.#failed,
      p50Ms: this.#all.at(0.5),
      p95Ms,
      reconnectMs: this.#reconnects.at(0.5),
      reasons: [...this.#reasons]
        .map(([message, count]) => ({ message, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, MAX_REASONS),
      isBusy: this.#delay.count > 0 && this.#delay.percentile(95) / 1e6 - DELAY_STEP_MS > BUSY_MS,
    };
  }
}
