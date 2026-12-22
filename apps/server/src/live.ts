import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { type Registry, type Session, SHARED } from '@socket-tester/engine';
import { refuse } from '@socket-tester/mock';
import { type LiveEvent, liveCommandSchema, type MessageRecord, type MockInfo } from '@socket-tester/schema';
import { type WebSocket, WebSocketServer } from 'ws';
import type { Doorman } from './identity.ts';
import type { Jobs } from './jobs.ts';
import type { Workspace, Workspaces } from './workspace.ts';

export const LIVE_PATH = '/api/live';
const FLUSH_MS = 50;
const STATS_MS = 500;
const HEARTBEAT_MS = 30_000;
const MAX_BATCH = 500;
const MAX_BATCH_BYTES = 1024 * 1024;
/** Past this the browser is behind. We wait for it and keep the messages where they already are. */
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
const MAX_CLIENTS_PER_OWNER = 10;
export const SIGNED_OUT = 4401;

interface Watch {
  cursor: number;
  connection: Session;
  release: () => void;
}

/** Pushes what happens to the browsers. */
export class Live {
  readonly #registry: Registry;
  readonly #doorman: Doorman;
  readonly #workspaces: Workspaces;
  readonly #server = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  readonly #clients = new Set<LiveClient>();
  readonly #heartbeat: NodeJS.Timeout;

  constructor(registry: Registry, doorman: Doorman, workspaces: Workspaces) {
    this.#workspaces = workspaces;
    this.#registry = registry;
    this.#doorman = doorman;
    this.#heartbeat = setInterval(() => {
      for (const client of this.#clients) client.checkAlive();
    }, HEARTBEAT_MS).unref();
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.#doorman.reject(request)) return refuse(socket, 403, 'Forbidden');
    const identity = this.#doorman.identify(request);
    if (!identity) return refuse(socket, 401, 'Unauthorized');
    const { owner } = identity;
    if ([...this.#clients].filter((client) => client.owner === owner).length >= MAX_CLIENTS_PER_OWNER) {
      return refuse(socket, 429, 'Too Many Requests');
    }
    this.#server.handleUpgrade(request, socket, head, (webSocket) => {
      const client = new LiveClient(webSocket, owner, this.#registry, this.#workspaces.for(owner));
      this.#clients.add(client);
      webSocket.once('close', () => this.#clients.delete(client));
    });
  }

