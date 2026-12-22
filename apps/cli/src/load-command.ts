import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Connection } from '@socket-tester/engine';
import { duration, runLoad } from '@socket-tester/runner';
import { type LoadResult, loadOptionsSchema, NETWORKS } from '@socket-tester/schema';
import type { Command } from './command.ts';
import { readScenario } from './scenario-file.ts';
import { readVariables } from './variables.ts';

export const LOAD_HELP = `Usage: socket-tester load <scenario file> [options]

Many clients repeat a scenario at the same time. It ends with an error when
the server is slower or fails more than you allow. Only for your own servers.

Options:
  --clients <n>           Clients at once, up to 2000. 100 by default
  --up, --hold, --down    How long they take to come in, stay and leave.
                          20s, 80s and 20s by default
  --every <time>          Each client repeats the scenario this often. 1s
  --network <name>        office, mobile, wifi or tunnel. office by default
  --max-p95 <ms|off>      Longest round trip of 95 of every 100. 250
  --max-failed <%|off>    Answers that can fail. 1
  --collections <folder>  Where the saved connections are
  --var NAME=value        A variable. Can be repeated
  --out <file>            Writes the whole result there, as JSON`;

/** Nobody reads the messages of a load test. */
const LIMITS = {
  maxMessages: 500,
  maxLogBytes: 512 * 1024,
  maxPayloadBytes: 10 * 1024 * 1024,
  maxStoredBytes: 64 * 1024,
};

/** Gives the exit code: 0 passed, 1 failed, 2 it could not run. */
export const loadCommand: Command = async (args, { env, cwd, write }) => {
  let ready: ReturnType<typeof prepare>;
  try {
    ready = prepare(args, env, cwd);
  } catch (error) {
    write(`${(error as Error).message}\n\n${LOAD_HELP}\n`);
    return 2;
  }
  const { scenario, config, options, variables, out } = ready;
  const result = await runLoad({
    scenario,
    options,
    open: (network) => {
      const policy = { allowPrivate: true };
      const connection = new Connection(randomUUID(), config, { policy, limits: LIMITS, variables, network });
      connection.open();
      return connection;
    },
  });
  if (out) writeFileSync(resolve(cwd, out), `${JSON.stringify(result, null, 2)}\n`);
  write(report(scenario.name, result));
  return result.status === 'passed' ? 0 : 1;
};

function prepare(args: string[], env: Record<string, string | undefined>, cwd: string) {
  const text = { type: 'string' } as const;
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      clients: text,
      up: text,
      hold: text,
      down: text,
      every: text,
      network: text,
      'max-p95': text,
      'max-failed': text,
      collections: text,
      var: { type: 'string', multiple: true, default: [] },
      out: text,
    },
  });
  const [file, ...others] = positionals;
  if (!file || others.length > 0) throw new Error('Say which scenario to use, only one.');
  const time = (name: 'up' | 'hold' | 'down' | 'every') => {
    const value = values[name];
    if (value === undefined) return undefined;
    const result = duration.safeParse(value);
    if (!result.success) throw new Error(`--${name}: ${result.error.issues[0]?.message}`);
    return result.data;
  };
  const number = (name: 'clients' | 'max-p95' | 'max-failed') => {
    const value = values[name];
    if (value === undefined) return undefined;
    if (value === 'off' && name !== 'clients') return null;
    if (!Number.isFinite(Number(value)) || value.trim() === '') throw new Error(`--${name} is a number.`);
    return Number(value);
  };
  if (values.network && !(NETWORKS as readonly string[]).includes(values.network))
    throw new Error(`The network is ${NETWORKS.join(', ')}.`);
  const result = loadOptionsSchema.safeParse({
    clients: number('clients'),
    upMs: time('up'),
    holdMs: time('hold'),
    downMs: time('down'),
    everyMs: time('every'),
    network: values.network,
    maxP95Ms: number('max-p95'),
    maxFailedPercent: number('max-failed'),
  });
  if (!result.success) {
    const [issue] = result.error.issues;
    throw new Error(`${issue?.path.join('.')}: ${issue?.message}`);
  }
  const collections = values.collections && resolve(cwd, values.collections);
  return {
    ...readScenario(resolve(cwd, file), collections),
    options: result.data,
    variables: readVariables(values.var, env),
    out: values.out,
  };
}

function report(name: string, result: LoadResult): string {
  const ms = (value: number | null) => (value === null ? '-' : `${Math.round(value)} ms`);
  const tries = result.answered + result.failed;
  const share = tries === 0 ? '-' : `${((result.answered / tries) * 100).toFixed(2)}%`;
  const lines = [
    `${result.status === 'passed' ? 'PASS' : 'FAIL'}  ${name}`,
    ...(result.problem ? [`      ${result.problem}`] : []),
    `      Clients connected            ${result.connected} of ${result.options.clients}`,
    `      Messages answered            ${share} of ${tries}`,
    `      Round trip, median           ${ms(result.p50Ms)}`,
    `      Round trip, worst 95%        ${ms(result.p95Ms)}`,
    ...(result.reconnectMs === null ? [] : [`      Back after a cut             ${ms(result.reconnectMs)}`]),
    ...result.reasons.map(({ message, count }) => `      ${count} x ${message}`),
    ...(result.isBusy ? ['      This computer could not keep up, so the real times are better.'] : []),
  ];
  return `${lines.join('\n')}\n`;
}
