import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { type Connection, EngineError } from '@socket-tester/engine';
import { replay, runScenario, type Scenario } from '@socket-tester/runner';
import type { CompareOptions, Job, LoadOptions, LoadResult, MessageRecord } from '@socket-tester/schema';

const MAX_PER_OWNER = 20;

interface Entry {
  owner: string;
  job: Job;
  stop: AbortController;
}

interface Events {
  change: [owner: string, job: Job];
}

/** Scenarios, comparisons and load tests that are running, and the last results. */
export class Jobs extends EventEmitter<Events> {
  readonly #entries = new Map<string, Entry>();

  get(owner: string, id: string): Job | undefined {
    const entry = this.#entries.get(id);
    return entry?.owner === owner ? entry.job : undefined;
  }

  stop(owner: string, id: string): boolean {
    const entry = this.#entries.get(id);
    if (entry?.owner !== owner) return false;
    entry.stop.abort();
    return true;
  }

  runScenario(owner: string, file: string, scenario: Scenario, open: () => Connection): Job {
    const steps = scenario.steps.map((step) => ({
      kind: step.kind,
      title: step.name ?? '',
      status: 'waiting' as const,
      ms: 0,
    }));
    const entry = this.#add(owner, {
      id: randomUUID(),
      kind: 'run',
      scenario: file,
      connection: null,
      result: { name: scenario.name, status: 'running', steps, problem: null, ms: 0 },
    });
    let connection: string | null = null;
    void runScenario(scenario, {
      open: () => {
        const session = open();
        connection = session.id;
        return session;
      },
      onProgress: (result) =>
        this.#update(entry, { ...(entry.job as Extract<Job, { kind: 'run' }>), connection, result }),
      signal: entry.stop.signal,
    });
    return entry.job;
  }

  compare(
    owner: string,
    recording: string,
    messages: MessageRecord[],
    options: CompareOptions,
    open: () => Connection,
  ): Job {
    const base = {
      id: randomUUID(),
      kind: 'comparison' as const,
      recording,
      problem: null,
      rows: [],
      partial: false,
    };
    // Opened before answering, so a limit that was reached is told at once.
    const session = open();
    const entry = this.#add(owner, { ...base, connection: session.id, status: 'running' });
    replay(messages, session, options, entry.stop.signal)
      .then(
        (result) => this.#update(entry, { ...base, connection: session.id, status: 'done', ...result }),
        (error: Error) => {
          const problem = error.name === 'AbortError' ? 'It was stopped.' : error.message;
          this.#update(entry, { ...base, connection: session.id, status: 'failed', problem });
        },
      )
      .finally(() => session.close());
    return entry.job;
  }

  /** `start` runs it somewhere else, so measuring does not get in the way of the app. */
  load(
    owner: string,
    scenario: string,
    options: LoadOptions,
    start: (onProgress: (result: LoadResult) => void, signal: AbortSignal) => Promise<LoadResult>,
    onEnd: (result: LoadResult) => void,
  ): Job {
    // Two at once would measure each other.
    const isTaken = [...this.#entries.values()].some(
      ({ job }) => job.kind === 'load' && job.result.status === 'running',
    );
    if (isTaken) throw new EngineError('TOO_MANY', 'Another load test is running. Wait for it or stop it.');
    const empty: LoadResult = {
      startedAt: Date.now(),
      options,
      status: 'running',
      problem: null,
      ms: 0,
      points: [],
      connected: 0,
      answered: 0,
      failed: 0,
      p50Ms: null,
      p95Ms: null,
      reconnectMs: null,
      reasons: [],
      isBusy: false,
    };
    const base = { id: randomUUID(), kind: 'load' as const, scenario };
    const entry = this.#add(owner, { ...base, result: empty });
    const show = (result: LoadResult) => this.#update(entry, { ...base, result });
    start(show, entry.stop.signal)
      .catch((error: Error): LoadResult => {
        const { job } = entry;
        const last = job.kind === 'load' ? job.result : empty;
        return { ...last, status: 'failed', problem: error.message };
      })
      .then((result) => {
        onEnd(result);
        show(result);
      });
    return entry.job;
  }

  removeOwner(owner: string): void {
    for (const [id, entry] of this.#entries) {
      if (entry.owner !== owner) continue;
      entry.stop.abort();
      this.#entries.delete(id);
    }
  }

  dispose(): void {
    this.removeAllListeners();
    for (const entry of this.#entries.values()) entry.stop.abort();
    this.#entries.clear();
  }

  #add(owner: string, job: Job): Entry {
    const entry = { owner, job, stop: new AbortController() };
    this.#entries.set(job.id, entry);
    const mine = [...this.#entries].filter(([, one]) => one.owner === owner);
    for (const [id, old] of mine.slice(0, -MAX_PER_OWNER)) {
      old.stop.abort();
      this.#entries.delete(id);
    }
    return entry;
  }

  #update(entry: Entry, job: Job): void {
    entry.job = job;
    this.emit('change', entry.owner, job);
  }
}
