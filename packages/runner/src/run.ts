import { performance } from 'node:perf_hooks';
import { type Connection, EngineError } from '@socket-tester/engine';
import type {
  MessageRecord,
  Mismatch,
  Outgoing,
  Protocol,
  RunResult,
  StepResult,
} from '@socket-tester/schema';
import { match } from './match.ts';
import { isObject, subjectOf } from './message.ts';
import type { Scenario, ScenarioStep } from './scenario.ts';

export interface RunOptions {
  /** A session that is already opening. The runner uses it and closes it. */
  open: () => Connection;
  onProgress?: (result: RunResult) => void;
  signal?: AbortSignal;
}

const PAGE = 1_000;
const KINDS = ['type', 'event', 'topic', 'action', 'op'];

export async function runScenario(
  scenario: Scenario,
  { open, onProgress, signal }: RunOptions,
): Promise<RunResult> {
  const start = performance.now();
  const result: RunResult = {
    name: scenario.name,
    status: 'running',
    steps: scenario.steps.map((step) => ({
      kind: step.kind,
      title: step.name ?? describe(step),
      status: 'waiting',
      ms: 0,
    })),
    problem: null,
    ms: 0,
  };
  const report = () => {
    result.ms = performance.now() - start;
    onProgress?.(structuredClone(result));
  };
  let connection: Connection | undefined;
  try {
    connection = open();
    report();
    const runner = new StepRunner(connection, signal);
    await runner.waitFor(
      () => connection?.state === 'open' || connection?.state === 'failed',
      connection.config.timeoutMs + 1_000,
    );
    if (connection.state !== 'open') {
      throw new EngineError(
        'NOT_CONNECTED',
        connection.snapshot().failure?.message ?? 'It did not connect in time.',
      );
    }
    for (const [index, step] of scenario.steps.entries()) {
      const line = result.steps[index] as StepResult;
      line.status = 'running';
      report();
      const from = performance.now();
      const outcome = await runner.run(step);
      Object.assign(line, outcome, {
        status: outcome.message === undefined ? 'passed' : 'failed',
        ms: performance.now() - from,
      });
      if (outcome.message !== undefined) break;
      report();
    }
  } catch (error) {
    result.problem = (error as Error).message;
  } finally {
    connection?.close();
  }
  for (const step of result.steps)
    if (step.status === 'waiting' || step.status === 'running') step.status = 'skipped';
  result.status =
    result.problem === null && result.steps.every((step) => step.status === 'passed') ? 'passed' : 'failed';
  report();
  return result;
}

/** How much a message looks like the expected one. A message of another kind is not a candidate, however similar. */
function scoreOf(matched: number, mismatches: Mismatch[]): number {
  const isOther = mismatches.some(({ path }) => path.length === 1 && KINDS.includes(String(path[0])));
  return isOther ? 0 : matched * 2 + mismatches.filter((one) => one.actual !== undefined).length;
}

type Outcome = Pick<StepResult, 'message' | 'mismatches' | 'seq'>;

/** Runs steps one by one on a session that is already there. */
export class StepRunner {
  readonly #connection: Connection;
  readonly #signal: AbortSignal | undefined;
  readonly #saved: Map<string, unknown>;
  /** Everything up to here was already used by an expectation. */
  #cursor = 0;

  /** `values` are the `$names` that the steps can use from the start. */
  constructor(connection: Connection, signal?: AbortSignal, values: Record<string, unknown> = {}) {
    this.#connection = connection;
    this.#signal = signal;
    this.#saved = new Map(Object.entries({ client: 1, turn: 1, ...values }));
  }

  /** Changes a value from outside, such as the number of the turn. */
  set(name: string, value: unknown): void {
    this.#saved.set(name, value);
  }

  run(step: ScenarioStep): Promise<Outcome> {
    switch (step.kind) {
      case 'send':
        return this.#send(step.send);
      case 'expect':
        return isObject(step.expect) && Object.keys(step.expect).join() === 'connection'
          ? this.#expectState(String(step.expect.connection), step.within)
          : this.#expect(step);
      case 'expect-none':
        return this.#expectNone(step['expect-none'], step.during);
      case 'network':
        this.#connection.cutNetwork(step.for);
        return this.#pause(step.for);
      case 'wait':
        return this.#pause(step.wait);
    }
  }

