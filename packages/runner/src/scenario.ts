import { isDeepStrictEqual } from 'node:util';
import { type ConnectionConfig, connectionConfigSchema } from '@socket-tester/schema';
import { LineCounter, parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { checkPatterns } from './match.ts';

const UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000 };
const MAX_WAIT_MS = 10 * 60_000;

/** "500ms", "3s", "1.5s" or "2m". */
const duration = z
  .string()
  .regex(/^\d+(\.\d+)?(ms|s|m)$/, 'Write a time like 500ms, 3s or 1m')
  .transform((text) => {
    const [, amount = '0', unit = 'ms'] = /^([\d.]+)(ms|s|m)$/.exec(text) ?? [];
    return Number(amount) * (UNITS[unit] ?? 1);
  })
  .refine((ms) => ms <= MAX_WAIT_MS, 'The longest time is 10m');

const expected = z.record(z.string(), z.unknown()).superRefine((value, context) => {
  try {
    checkPatterns(value);
  } catch (error) {
    context.addIssue({ code: 'custom', message: (error as Error).message });
  }
});
const name = z.string().max(300).optional();

const stepSchemas = {
  send: z.strictObject({
    name,
    send: z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]),
  }),
  expect: z.strictObject({
    name,
    expect: expected,
    within: duration.default(5_000),
    /** Keeps values for later: { order: $.order } makes $order. */
    save: z
      .record(
        z.string().regex(/^[a-z][A-Za-z0-9_]*$/, 'Start the name with a small letter'),
        z.string().regex(/^\$(\.[\w-]+|\[\d+\])*$/, 'Write a path like $.order.id'),
      )
      .default({}),
  }),
  'expect-none': z.strictObject({ name, 'expect-none': expected, during: duration.default(1_000) }),
  network: z.strictObject({ name, network: z.literal('drop'), for: duration.default(1_000) }),
  wait: z.strictObject({ name, wait: duration }),
};
export type StepKind = keyof typeof stepSchemas;
export type ScenarioStep = { [K in StepKind]: { kind: K } & z.output<(typeof stepSchemas)[K]> }[StepKind];

export interface Scenario {
  name: string;
  /** The file of a saved connection, or all its settings. */
  connect: string | ConnectionConfig;
  steps: ScenarioStep[];
}

/** Says where the mistake is, so it can be found in a long file. */
export class ScenarioError extends Error {
  readonly line: number | null;

  constructor(message: string, line: number | null) {
    super(line === null ? message : `Line ${line}: ${message}`);
    this.name = 'ScenarioError';
    this.line = line;
  }
}

export function parseScenario(text: string, fallbackName: string): Scenario {
  const lines = new LineCounter();
  const document = parseDocument(text, { lineCounter: lines });
  const [problem] = document.errors;
  if (problem)
    throw new ScenarioError(
      problem.message.split('\n')[0] ?? 'Not valid YAML',
      problem.linePos?.[0].line ?? null,
    );
  const lineOf = (path: (string | number)[]): number | null => {
    for (let length = path.length; length >= 0; length--) {
      const node = document.getIn(path.slice(0, length), true) as
        | { range?: [number, number, number] }
        | undefined;
      if (node?.range) return lines.linePos(node.range[0]).line;
    }
    return null;
  };
  const check = <T extends z.ZodType>(schema: T, value: unknown, path: (string | number)[]): z.output<T> => {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    const [issue] = result.error.issues;
    const where = [...path, ...((issue?.path ?? []) as (string | number)[])];
    throw new ScenarioError(issue?.message ?? 'Not valid', lineOf(where));
  };

  const top = check(
    z.strictObject({
      name,
      connect: z.union([z.string().min(1), z.record(z.string(), z.unknown())], 'Say what to connect to'),
      steps: z
        .array(z.record(z.string(), z.unknown()), 'Write a list of steps')
        .min(1, 'Write at least one step')
        .max(1_000),
    }),
    document.toJS() ?? {},
    [],
  );
  const steps = top.steps.map((step, index): ScenarioStep => {
    const kind = (Object.keys(stepSchemas) as StepKind[]).find((one) => one in step);
    if (!kind)
      throw new ScenarioError(
        'Each step is send, expect, expect-none, network or wait',
        lineOf(['steps', index]),
      );
    return { kind, ...check(stepSchemas[kind], step, ['steps', index]) } as ScenarioStep;
  });
  const connect =
    typeof top.connect === 'string' ? top.connect : check(connectionConfigSchema, top.connect, ['connect']);
  return { name: top.name ?? fallbackName, connect, steps };
}

/** Changes one expected value and leaves the rest of the file as it was, comments too. */
export function acceptValue(text: string, step: number, path: (string | number)[], value: unknown): string {
  const document = parseDocument(text);
  const kind = document.getIn(['steps', step, 'expect']) === undefined ? 'expect-none' : 'expect';
  document.setIn(['steps', step, kind, ...path], value);
  return document.toString({ flowCollectionPadding: true });
}

export function addStep(text: string, step: object): string {
  const document = parseDocument(text);
  document.addIn(['steps'], document.createNode(step));
  return document.toString();
}

export function writeScenario(scenario: { name: string; connect: string | object; steps: object[] }): string {
  return stringify(scenario, { lineWidth: 110 });
}

/** Short files are easier to read and to compare. */
export function withoutDefaults(config: ConnectionConfig): object {
  const { protocol, url } = config;
  const defaults: Record<string, unknown> = connectionConfigSchema.parse({ protocol, url });
  const changed = Object.entries(config).filter(([key, value]) => !isDeepStrictEqual(value, defaults[key]));
  return { protocol, url, ...Object.fromEntries(changed) };
}
