import { createReadStream } from 'node:fs';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import type { HttpBindings } from '@hono/node-server';
import { createMcpHandler } from '@modelcontextprotocol/server';
import {
  Connection,
  EngineError,
  explainAmqp,
  InterceptedSession,
  type Registry,
  SHARED,
  usedVariables,
} from '@socket-tester/engine';
import type { TestServers } from '@socket-tester/mock';
import {
  acceptValue,
  addStep,
  FileError,
  mockFrom,
  scenarioFrom,
  stepFrom,
  withoutDefaults,
  writeScenario,
} from '@socket-tester/runner';
import {
  AI_PROVIDERS,
  type ConnectionConfig,
  connectionConfigSchema,
  environmentSchema,
  exchangeSchema,
  type LoadResult,
  loadOptionsSchema,
  MOCK_FAULTS,
  outgoingSchema,
  proxySchema,
  savedConnectionSchema,
  signInSchema,
} from '@socket-tester/schema';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { type Access, BusyError, MIN_PASSWORD_LENGTH, REMEMBER_MS } from './access.ts';
import { canRelay, isProvider, relay } from './ai-relay.ts';
import { Attempts } from './attempts.ts';
import type { Env } from './env.ts';
import { COOKIE, type Doorman, type Identity } from './identity.ts';
import type { Jobs } from './jobs.ts';
import type { Library } from './library.ts';
import type { Live } from './live.ts';
import type { LoadTask } from './load-worker.ts';
import { type Call, createMcpServer } from './mcp.ts';
import type { Recordings } from './recordings.ts';
import type { WebFile } from './web.ts';
import type { Workspaces } from './workspace.ts';

export const VERSION = '2.0.0';
/** Room for the biggest message once it is written as base64 inside JSON. */
const MAX_BODY_BYTES = 15 * 1024 * 1024;
/** A comparison lasts a minute at most, and this is more than anyone can read. */
const MAX_COMPARED = 20_000;

const STATUS: Record<string, ContentfulStatusCode> = {
  NOT_FOUND: 404,
  NOT_OPEN: 409,
  WRONG_KIND: 400,
  TOO_MANY: 429,
  SERVER_FULL: 503,
  NOT_READING: 503,
  BAD_TOPIC: 400,
  SECRET: 409,
  MISSING_VARIABLE: 409,
  LAST_ONE: 409,
  NOT_HERE: 409,
  IS_RECORDING: 409,
  NOT_A_RECORDING: 400,
  BAD_FILE: 400,
};

export interface AppContext {
  env: Env;
  access: Access;
  doorman: Doorman;
  registry: Registry;
  testServers: TestServers;
  workspaces: Workspaces;
  recordings: Recordings;
  /** Everyone's on a server of your own, or one per visitor on a public one. */
  libraryOf: (owner: string) => Library;
  jobs: Jobs;
  live: Live;
  startLoad: (
    task: Omit<LoadTask, 'policy' | 'port' | 'mocks'>,
    onProgress: (result: LoadResult) => void,
    signal: AbortSignal,
  ) => Promise<LoadResult>;
  /** The interface, or null when it is not built. */
  web: Map<string, WebFile> | null;
  /** Address of this same server, seen from the inside. */
  origin: () => string;
}

type HonoEnv = { Bindings: HttpBindings; Variables: { identity: Identity } };

