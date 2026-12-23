import {
  appendFileSync,
  closeSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  type WriteStream,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { EngineError, type Session } from '@socket-tester/engine';
import {
  chatLine,
  headerLine,
  type RecordingHeader,
  readChat,
  readHeader,
  readMessage,
} from '@socket-tester/runner';
import type { Exchange, MessageRecord, RecordingInfo } from '@socket-tester/schema';
import { freeName } from './files.ts';

const FILE = /^[a-z0-9][a-z0-9-]{0,99}\.session\.jsonl$/;
const BATCH = 1_000;
const FLUSH_MS = 200;
const MAX_HEADER_BYTES = 256 * 1024;
const MAX_FILE_BYTES = 1024 * 1024 * 1024;

interface Recorder {
  file: string;
  write: (text: string) => void;
  stop: () => Promise<void>;
}

/** Sessions kept as files, one message per line. They can be copied, searched with grep or kept in Git. */
export class Recordings {
  /** Null on a public server, where nothing of a visitor stays on the disk. */
  readonly #directory: string | null;
  readonly #active = new Map<Session, Recorder>();
  /** Counting lines means reading the whole file, so it is done once for each version of it. */
  readonly #counts = new Map<string, { version: string; count: number; chat: number; endedAt: number }>();

  /** While one is written again with another name, nobody else can write in it. */
  readonly #renaming = new Map<string, Promise<void>>();

  constructor(directory: string | null) {
    this.#directory = directory && join(directory, 'recordings');
    if (this.#directory) mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
  }

  /** Starts with what is still in memory, so something that already happened can be kept too. */
  start(connection: Session, name: string): string {
    const running = this.#active.get(connection);
    if (running) return running.file;
    const directory = this.#place();
    const file = freeName(name, '.session.jsonl', 'recording', (one) => readdirSync(directory).includes(one));
    const path = join(directory, file);
    const first = connection.log.after(connection.log.firstSeq - 1, 1)[0];
    const header = { name, startedAt: first?.at ?? Date.now(), config: connection.config };
    writeFileSync(path, headerLine(header), { mode: 0o600, flag: 'wx' });

    const output = createWriteStream(path, { flags: 'a' });
    let cursor = connection.log.firstSeq - 1;
    let size = 0;
    let waiting = false;
    const flush = (isLast = false) => {
      if (waiting && !isLast) return;
      for (;;) {
        const messages = connection.log.after(cursor, BATCH);
        const last = messages.at(-1);
        if (!last) return;
        cursor = last.seq;
        const text = messages.map((message) => `${JSON.stringify(message)}\n`).join('');
        size += text.length;
        if (size > MAX_FILE_BYTES) {
          void this.stop(connection);
          return;
        }
        // The disk is behind. The messages wait in the log of the session, which has its own limit.
        if (!output.write(text) && !isLast) {
          waiting = true;
          output.once('drain', () => {
            waiting = false;
          });
          return;
        }
      }
    };
    const timer = setInterval(() => flush(), FLUSH_MS);
    output.on('error', (error) => {
      console.error(`Recording ${file} stopped: ${error.message}`);
      void this.stop(connection);
    });
    this.#active.set(connection, {
      file,
      write: (text) => output.write(text),
      stop: async () => {
        clearInterval(timer);
        flush(true);
        await end(output);
      },
    });
    flush();
    connection.setRecording(file);
    return file;
  }

  async stop(connection: Session): Promise<string | null> {
    const recorder = this.#active.get(connection);
    if (!recorder) return null;
    this.#active.delete(connection);
    await recorder.stop();
    connection.setRecording(null);
    return recorder.file;
  }

  async list(): Promise<RecordingInfo[]> {
    if (!this.#directory) return [];
    const directory = this.#directory;
    const files = readdirSync(directory).filter((file) => FILE.test(file));
    const infos = await Promise.all(files.map((file) => this.#info(file).catch(() => null)));
    return infos.filter((info) => info !== null).sort((a, b) => b.startedAt - a.startedAt);
  }

  header(id: string): RecordingHeader {
    const header = readHeader(firstLine(this.path(id)));
    if (!header) throw new EngineError('NOT_A_RECORDING', 'That file is not a recording.');
    return header;
  }

  /** Read as it goes, so a long recording does not have to fit in memory. */
  async messages(id: string, after: number, limit: number): Promise<MessageRecord[]> {
    const messages: MessageRecord[] = [];
    for await (const line of this.#lines(this.path(id))) {
      const message = readMessage(line);
      if (!message || message.seq <= after) continue;
      messages.push(message);
      if (messages.length >= limit) break;
    }
    return messages;
  }

  async chat(id: string): Promise<Exchange[]> {
    const chat: Exchange[] = [];
    for await (const line of this.#lines(this.path(id))) {
      const exchange = readChat(line);
      if (exchange) chat.push(exchange);
    }
    return chat;
  }

  /** In the same file, so it goes wherever the recording goes. It can be one that is being written or a finished one. */
  async addChat(id: string, exchanges: Exchange[]): Promise<void> {
    await this.#renaming.get(id);
    const path = this.path(id);
    const text = exchanges.map(chatLine).join('');
    const recorder = [...this.#active.values()].find((one) => one.file === id);
    if (recorder) recorder.write(text);
    // A file that was cut ends in the middle of a line, and this has to start in its own.
    else appendFileSync(path, endsLine(path) ? text : `\n${text}`);
  }

  /** Checks every line before keeping the file. */
  add(text: string): string {
    const directory = this.#place();
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    const header = readHeader(lines[0] ?? '');
    if (!header || lines.slice(1).some((line) => !readMessage(line) && !readChat(line))) {
      throw new EngineError('NOT_A_RECORDING', 'That file is not a recording.');
    }
    const file = freeName(header.name, '.session.jsonl', 'recording', (one) =>
      readdirSync(directory).includes(one),
    );
    writeFileSync(join(directory, file), `${lines.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
    return file;
  }

  /** Only the name inside changes. The file keeps its own, so the links to it still work. */
  async rename(id: string, name: string): Promise<void> {
    await this.#renaming.get(id);
    const path = this.path(id);
    if ([...this.#active.values()].some((one) => one.file === id)) {
      throw new EngineError('IS_RECORDING', 'Stop the recording before you change its name.');
    }
    const { startedAt, config } = this.header(id);
    const draft = `${path}.draft`;
    const write = async () => {
      try {
        writeFileSync(draft, headerLine({ name, startedAt, config }), { mode: 0o600 });
        // As it goes, because it can be bigger than the memory.
        const rest = createReadStream(path, { start: Buffer.byteLength(firstLine(path)) + 1 });
        await pipeline(rest, createWriteStream(draft, { flags: 'a' }));
        renameSync(draft, path);
      } catch (error) {
        rmSync(draft, { force: true });
        throw error;
      }
    };
    const writing = write();
    // Who waits only needs to know that it is over.
    this.#renaming.set(
      id,
      writing.catch(() => {}),
    );
    await writing.finally(() => this.#renaming.delete(id));
  }

  /** For the file that is downloaded, which goes with the name that people see. */
  fileName(id: string): string {
    return freeName(this.header(id).name, '.session.jsonl', 'recording', () => false);
  }

  async remove(id: string): Promise<void> {
    await this.#renaming.get(id);
    const path = this.path(id);
    for (const [connection, recorder] of this.#active) if (recorder.file === id) await this.stop(connection);
    rmSync(path);
    this.#counts.delete(id);
  }

  path(id: string): string {
    const directory = this.#place();
    if (!FILE.test(id) || !readdirSync(directory).includes(id)) {
      throw new EngineError('NOT_FOUND', 'That recording does not exist.');
    }
    return join(directory, id);
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#active.keys()].map((connection) => this.stop(connection)));
  }

  #place(): string {
    if (this.#directory) return this.#directory;
    throw new EngineError('NOT_HERE', 'This server is open to the public, so it does not keep recordings.');
  }

  async #info(id: string): Promise<RecordingInfo> {
    const path = this.path(id);
    const { name, startedAt, config } = this.header(id);
    const { size, mtimeMs } = statSync(path);
    const version = `${size}/${mtimeMs}`;
    let known = this.#counts.get(id);
    if (known?.version !== version) {
      let count = 0;
      let chat = 0;
      let endedAt = startedAt;
      for await (const line of this.#lines(path)) {
        const message = readMessage(line);
        if (message) {
          count++;
          endedAt = message.at;
        } else if (readChat(line)) chat++;
      }
      known = { version, count, chat, endedAt };
      this.#counts.set(id, known);
    }
    const isActive = [...this.#active.values()].some((recorder) => recorder.file === id);
    return {
      id,
      name,
      startedAt,
      protocol: config.protocol,
      size,
      count: known.count,
      chat: known.chat,
      ms: known.endedAt - startedAt,
      isActive,
    };
  }

  /** All but the first, which is the header. */
  async *#lines(path: string): AsyncGenerator<string> {
    const input = createReadStream(path);
    try {
      let isFirst = true;
      for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
        if (isFirst) {
          isFirst = false;
          continue;
        }
        yield line;
      }
    } finally {
      input.destroy();
    }
  }
}

const end = (output: WriteStream) =>
  new Promise<void>((resolve) => {
    if (output.destroyed) resolve();
    else output.end(() => resolve());
  });

function endsLine(path: string): boolean {
  const file = openSync(path, 'r');
  try {
    const last = Buffer.alloc(1);
    readSync(file, last, 0, 1, Math.max(0, statSync(path).size - 1));
    return last.toString() === '\n';
  } finally {
    closeSync(file);
  }
}

function firstLine(path: string): string {
  const file = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(MAX_HEADER_BYTES);
    const text = buffer.toString('utf8', 0, readSync(file, buffer, 0, MAX_HEADER_BYTES, 0));
    return text.split('\n', 1)[0] ?? '';
  } finally {
    closeSync(file);
  }
}
