import { LineCounter, parseDocument } from 'yaml';
import { z } from 'zod';
import { checkPatterns } from './match.ts';

const UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000 };
const MAX_WAIT_MS = 10 * 60_000;

/** "500ms", "3s", "1.5s" or "2m". */
export const duration = z
  .string()
  .regex(/^\d+(\.\d+)?(ms|s|m)$/, 'Write a time like 500ms, 3s or 1m')
  .transform((text) => {
    const [, amount = '0', unit = 'ms'] = /^([\d.]+)(ms|s|m)$/.exec(text) ?? [];
    return Number(amount) * (UNITS[unit] ?? 1);
  })
  .refine((ms) => ms <= MAX_WAIT_MS, 'The longest time is 10m');

export const expected = z.record(z.string(), z.unknown()).superRefine((value, context) => {
  try {
    checkPatterns(value);
  } catch (error) {
    context.addIssue({ code: 'custom', message: (error as Error).message });
  }
});

/** Says where the mistake is, so it can be found in a long file. */
export class FileError extends Error {
  readonly line: number | null;

  constructor(message: string, line: number | null) {
    super(line === null ? message : `Line ${line}: ${message}`);
    this.name = 'FileError';
    this.line = line;
  }
}

/** Reads a file and checks its parts. Every problem comes with its line. */
export function openYaml(text: string) {
  const lines = new LineCounter();
  const document = parseDocument(text, { lineCounter: lines });
  const [problem] = document.errors;
  if (problem)
    throw new FileError(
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
    throw new FileError(issue?.message ?? 'Not valid', lineOf(where));
  };

  return { document, lineOf, check };
}
