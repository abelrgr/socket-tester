import { isDeepStrictEqual } from 'node:util';
import { type ConnectionConfig, connectionConfigSchema } from '@socket-tester/schema';
import { isMap, parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { duration, expected, FileError, openYaml } from './yaml-file.ts';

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

export function parseScenario(text: string, fallbackName: string): Scenario {
  const { document, lineOf, check } = openYaml(text);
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
      throw new FileError(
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

/** Writes the name that the person gave, when the file does not have one. */
export function withName(text: string, name: string): string {
  const document = parseDocument(text);
  // With mistakes or with another shape it stays as it is, and the screen says what is wrong.
  if (document.errors.length > 0 || !isMap(document.contents) || document.has('name')) return text;
  return `${stringify({ name }, { lineWidth: 0 })}${text}`;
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