  /** Looks again each time something happens, and not in a loop. */
  waitFor(check: () => boolean, ms: number): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        this.#connection.off('message', look);
        this.#connection.off('change', look);
        this.#signal?.removeEventListener('abort', stop);
      };
      const done = (value: boolean) => {
        clean();
        resolve(value);
      };
      const fail = (error: unknown) => {
        clean();
        reject(error);
      };
      const look = () => {
        try {
          if (check()) done(true);
        } catch (error) {
          fail(error);
        }
      };
      const stop = () => fail(new EngineError('STOPPED', 'It was stopped.'));
      const timer = setTimeout(() => done(false), ms);
      if (this.#signal?.aborted) return stop();
      this.#signal?.addEventListener('abort', stop);
      this.#connection.on('message', look);
      this.#connection.on('change', look);
      look();
    });
  }

  async #pause(ms: number): Promise<Outcome> {
    await this.waitFor(() => false, ms);
    return {};
  }

  async #send(content: unknown): Promise<Outcome> {
    try {
      await this.#connection.send(toOutgoing(this.#connection.config.protocol, this.#fill(content)));
      return {};
    } catch (error) {
      return { message: (error as Error).message };
    }
  }

  async #expectState(state: string, ms: number): Promise<Outcome> {
    const isThere = () => this.#connection.state === state;
    if (await this.waitFor(isThere, ms)) return {};
    return {
      message: `The connection is ${this.#connection.state}.`,
      mismatches: [{ path: ['connection'], expected: state, actual: this.#connection.state }],
    };
  }

  async #expect(step: Extract<ScenarioStep, { kind: 'expect' }>): Promise<Outcome> {
    const expected = this.#fill(step.expect);
    let read = this.#cursor;
    let found: MessageRecord | undefined;
    let closest: { score: number; mismatches: Mismatch[]; seq: number } | undefined;
    await this.waitFor(() => {
      for (const message of this.#newer(read)) {
        read = message.seq;
        if (message.direction !== 'in') continue;
        const { matched, mismatches } = match(expected, subjectOf(message));
        if (mismatches.length === 0) {
          found = message;
          return true;
        }
        const score = scoreOf(matched, mismatches);
        if (score > 0 && score >= (closest?.score ?? 0)) closest = { score, mismatches, seq: message.seq };
      }
      return false;
    }, step.within);
    if (found) {
      this.#cursor = found.seq;
      const subject = subjectOf(found);
      for (const [name, path] of Object.entries(step.save)) {
        const value = valueAt(subject, path);
        if (value === undefined)
          return { message: `The message has no ${path.slice(2)} to save.`, seq: found.seq };
        this.#saved.set(name, value);
      }
      return { seq: found.seq };
    }
    if (!closest) return { message: 'No message like that arrived in time.' };
    return { message: explain(closest.mismatches), mismatches: closest.mismatches, seq: closest.seq };
  }

  async #expectNone(content: unknown, ms: number): Promise<Outcome> {
    const expected = this.#fill(content);
    // Only what comes from now on. What came before already had its own expectations.
    let read = this.#connection.log.lastSeq;
    let found: MessageRecord | undefined;
    await this.waitFor(() => {
      for (const message of this.#newer(read)) {
        read = message.seq;
        if (message.direction === 'in' && match(expected, subjectOf(message)).mismatches.length === 0) {
          found = message;
          return true;
        }
      }
      return false;
    }, ms);
    return found ? { message: 'A message like that arrived, and it should not.', seq: found.seq } : {};
  }

  *#newer(seq: number): Generator<MessageRecord> {
    for (let after = seq; ; ) {
      const page = this.#connection.log.after(after, PAGE);
      yield* page;
      const last = page.at(-1);
      if (!last) return;
      after = last.seq;
    }
  }

  /** `$order` alone keeps its type. Inside a longer text it becomes text. */
  #fill(value: unknown): unknown {
    if (typeof value === 'string') {
      const whole = /^\$([a-z]\w*)$/.exec(value)?.[1];
      if (whole && this.#saved.has(whole)) return this.#saved.get(whole);
      return value.replace(/\$([a-z]\w*)/g, (text, name: string) =>
        this.#saved.has(name) ? String(this.#saved.get(name)) : text,
      );
    }
    if (Array.isArray(value)) return value.map((item) => this.#fill(item));
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.#fill(item)]));
  }
}

/** Written the way each protocol thinks: an event, a topic or just the message. */
export function toOutgoing(protocol: Protocol, content: unknown): Outgoing {
  const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value ?? ''));
  if (protocol === 'socketio') {
    if (!isObject(content) || typeof content.event !== 'string') {
      throw new EngineError(
        'WRONG_KIND',
        'For Socket.IO, write the event: { event: join, data: { room: support } }.',
      );
    }
    const args = 'args' in content ? content.args : 'data' in content ? [content.data] : [];
    return {
      kind: 'event',
      event: content.event,
      args: (Array.isArray(args) ? args : [args]) as never,
      ack: content.ack === true,
    };
  }
  if (protocol === 'mqtt' || protocol === 'amqp') {
    if (!isObject(content) || typeof content.topic !== 'string') {
      throw new EngineError('WRONG_KIND', 'Write the topic: { topic: lights/kitchen, data: on }.');
    }
    return {
      kind: 'publish',
      topic: content.topic,
      data: text(content.data),
      encoding: 'text',
      qos: content.qos === 1 || content.qos === 2 ? content.qos : 0,
      retain: content.retain === true,
      exchange: typeof content.exchange === 'string' ? content.exchange : '',
      contentType: '',
      properties: {},
    };
  }
  return { kind: 'text', data: text(content) };
}

function valueAt(subject: unknown, path: string): unknown {
  let value = subject;
  for (const [, name, index] of path.matchAll(/\.([\w-]+)|\[(\d+)\]/g)) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string, unknown>)[name ?? index ?? ''];
  }
  return value;
}

export const pathText = (path: (string | number)[]) =>
  path
    .map((part, index) => (typeof part === 'number' ? `[${part}]` : index === 0 ? part : `.${part}`))
    .join('');

export function explain(mismatches: Mismatch[]): string {
  const [first] = mismatches;
  if (!first) return '';
  const more = mismatches.length > 1 ? ` And ${mismatches.length - 1} more.` : '';
  const expected = `Expected ${pathText(first.path)} to be ${JSON.stringify(first.expected)}`;
  return 'actual' in first && first.actual !== undefined
    ? `${expected}, and it is ${JSON.stringify(first.actual)}.${more}`
    : `${expected}, and it is not there.${more}`;
}

function describe(step: ScenarioStep): string {
  const short = (value: unknown) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  };
  const seconds = (ms: number) => (ms < 1_000 ? `${ms}ms` : `${ms / 1_000}s`);
  switch (step.kind) {
    case 'send':
      return short(step.send);
    case 'expect':
      return short(step.expect);
    case 'expect-none':
      return short(step['expect-none']);
    case 'network':
      return `drop ${seconds(step.for)}`;
    case 'wait':
      return seconds(step.wait);
  }
}
