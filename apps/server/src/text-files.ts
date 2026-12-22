import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError } from '@socket-tester/engine';
import { withName } from '@socket-tester/runner';
import { freeName, writeSafely } from './files.ts';

const MAX_FILES = 1_000;

/** One kind of file that people write. On the disk one file each, or in memory on a public server. */
export class TextFiles {
  readonly #directory: string | null;
  readonly #kind: string;
  readonly #pattern: RegExp;
  readonly #maxFiles: number;
  readonly #memory = new Map<string, string>();

  /** `kind` is "scenario" for files like login.scenario.yaml, in the folder `scenarios`. */
  constructor(directory: string | null, kind: string, maxFiles = MAX_FILES) {
    this.#directory = directory && join(directory, `${kind}s`);
    this.#kind = kind;
    this.#maxFiles = maxFiles;
    this.#pattern = new RegExp(`^[a-z0-9][a-z0-9-]{0,99}\\.${kind}\\.yaml$`);
    if (this.#directory) mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
  }

  files(): string[] {
    const files = this.#directory ? readdirSync(this.#directory) : [...this.#memory.keys()];
    return files.filter((file) => this.#pattern.test(file)).sort();
  }

  text(id: string): string {
    if (!this.files().includes(id)) throw new EngineError('NOT_FOUND', 'That file does not exist.');
    return this.#directory ? readFileSync(join(this.#directory, id), 'utf8') : (this.#memory.get(id) ?? '');
  }

  /** What to call it when the file does not say. */
  nameOf(id: string): string {
    return id.slice(0, -`.${this.#kind}.yaml`.length);
  }

  create(name: string, text: string): string {
    const files = this.files();
    if (files.length >= this.#maxFiles)
      throw new EngineError('TOO_MANY', 'There are too many files. Delete one first.');
    const id = freeName(name, `.${this.#kind}.yaml`, this.#kind, (one) => files.includes(one));
    this.#write(id, withName(text, name));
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
}
