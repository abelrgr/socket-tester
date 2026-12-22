import { createContext, Script } from 'node:vm';
import type { Mismatch } from '@socket-tester/schema';
import { isObject } from './message.ts';

export interface MatchResult {
  mismatches: Mismatch[];
  /** How many values were right, to find the message that came closest. */
  matched: number;
}

const COMPARISON = /^(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/;
const PATTERN = /^\/(.+)\/([imsu]*)$/s;
const TYPES: Record<string, (value: unknown) => boolean> = {
  '<any>': () => true,
  '<string>': (value) => typeof value === 'string',
  '<number>': (value) => typeof value === 'number',
  '<boolean>': (value) => typeof value === 'boolean',
  '<object>': isObject,
  '<array>': Array.isArray,
};

/** Only what was asked is checked, so new fields in a message do not break a test. */
export function match(expected: unknown, actual: unknown, path: (string | number)[] = []): MatchResult {
  if (isObject(expected)) {
    if (!isObject(actual)) return wrong(path, expected, actual);
    return join(
      Object.entries(expected).map(([key, value]) =>
        key in actual
          ? match(value, actual[key], [...path, key])
          : { mismatches: [{ path: [...path, key], expected: value }], matched: 0 },
      ),
    );
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return wrong(path, expected, actual);
    return join(expected.map((value, index) => match(value, actual[index], [...path, index])));
  }
  return isRight(expected, actual) ? { mismatches: [], matched: 1 } : wrong(path, expected, actual);
}

function isRight(expected: unknown, actual: unknown): boolean {
  if (Object.is(expected, actual)) return true;
  if (typeof expected !== 'string') return false;
  const type = TYPES[expected];
  if (type) return type(actual);
  const pattern = PATTERN.exec(expected);
  if (pattern) return typeof actual === 'string' && fits(new RegExp(pattern[1] ?? '', pattern[2]), actual);
  const [, sign, limit] = COMPARISON.exec(expected) ?? [];
  if (!sign || typeof actual !== 'number') return false;
  const number = Number(limit);
  return (
    { '>': actual > number, '>=': actual >= number, '<': actual < number, '<=': actual <= number }[sign] ??
    false
  );
}

const MAX_PATTERN_MS = 50;
const box = createContext({ pattern: /./, text: '' });
const test = new Script('pattern.test(text)');

/** Some patterns take years with the wrong text. This gives up, so nobody can stop the server with one. */
function fits(pattern: RegExp, text: string): boolean {
  // With one repetition at most it is always quick, and there is no need to watch it.
  const isSimple = (pattern.source.match(/[*+{]/g)?.length ?? 0) <= 1 && !/\\\d/.test(pattern.source);
  if (isSimple && text.length < 10_000) return pattern.test(text);
  Object.assign(box, { pattern, text });
  try {
    return test.runInContext(box, { timeout: MAX_PATTERN_MS }) === true;
  } catch {
    return false;
  }
}

const wrong = (path: (string | number)[], expected: unknown, actual: unknown): MatchResult => ({
  mismatches: [{ path, expected, actual }],
  matched: 0,
});

const join = (results: MatchResult[]): MatchResult => ({
  mismatches: results.flatMap((one) => one.mismatches),
  matched: results.reduce((sum, one) => sum + one.matched, 0),
});

/** A pattern that does not compile is a mistake in the file, so it is found before running anything. */
export function checkPatterns(expected: unknown): void {
  if (typeof expected === 'string') {
    const pattern = PATTERN.exec(expected);
    if (pattern) new RegExp(pattern[1] ?? '', pattern[2]);
  } else if (typeof expected === 'object' && expected !== null) {
    for (const value of Object.values(expected)) checkPatterns(value);
  }
}
