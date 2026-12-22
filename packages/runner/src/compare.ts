import type { Change, ComparedMessage, CompareOptions, MessageRecord } from '@socket-tester/schema';
import { bodyOf, isObject, typeOf } from './message.ts';
import { pathText } from './run.ts';

/** They are different every time, and it never means that something is wrong. */
const ALWAYS_NEW = /^(id|uuid|guid|time|timestamp|ts|date|nonce|seq)$|(Id|_id|At|_at|Time|_time|Date|_date)$/;
const SLOWER_TIMES = 3;
const SLOWER_MS = 100;

/** Each received message of the recording next to the one of the replay that answers to the same thing. */
export function compareMessages(
  before: MessageRecord[],
  after: MessageRecord[],
  options: CompareOptions,
): ComparedMessage[] {
  const waiting = new Map<string, MessageRecord[]>();
  for (const message of after) {
    if (message.direction !== 'in') continue;
    const type = typeOf(message);
    const list = waiting.get(type);
    if (list) list.push(message);
    else waiting.set(type, [message]);
  }
  const rows = before
    .filter((message) => message.direction === 'in')
    .map((message): ComparedMessage => {
      const type = typeOf(message);
      const other = take(waiting.get(type) ?? [], message);
      const base = { seq: message.seq, type, before: message, after: other ?? null };
      if (!other) return { ...base, kind: 'missing', changes: [] };
      const changes = changesBetween(message, other, options);
      return {
        ...base,
        changes,
        kind: changes.length > 0 ? 'changed' : isSlower(message, other) ? 'slower' : 'same',
      };
    });
  const extra = [...waiting].flatMap(([type, messages]) =>
    messages.map(
      (message): ComparedMessage => ({
        seq: message.seq,
        type,
        kind: 'extra',
        changes: [],
        before: null,
        after: message,
      }),
    ),
  );
  return [...rows, ...extra];
}

/** The answer to the same request if there is one, or else the next one of its kind. */
function take(list: MessageRecord[], message: MessageRecord): MessageRecord | undefined {
  const body = bodyOf(message);
  const id = message.rttMs !== undefined && isObject(body) ? body.id : undefined;
  const index = id === undefined ? 0 : list.findIndex((one) => (bodyOf(one) as { id?: unknown })?.id === id);
  return list.splice(Math.max(0, index), 1)[0];
}

function isSlower({ rttMs: before }: MessageRecord, { rttMs: after }: MessageRecord): boolean {
  return (
    before !== undefined && after !== undefined && after > before * SLOWER_TIMES && after - before > SLOWER_MS
  );
}

function changesBetween(before: MessageRecord, after: MessageRecord, options: CompareOptions): Change[] {
  const ignored = new Set(options.ignore);
  const changes: Change[] = [];
  const kindOf = (value: unknown) =>
    Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  const visit = (a: unknown, b: unknown, path: (string | number)[]) => {
    const name = String(path.at(-1) ?? '');
    const text = pathText(path);
    if (path.length > 0 && (ignored.has(name) || ignored.has(text) || ALWAYS_NEW.test(name))) return;
    if (kindOf(a) !== kindOf(b)) {
      changes.push({ path: text, kind: 'type', before: a, after: b });
    } else if (isObject(a) && isObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const next = [...path, key];
        if (ignored.has(key) || ALWAYS_NEW.test(key)) continue;
        if (!(key in b)) changes.push({ path: pathText(next), kind: 'removed', before: a[key] });
        else if (!(key in a)) changes.push({ path: pathText(next), kind: 'added', after: b[key] });
        else visit(a[key], b[key], next);
      }
    } else if (Array.isArray(a) && Array.isArray(b)) {
      // For the shape one element is enough, because a list is as long as its data.
      const length =
        options.look === 'shape' ? Math.min(1, a.length, b.length) : Math.max(a.length, b.length);
      for (let index = 0; index < length; index++) visit(a[index], b[index], [...path, index]);
    } else if (options.look === 'values' && !Object.is(a, b)) {
      changes.push({ path: text, kind: 'value', before: a, after: b });
    }
  };
  visit(bodyOf(before), bodyOf(after), []);
  return changes;
}
