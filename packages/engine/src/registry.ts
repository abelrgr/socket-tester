import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ConnectionConfig } from '@socket-tester/schema';
import { Connection, type ConnectionOptions, DEFAULT_LIMITS, type EngineLimits } from './connection.ts';
import { EngineError } from './failure.ts';
import type { NetworkPolicy } from './policy.ts';

export interface RegistryOptions {
  policy: NetworkPolicy;
  limits?: EngineLimits;
  maxPerOwner: number;
  maxTotal: number;
  /** A session nobody looks at for this long is deleted, so forgotten ones do not pile up. */
  idleMs: number;
}

interface Entry {
  owner: string;
  connection: Connection;
  watchers: number;
  seenAt: number;
}

interface Events {
  added: [owner: string, connection: Connection];
  removed: [owner: string, id: string];
}

/** Every live session and who it belongs to. A person can only reach their own. */
export class Registry extends EventEmitter<Events> {
  readonly #options: RegistryOptions;
  readonly #entries = new Map<string, Entry>();
  readonly #sweeper: NodeJS.Timeout;

  constructor(options: RegistryOptions) {
    super();
    this.#options = options;
    this.#sweeper = setInterval(() => this.#sweep(), Math.min(60_000, options.idleMs)).unref();
  }

  get size(): number {
    return this.#entries.size;
  }

  create(
    owner: string,
    config: ConnectionConfig,
    extra: Pick<ConnectionOptions, 'variables' | 'environment' | 'renew'> = {},
  ): Connection {
    const { maxPerOwner, maxTotal, policy, limits } = this.#options;
    if (this.list(owner).length >= maxPerOwner) {
      throw new EngineError('TOO_MANY', `You already have ${maxPerOwner} connections. Close one first.`);
    }
    if (this.size >= maxTotal) {
      throw new EngineError('SERVER_FULL', 'This server has no room for more connections right now.');
    }
    const connection = new Connection(randomUUID(), config, {
      policy,
      limits: limits ?? DEFAULT_LIMITS,
      ...extra,
    });
    this.#entries.set(connection.id, { owner, connection, watchers: 0, seenAt: Date.now() });
    this.emit('added', owner, connection);
    connection.open();
    return connection;
  }

  list(owner: string): Connection[] {
    return [...this.#entries.values()]
      .filter((entry) => entry.owner === owner)
      .map((entry) => entry.connection);
  }

  get(owner: string, id: string): Connection | undefined {
    const entry = this.#entries.get(id);
    if (entry?.owner !== owner) return undefined;
    entry.seenAt = Date.now();
    return entry.connection;
  }

  /** Keeps the session alive until the returned function is called. */
  watch(owner: string, id: string): (() => void) | undefined {
    const entry = this.#entries.get(id);
    if (entry?.owner !== owner) return undefined;
    entry.watchers++;
    let watching = true;
    return () => {
      if (!watching) return;
      watching = false;
      entry.watchers--;
      entry.seenAt = Date.now();
    };
  }

  remove(owner: string, id: string): boolean {
    const entry = this.#entries.get(id);
    if (entry?.owner !== owner) return false;
    this.#entries.delete(id);
    entry.connection.dispose();
    this.emit('removed', owner, id);
    return true;
  }

  removeOwner(owner: string): void {
    for (const connection of this.list(owner)) this.remove(owner, connection.id);
  }

  dispose(): void {
    clearInterval(this.#sweeper);
    for (const [id, entry] of this.#entries) this.remove(entry.owner, id);
    this.removeAllListeners();
  }

  #sweep(): void {
    const limit = Date.now() - this.#options.idleMs;
    for (const [id, entry] of this.#entries) {
      if (entry.watchers === 0 && entry.seenAt < limit) this.remove(entry.owner, id);
    }
  }
}