const password = z.string().min(MIN_PASSWORD_LENGTH).max(1_000);
const passwordSchema = z.object({ password: z.string().max(1_000), remember: z.boolean().default(false) });
const changeSchema = z.object({ current: z.string().max(1_000), next: password });
const keySchema = z.object({ name: z.string().trim().min(1).max(100) });
const openSchema = z.object({
  config: connectionConfigSchema,
  environment: z.string().nullable().default(null),
  /** For everyone who can enter, and not only for who opens it. An agent works like this, so people can watch. */
  shared: z.boolean().default(false),
});
const nameSchema = z.string().trim().min(1).max(100);
const textSchema = z.string().max(1024 * 1024);
const path = z.array(z.union([z.string(), z.number().int()])).max(50);
const compareSchema = z.object({
  recording: z.string(),
  /** Another address for the same messages. Empty uses the one of the recording. */
  url: z.string().max(10_000).default(''),
  environment: z.string().nullable().default(null),
  look: z.enum(['values', 'shape']).default('values'),
  ignore: z.array(z.string().max(200)).max(100).default([]),
});
const loadSchema = loadOptionsSchema.extend({ environment: z.string().nullable().default(null) });
/** A stranger's server is not ours to test, so a visitor can only do a small one. */
const PUBLIC_LOAD = { clients: 50, ms: 2 * 60_000 };
const rangeSchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1_000).default(200),
});
const closeSchema = z.object({
  code: z
    .number()
    .int()
    .refine((code) => code === 1000 || (code >= 3000 && code <= 4999), 'Use 1000, or 3000 to 4999')
    .default(1000),
  reason: z
    .string()
    .refine((text) => Buffer.byteLength(text) <= 123, 'Use at most 123 bytes')
    .default(''),
});

