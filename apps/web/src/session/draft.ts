import type { MessageRecord, Outgoing, Protocol } from '@socket-tester/schema';
import { create } from 'zustand';

/** What is written in the box, for one session. Kept when the person looks at another one. */
export interface Draft {
  kind: 'text' | 'binary';
  data: string;
  /** Socket.IO event, MQTT topic or AMQP routing key. */
  name: string;
  exchange: string;
  qos: 0 | 1 | 2;
  retain: boolean;
  ack: boolean;
}

export const EMPTY: Draft = {
  kind: 'text',
  data: '',
  name: '',
  exchange: '',
  qos: 0,
  retain: false,
  ack: false,
};

interface Drafts {
  drafts: Record<string, Draft>;
  change: (id: string, part: Partial<Draft>) => void;
  edit: (id: string, message: MessageRecord) => void;
}

export const useDraft = create<Drafts>()((set) => ({
  drafts: {},
  change: (id, part) =>
    set(({ drafts }) => ({ drafts: { ...drafts, [id]: { ...EMPTY, ...drafts[id], ...part } } })),
  edit: (id, message) => {
    const { qos, retain, exchange } = message.meta ?? {};
    const draft: Draft = {
      kind: message.kind === 'binary' ? 'binary' : 'text',
      data: message.kind === 'binary' ? toHex(message.data) : message.data,
      name: message.topic ?? message.event ?? '',
      exchange: typeof exchange === 'string' ? exchange : '',
      qos: qos === 1 || qos === 2 ? qos : 0,
      retain: retain === true,
      ack: false,
    };
    set(({ drafts }) => ({ drafts: { ...drafts, [id]: draft } }));
    requestAnimationFrame(() => document.getElementById('composer')?.scrollIntoView({ block: 'nearest' }));
  },
}));

const toHex = (base64: string) =>
  [...atob(base64)].map((letter) => letter.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');

function fromHex(text: string): string {
  const clean = text.replace(/0x|[\s,]/gi, '');
  if (clean.length % 2 !== 0 || /[^0-9a-f]/i.test(clean)) {
    throw new Error('Write the bytes in hexadecimal, like 01 ff a0.');
  }
  return btoa(
    (clean.match(/../g) ?? []).map((pair) => String.fromCharCode(Number.parseInt(pair, 16))).join(''),
  );
}

/** Throws with something a person can act on. */
export function toMessage(protocol: Protocol, draft: Draft): Outgoing {
  const isBinary = draft.kind === 'binary';
  if (protocol === 'socketio') {
    if (draft.name.trim() === '') throw new Error('Write the name of the event.');
    let args: unknown;
    try {
      args = draft.data.trim() === '' ? [] : JSON.parse(draft.data);
    } catch {
      throw new Error('The arguments are not valid JSON.');
    }
    // One value is the usual case, so it does not need its own brackets.
    return {
      kind: 'event',
      event: draft.name.trim(),
      args: (Array.isArray(args) ? args : [args]) as never,
      ack: draft.ack,
    };
  }
  if (protocol === 'mqtt' || protocol === 'amqp') {
    if (draft.name.trim() === '') {
      throw new Error(protocol === 'mqtt' ? 'Write the topic.' : 'Write the routing key.');
    }
    return {
      kind: 'publish',
      topic: draft.name.trim(),
      data: isBinary ? fromHex(draft.data) : draft.data,
      encoding: isBinary ? 'base64' : 'text',
      qos: draft.qos,
      retain: draft.retain,
      exchange: draft.exchange.trim(),
      contentType: '',
      properties: {},
    };
  }
  return isBinary ? { kind: 'binary', data: fromHex(draft.data) } : { kind: 'text', data: draft.data };
}

export function fromMessage(message: Outgoing): Draft {
  switch (message.kind) {
    case 'text':
      return { ...EMPTY, data: message.data };
    case 'binary':
      return { ...EMPTY, kind: 'binary', data: toHex(message.data) };
    case 'event':
      return { ...EMPTY, name: message.event, ack: message.ack, data: JSON.stringify(message.args) };
    case 'publish': {
      const isBinary = message.encoding === 'base64';
      return {
        ...EMPTY,
        kind: isBinary ? 'binary' : 'text',
        data: isBinary ? toHex(message.data) : message.data,
        name: message.topic,
        exchange: message.exchange,
        qos: message.qos,
        retain: message.retain,
      };
    }
    default:
      return EMPTY;
  }
}
