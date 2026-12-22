import {
  createHash,
  randomBytes,
  randomUUID,
  type ScryptOptions,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const DAY_MS = 86_400_000;
export const REMEMBER_MS = 30 * DAY_MS;
export const MIN_PASSWORD_LENGTH = 8;
/** "Last used" is for people to read, so it does not need a disk write per request. */
const TOUCH_MS = 60_000;
const SCRYPT: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
/** Each check uses 32 MB on purpose, so only a few run at the same time. */
const MAX_PARALLEL_CHECKS = 4;
const MAX_WAITING_CHECKS = 50;

const browserSchema = z.object({
  id: z.string(),
  tokenHash: z.string(),
  name: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number(),
  expiresAt: z.number(),
});
const keySchema = browserSchema.omit({ expiresAt: true });
const fileSchema = z.object({
  version: z.literal(1),
  password: z.object({ salt: z.string(), hash: z.string() }).nullable(),
  /** Part of the address of the test servers. */
  testKey: z.string(),
  /** The addresses of the mock servers are made with it. */
  mockSecret: z.string().default(() => randomBytes(32).toString('base64url')),
  browsers: z.array(browserSchema),
  keys: z.array(keySchema),
});
type AccessFile = z.infer<typeof fileSchema>;
export type BrowserInfo = Omit<z.infer<typeof browserSchema>, 'tokenHash'>;
export type KeyInfo = Omit<z.infer<typeof keySchema>, 'tokenHash'>;

interface Events {
  /** Everything this owner had open must end now. */
  revoked: [owner: string];
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
export const browserOwner = (id: string) => `browser:${id}`;
export const keyOwner = (id: string) => `key:${id}`;

/**
 * The password, the browsers that know it and the keys for the command line.
 * Only hashes reach the disk: reading the file does not let anyone in.
 */
export class Access extends EventEmitter<Events> {
  /** Changed only from the settings of the server. */
  readonly fixed: boolean;
  readonly required: boolean;
  readonly #path: string;
  #file: AccessFile;
  #modified = 0;
  #checks = 0;
  readonly #waiting: (() => void)[] = [];

  private constructor(path: string, file: AccessFile, options: { fixed: boolean; required: boolean }) {
    super();
    this.#path = path;
    this.#file = file;
    this.fixed = options.fixed;
    this.required = options.required;
  }

  /** `created` is the new password when this is the first start. It is not shown again. */
  static async open(directory: string, setting: string): Promise<{ access: Access; created: string | null }> {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, 'access.json');
    const file: AccessFile = read(path) ?? {
      version: 1,
      password: null,
      testKey: randomBytes(9).toString('base64url'),
      mockSecret: randomBytes(32).toString('base64url'),
      browsers: [],
      keys: [],
    };
    const required = setting !== 'off';
    const fixed = required && setting !== '';
    if (fixed && setting.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`SOCKET_TESTER_PASSWORD needs at least ${MIN_PASSWORD_LENGTH} characters.`);
    }
    const access = new Access(path, file, { fixed, required });
    let created: string | null = null;
    if (fixed && !(await access.verify(setting))) await access.setPassword(setting);
    if (required && !fixed && !file.password) {
      created = generatePassword();
      await access.setPassword(created);
    }
    access.#save();
    return { access, created };
  }

  get testKey(): string {
    return this.#file.testKey;
  }

  get mockSecret(): string {
    return this.#file.mockSecret;
  }

  async verify(password: string): Promise<boolean> {
    this.#refresh();
    const stored = this.#file.password;
    if (!stored) return false;
    if (this.#checks >= MAX_PARALLEL_CHECKS) {
      if (this.#waiting.length >= MAX_WAITING_CHECKS) throw new BusyError();
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    }
    this.#checks++;
    try {
      const hash = await derive(password, Buffer.from(stored.salt, 'base64'));
      return timingSafeEqual(hash, Buffer.from(stored.hash, 'base64'));
    } finally {
      this.#checks--;
      this.#waiting.shift()?.();
    }
  }

  /** Everyone has to sign in again, except the browser that made the change. */
  async setPassword(password: string, keepBrowser?: string): Promise<void> {
    const salt = randomBytes(16);
    const hash = await derive(password, salt);
    this.#refresh();
    this.#file.password = { salt: salt.toString('base64'), hash: hash.toString('base64') };
    const gone = this.#file.browsers.filter((browser) => browser.id !== keepBrowser);
    this.#file.browsers = this.#file.browsers.filter((browser) => browser.id === keepBrowser);
    this.#save();
    for (const browser of gone) this.emit('revoked', browserOwner(browser.id));
  }

  signIn(name: string, remember: boolean): { token: string; browser: BrowserInfo } {
    this.#refresh();
    const now = Date.now();
    const token = newToken();
    const browser = {
      id: randomUUID(),
      tokenHash: sha256(token),
      name,
      createdAt: now,
      lastUsedAt: now,
      expiresAt: now + (remember ? REMEMBER_MS : DAY_MS),
    };
    this.#file.browsers.push(browser);
    this.#save();
    return { token, browser: withoutHash(browser) };
  }

  findBrowser(token: string): BrowserInfo | null {
    this.#refresh();
    const browser = this.#find(this.#file.browsers, token);
    return browser && browser.expiresAt > Date.now() ? withoutHash(browser) : null;
  }

  findKey(token: string): KeyInfo | null {
    this.#refresh();
    const key = this.#find(this.#file.keys, token);
    return key ? withoutHash(key) : null;
  }

  listBrowsers(): BrowserInfo[] {
    this.#refresh();
    return this.#file.browsers.filter((browser) => browser.expiresAt > Date.now()).map(withoutHash);
  }

  listKeys(): KeyInfo[] {
    this.#refresh();
    return this.#file.keys.map(withoutHash);
  }

  createKey(name: string): { token: string; key: KeyInfo } {
    this.#refresh();
    const token = `st_${newToken()}`;
    const now = Date.now();
    const key = { id: randomUUID(), tokenHash: sha256(token), name, createdAt: now, lastUsedAt: now };
    this.#file.keys.push(key);
    this.#save();
    return { token, key: withoutHash(key) };
  }

  signOut(id: string): boolean {
    return this.#drop('browsers', id, browserOwner(id));
  }

  deleteKey(id: string): boolean {
    return this.#drop('keys', id, keyOwner(id));
  }

  /** Closes what stays open without asking anything: after a change from outside, or when the time is up. */
  sweep(): void {
    this.#refresh();
    const now = Date.now();
    const expired = this.#file.browsers.filter((browser) => browser.expiresAt <= now);
    if (expired.length === 0) return;
    this.#file.browsers = this.#file.browsers.filter((browser) => browser.expiresAt > now);
    this.#save();
    for (const browser of expired) this.emit('revoked', browserOwner(browser.id));
  }

  #drop(list: 'browsers' | 'keys', id: string, owner: string): boolean {
    this.#refresh();
    const index = this.#file[list].findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    this.#file[list].splice(index, 1);
    this.#save();
    this.emit('revoked', owner);
    return true;
  }

  #find<T extends { tokenHash: string; lastUsedAt: number }>(list: T[], token: string): T | undefined {
    // Comparing hashes of a long random token leaks nothing useful through timing.
    const tokenHash = sha256(token);
    const entry = list.find((one) => one.tokenHash === tokenHash);
    if (entry && Date.now() - entry.lastUsedAt > TOUCH_MS) {
      entry.lastUsedAt = Date.now();
      this.#save();
    }
    return entry;
  }

  /** The `password` command changes the file from another process. */
  #refresh(): void {
    const modified = statSync(this.#path, { throwIfNoEntry: false })?.mtimeMs ?? this.#modified;
    if (modified === this.#modified) return;
    const file = read(this.#path);
    if (!file) return;
    const gone = [
      ...this.#file.browsers
        .filter((old) => !file.browsers.some((one) => one.id === old.id))
        .map((old) => browserOwner(old.id)),
      ...this.#file.keys
        .filter((old) => !file.keys.some((one) => one.id === old.id))
        .map((old) => keyOwner(old.id)),
    ];
    this.#file = file;
    this.#modified = modified;
    for (const owner of gone) this.emit('revoked', owner);
  }

  #save(): void {
    // Written aside and renamed, so a power cut never leaves half a file.
    const draft = `${this.#path}.${process.pid}.tmp`;
    writeFileSync(draft, `${JSON.stringify(this.#file, null, 2)}\n`, { mode: 0o600 });
    renameSync(draft, this.#path);
    this.#modified = statSync(this.#path).mtimeMs;
  }
}

/** Too many people are signing in at this instant. */
export class BusyError extends Error {}

export function generatePassword(): string {
  // Four groups, easy to read aloud: 80 random bits and no letters that look alike.
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => {
    // Values above the last multiple are skipped, otherwise some letters would come up more often.
    for (;;) {
      const [byte = 255] = randomBytes(1);
      if (byte < 256 - (256 % letters.length)) return letters[byte % letters.length];
    }
  };
  return Array.from({ length: 4 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}

function read(path: string): AccessFile | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    return fileSchema.parse(JSON.parse(text));
  } catch {
    // Starting over would create a new password by surprise. A person should decide that.
    throw new Error(`${path} is damaged. Fix it, or move it away to start with a new password.`);
  }
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, 32, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

function withoutHash<T extends { tokenHash: string }>(entry: T): Omit<T, 'tokenHash'> {
  const { tokenHash: _, ...rest } = entry;
  return rest;
}
