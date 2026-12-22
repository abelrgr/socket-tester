import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineError, type NetworkPolicy, type VariableSource } from '@socket-tester/engine';
import {
  type AppProxy,
  type ConnectionConfig,
  type EnvironmentInput,
  type ProxyInput,
  proxySchema,
  type SavedConnectionInput,
  type SignIn,
  type SignInInput,
  type SignInReply,
  signInSchema,
  type Workspace as WorkspaceView,
} from '@socket-tester/schema';
import { z } from 'zod';
import { SavedFiles, SavedInMemory, type SavedStore, writeSafely } from './files.ts';
import { noToken, signIn } from './sign-in.ts';

const MAX_SAVED = 1_000;
const MAX_ENVIRONMENTS = 50;
const MAX_SIGN_INS = 50;
const MAX_PROXIES = 50;
/** Renewed this long before the end, or in the last fifth of a short life. */
const EARLY_MS = 60_000;
const RETRY_MS = 30_000;
const MAX_TIMER_MS = 2 ** 31 - 1;

const storedSchema = z.object({
  version: z.literal(1),
  environments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      variables: z.array(z.object({ name: z.string(), value: z.string(), secret: z.boolean() })),
    }),
  ),
  signIns: z.array(
    z.intersection(
      signInSchema,
      z.object({ id: z.string(), expiresAt: z.number().nullable(), error: z.string().nullable() }),
    ),
  ),
  proxies: z.array(z.intersection(proxySchema, z.object({ key: z.string() }))).default([]),
});
type Stored = z.infer<typeof storedSchema>;
type StoredEnvironment = Stored['environments'][number];

interface Events {
  change: [];
}

/** Saved connections, environments with their variables, and the sign-ins that keep tokens fresh. */
export class Workspace extends EventEmitter<Events> {
  readonly #saved: SavedStore;
  readonly #path: string | null;
  readonly #policy: NetworkPolicy;
  readonly #stored: Stored;
  readonly #timers = new Map<string, NodeJS.Timeout>();
  /** Two connections refused at the same time ask for one new token, not two. */
  readonly #running = new Map<string, Promise<SignInReply>>();

  /** Without a directory everything stays in memory. */
  constructor(directory: string | null, policy: NetworkPolicy) {
    super();
    this.setMaxListeners(0);
    this.#policy = policy;
    this.#saved = directory ? new SavedFiles(join(directory, 'collections')) : new SavedInMemory();
    this.#path = directory && join(directory, 'environments.json');
    this.#stored = (this.#path && read(this.#path)) || {
      version: 1,
      environments: [{ id: randomUUID(), name: 'Default', variables: [] }],
      signIns: [],
      proxies: [],
    };
    for (const one of this.#stored.signIns) this.#schedule(one);
  }

