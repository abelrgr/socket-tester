import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { LoadResult } from '@socket-tester/schema';
import { writeSafely } from './files.ts';

/** Enough to compare with the last ones. */
const MAX_RESULTS = 10;

/** The last load tests of each scenario, the newest first. In memory on a public server. */
export class LoadResults {
  readonly #directory: string | null;
  readonly #memory = new Map<string, LoadResult[]>();

  constructor(directory: string | null) {
    this.#directory = directory && join(directory, 'load-tests');
    if (this.#directory) mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
  }

  /** `scenario` was already checked: it is the name of a file that exists. */
  list(scenario: string): LoadResult[] {
    if (!this.#directory) return this.#memory.get(scenario) ?? [];
    try {
      return JSON.parse(readFileSync(this.#path(scenario), 'utf8')) as LoadResult[];
    } catch {
      return [];
    }
  }

  add(scenario: string, result: LoadResult): void {
    const results = [result, ...this.list(scenario)].slice(0, MAX_RESULTS);
    if (this.#directory) writeSafely(this.#path(scenario), JSON.stringify(results), 0o600);
    else this.#memory.set(scenario, results);
  }

  remove(scenario: string): void {
    if (this.#directory) rmSync(this.#path(scenario), { force: true });
    else this.#memory.delete(scenario);
  }

  #path(scenario: string): string {
    return join(this.#directory ?? '', scenario.replace(/\.yaml$/, '.json'));
  }
}
