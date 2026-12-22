import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  type ConnectionConfig,
  connectionConfigSchema,
  type SavedConnection,
  type SavedConnectionInput,
  savedConnectionSchema,
} from '@socket-tester/schema';
import { parse, stringify } from 'yaml';

const SHORT = { websocket: 'ws', socketio: 'sio', sse: 'sse', mqtt: 'mqtt', amqp: 'amqp' } as const;
const FILE = /^[a-z0-9][a-z0-9-]{0,99}\.(ws|sio|sse|mqtt|amqp)\.yaml$/;

/** Written aside and renamed, so a power cut never leaves half a file. */
export function writeSafely(path: string, text: string, mode: number): void {
  const draft = `${path}.${process.pid}.tmp`;
  writeFileSync(draft, text, { mode });
  renameSync(draft, path);
}

export interface SavedStore {
  list(): { saved: SavedConnection[]; problems: { file: string; message: string }[] };
  /** Gives the id, which is the name of the file. `id` is set when it replaces another one. */
  save(input: SavedConnectionInput, id?: string): string;
  remove(id: string): boolean;
}

export const fileNameOf = (
  { name, config }: SavedConnectionInput,
  taken: (file: string) => boolean,
): string => {
  const slug =
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'connection';
  for (let number = 1; ; number++) {
    const file = `${slug}${number > 1 ? `-${number}` : ''}.${SHORT[config.protocol]}.yaml`;
    if (!taken(file)) return file;
  }
};

/** One YAML file per connection. They can be edited by hand and kept in Git. */
export class SavedFiles implements SavedStore {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }

  list(): ReturnType<SavedStore['list']> {
    const saved: SavedConnection[] = [];
    const problems: { file: string; message: string }[] = [];
    for (const file of readdirSync(this.#directory).sort()) {
      if (!FILE.test(file)) continue;
      try {
        const result = savedConnectionSchema.safeParse(
          parse(readFileSync(join(this.#directory, file), 'utf8')),
        );
        if (result.success) {
          saved.push({ id: file, ...result.data });
        } else {
          const [issue] = result.error.issues;
          problems.push({ file, message: `${issue?.path.join('.')}: ${issue?.message}` });
        }
      } catch (error) {
        problems.push({ file, message: (error as Error).message.split('\n')[0] ?? 'Not valid YAML' });
      }
    }
    return { saved, problems };
  }

  save(input: SavedConnectionInput, id?: string): string {
    const files = new Set(readdirSync(this.#directory));
    const file = fileNameOf(input, (name) => files.has(name) && name !== id);
    const config = withoutDefaults(input.config);
    const text = stringify({
      name: input.name,
      config,
      ...(input.messages.length > 0 && { messages: input.messages }),
    });
    writeSafely(join(this.#directory, file), text, 0o600);
    if (id && id !== file) this.remove(id);
    return file;
  }

  remove(id: string): boolean {
    if (!FILE.test(id) || !readdirSync(this.#directory).includes(id)) return false;
    rmSync(join(this.#directory, id));
    return true;
  }
}

/** For a public server: nothing of a visitor stays on the disk. */
export class SavedInMemory implements SavedStore {
  readonly #items = new Map<string, SavedConnectionInput>();

  list(): ReturnType<SavedStore['list']> {
    return { saved: [...this.#items].map(([id, item]) => ({ id, ...item })), problems: [] };
  }

  save(input: SavedConnectionInput, id?: string): string {
    const file = fileNameOf(input, (name) => this.#items.has(name) && name !== id);
    if (id && id !== file) this.#items.delete(id);
    this.#items.set(file, input);
    return file;
  }

  remove(id: string): boolean {
    return this.#items.delete(id);
  }
}

/** Short files are easier to read and to compare. */
function withoutDefaults(config: ConnectionConfig): object {
  const { protocol, url } = config;
  const defaults: Record<string, unknown> = connectionConfigSchema.parse({ protocol, url });
  const changed = Object.entries(config).filter(([key, value]) => !isDeepStrictEqual(value, defaults[key]));
  return { protocol, url, ...Object.fromEntries(changed) };
}
