import type { MessageRecord } from '@socket-tester/schema';
import { stringify } from 'yaml';
import { bodyOf, isObject, typeOf } from './message.ts';

/** An answer without an id has to come this soon to be the answer. */
const ANSWER_MS = 2_000;
const MAX_RULES = 40;
const KIND_FIELDS = ['type', 'event', 'action', 'op'];
/** Too common to say that one value comes from the other. */
const TOO_SIMPLE = new Set<unknown>(['', 0, 1, true, false, null]);

/**
 * A first version to work from: what your app sent becomes `when`, the answer it got becomes `reply`, and what the
 * server sent by itself becomes `every`.
 */
export function mockFrom(name: string, recorded: MessageRecord[]): string {
  const messages = recorded.filter((one) => one.direction !== 'system' && one.kind === 'text');
  const answered = new Set<MessageRecord>();
  const rules: object[] = [];
  const seen = new Set<string>();
  for (const [index, sent] of messages.entries()) {
    if (sent.direction !== 'out') continue;
    const reply = answerTo(sent, messages.slice(index + 1), answered);
    if (!reply) continue;
    answered.add(reply);
    const when = whenOf(sent);
    const id = JSON.stringify(when);
    if (seen.has(id) || rules.length >= MAX_RULES) continue;
    seen.add(id);
    const after = Math.round(reply.at - sent.at);
    rules.push({
      when,
      reply: withFields(bodyOf(reply), bodyOf(sent)),
      ...(after >= 5 && { after: `${after}ms` }),
    });
  }

  const alone = Map.groupBy(
    messages.filter((one) => one.direction === 'in' && !answered.has(one)),
    typeOf,
  );
  const answerTypes = new Set([...answered].map(typeOf));
  for (const [type, all] of alone) {
    const [first, last] = [all[0], all.at(-1)];
    // Said once, or like an answer that came late: it is not something that the server repeats.
    if (!first || !last || all.length < 2 || answerTypes.has(type) || rules.length >= MAX_RULES) continue;
    const every = Math.max(10, Math.round((last.at - first.at) / (all.length - 1)));
    rules.push({ every: inTime(every), send: bodyOf(first) });
  }
  if (rules.length === 0) rules.push({ when: { type: 'ping' }, reply: { type: 'pong', id: '$id' } });
  return stringify({ name, rules }, { lineWidth: 110 });
}

function answerTo(sent: MessageRecord, later: MessageRecord[], taken: Set<MessageRecord>) {
  const isFree = (one: MessageRecord) => one.direction === 'in' && !taken.has(one);
  const body = bodyOf(sent);
  const id = isObject(body) ? body.id : undefined;
  if (id !== undefined) {
    return later.find((one) => {
      const reply = isFree(one) && bodyOf(one);
      return isObject(reply) && reply.id === id;
    });
  }
  const next = later.find(isFree);
  return next && next.at - sent.at <= ANSWER_MS ? next : undefined;
}

function whenOf(sent: MessageRecord): object {
  const body = bodyOf(sent);
  if (!isObject(body)) return { data: body };
  const field = KIND_FIELDS.find((key) => typeof body[key] === 'string');
  if (field) return { [field]: body[field] };
  // Without a kind, having the same fields is the best sign that it is the same request.
  return Object.fromEntries(Object.keys(body).map((key) => [key, '<any>']));
}

/** A value that comes from the request is written as `$field`, so the next request gets its own. */
function withFields(reply: unknown, sent: unknown): unknown {
  if (!isObject(reply) || !isObject(sent)) return reply;
  return Object.fromEntries(
    Object.entries(reply).map(([key, value]) => {
      if (KIND_FIELDS.includes(key) || typeof value === 'object' || TOO_SIMPLE.has(value))
        return [key, value];
      const from = sent[key] === value ? key : Object.keys(sent).find((one) => sent[one] === value);
      return [key, from && !KIND_FIELDS.includes(from) ? `$${from}` : value];
    }),
  );
}

const inTime = (ms: number) => (ms >= 1_000 ? `${Number((ms / 1_000).toFixed(1))}s` : `${ms}ms`);