export function createApp({
  env,
  access,
  doorman,
  registry,
  testServers,
  workspaces,
  recordings,
  libraryOf,
  jobs,
  live,
  startLoad,
  web,
  origin,
}: AppContext): Hono<HonoEnv> {
  const app = new Hono<HonoEnv>();
  const attempts = new Attempts();

  app.use(
    secureHeaders({
      xFrameOptions: 'DENY',
      referrerPolicy: 'no-referrer',
      // Only our own files run here, so a message that looks like HTML can never become a script.
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // The message editor writes its styles from JavaScript.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        // For the AI, with the key of each person: to its provider, or to a model on their own computer.
        connectSrc: [
          "'self'",
          ...Object.values(AI_PROVIDERS).map(({ api }) => new URL(api).origin),
          'http://localhost:*',
          'http://127.0.0.1:*',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );
  app.onError((error, c) => {
    if (error instanceof EngineError) return fail(c, STATUS[error.code] ?? 502, error.code, error.message);
    if (error instanceof FileError) return fail(c, 400, 'BAD_FILE', error.message);
    if (error instanceof BusyError) return fail(c, 503, 'BUSY', 'Too many people are signing in. Try again.');
    if (error instanceof HTTPException)
      return fail(c, error.status as ContentfulStatusCode, 'BAD_REQUEST', error.message);
    console.error(error);
    return fail(c, 500, 'INTERNAL', 'Something went wrong on the server.');
  });
  app.notFound((c) => fail(c, 404, 'NOT_FOUND', 'There is nothing at this address.'));

  app.get('/api/health', (c) => c.json({ status: 'ok', version: VERSION }));

  app.use('/api/*', async (c, next) => {
    const problem = doorman.reject(c.env.incoming);
    if (problem) return fail(c, 403, 'OTHER_SITE', problem);
    c.header('Cache-Control', 'no-store');
    return next();
  });
  app.use(
    '/api/*',
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => fail(c, 413, 'TOO_BIG', 'That is too big.') }),
  );

  const giveCookie = (c: Context<HonoEnv>, token: string, maxAge?: number) =>
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      secure: doorman.isSecure(c.env.incoming),
      ...(maxAge !== undefined && { maxAge }),
    });

  /** What the screen needs to know before anything else. */
  app.get('/api/session', (c) => {
    const identity = doorman.identify(c.env.incoming);
    if (!identity && !access.required) giveCookie(c, doorman.newGuest(), REMEMBER_MS / 1_000);
    return c.json({
      signedIn: identity !== null || !access.required,
      passwordRequired: access.required,
      passwordFixed: access.fixed,
      mode: env.SOCKET_TESTER_MODE,
      version: VERSION,
    });
  });

  const checkPassword = async (c: Context<HonoEnv>, value: string) => {
    const address = doorman.address(c.env.incoming);
    const wait = attempts.waitFor(address);
    if (wait > 0) {
      c.header('Retry-After', String(Math.ceil(wait / 1_000)));
      return fail(c, 429, 'WAIT', 'Too many wrong tries. Wait a minute.');
    }
    attempts.start(address);
    if (!(await access.verify(value))) return fail(c, 401, 'WRONG_PASSWORD', 'That is not the password.');
    attempts.succeeded(address);
    return null;
  };

  app.post('/api/session', async (c) => {
    if (!access.required) return fail(c, 409, 'NO_PASSWORD', 'This server has no password.');
    const input = await readJson(c, passwordSchema);
    const problem = await checkPassword(c, input.password);
    if (problem) return problem;
    const { token, browser } = access.signIn(
      (c.req.header('user-agent') ?? 'Unknown').slice(0, 300),
      input.remember,
    );
    giveCookie(c, token, input.remember ? REMEMBER_MS / 1_000 : undefined);
    return c.json({ browser }, 201);
  });

  // Everything below needs to know who is asking.
  app.use('/api/*', async (c, next) => {
    const identity = doorman.identify(c.env.incoming);
    if (!identity) return fail(c, 401, 'SIGN_IN', 'Sign in first.');
    c.set('identity', identity);
    return next();
  });

  app.delete('/api/session', (c) => {
    const identity = c.get('identity');
    if (identity.kind === 'browser') access.signOut(identity.id);
    if (identity.kind === 'guest') registry.removeOwner(identity.owner);
    if (identity.kind !== 'key') giveCookie(c, '', 0);
    return c.body(null, 204);
  });

  // A key is for running tests. It cannot give itself more access.
  app.use('/api/access/*', async (c, next) => {
    if (c.get('identity').kind !== 'browser')
      return fail(c, 403, 'BROWSER_ONLY', 'Sign in with the password for this.');
    return next();
  });
  app.get('/api/access/browsers', (c) => {
    const identity = c.get('identity');
    const current = identity.kind === 'browser' ? identity.id : '';
    return c.json(access.listBrowsers().map((browser) => ({ ...browser, current: browser.id === current })));
  });
  app.delete('/api/access/browsers/:id', (c) =>
    access.signOut(c.req.param('id'))
      ? c.body(null, 204)
      : fail(c, 404, 'NOT_FOUND', 'That browser is not signed in.'),
  );
  app.put('/api/access/password', async (c) => {
    if (access.fixed)
      return fail(c, 409, 'FIXED', 'The password is set in SOCKET_TESTER_PASSWORD. Change it there.');
    const input = await readJson(c, changeSchema);
    const problem = await checkPassword(c, input.current);
    if (problem) return problem;
    const identity = c.get('identity');
    await access.setPassword(input.next, identity.kind === 'browser' ? identity.id : undefined);
    return c.body(null, 204);
  });
  app.get('/api/access/keys', (c) => c.json(access.listKeys()));
  app.post('/api/access/keys', async (c) => {
    const input = await readJson(c, keySchema);
    return c.json(access.createKey(input.name), 201);
  });
  app.delete('/api/access/keys/:id', (c) =>
    access.deleteKey(c.req.param('id'))
      ? c.body(null, 204)
      : fail(c, 404, 'NOT_FOUND', 'There is no such key.'),
  );

  app.post('/api/ai/:provider', async (c) => {
    const provider = c.req.param('provider');
    if (!isProvider(provider)) return fail(c, 404, 'NOT_FOUND', 'There is nothing at this address.');
    if (c.get('identity').kind === 'key' || !canRelay(c, env.SOCKET_TESTER_MODE === 'public'))
      return fail(c, 403, 'NOT_HERE', 'Only a page opened on this same computer can do that.');
    // The reason could have part of the question, so it is not logged.
    return relay(c, provider).catch(() =>
      fail(c, 502, 'UNREACHABLE', 'The provider could not be reached from this server.'),
    );
  });

  app.get('/api/test-servers', async (c) => c.json(await testServers.list(origin())));
  app.post('/api/test-servers/billing', async (c) => {
    const { address } = await readJson(c, z.object({ address: z.url({ protocol: /^amqps?$/ }).max(2_000) }));
    const started = await testServers.startBilling(address).catch((error) => {
      throw explainAmqp(error);
    });
    return started
      ? c.body(null, 204)
      : fail(c, 503, 'SERVER_FULL', 'Too many people are using this test. Try again later.');
  });

  const workspaceOf = (c: Context<HonoEnv>) => workspaces.for(c.get('identity').owner);
  app.get('/api/workspace', (c) => c.json(workspaceOf(c).view()));
  app.post('/api/saved', async (c) => {
    const id = workspaceOf(c).saveConnection(await readJson(c, savedConnectionSchema));
    return c.json({ id }, 201);
  });
  app.put('/api/saved/:id', async (c) => {
    const id = workspaceOf(c).saveConnection(await readJson(c, savedConnectionSchema), c.req.param('id'));
    return c.json({ id });
  });
  app.delete('/api/saved/:id', (c) => {
    workspaceOf(c).removeConnection(c.req.param('id'));
    return c.body(null, 204);
  });
  app.post('/api/environments', async (c) => {
    const id = workspaceOf(c).saveEnvironment(await readJson(c, environmentSchema));
    return c.json({ id }, 201);
  });
  app.put('/api/environments/:id', async (c) => {
    const id = workspaceOf(c).saveEnvironment(await readJson(c, environmentSchema), c.req.param('id'));
    return c.json({ id });
  });
  app.delete('/api/environments/:id', (c) => {
    workspaceOf(c).removeEnvironment(c.req.param('id'));
    return c.body(null, 204);
  });
  app.post('/api/sign-ins/try', async (c) =>
    c.json(await workspaceOf(c).trySignIn(await readJson(c, signInSchema))),
  );
  app.post('/api/sign-ins', async (c) => {
    const id = await workspaceOf(c).saveSignIn(await readJson(c, signInSchema));
    return c.json({ id }, 201);
  });
  app.post('/api/sign-ins/:id/run', async (c) => c.json(await workspaceOf(c).runSignIn(c.req.param('id'))));
  app.delete('/api/sign-ins/:id', (c) => {
    workspaceOf(c).removeSignIn(c.req.param('id'));
    return c.body(null, 204);
  });

  const sessionOf = (c: Context<HonoEnv>, id: string) => {
    const session = registry.get(c.get('identity').owner, id);
    if (!session) throw new EngineError('NOT_FOUND', 'That connection does not exist.');
    return session;
  };
  const find = (c: Context<HonoEnv>) => sessionOf(c, c.req.param('id') ?? '');
  /** One that we opened, and not one of an app that passes through here. */
  const findOwn = (c: Context<HonoEnv>) => {
    const session = find(c);
    if (session instanceof Connection) return session;
    throw new EngineError('WRONG_KIND', 'This connection belongs to your app, and only the app can do that.');
  };
  app.get('/api/connections', (c) =>
    c.json(registry.list(c.get('identity').owner).map((connection) => connection.snapshot())),
  );
  app.post('/api/connections', async (c) => {
    const { config, environment, shared } = await readJson(c, openSchema);
    const isShared = shared && env.SOCKET_TESTER_MODE !== 'public';
    const owner = isShared ? SHARED : c.get('identity').owner;
    const workspace = workspaceOf(c);
    if (environment) workspace.environmentName(environment);
    const connection = registry.create(owner, config, {
      environment,
      variables: workspace.variables(environment),
      renew: () => workspace.renewFor(config, environment),
    });
    return c.json(connection.snapshot(), 201);
  });
  app.get('/api/connections/:id', (c) => c.json(find(c).snapshot()));
  app.delete('/api/connections/:id', (c) => {
    registry.remove(c.get('identity').owner, find(c).id);
    return c.body(null, 204);
  });
  app.get('/api/connections/:id/messages', (c) => {
    const range = parse(rangeSchema, c.req.query());
    const { log } = find(c);
    return c.json({
      firstSeq: log.firstSeq,
      lastSeq: log.lastSeq,
      messages: log.after(range.after, range.limit),
    });
  });
  app.post('/api/connections/:id/messages', async (c) => {
    const connection = findOwn(c);
    await connection.send(await readJson(c, outgoingSchema));
    return c.body(null, 202);
  });
  app.post('/api/connections/:id/close', async (c) => {
    const connection = find(c);
    const { code, reason } = await readJson(c, closeSchema, {});
    connection.close(code, reason);
    return c.json(connection.snapshot());
  });
  app.post('/api/connections/:id/open', (c) => {
    const connection = findOwn(c);
    connection.open();
    return c.json(connection.snapshot());
  });

  app.post('/api/connections/:id/held/:held', async (c) => {
    const session = find(c);
    if (!(session instanceof InterceptedSession))
      throw new EngineError('NOT_FOUND', 'Nothing is waiting here.');
    const { action, data } = await readJson(
      c,
      z.object({ action: z.enum(['send', 'drop']), data: z.string().max(MAX_BODY_BYTES).optional() }),
    );
    session.decide(c.req.param('held'), action, data);
    return c.json(session.snapshot());
  });

  app.post('/api/proxies', async (c) => {
    const key = workspaceOf(c).saveProxy(await readJson(c, proxySchema));
    return c.json({ key }, 201);
  });
  app.put('/api/proxies/:key', async (c) => {
    const key = workspaceOf(c).saveProxy(await readJson(c, proxySchema), c.req.param('key'));
    return c.json({ key });
  });
  app.delete('/api/proxies/:key', (c) => {
    const { owner } = c.get('identity');
    const key = c.req.param('key');
    workspaces.for(owner).removeProxy(key);
    // The apps that were using it are cut too, because the address does not exist any more.
    for (const session of registry.list(owner)) {
      if (session.snapshot().proxy?.key === key) registry.remove(owner, session.id);
    }
    return c.body(null, 204);
  });

  app.post('/api/connections/:id/recording', async (c) => {
    const { name } = await readJson(c, z.object({ name: nameSchema }));
    const id = recordings.start(find(c), name);
    live.libraryChanged(null);
    return c.json({ id }, 201);
  });
  app.delete('/api/connections/:id/recording', async (c) => {
    const id = await recordings.stop(find(c));
    live.libraryChanged(null);
    return id ? c.json({ id }) : fail(c, 404, 'NOT_FOUND', 'This session is not being recorded.');
  });
  app.get('/api/recordings', async (c) => c.json(await recordings.list()));
  app.post('/api/recordings', bodyLimit({ maxSize: MAX_BODY_BYTES }), async (c) => {
    const id = recordings.add(await c.req.text());
    live.libraryChanged(null);
    return c.json({ id }, 201);
  });
  app.get('/api/recordings/:id', (c) => c.json(recordings.header(c.req.param('id'))));
  app.get('/api/recordings/:id/messages', async (c) => {
    const { after, limit } = parse(rangeSchema, c.req.query());
    return c.json(await recordings.messages(c.req.param('id'), after, limit));
  });
  app.get('/api/recordings/:id/chat', async (c) => c.json(await recordings.chat(c.req.param('id'))));
  app.post('/api/recordings/:id/chat', async (c) => {
    await recordings.addChat(c.req.param('id'), await readJson(c, z.array(exchangeSchema).min(1).max(500)));
    live.libraryChanged(null);
    return c.body(null, 204);
  });
  app.get('/api/recordings/:id/file', (c) => {
    const id = c.req.param('id');
    const file = createReadStream(recordings.path(id));
    c.header('Content-Type', 'application/x-ndjson');
    c.header('Content-Disposition', `attachment; filename="${recordings.fileName(id)}"`);
    return c.body(Readable.toWeb(file) as ReadableStream);
  });
  app.patch('/api/recordings/:id', async (c) => {
    const { name } = await readJson(c, z.object({ name: nameSchema }));
    await recordings.rename(c.req.param('id'), name);
    live.libraryChanged(null);
    return c.body(null, 204);
  });
  app.delete('/api/recordings/:id', async (c) => {
    await recordings.remove(c.req.param('id'));
    live.libraryChanged(null);
    return c.body(null, 204);
  });

  const mine = (c: Context<HonoEnv>) => libraryOf(c.get('identity').owner).scenarios;
  const libraryChanged = (c: Context<HonoEnv>) =>
    live.libraryChanged(env.SOCKET_TESTER_MODE === 'public' ? c.get('identity').owner : null);
  app.get('/api/scenarios', (c) => c.json(mine(c).list()));
  app.get('/api/scenarios/:id', (c) => c.json({ text: mine(c).text(c.req.param('id')) }));
  app.post('/api/scenarios', async (c) => {
    const input = await readJson(
      c,
      z.union([
        z.object({ name: nameSchema, text: textSchema }),
        z.object({ name: nameSchema, recording: z.string() }),
        /** Begins with one message of a session. */
        z.object({ name: nameSchema, connection: z.string(), seq: z.number().int() }),
      ]),
    );
    const id = mine(c).create(input.name, await firstText(c, input));
    libraryChanged(c);
    return c.json({ id }, 201);
  });
  const messageOf = (c: Context<HonoEnv>, connection: string, seq: number) => {
    const session = registry.get(c.get('identity').owner, connection);
    const [message] = session?.log.after(seq - 1, 1) ?? [];
    if (!session || message?.seq !== seq || message.direction === 'system') {
      throw new EngineError('NOT_FOUND', 'That message is no longer in memory.');
    }
    return { session, message };
  };
  const firstText = async (
    c: Context<HonoEnv>,
    input: { name: string } & (
      | { text: string }
      | { recording: string }
      | { connection: string; seq: number }
    ),
  ): Promise<string> => {
    if ('text' in input) return input.text;
    if ('recording' in input) {
      const { config } = recordings.header(input.recording);
      return scenarioFrom(
        input.name,
        config,
        await recordings.messages(input.recording, 0, MAX_COMPARED),
        config,
      );
    }
    const { session, message } = messageOf(c, input.connection, input.seq);
    return writeScenario({
      name: input.name,
      connect: withoutDefaults(session.config),
      steps: [stepFrom(message)],
    });
  };
  app.put('/api/scenarios/:id', async (c) => {
    const { text } = await readJson(c, z.object({ text: textSchema }));
    mine(c).save(c.req.param('id'), text);
    libraryChanged(c);
    return c.body(null, 204);
  });
  app.delete('/api/scenarios/:id', (c) => {
    mine(c).remove(c.req.param('id'));
    libraryOf(c.get('identity').owner).loads.remove(c.req.param('id'));
    libraryChanged(c);
    return c.body(null, 204);
  });
  app.post('/api/scenarios/:id/steps', async (c) => {
    const { connection, seq } = await readJson(
      c,
      z.object({ connection: z.string(), seq: z.number().int() }),
    );
    const id = c.req.param('id');
    const { message } = messageOf(c, connection, seq);
    // Read first, so a file with mistakes is not made worse.
    mine(c).read(id);
    mine(c).save(id, addStep(mine(c).text(id), stepFrom(message)));
    libraryChanged(c);
    return c.body(null, 204);
  });
  app.post('/api/scenarios/:id/accept', async (c) => {
    const input = await readJson(c, z.object({ step: z.number().int().min(0), path, value: z.unknown() }));
    const id = c.req.param('id');
    mine(c).save(id, acceptValue(mine(c).text(id), input.step, input.path, input.value));
    libraryChanged(c);
    return c.body(null, 204);
  });

  const mocksOf = (c: Context<HonoEnv>) => libraryOf(c.get('identity').owner).mocks;
  app.get('/api/mocks', (c) => c.json(mocksOf(c).list()));
  app.get('/api/mocks/:id', (c) => {
    const id = c.req.param('id');
    return c.json({ ...mocksOf(c).info(id), text: mocksOf(c).text(id) });
  });
  app.post('/api/mocks', async (c) => {
    const input = await readJson(
      c,
      z.union([
        z.object({ name: nameSchema, text: textSchema }),
        z.object({ name: nameSchema, recording: z.string() }),
        /** From what is in the memory of a session. */
        z.object({ name: nameSchema, connection: z.string() }),
      ]),
    );
    const text =
      'text' in input
        ? input.text
        : mockFrom(
            input.name,
            'recording' in input
              ? await recordings.messages(input.recording, 0, MAX_COMPARED)
              : sessionOf(c, input.connection).log.after(0, MAX_COMPARED),
          );
    const mock = mocksOf(c).create(input.name, text);
    libraryChanged(c);
    return c.json(mock, 201);
  });
  app.put('/api/mocks/:id', async (c) => {
    const { text } = await readJson(c, z.object({ text: textSchema }));
    return c.json(mocksOf(c).save(c.req.param('id'), text));
  });
  app.delete('/api/mocks/:id', (c) => {
    mocksOf(c).remove(c.req.param('id'));
    libraryChanged(c);
    return c.body(null, 204);
  });
  app.put('/api/mocks/:id/rules/:rule', async (c) => {
    const { off } = await readJson(c, z.object({ off: z.boolean() }));
    return c.json(mocksOf(c).switchRule(c.req.param('id'), Number(c.req.param('rule')), off));
  });
  app.post('/api/mocks/:id/control', async (c) => {
    const { action } = await readJson(c, z.object({ action: z.enum(['start', 'stop', ...MOCK_FAULTS]) }));
    return c.json(mocksOf(c).control(c.req.param('id'), action));
  });

  /** Opens a session for a job. It stays after the job, to look at its messages, until the next one like it. */
  const lastOf = new Map<string, string>();
  const openFor = (owner: string, about: string, config: ConnectionConfig, environment: string | null) => {
    const workspace = workspaces.for(owner);
    if (environment) workspace.environmentName(environment);
    return () => {
      const place = `${owner}/${about}`;
      const last = lastOf.get(place);
      if (last) registry.remove(owner, last);
      const connection = registry.create(owner, config, {
        environment,
        variables: workspace.variables(environment),
        renew: () => workspace.renewFor(config, environment),
      });
      lastOf.set(place, connection.id);
      return connection;
    };
  };
  const readyToRun = (c: Context<HonoEnv>, id: string) => {
    const scenario = mine(c).read(id);
    const { connect } = scenario;
    const config = typeof connect === 'string' ? workspaceOf(c).connection(connect) : connect;
    if (!config) throw new FileError(`There is no saved connection called ${String(connect)}`, null);
    return { scenario, config };
  };
  app.post('/api/scenarios/:id/run', async (c) => {
    const { environment } = await readJson(
      c,
      z.object({ environment: z.string().nullable().default(null) }),
      {},
    );
    const { owner } = c.get('identity');
    const id = c.req.param('id');
    const { scenario, config } = readyToRun(c, id);
    const open = openFor(owner, id, { ...config, name: scenario.name }, environment);
    return c.json(jobs.runScenario(owner, id, scenario, open), 201);
  });
  app.get('/api/scenarios/:id/load', (c) => {
    const { scenarios, loads } = libraryOf(c.get('identity').owner);
    const id = c.req.param('id');
    scenarios.text(id);
    return c.json(loads.list(id));
  });
  app.post('/api/scenarios/:id/load', async (c) => {
    const { environment, ...options } = await readJson(c, loadSchema);
    const { owner } = c.get('identity');
    const id = c.req.param('id');
    const { scenario, config } = readyToRun(c, id);
    if (env.SOCKET_TESTER_MODE === 'public') {
      const isShort = options.upMs + options.holdMs + options.downMs <= PUBLIC_LOAD.ms;
      if (options.clients > PUBLIC_LOAD.clients || !isShort)
        return fail(c, 400, 'BAD_REQUEST', 'Here a load test has 50 clients and two minutes at most.');
    }
    const variables = usedVariables([config, scenario], workspaces.for(owner).variables(environment));
    const job = jobs.load(
      owner,
      id,
      options,
      (...rest) => startLoad({ scenario, config, options, variables }, ...rest),
      (result) => {
        if (result.status !== 'stopped') libraryOf(owner).loads.add(id, result);
      },
    );
    return c.json(job, 201);
  });
  app.post('/api/comparisons', async (c) => {
    const input = await readJson(c, compareSchema);
    const { owner } = c.get('identity');
    const header = recordings.header(input.recording);
    const messages = await recordings.messages(input.recording, 0, MAX_COMPARED);
    const config = parse(connectionConfigSchema, {
      ...header.config,
      name: header.name,
      ...(input.url && { url: input.url }),
    });
    const open = openFor(owner, input.recording, config, input.environment);
    return c.json(jobs.compare(owner, input.recording, messages, input, open), 201);
  });
  app.get('/api/jobs/:id', (c) => {
    const job = jobs.get(c.get('identity').owner, c.req.param('id'));
    return job ? c.json(job) : fail(c, 404, 'NOT_FOUND', 'That result does not exist any more.');
  });
  app.delete('/api/jobs/:id', (c) =>
    jobs.stop(c.get('identity').owner, c.req.param('id'))
      ? c.body(null, 204)
      : fail(c, 404, 'NOT_FOUND', 'That result does not exist any more.'),
  );

  /** Without a password there are no keys, and all the agents are the same guest. */
  const agent = doorman.newGuest();
  app.all('/mcp', async (c) => {
    if (env.SOCKET_TESTER_MODE === 'public')
      return fail(c, 404, 'NOT_FOUND', 'The public version has no access for agents.');
    const { incoming } = c.env;
    const problem = doorman.reject(incoming);
    if (problem) return fail(c, 403, 'OTHER_SITE', problem);
    if (access.required && doorman.identify(incoming)?.kind !== 'key')
      return fail(
        c,
        401,
        'SIGN_IN',
        'Send an API key as "Authorization: Bearer <key>". Make one in Settings.',
      );
    // The same routes as everybody, with the same rules.
    const asked = access.required
      ? incoming
      : Object.create(incoming, {
          headers: { value: { host: incoming.headers.host, cookie: `${COOKIE}=${agent}` } },
        });
    const call: Call = async (path, method = 'GET', body) => {
      const response = await app.request(
        path,
        { method, ...(body !== undefined && { body: JSON.stringify(body) }) },
        { ...c.env, incoming: asked },
      );
      const text = await response.text();
      const json = text ? JSON.parse(text) : null;
      if (!response.ok) throw new Error(json?.error?.message ?? `It answered ${response.status}.`);
      return json;
    };
    const address =
      env.PUBLIC_URL || `${doorman.isSecure(incoming) ? 'https' : 'http'}://${incoming.headers.host}`;
    const handler = createMcpHandler(() => createMcpServer(call, VERSION, address), {
      onerror: (error) => console.error(error),
    });
    return handler.fetch(c.req.raw);
  });

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) return c.notFound();
    if (!web) return c.text(`Socket Tester ${VERSION} is running, but its interface is not built.\n`, 503);
    // The interface has its own pages, and all of them start from the same file.
    // The address of some of them ends with the name of a file, such as /scenarios/login.scenario.yaml.
    const isPage = extname(c.req.path) === '' || /^\/(scenarios|mocks|recordings)\//.test(c.req.path);
    const file = web.get(c.req.path) ?? (isPage ? web.get('/index.html') : undefined);
    if (!file) return c.notFound();
    c.header('Content-Type', file.type);
    c.header('Cache-Control', file.isFixed ? 'public, max-age=31536000, immutable' : 'no-cache');
    return c.body(file.body);
  });

  return app;
}

function fail(c: Context, status: ContentfulStatusCode, code: string, message: string): Response {
  return c.json({ error: { code, message } }, status);
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
  throw new HTTPException(400, { message: `${where}${issue?.message ?? 'Not valid'}` });
}

async function readJson<T extends z.ZodType>(c: Context, schema: T, empty?: unknown): Promise<z.output<T>> {
  const text = await c.req.text();
  let value: unknown = empty;
  if (text !== '' || empty === undefined) {
    try {
      value = JSON.parse(text);
    } catch {
      throw new HTTPException(400, { message: 'Send valid JSON.' });
    }
  }
  return parse(schema, value);
}
