import { extname } from 'node:path';
import type { HttpBindings } from '@hono/node-server';
import { EngineError, type Registry } from '@socket-tester/engine';
import type { TestServers } from '@socket-tester/mock';
import {
  connectionConfigSchema,
  environmentSchema,
  outgoingSchema,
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
import { Attempts } from './attempts.ts';
import type { Env } from './env.ts';
import { COOKIE, type Doorman, type Identity } from './identity.ts';
import type { WebFile } from './web.ts';
import type { Workspaces } from './workspace.ts';

export const VERSION = '2.0.0';
/** Room for the biggest message once it is written as base64 inside JSON. */
const MAX_BODY_BYTES = 15 * 1024 * 1024;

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
};

export interface AppContext {
  env: Env;
  access: Access;
  doorman: Doorman;
  registry: Registry;
  testServers: TestServers;
  workspaces: Workspaces;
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
});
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
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );
  app.onError((error, c) => {
    if (error instanceof EngineError) return fail(c, STATUS[error.code] ?? 502, error.code, error.message);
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

  app.get('/api/test-servers', async (c) => c.json(await testServers.list(origin())));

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

  const find = (c: Context<HonoEnv>) => {
    const connection = registry.get(c.get('identity').owner, c.req.param('id') ?? '');
    if (!connection) throw new EngineError('NOT_FOUND', 'That connection does not exist.');
    return connection;
  };
  app.get('/api/connections', (c) =>
    c.json(registry.list(c.get('identity').owner).map((connection) => connection.snapshot())),
  );
  app.post('/api/connections', async (c) => {
    const { config, environment } = await readJson(c, openSchema);
    const { owner } = c.get('identity');
    const workspace = workspaces.for(owner);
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
    const connection = find(c);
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
    const connection = find(c);
    connection.open();
    return c.json(connection.snapshot());
  });

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) return c.notFound();
    if (!web) return c.text(`Socket Tester ${VERSION} is running, but its interface is not built.\n`, 503);
    // The interface has its own pages, and all of them start from the same file.
    const file = web.get(c.req.path) ?? (extname(c.req.path) === '' ? web.get('/index.html') : undefined);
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
