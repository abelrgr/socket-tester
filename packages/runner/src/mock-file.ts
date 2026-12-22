import { randomInt, randomUUID } from 'node:crypto';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { isObject } from './message.ts';
import { duration, expected, FileError, openYaml } from './yaml-file.ts';

const MAX_RULES = 200;
const MIN_EVERY_MS = 10;

const answer = z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]);
const chance = z
  .string()
  .regex(/^\d{1,3}(\.\d+)?%$/, 'Write a part like 10%')
  .transform((text) => Number.parseFloat(text) / 100)
  .refine((share) => share <= 1, 'The most is 100%');

const whenSchema = z
  .strictObject({
    /** `connect`, or what the message has to look like. */
    when: z.union([z.literal('connect'), expected], 'Write connect, or what the message looks like'),
    /** One answer. For several, write `replies`. */
    reply: answer.optional(),
    replies: z.array(answer).min(1).max(100).optional(),
    after: duration.default(0),
    /** Another answer now and then, to see how your app takes it. */
    sometimes: z.strictObject({ chance, reply: answer }).optional(),
    off: z.boolean().default(false),
  })
  .refine((rule) => (rule.reply === undefined) !== (rule.replies === undefined), 'Write reply or replies');
const everySchema = z.strictObject({
  every: duration.refine((ms) => ms >= MIN_EVERY_MS, 'The shortest time is 10ms'),
  send: answer,
  off: z.boolean().default(false),
});

export interface WhenRule {
  kind: 'when';
  when: 'connect' | Record<string, unknown>;
  replies: unknown[];
  after: number;
  sometimes: { chance: number; reply: unknown } | null;
  isOff: boolean;
}
export interface EveryRule {
  kind: 'every';
  every: number;
  send: unknown;
  isOff: boolean;
}
export interface MockFile {
  name: string;
  rules: (WhenRule | EveryRule)[];
}

export function parseMock(text: string, fallbackName: string): MockFile {
  const { document, lineOf, check } = openYaml(text);
  const top = check(
    z.strictObject({
      name: z.string().max(300).optional(),
      rules: z.array(z.record(z.string(), z.unknown()), 'Write a list of rules').max(MAX_RULES),
    }),
    document.toJS() ?? {},
    [],
  );
  const rules = top.rules.map((rule, index): WhenRule | EveryRule => {
    const path = ['rules', index];
    if ('when' in rule) {
      const { when, reply, replies, after, sometimes, off } = check(whenSchema, rule, path);
      return {
        kind: 'when',
        when,
        replies: replies ?? [reply],
        after,
        sometimes: sometimes ?? null,
        isOff: off,
      };
    }
    if ('every' in rule) {
      const { every, send, off } = check(everySchema, rule, path);
      return { kind: 'every', every, send, isOff: off };
    }
    throw new FileError('Each rule starts with when or every', lineOf(path));
  });
  return { name: top.name ?? fallbackName, rules };
}

/** Turns a rule on or off and leaves the rest of the file as it was, comments too. */
export function switchRule(text: string, index: number, isOff: boolean): string {
  const document = parseDocument(text);
  if (!document.hasIn(['rules', index])) throw new FileError('That rule does not exist', null);
  if (isOff) document.setIn(['rules', index, 'off'], true);
  else document.deleteIn(['rules', index, 'off']);
  return document.toString({ flowCollectionPadding: true, lineWidth: 110 });
}

/** In one line, for the list of rules. */
export function inShort(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inShort).join(', ')}]`;
  if (!isObject(value)) return String(value);
  return `{ ${Object.entries(value)
    .map(([key, one]) => `${key}: ${inShort(one)}`)
    .join(', ')} }`;
}

const FIELD = /\$([A-Za-z_][\w-]*(?:\.[\w-]+|\[\d+\])*)/;
const WHOLE = new RegExp(`^${FIELD.source}$`);
const INSIDE = new RegExp(FIELD.source, 'g');
const MADE_UP = /<(uuid|now|count|number(?: -?\d+(?:\.\d+)? -?\d+(?:\.\d+)?)?|one of [^<>]+)>/g;
/** Left out of an object, because the message that is being answered does not have that field. */
const MISSING = Symbol('missing');

/**
 * Puts the real values in an answer. `$id` is a field of the message that arrived, and it keeps its type.
 * `<uuid>`, `<now>`, `<count>`, `<number 1 90>` and `<one of paid, shipped>` are made up each time.
 */
export function fillAnswer(answer: unknown, message: unknown, count: number): unknown {
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') return fillText(value, message, count);
    if (Array.isArray(value)) return value.map(fill).map((one) => (one === MISSING ? null : one));
    if (!isObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, one]) => [key, fill(one)] as const)
        .filter(([, one]) => one !== MISSING),
    );
  };
  const filled = fill(answer);
  return filled === MISSING ? '' : filled;
}

function fillText(text: string, message: unknown, count: number): unknown {
  const field = WHOLE.exec(text)?.[1];
  if (field) return fieldOf(message, field) ?? MISSING;
  const [made] = text.match(MADE_UP) ?? [];
  if (made === text) return makeUp(text.slice(1, -1), count);
  return text
    .replace(MADE_UP, (_all, what: string) => String(makeUp(what, count)))
    .replace(INSIDE, (all, path: string) => {
      const value = fieldOf(message, path);
      if (value === undefined) return all;
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    });
}

function fieldOf(message: unknown, path: string): unknown {
  let value = message;
  for (const key of path.split(/[.[\]]+/).filter(Boolean)) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function makeUp(what: string, count: number): unknown {
  const [kind = '', ...rest] = what.split(' ');
  if (kind === 'uuid') return randomUUID();
  if (kind === 'now') return new Date().toISOString();
  if (kind === 'count') return count;
  if (kind === 'one') {
    const options = rest.slice(1).join(' ').split(',');
    return (options[randomInt(options.length)] ?? '').trim();
  }
  const [from = 0, to = 100] = rest.map(Number);
  const value = from + Math.random() * (to - from);
  // As many decimals as the limits have, so a price looks like a price.
  const decimals = Math.max(0, ...rest.map((one) => one.split('.')[1]?.length ?? 0));
  return Number(value.toFixed(decimals));
}
