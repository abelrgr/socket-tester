import { EventEmitter } from 'node:events';
import type { MockInfo } from '@socket-tester/schema';
import { LoadResults } from './load-results.ts';
import { Mocks } from './mocks.ts';
import { Scenarios } from './scenarios.ts';
import { Workspaces } from './workspace.ts';

/** What a person writes: scenarios and mock servers, and how the load tests went. */
export interface Library {
  scenarios: Scenarios;
  mocks: Mocks;
  loads: LoadResults;
}

/** One for everyone on a server of your own, or one per visitor on a public one, which stays in memory. */
export class Libraries extends EventEmitter<{ mock: [owner: string | null, mock: MockInfo] }> {
  readonly #directory: string | null;
  readonly #secret: string;
  readonly #items = new Map<string, Library>();

  constructor(directory: string | null, secret: string) {
    super();
    this.#directory = directory;
    this.#secret = secret;
    if (directory) this.for('');
  }

  for(owner: string): Library {
    const key = this.#directory ? '' : owner;
    const library = this.#items.get(key) ?? this.#create(key);
    // Moved to the end, so the first one is always the one nobody used for longest.
    this.#items.delete(key);
    this.#items.set(key, library);
    const [oldest] = this.#items.keys();
    if (this.#items.size > Workspaces.MAX_VISITORS && oldest !== undefined) this.#remove(oldest);
    return library;
  }

  get mockClients(): number {
    return [...this.#items.values()].reduce((sum, { mocks }) => sum + mocks.clients, 0);
  }

  /** For the thread of the load tests, which cannot ask. */
  mockKeys(): string[] {
    return [...this.#items.values()].flatMap(({ mocks }) => mocks.list().map((one) => one.key));
  }

  findMock(key: string) {
    for (const { mocks } of this.#items.values()) {
      const server = mocks.find(key);
      if (server) return server;
    }
    return undefined;
  }

  removeOwner(owner: string): void {
    if (!this.#directory) this.#remove(owner);
  }

  dispose(): void {
    for (const key of [...this.#items.keys()]) this.#remove(key);
    this.removeAllListeners();
  }

  #create(owner: string): Library {
    const mocks = new Mocks(this.#directory, owner, this.#secret);
    mocks.on('change', (mock) => this.emit('mock', this.#directory ? null : owner, mock));
    return { scenarios: new Scenarios(this.#directory), mocks, loads: new LoadResults(this.#directory) };
  }

  #remove(key: string): void {
    this.#items.get(key)?.mocks.dispose();
    this.#items.delete(key);
  }
}