  /** What is not in the workspace but everyone who shares it sees: recordings and scenarios. */
  libraryChanged(owner: string | null): void {
    for (const client of this.#clients)
      if (owner === null || client.owner === owner) client.send({ type: 'library' });
  }

  mockChanged(owner: string | null, mock: MockInfo): void {
    for (const client of this.#clients)
      if (owner === null || client.owner === owner) client.send({ type: 'mock', mock });
  }

  follow(jobs: Jobs): void {
    jobs.on('change', (owner, job) => {
      for (const client of this.#clients) if (client.owner === owner) client.send({ type: 'job', job });
    });
  }

  /** The password changed or the browser was signed out. */
  signOut(owner: string): void {
    for (const client of this.#clients) if (client.owner === owner) client.close(SIGNED_OUT, 'Signed out');
  }

  close(): void {
    clearInterval(this.#heartbeat);
    for (const client of this.#clients) client.close(1001, 'The server is stopping');
    this.#server.close();
  }
}

/**
 * One browser window. It never queues messages of its own: it remembers how far each session was read and takes
 * the next ones from the log when the browser is ready. A slow browser costs no memory, and it is told how many
 * messages it missed.
 */
class LiveClient {
  readonly owner: string;
  readonly #socket: WebSocket;
  readonly #registry: Registry;
  readonly #workspace: Workspace;
  readonly #watches = new Map<string, Watch>();
  readonly #changed = new Set<Session>();
  readonly #listeners = new Map<Session, { change: () => void; message: () => void }>();
  #timer: NodeJS.Timeout | undefined;
  #statsAt = 0;
  #alive = true;

  constructor(socket: WebSocket, owner: string, registry: Registry, workspace: Workspace) {
    this.#workspace = workspace;
    workspace.on('change', this.#onWorkspace);
    this.#socket = socket;
    this.owner = owner;
    this.#registry = registry;
    registry.on('added', this.#onAdded);
    registry.on('removed', this.#onRemoved);
    for (const connection of registry.list(owner)) {
      this.#follow(connection);
      this.send({ type: 'connection', connection: connection.snapshot() });
    }
    this.send({ type: 'ready' });
    socket.on('message', (data) => this.#command(data.toString()));
    socket.on('pong', () => {
      this.#alive = true;
    });
    socket.on('error', () => socket.terminate());
    socket.once('close', () => this.#dispose());
  }

  checkAlive(): void {
    if (!this.#alive) return this.#socket.terminate();
    this.#alive = false;
    this.#socket.ping();
  }

  close(code: number, reason: string): void {
    this.#socket.close(code, reason);
    setTimeout(() => this.#socket.terminate(), 1_000).unref();
  }

  readonly #onWorkspace = () => this.send({ type: 'workspace' });

  readonly #onAdded = (owner: string, connection: Session) => {
    if (owner !== this.owner && owner !== SHARED) return;
    this.#follow(connection);
    this.#changed.add(connection);
    this.#schedule(FLUSH_MS);
  };

  readonly #onRemoved = (owner: string, id: string) => {
    if (owner !== this.owner && owner !== SHARED) return;
    this.#unwatch(id);
    for (const connection of this.#listeners.keys()) if (connection.id === id) this.#unfollow(connection);
    this.send({ type: 'removed', id });
  };

  #follow(connection: Session): void {
    const change = () => {
      this.#changed.add(connection);
      this.#schedule(FLUSH_MS);
    };
    const message = () => {
      if (this.#watches.has(connection.id)) this.#schedule(FLUSH_MS);
    };
    this.#listeners.set(connection, { change, message });
    connection.on('change', change);
    connection.on('message', message);
  }

  #unfollow(connection: Session): void {
    const listeners = this.#listeners.get(connection);
    if (!listeners) return;
    connection.off('change', listeners.change);
    connection.off('message', listeners.message);
    this.#listeners.delete(connection);
    this.#changed.delete(connection);
  }

  #command(text: string): void {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const command = liveCommandSchema.safeParse(json);
    if (!command.success) return this.send({ type: 'error', message: 'Unknown command.' });
    const { id } = command.data;
    this.#unwatch(id);
    if (command.data.type === 'unwatch') return;
    const connection = this.#registry.get(this.owner, id);
    const release = this.#registry.watch(this.owner, id);
    if (!connection || !release)
      return this.send({ type: 'error', message: 'That connection does not exist.' });
    this.#watches.set(id, { cursor: command.data.after, connection, release });
    this.#schedule(0);
  }

  #unwatch(id: string): void {
    this.#watches.get(id)?.release();
    this.#watches.delete(id);
  }

  #schedule(ms: number): void {
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.#flush();
    }, ms);
  }

  #flush(): void {
    if (this.#socket.readyState !== this.#socket.OPEN) return;
    if (this.#socket.bufferedAmount > MAX_QUEUED_BYTES) return this.#schedule(FLUSH_MS * 2);
    let more = false;
    let busy = false;
    for (const [id, watch] of this.#watches) {
      const { log } = watch.connection;
      if (watch.cursor >= log.lastSeq) continue;
      busy = true;
      const messages = takeBatch(log.after(watch.cursor, MAX_BATCH));
      const missed = Math.max(0, log.firstSeq - 1 - watch.cursor);
      watch.cursor = messages.at(-1)?.seq ?? log.lastSeq;
      more ||= watch.cursor < log.lastSeq;
      this.send({ type: 'messages', id, messages, missed });
    }
    // The counters move with every message, but nobody can read them that fast.
    if (busy && Date.now() - this.#statsAt >= STATS_MS) {
      this.#statsAt = Date.now();
      for (const watch of this.#watches.values()) this.#changed.add(watch.connection);
    }
    for (const connection of this.#changed) {
      this.send({ type: 'connection', connection: connection.snapshot() });
    }
    this.#changed.clear();
    if (more) this.#schedule(0);
    else if (busy) this.#settle();
  }

  /** Sends the final counters once the traffic stops. */
  #settle(): void {
    if (Date.now() === this.#statsAt) return;
    clearTimeout(this.#settling);
    this.#settling = setTimeout(() => {
      for (const watch of this.#watches.values()) this.#changed.add(watch.connection);
      this.#schedule(0);
    }, STATS_MS);
  }
  #settling: NodeJS.Timeout | undefined;

  send(event: LiveEvent): void {
    if (this.#socket.readyState === this.#socket.OPEN) this.#socket.send(JSON.stringify(event));
  }

  #dispose(): void {
    clearTimeout(this.#timer);
    clearTimeout(this.#settling);
    this.#workspace.off('change', this.#onWorkspace);
    this.#registry.off('added', this.#onAdded);
    this.#registry.off('removed', this.#onRemoved);
    for (const id of [...this.#watches.keys()]) this.#unwatch(id);
    for (const connection of [...this.#listeners.keys()]) this.#unfollow(connection);
  }
}

/** Always at least one message, even if that one alone is over the limit. */
function takeBatch(messages: MessageRecord[]): MessageRecord[] {
  let bytes = 0;
  const end = messages.findIndex((message, index) => {
    bytes += message.data.length;
    return index > 0 && bytes > MAX_BATCH_BYTES;
  });
  return end < 0 ? messages : messages.slice(0, end);
}
