import type { ConnectionConfig, MessageRecord } from '@socket-tester/schema';
import { bodyOf, isObject, typeOf } from './message.ts';
import { makePlan } from './replay.ts';
import { withoutDefaults, writeScenario } from './scenario.ts';

const MAX_STEPS = 40;

/** One step for a message: send it, or expect one like it. */
export function stepFrom(message: MessageRecord): object {
  const body = bodyOf(message);
  const event = message.event !== undefined && { event: message.event };
  const topic = message.topic !== undefined && { topic: message.topic };
  if (message.direction === 'out') {
    if (event) return { send: { ...event, data: body, ...(message.meta?.ack === true && { ack: true }) } };
    if (topic) return { send: { ...topic, data: body } };
    return { send: isObject(body) || Array.isArray(body) ? body : message.data };
  }
  if (!isObject(body)) return { expect: { ...event, ...topic, data: body } };
  // Lists and objects inside are left out: they are long, and usually not what the test is about.
  const simple = Object.entries(body).filter(([, value]) => typeof value !== 'object' || value === null);
  return { expect: { ...event, ...topic, ...Object.fromEntries(simple) } };
}

/** A first version to work from: what was sent, and the kind of what came after each message. */
export function scenarioFrom(
  name: string,
  connect: string | ConnectionConfig,
  recorded: MessageRecord[],
  config: ConnectionConfig,
): string {
  const { compared } = makePlan(recorded, config);
  const steps: object[] = [];
  let automatic = config.onOpen.length;
  let seen = new Set<string>();
  for (const message of compared) {
    if (steps.length >= MAX_STEPS) break;
    if (message.direction === 'out') {
      seen = new Set();
      if (automatic > 0) automatic--;
      else steps.push(stepFrom(message));
      continue;
    }
    // After each message sent, the first one of each kind is enough.
    const type = typeOf(message);
    if (seen.has(type)) continue;
    seen.add(type);
    const body = bodyOf(message);
    const field = isObject(body)
      ? ['type', 'event', 'action', 'op'].find((key) => typeof body[key] === 'string')
      : undefined;
    if (message.event !== undefined) steps.push({ expect: { event: message.event } });
    else if (message.topic !== undefined) steps.push({ expect: { topic: message.topic } });
    else if (field && isObject(body)) steps.push({ expect: { [field]: body[field] } });
    else steps.push({ expect: { data: isObject(body) ? '<object>' : body } });
  }
  if (steps.length === 0) steps.push({ expect: { connection: 'open' } });
  return writeScenario({
    name,
    connect: typeof connect === 'string' ? connect : withoutDefaults(connect),
    steps,
  });
}
