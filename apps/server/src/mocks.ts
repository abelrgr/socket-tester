import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { EngineError } from '@socket-tester/engine';
import { type MockFile, MockServer, parseMock, switchRule } from '@socket-tester/runner';
import type { MockFault, MockInfo } from '@socket-tester/schema';
import { TextFiles } from './text-files.ts';

/** Every file is a server that can have clients, so there are fewer than scenarios. */
const MAX_MOCKS = 50;

interface Entry {
  text: string;
  file: MockFile;
  server: MockServer;
  problem: string | null;
}

/** The mock servers of a person, or of everyone on a server of your own. They run while their file exists. */
export class Mocks extends EventEmitter<{ change: [mock: MockInfo] }> {
  readonly #files: TextFiles;
  readonly #secret: string;
  readonly #owner: string;
  readonly #entries = new Map<string, Entry>();

  constructor(directory: string | null, owner: string, secret: string) {
    super();
    this.#files = new TextFiles(directory, 'mock', MAX_MOCKS);
    this.#owner = owner;
    this.#secret = secret;
  }

  get clients(): number {
    return [...this.#entries.values()].reduce((sum, { server }) => sum + server.clients, 0);
  }

  list(): MockInfo[] {
    this.#sync();
    return [...this.#entries.keys()].sort().map((id) => this.info(id));
  }

  info(id: string): MockInfo {
    const { file, server, problem } = this.#entry(id);
    return { id, name: file.name, key: this.#keyOf(id), problem, ...server.snapshot() };
  }

  text(id: string): string {
    return this.#files.text(id);
  }

  create(name: string, text: string): MockInfo {
    const id = this.#files.create(name, text);
    this.#sync();
    return this.info(id);
  }

  /** With a mistake in it the server goes on with the last version that was right. */
  save(id: string, text: string): MockInfo {
    this.#files.save(id, text);
    this.#sync();
    this.emit('change', this.info(id));
    return this.info(id);
  }

  switchRule(id: string, rule: number, isOff: boolean): MockInfo {
    return this.save(id, switchRule(this.text(id), rule, isOff));
  }

  remove(id: string): void {
    this.#files.remove(id);
    this.#sync();
  }

  control(id: string, action: 'start' | 'stop' | MockFault): MockInfo {
    const { server } = this.#entry(id);
    if (action === 'start') server.start();
    else if (action === 'stop') server.stop();
    else server.break(action);
    return this.info(id);
  }

  find(key: string): MockServer | undefined {
    for (const [id, { server }] of this.#entries) if (this.#keyOf(id) === key) return server;
    // It can be a file that somebody just put in the folder, or the first request after starting.
    const before = this.#entries.size;
    this.#sync();
    return this.#entries.size === before ? undefined : this.find(key);
  }

  dispose(): void {
    for (const { server } of this.#entries.values()) server.dispose();
    this.#entries.clear();
    this.removeAllListeners();
  }

  #entry(id: string): Entry {
    this.#sync();
    const entry = this.#entries.get(id);
    if (!entry) throw new EngineError('NOT_FOUND', 'That mock server does not exist.');
    return entry;
  }

  /** Always the same for the same file, and impossible to guess. It is not in the file, which can go to Git. */
  #keyOf(id: string): string {
    return createHmac('sha256', this.#secret)
      .update(`${this.#owner}\n${id}`)
      .digest('base64url')
      .slice(0, 16);
  }

  /** The files can change outside the app, for example with Git. */
  #sync(): void {
    const files = this.#files.files();
    for (const [id, { server }] of this.#entries) {
      if (files.includes(id)) continue;
      server.dispose();
      this.#entries.delete(id);
    }
    for (const id of files) {
      const text = this.#files.text(id);
      const entry = this.#entries.get(id);
      if (entry?.text === text) continue;
      let file: MockFile | null = null;
      let problem: string | null = null;
      try {
        file = parseMock(text, this.#files.nameOf(id));
      } catch (error) {
        problem = (error as Error).message;
      }
      if (entry) {
        Object.assign(entry, { text, problem, ...(file && { file }) });
        if (file) entry.server.load(file);
        continue;
      }
      const first = file ?? { name: this.#files.nameOf(id), rules: [] };
      const server = new MockServer(first);
      server.on('change', () => this.emit('change', this.info(id)));
      this.#entries.set(id, { text, file: first, server, problem });
    }
  }
}
