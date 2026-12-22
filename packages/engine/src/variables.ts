import type { ConnectionConfig, Outgoing } from '@socket-tester/schema';
import { EngineError } from './failure.ts';

export interface VariableSource {
  get(name: string): { value: string; secret: boolean } | undefined;
}

/** Capital letters only, so `$SYS/#` in MQTT or a price in a message are left alone unless they exist. */
const NAME = /\$([A-Z][A-Z0-9_]*)/g;

type Fill = (text: string) => string;

/** Replaces `$NAME` with its value. Names that do not exist stay as they are. */
export function filler(source: VariableSource): Fill {
  return (text) => text.replace(NAME, (whole, name: string) => source.get(name)?.value ?? whole);
}

/** The same, but secrets keep their name. This is what goes into the log. */
export function visibleFiller(source: VariableSource): Fill {
  return (text) =>
    text.replace(NAME, (whole, name: string) => {
      const variable = source.get(name);
      return variable && !variable.secret ? variable.value : whole;
    });
}

/** The ones that appear in `value`, to take them somewhere else. */
export function usedVariables(value: unknown, source: VariableSource) {
  const used = new Map<string, { value: string; secret: boolean }>();
  for (const [, name = ''] of JSON.stringify(value).matchAll(NAME)) {
    const variable = source.get(name);
    if (variable) used.set(name, { value: variable.value, secret: variable.secret });
  }
  return used;
}

export function fillMessage(message: Outgoing, fill: Fill): Outgoing {
  switch (message.kind) {
    case 'text':
      return { ...message, data: fill(message.data) };
    case 'binary':
      return message;
    case 'event':
      return { ...message, args: fillDeep(message.args, fill) };
    case 'publish':
      return {
        ...message,
        topic: fill(message.topic),
        data: message.encoding === 'text' ? fill(message.data) : message.data,
        properties: fillDeep(message.properties, fill),
      };
    default:
      return { ...message, topic: fill(message.topic) };
  }
}

/** The same, but a name without a value is a mistake. */
export function strictFiller(source: VariableSource): Fill {
  return (text) =>
    text.replace(NAME, (_whole, name: string) => {
      const variable = source.get(name);
      if (!variable) throw new EngineError('MISSING_VARIABLE', `The variable $${name} has no value.`);
      return variable.value;
    });
}

/** The settings with their variables in place, ready to connect with. */
export function fillConfig(config: ConnectionConfig, source: VariableSource): ConnectionConfig {
  const strict = strictFiller(source);
  const filled = { ...config, url: fillUrl(config.url, strict), headers: fillDeep(config.headers, strict) };
  switch (filled.protocol) {
    case 'websocket':
      return { ...filled, subprotocols: filled.subprotocols.map(strict) };
    case 'socketio':
      return { ...filled, auth: fillDeep(filled.auth, strict) };
    case 'sse':
      return filled;
    case 'mqtt': {
      const fill = filler(source);
      const subscriptions = filled.subscriptions.map((one) => ({ ...one, topic: fill(one.topic) }));
      return {
        ...filled,
        username: strict(filled.username),
        password: strict(filled.password),
        subscriptions,
      };
    }
    case 'amqp':
      return { ...filled, username: strict(filled.username), password: strict(filled.password) };
  }
}

/** A value inside the query is escaped, so a `&` in a token does not become another parameter. */
function fillUrl(url: string, fill: Fill): string {
  const start = url.indexOf('?');
  if (start < 0) return fill(url);
  const query = url.slice(start).replace(NAME, (whole) => encodeURIComponent(fill(whole)));
  return fill(url.slice(0, start)) + query;
}

function fillDeep<T>(value: T, fill: Fill): T {
  if (typeof value === 'string') return fill(value) as T;
  if (Array.isArray(value)) return value.map((item) => fillDeep(item, fill)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillDeep(item, fill)])) as T;
  }
  return value;
}
