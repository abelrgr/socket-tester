import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { MockEvent, MockFault, MockRuleInfo } from '@socket-tester/schema';
import { type WebSocket, WebSocketServer } from 'ws';
import { match } from './match.ts';
import { isObject } from './message.ts';
import { type EveryRule, fillAnswer, inShort, type MockFile, type WhenRule } from './mock-file.ts';

const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;
/** Past this a client is not reading, so it gets no more until it does. */
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
const MAX_EVENTS = 50;
const MAX_SHOWN_CHARS = 200;
const RESTART_MS = 5_000;
const FLOOD = 5_000;
const FLOOD_MS = 1_000;
const FLOOD_TICK_MS = 20;
/** The counters move with every message, but nobody can read them that fast. */
const CHANGE_MS = 250;

export type MockState = 'running' | 'stopped' | 'restarting' | 'silent';

export interface MockSnapshot {
  state: MockState;
  clients: number;
  rules: MockRuleInfo[];
  events: MockEvent[];
}

/** A WebSocket server that answers what its file says, and that can be broken on purpose. */
export class MockServer extends EventEmitter<{ change: [] }> {
  readonly #server = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
    // Your app may ask for a subprotocol, and it would not connect without one.
    handleProtocols: (offered) => [...offered][0] ?? false,
  });
  #file: MockFile;
  #state: MockState = 'running';
  #counts: number[];
  #events: MockEvent[] = [];
  #timers: NodeJS.Timeout[] = [];
  #restart: NodeJS.Timeout | undefined;
  #flood: NodeJS.Timeout | undefined;
  #change: NodeJS.Timeout | undefined;
  readonly #delayed = new Set<NodeJS.Timeout>();
  /** The last thing it said, which is what gets broken or repeated. */
  #sample: string | undefined;

  constructor(file: MockFile) {
    super();
    this.#file = file;
    this.#counts = file.rules.map(() => 0);
  }

  get clients(): number {
    return this.#server.clients.size;
  }

  /** Uses another version of the file without losing the clients. */
  load(file: MockFile): void {
    if (file.rules.length !== this.#file.rules.length) this.#counts = file.rules.map(() => 0);
    this.#file = file;
    this.#schedule();
    this.#changed();
  }

  snapshot(): MockSnapshot {
    return {
      state: this.#state,
      clients: this.clients,
      rules: this.#file.rules.map((rule, index) => ({
        kind: rule.kind,
        ...describe(rule),
        count: this.#counts[index] ?? 0,
        isOff: rule.isOff,
      })),
      events: this.#events,
    };
  }

  /** False when nobody can come in right now. */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    if (this.#state === 'stopped' || this.#state === 'restarting') return false;
    this.#server.handleUpgrade(request, socket, head, (client) => this.#welcome(client));
    return true;
  }

  start(): void {
    if (this.#state === 'running') return;
    clearTimeout(this.#restart);
    this.#state = 'running';
    this.#note({ kind: 'started' });
  }

  stop(): void {
    if (this.#state === 'stopped') return;
    clearTimeout(this.#restart);
    this.#state = 'stopped';
    this.#note({ kind: 'stopped' });
    this.#closeAll(1001, 'The mock server was stopped');
  }

  /** Breaks it on purpose. */
  break(fault: MockFault): void {
    if (this.#state === 'stopped') return;
    const count = this.clients;
    switch (fault) {
      case 'drop':
        this.#note({ kind: 'dropped', count });
        for (const client of this.#server.clients) client.terminate();
        break;
      case 'restart':
        clearTimeout(this.#restart);
        this.#state = 'restarting';
        this.#note({ kind: 'restarting', count });
        this.#closeAll(1012, 'Service restart');
        this.#restart = setTimeout(() => {
          this.#state = 'running';
          this.#note({ kind: 'back' });
        }, RESTART_MS);
        break;
      case 'silent':
        if (this.#state !== 'running') return;
        this.#state = 'silent';
        this.#note({ kind: 'silent' });
        break;
      case 'answer':
        if (this.#state !== 'silent') return;
        this.#state = 'running';
        this.#note({ kind: 'answering' });
        break;
      case 'broken': {
        const wrong = brokenVersions(this.#sample ?? '{"type":"example","id":1}');
        for (const client of this.#server.clients) for (const text of wrong) client.send(text);
        this.#note({ kind: 'broken', count: wrong.length });
        break;
      }
      case 'flood':
        this.#startFlood();
        break;
    }
  }

  dispose(): void {
    clearTimeout(this.#restart);
    clearTimeout(this.#change);
    clearInterval(this.#flood);
    for (const timer of [...this.#timers, ...this.#delayed]) clearTimeout(timer);
    this.#timers = [];
    this.#delayed.clear();
    this.removeAllListeners();
    for (const client of this.#server.clients) client.terminate();
    this.#server.close();
  }

  #welcome(client: WebSocket): void {
    // Without a listener an error here would stop the whole server.
    client.on('error', () => client.terminate());
    client.once('close', () => {
      this.#note({ kind: 'left', count: this.clients });
      if (this.clients === 0) this.#schedule();
    });
    client.on('message', (data, isBinary) => {
      if (this.#state === 'silent') return;
      this.#answer(client, isBinary ? toBase64(data) : data.toString());
    });
    this.#note({ kind: 'connected', count: this.clients });
    if (this.clients === 1) this.#schedule();
    for (const [index, rule] of this.#file.rules.entries()) {
      if (rule.kind === 'when' && rule.when === 'connect' && !rule.isOff) this.#use(index, rule, client, {});
    }
  }

  /** The first rule that fits is the one that answers. */
  #answer(client: WebSocket, text: string): void {
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON. Rules can look at it as `data`.
    }
    const subject = isObject(body) ? body : { data: body };
    for (const [index, rule] of this.#file.rules.entries()) {
      if (rule.kind !== 'when' || rule.isOff || rule.when === 'connect') continue;
      if (match(rule.when, subject).mismatches.length > 0) continue;
      this.#use(index, rule, client, subject);
      return;
    }
    this.#note({ kind: 'unanswered', text: text.slice(0, MAX_SHOWN_CHARS) });
  }

  #use(index: number, rule: WhenRule, client: WebSocket, message: unknown): void {
    const count = this.#count(index);
    const { sometimes } = rule;
    const isOther = sometimes !== null && Math.random() < sometimes.chance;
    const answers = isOther ? [sometimes.reply] : rule.replies;
    const send = () => {
      for (const answer of answers) this.#say(client, toText(fillAnswer(answer, message, count)));
    };
    if (rule.after === 0) return send();
    const timer = setTimeout(() => {
      this.#delayed.delete(timer);
      send();
    }, rule.after);
    this.#delayed.add(timer);
  }

  #say(client: WebSocket, text: string): void {
    if (this.#state === 'silent' || client.readyState !== client.OPEN) return;
    if (client.bufferedAmount > MAX_QUEUED_BYTES) return;
    this.#sample = text;
    client.send(text);
  }

  /** The rules that send by themselves only work while there is somebody listening. */
  #schedule(): void {
    for (const timer of this.#timers) clearInterval(timer);
    this.#timers = [];
    if (this.clients === 0) return;
    for (const [index, rule] of this.#file.rules.entries()) {
      if (rule.kind !== 'every' || rule.isOff) continue;
      const send = () => {
        if (this.#state !== 'running') return;
        const text = toText(fillAnswer(rule.send, {}, this.#count(index)));
        for (const client of this.#server.clients) this.#say(client, text);
      };
      this.#timers.push(setInterval(send, rule.every));
    }
  }

  /** Shared between the clients, so the number is the same with one or with a hundred. */
  #startFlood(): void {
    const clients = [...this.#server.clients];
    clearInterval(this.#flood);
    this.#note({ kind: 'flood', count: clients.length > 0 ? FLOOD : 0 });
    if (clients.length === 0) return;
    const text = this.#sample ?? '{"type":"example"}';
    const start = performance.now();
    let sent = 0;
    this.#flood = setInterval(() => {
      const due = Math.min(FLOOD, Math.ceil(((performance.now() - start) / FLOOD_MS) * FLOOD));
      for (; sent < due; sent++) {
        const client = clients[sent % clients.length];
        if (client) this.#say(client, text);
      }
      if (sent >= FLOOD) clearInterval(this.#flood);
    }, FLOOD_TICK_MS);
  }

  #closeAll(code: number, reason: string): void {
    for (const client of this.#server.clients) {
      client.close(code, reason);
      const timer = setTimeout(() => {
        this.#delayed.delete(timer);
        client.terminate();
      }, 1_000);
      this.#delayed.add(timer);
    }
  }

  #count(index: number): number {
    const count = (this.#counts[index] ?? 0) + 1;
    this.#counts[index] = count;
    this.#changed();
    return count;
  }

  #note(event: Omit<MockEvent, 'at'>): void {
    const [last] = this.#events;
    // A message that nobody answers can come a thousand times. One line is enough.
    const repeated = last?.kind === event.kind && last.text === event.text;
    if (repeated && event.kind === 'unanswered') {
      this.#events = [{ ...last, at: Date.now(), count: (last.count ?? 1) + 1 }, ...this.#events.slice(1)];
    } else if (repeated && (event.kind === 'connected' || event.kind === 'left')) {
      this.#events = [{ at: Date.now(), ...event }, ...this.#events.slice(1)];
    } else this.#events = [{ at: Date.now(), ...event }, ...this.#events].slice(0, MAX_EVENTS);
    this.#changed();
  }

  #changed(): void {
    this.#change ??= setTimeout(() => {
      this.#change = undefined;
      this.emit('change');
    }, CHANGE_MS);
  }
}

function describe(rule: WhenRule | EveryRule): { when: string; answer: string } {
  if (rule.kind === 'every') return { when: seconds(rule.every), answer: inShort(rule.send) };
  const when =
    rule.when === 'connect'
      ? 'connect'
      : Object.entries(rule.when)
          .map(([key, value]) => `${key} = ${inShort(value)}`)
          .join(', ');
  return { when, answer: rule.replies.map(inShort).join('  ') };
}

const seconds = (ms: number) => (ms % 1_000 === 0 ? `${ms / 1_000} s` : `${ms} ms`);
const toText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
const toBase64 = (data: unknown) =>
  (Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer)).toString('base64');

/** Cut in half, with every type wrong, and empty. */
function brokenVersions(text: string): string[] {
  const cut = text.slice(0, Math.max(1, Math.floor(text.length / 2)));
  let wrong = '[]';
  try {
    const body: unknown = JSON.parse(text);
    if (isObject(body)) {
      const swap = (value: unknown) =>
        typeof value === 'string' ? value.length : value === null ? {} : String(value);
      wrong = JSON.stringify(Object.fromEntries(Object.entries(body).map(([key, one]) => [key, swap(one)])));
    }
  } catch {
    // It was not JSON, so an empty list is wrong enough.
  }
  return [cut, wrong, ''];
}