  view(): WorkspaceView {
    return {
      ...this.#saved.list(),
      environments: this.#stored.environments.map(({ id, name, variables }) => ({
        id,
        name,
        variables: variables.map((one) => ({
          name: one.name,
          secret: one.secret,
          value: one.secret ? null : one.value,
        })),
      })),
      signIns: this.#stored.signIns,
      proxies: this.#stored.proxies,
    };
  }

  saveConnection(input: SavedConnectionInput, id?: string): string {
    if (!id && this.#saved.list().saved.length >= MAX_SAVED) throw full('saved connections');
    if (id && !this.#saved.list().saved.some((one) => one.id === id)) throw missing('saved connection');
    const file = this.#saved.save(input, id);
    this.emit('change');
    return file;
  }

  removeConnection(id: string): void {
    if (!this.#saved.remove(id)) throw missing('saved connection');
    this.emit('change');
  }

  saveEnvironment(input: EnvironmentInput, id?: string): string {
    const { environments } = this.#stored;
    const current = environments.find((one) => one.id === id);
    if (id && !current) throw missing('environment');
    if (!id && environments.length >= MAX_ENVIRONMENTS) throw full('environments');
    const variables = input.variables.map(({ name, value, secret }) => {
      const before = current?.variables.find((one) => one.name === name);
      // Making a secret visible without writing it again would be a way to read it.
      if (value === undefined && before?.secret && !secret) {
        throw new EngineError('SECRET', `Write the value of ${name} again to stop hiding it.`);
      }
      return { name, secret, value: value ?? before?.value ?? '' };
    });
    if (current) Object.assign(current, { name: input.name, variables });
    else environments.push({ id: randomUUID(), name: input.name, variables });
    this.#save();
    return current?.id ?? environments.at(-1)?.id ?? '';
  }

  removeEnvironment(id: string): void {
    const { environments, signIns } = this.#stored;
    if (!environments.some((one) => one.id === id)) throw missing('environment');
    if (environments.length === 1)
      throw new EngineError('LAST_ONE', 'There has to be at least one environment.');
    this.#stored.environments = environments.filter((one) => one.id !== id);
    for (const one of signIns.filter((entry) => entry.environment === id)) this.#forget(one.id);
    this.#save();
  }

  /** Read at the moment of use, so a new value works at once. */
  variables(environment: string | null): VariableSource {
    return { get: (name) => this.#find(environment)?.variables.find((one) => one.name === name) };
  }

  environmentName(id: string): string {
    const environment = this.#find(id);
    if (!environment) throw missing('environment');
    return environment.name;
  }

  async trySignIn(input: SignInInput): Promise<SignInReply> {
    this.environmentName(input.environment);
    return (await signIn(input, this.variables(input.environment), this.#policy)).reply;
  }

  /** Signs in first. A sign-in that does not work is not saved. */
  async saveSignIn(input: SignInInput): Promise<string> {
    this.environmentName(input.environment);
    // One variable has one origin. The new one replaces the old one.
    const old = this.#stored.signIns.find(
      (one) => one.environment === input.environment && one.variable === input.variable,
    );
    if (!old && this.#stored.signIns.length >= MAX_SIGN_INS) throw full('sign-ins');
    const entry: SignIn = { ...input, id: randomUUID(), expiresAt: null, error: null };
    await this.#run(entry);
    if (old) this.#forget(old.id);
    this.#stored.signIns.push(entry);
    this.#schedule(entry);
    this.#save();
    return entry.id;
  }

  removeSignIn(id: string): void {
    if (!this.#stored.signIns.some((one) => one.id === id)) throw missing('sign-in');
    this.#forget(id);
    this.#save();
  }

  async runSignIn(id: string): Promise<SignInReply> {
    const entry = this.#stored.signIns.find((one) => one.id === id);
    if (!entry) throw missing('sign-in');
    return this.#renew(entry);
  }

  /** Changing one works at once for the apps that are already connected through it. */
  saveProxy(input: ProxyInput, key?: string): string {
    const { proxies } = this.#stored;
    const current = proxies.find((one) => one.key === key);
    if (key && !current) throw missing('address');
    if (!key && proxies.length >= MAX_PROXIES) throw full('addresses');
    const proxy = current ?? { ...input, key: randomBytes(12).toString('base64url') };
    if (current) Object.assign(current, input);
    else proxies.push(proxy);
    this.#save();
    return proxy.key;
  }

  removeProxy(key: string): void {
    if (!this.#stored.proxies.some((one) => one.key === key)) throw missing('address');
    this.#stored.proxies = this.#stored.proxies.filter((one) => one.key !== key);
    this.#save();
  }

  proxy(key: string): AppProxy | undefined {
    return this.#stored.proxies.find((one) => one.key === key);
  }

  connection(id: string): ConnectionConfig | undefined {
    return this.#saved.list().saved.find((one) => one.id === id)?.config;
  }

  /** New tokens for the variables this connection uses. False when there is nothing to renew. */
  async renewFor(config: ConnectionConfig, environment: string | null): Promise<boolean> {
    const text = JSON.stringify(config);
    const mine = this.#stored.signIns.filter(
      (one) =>
        one.environment === environment &&
        one.renew !== 'never' &&
        new RegExp(`\\$${one.variable}(?![A-Z0-9_])`).test(text),
    );
    const results = await Promise.allSettled(mine.map((one) => this.#renew(one)));
    return results.some((result) => result.status === 'fulfilled');
  }

  dispose(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.removeAllListeners();
  }

  #renew(entry: SignIn): Promise<SignInReply> {
    const running = this.#running.get(entry.id);
    if (running) return running;
    const run = this.#run(entry)
      .catch((error: Error) => {
        entry.error = error.message;
        throw error;
      })
      .finally(() => {
        this.#running.delete(entry.id);
        // It can be deleted while we wait for the answer.
        if (!this.#stored.signIns.includes(entry)) return;
        this.#schedule(entry);
        this.#save();
      });
    this.#running.set(entry.id, run);
    return run;
  }

  async #run(entry: SignIn): Promise<SignInReply> {
    const { reply, token } = await signIn(entry, this.variables(entry.environment), this.#policy);
    if (!token) throw noToken(entry, reply);
    entry.expiresAt = token.expiresAt;
    entry.error = null;
    const variables = this.#find(entry.environment)?.variables;
    const variable = variables?.find((one) => one.name === entry.variable);
    if (variable) Object.assign(variable, { value: token.value, secret: true });
    else variables?.push({ name: entry.variable, value: token.value, secret: true });
    return reply;
  }

  #schedule(entry: SignIn): void {
    clearTimeout(this.#timers.get(entry.id));
    this.#timers.delete(entry.id);
    if (entry.renew !== 'early' || entry.expiresAt === null) return;
    const left = entry.expiresAt - Date.now();
    const wait = entry.error ? RETRY_MS : Math.max(0, left - Math.min(EARLY_MS, left / 5));
    const timer = setTimeout(() => this.#renew(entry).catch(() => {}), Math.min(wait, MAX_TIMER_MS));
    this.#timers.set(entry.id, timer.unref());
  }

  #forget(id: string): void {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    this.#stored.signIns = this.#stored.signIns.filter((one) => one.id !== id);
  }

  #find(id: string | null): StoredEnvironment | undefined {
    return this.#stored.environments.find((one) => one.id === id);
  }

  #save(): void {
    if (this.#path) writeSafely(this.#path, `${JSON.stringify(this.#stored, null, 2)}\n`, 0o600);
    this.emit('change');
  }
}

/** One workspace for everyone who has the password, or one per visitor on a public server. */
export class Workspaces {
  readonly #directory: string | null;
  readonly #policy: NetworkPolicy;
  readonly #items = new Map<string, Workspace>();
  static readonly MAX_VISITORS = 1_000;

  constructor(directory: string | null, policy: NetworkPolicy) {
    this.#directory = directory;
    this.#policy = policy;
    if (directory) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      this.for('');
    }
  }

  for(owner: string): Workspace {
    const key = this.#directory ? '' : owner;
    const found = this.#items.get(key);
    const workspace = found ?? new Workspace(this.#directory, this.#policy);
    // Moved to the end, so the first one is always the one nobody used for longest.
    this.#items.delete(key);
    this.#items.set(key, workspace);
    if (this.#items.size > Workspaces.MAX_VISITORS) {
      const [oldest] = this.#items;
      if (oldest) this.#remove(...oldest);
    }
    return workspace;
  }

  /** Whose address this is. The owner is SHARED when everyone uses the same workspace. */
  findProxy(key: string): { owner: string; workspace: Workspace } | undefined {
    for (const [owner, workspace] of this.#items) if (workspace.proxy(key)) return { owner, workspace };
    return undefined;
  }

  removeOwner(owner: string): void {
    const workspace = this.#directory ? undefined : this.#items.get(owner);
    if (workspace) this.#remove(owner, workspace);
  }

  dispose(): void {
    for (const [key, workspace] of this.#items) this.#remove(key, workspace);
  }

  #remove(key: string, workspace: Workspace): void {
    workspace.dispose();
    this.#items.delete(key);
  }
}

function read(path: string): Stored | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    return storedSchema.parse(JSON.parse(text)) as Stored;
  } catch {
    throw new Error(`${path} is damaged. Fix it, or move it away to start without variables.`);
  }
}

const missing = (what: string) => new EngineError('NOT_FOUND', `That ${what} does not exist.`);
const full = (what: string) => new EngineError('TOO_MANY', `There are too many ${what}. Delete one first.`);
