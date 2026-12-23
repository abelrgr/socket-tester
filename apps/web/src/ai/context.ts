import type { ConnectionSnapshot, MessageRecord } from '@socket-tester/schema';
import { HIDDEN, hideSecrets, isSecretName } from './secrets.ts';

const MAX_MESSAGES = 60;
/** The ones around the message that is open, which is usually what the question is about. */
const AROUND = 20;
const MAX_CHARS = 1_500;

export interface Context {
  /** Exactly what is sent, so it can be read before asking. */
  text: string;
  messages: number;
  hidden: number;
}

export function buildContext(
  { config, state, steps, failure }: Pick<ConnectionSnapshot, 'config' | 'state' | 'steps' | 'failure'>,
  items: MessageRecord[],
  selected: number | null,
): Context {
  let hidden = 0;
  const clean = (text: string) => {
    const result = hideSecrets(text);
    hidden += result.hidden;
    return result.text;
  };
  const lines = [`protocol: ${config.protocol}`, `address: ${clean(config.url)}`, `state: ${state}`];
  for (const [name, value] of Object.entries(config.headers)) {
    const isSecret = isSecretName(name) && !/^\$[A-Z][A-Z0-9_]*$/.test(value);
    if (isSecret) hidden++;
    lines.push(`header ${name}: ${isSecret ? HIDDEN : clean(value)}`);
  }
  if (failure) lines.push(`failure: ${clean(failure.message)} (${failure.code})`);
  if (state !== 'open')
    for (const { name, status, detail } of steps)
      lines.push(`step ${name}: ${status}${detail ? `, ${clean(detail)}` : ''}`);

  const chosen = choose(items, selected);
  const before = items.length - chosen.length;
  if (before > 0) lines.push(`(${before} other messages of this session are not here)`);
  lines.push('', 'messages:');
  const first = chosen[0]?.at ?? 0;
  for (const message of chosen) {
    const { seq, at, direction, event, topic, kind, data, rttMs } = message;
    const name = topic ?? event;
    // Cleaned before it is cut, or half of a secret could be left.
    const whole = kind === 'binary' ? `(binary, ${message.size} bytes)` : clean(data);
    const shown = whole.length > MAX_CHARS ? `${whole.slice(0, MAX_CHARS)}… (cut)` : whole;
    const who = { in: 'received', out: 'sent', system: 'session' }[direction];
    lines.push(
      `#${seq}${seq === selected ? ' (selected)' : ''} +${Math.round(at - first)}ms ${who}${name ? ` ${name}` : ''} ${shown}${rttMs === undefined ? '' : ` (answered in ${Math.round(rttMs)}ms)`}`,
    );
  }
  return { text: lines.join('\n'), messages: chosen.length, hidden };
}

function choose(items: MessageRecord[], selected: number | null): MessageRecord[] {
  const place = selected === null ? -1 : items.findIndex((one) => one.seq === selected);
  if (place < 0 || place >= items.length - MAX_MESSAGES) return items.slice(-MAX_MESSAGES);
  const around = items.slice(Math.max(0, place - AROUND), place + AROUND);
  return [...around, ...items.slice(-(MAX_MESSAGES - around.length))];
}
