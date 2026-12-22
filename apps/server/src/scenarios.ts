import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '@socket-tester/engine';
import { parseScenario, type Scenario } from '@socket-tester/runner';
import type { ScenarioInfo } from '@socket-tester/schema';
import { freeName, writeSafely } from './files.ts';

const END = '.scenario.yaml';
const FILE = /^[a-z0-9][a-z0-9-]{0,99}\.scenario\.yaml$/;

/** Scenarios as text. On the disk one file each, or in memory on a public server. */
export class Scenarios {
  readonly #directory: string | null;
  readonly #memory = new Map<string, string>();

  constructor(directory: string | null) {
    this.#directory = directory && join(directory, 'scenarios');
    if (this.#directory) mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
  }

  list(): ScenarioInfo[] {
    return this.#files().map((id) => {
      try {
        const { name, steps } = this.read(id);
        return { id, name, steps: steps.length, problem: null };
      } catch (error) {
        return { id, name: id.slice(0, -END.length), steps: 0, problem: (error as Error).message };
      }
    });
  }

  text(id: string): string {
    if (!this.#files().includes(id)) throw new EngineError('NOT_FOUND', 'That scenario does not exist.');
    return this.#directory ? readFileSync(join(this.#directory, id), 'utf8') : (this.#memory.get(id) ?? '');
  }

  read(id: string): Scenario {
    return parseScenario(this.text(id), id.slice(0, -END.length));
  }

  create(name: string, text: string): string {
    const files = this.#files();
    if (files.length >= 1_000)
      throw new EngineError('TOO_MANY', 'There are too many scenarios. Delete one first.');
    const id = freeName(name, END, 'scenario', (one) => files.includes(one));
    this.#write(id, text);
    return id;
  }

  /** Kept even with mistakes in it, so nobody loses what they were writing. */
  save(id: string, text: string): void {
    this.text(id);
    this.#write(id, text);
  }

  remove(id: string): void {
    this.text(id);
    if (this.#directory) rmSync(join(this.#directory, id));
    else this.#memory.delete(id);
  }

  #write(id: string, text: string): void {
    if (this.#directory) writeSafely(join(this.#directory, id), text, 0o600);
    else this.#memory.set(id, text);
  }

  #files(): string[] {
    const files = this.#directory ? readdirSync(this.#directory) : [...this.#memory.keys()];
    return files.filter((file) => FILE.test(file)).sort();
  }
}
