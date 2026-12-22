import { randomUUID } from 'node:crypto';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { Connection, type EngineLimits } from '@socket-tester/engine';
import { runLoad, type Scenario } from '@socket-tester/runner';
import type { ConnectionConfig, LoadOptions, LoadResult } from '@socket-tester/schema';
import { createPolicy, type PolicySettings } from './policy.ts';

export interface LoadTask {
  scenario: Scenario;
  config: ConnectionConfig;
  options: LoadOptions;
  variables: Map<string, { value: string; secret: boolean }>;
  policy: PolicySettings;
  port: number;
  /** Keys of our own mock servers. */
  mocks: string[];
}

/** There can be thousands of them, and nobody reads their messages. */
const LIMITS: EngineLimits = {
  maxMessages: 500,
  maxLogBytes: 512 * 1024,
  maxPayloadBytes: 2 * 1024 * 1024,
  maxStoredBytes: 64 * 1024,
};
const PATIENCE_MS = 15_000;

/** The inside of the thread. */
export async function runLoadWorker(): Promise<void> {
  const { scenario, config, options, variables, policy, port, mocks } = workerData as LoadTask;
  const stop = new AbortController();
  parentPort?.once('message', () => stop.abort());
  const network = createPolicy(
    policy,
    () => port,
    (key) => mocks.includes(key),
  );
  const result = await runLoad({
    scenario,
    options,
    signal: stop.signal,
    onProgress: (progress) => parentPort?.postMessage(progress),
    open: (conditions) => {
      const connection = new Connection(randomUUID(), config, {
        policy: network,
        limits: LIMITS,
        variables,
        network: conditions,
      });
      connection.open();
      return connection;
    },
  });
  parentPort?.postMessage(result);
  parentPort?.close();
}

/** Runs it in its own thread, so the app and the measures do not get in the way of each other. */
export function startLoad(
  task: LoadTask,
  onProgress: (result: LoadResult) => void,
  signal: AbortSignal,
): Promise<LoadResult> {
  // Once built there is a single file, which is also the one that the thread starts from.
  const { url } = import.meta;
  const worker = new Worker(url.endsWith('.ts') ? new URL('./load-thread.ts', url) : new URL(url), {
    workerData: task,
  });
  let last: LoadResult | undefined;
  return new Promise((resolve, reject) => {
    let deadline: NodeJS.Timeout | undefined;
    const stop = () => {
      worker.postMessage('stop');
      deadline = setTimeout(() => void worker.terminate(), PATIENCE_MS).unref();
    };
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    worker.on('message', (result: LoadResult) => {
      last = result;
      if (result.status === 'running') onProgress(result);
    });
    worker.once('error', reject);
    worker.once('exit', () => {
      clearTimeout(deadline);
      signal.removeEventListener('abort', stop);
      if (last && last.status !== 'running') resolve(last);
      else reject(new Error('The load test ended before it was done.'));
    });
  });
}
