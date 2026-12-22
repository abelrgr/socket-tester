import {
  EngineError,
  type NetworkPolicy,
  requestOnce,
  strictFiller,
  type VariableSource,
} from '@socket-tester/engine';
import type { ReplyField, SignInInput, SignInReply } from '@socket-tester/schema';

const MAX_FIELDS = 100;
const KNOWN = ['access_token', 'accessToken', 'token', 'id_token', 'idToken', 'jwt'];

export interface Token {
  value: string;
  expiresAt: number | null;
}

type Fields = Map<string, string>;

/** Asks for the token. The reply for the screen has every long value cut. */
export async function signIn(
  input: SignInInput,
  variables: VariableSource,
  policy: NetworkPolicy,
): Promise<{ reply: SignInReply; token: Token | null }> {
  const { status, ms, body } = await requestOnce(toRequest(input, variables), policy);
  const fields = readFields(body);
  const expiresIn = Number(fields.get('expires_in') ?? fields.get('expiresIn'));
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1_000 : null;
  const reply = {
    status,
    ms,
    fields: [...fields]
      .map(([path, value]) => describe(path, value, expiresAt))
      .sort((a, b) => rank(a.path) - rank(b.path)),
  };
  const value = status >= 200 && status < 300 ? fields.get(input.field) : undefined;
  return {
    reply,
    token: value ? { value, expiresAt: expiresAt ?? readJwt(value)?.expiresAt ?? null } : null,
  };
}

function toRequest(input: SignInInput, variables: VariableSource) {
  const fill = strictFiller(variables);
  if (input.kind === 'login') {
    const headers = Object.fromEntries(
      Object.entries(input.headers).map(([name, value]) => [name, fill(value)]),
    );
    const hasType = Object.keys(headers).some((name) => name.toLowerCase() === 'content-type');
    // Inside JSON a password with a quote has to be escaped, or it would break the message.
    const isJson = !hasType && /^\s*[{[]/.test(input.body);
    const body = isJson
      ? strictFiller({ get: (name) => escaped(variables, name) })(input.body)
      : fill(input.body);
    return {
      method: input.method,
      url: fill(input.url),
      headers: {
        accept: 'application/json',
        ...(isJson && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: input.method === 'GET' ? '' : body,
    };
  }
  const form = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: fill(input.clientId),
    client_secret: fill(input.clientSecret),
    ...(input.scope && { scope: fill(input.scope) }),
  });
  return {
    method: 'POST',
    url: fill(input.url),
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  };
}

function escaped(variables: VariableSource, name: string) {
  const variable = variables.get(name);
  return variable && { ...variable, value: JSON.stringify(variable.value).slice(1, -1) };
}

/** Every simple value of the reply with its path. A reply that is just text is one field called "body". */
function readFields(body: string): Fields {
  const fields: Fields = new Map();
  const visit = (value: unknown, path: string) => {
    if (fields.size >= MAX_FIELDS) return;
    if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) visit(item, path ? `${path}.${key}` : key);
    } else if (value !== null && value !== undefined) {
      fields.set(path || 'body', String(value));
    }
  };
  try {
    visit(JSON.parse(body), '');
  } catch {
    if (body.trim()) fields.set('body', body.trim());
  }
  return fields;
}

function describe(path: string, value: string, expiresAt: number | null): ReplyField {
  const jwt = readJwt(value);
  const isRefresh = /refresh/i.test(path);
  return {
    path,
    preview:
      value.length > 16
        ? `${value.slice(0, 8)}…`
        : /token|secret|password|key/i.test(path) && !/type/i.test(path)
          ? '…'
          : value,
    looksLikeToken: !isRefresh && (jwt !== null || (value.length >= 16 && !/\s/.test(value))),
    user: jwt?.user ?? null,
    scopes: jwt?.scopes ?? null,
    expiresAt: jwt?.expiresAt ?? expiresAt,
  };
}

function rank(path: string): number {
  const index = KNOWN.indexOf(path.split('.').at(-1) ?? '');
  return index < 0 ? KNOWN.length : index;
}

/** Reads a JWT without checking its signature: only the server that made it can do that. */
function readJwt(
  value: string,
): { user: string | null; scopes: string | null; expiresAt: number | null } | null {
  const parts = value.split('.');
  if (parts.length !== 3 || !value.startsWith('ey')) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString());
    const text = (...names: string[]) =>
      names.map((name) => claims[name]).find((one) => typeof one === 'string') ?? null;
    const scopes = claims.scope ?? claims.scopes ?? claims.scp;
    return {
      user: text('email', 'preferred_username', 'name', 'sub'),
      scopes: Array.isArray(scopes) ? scopes.join(' ') : typeof scopes === 'string' ? scopes : null,
      expiresAt: typeof claims.exp === 'number' ? claims.exp * 1_000 : null,
    };
  } catch {
    return null;
  }
}

export function noToken(input: SignInInput, reply: SignInReply): EngineError {
  if (reply.status < 200 || reply.status >= 300)
    return new EngineError('SIGN_IN_FAILED', `The server answered ${reply.status}.`);
  return new EngineError('NO_TOKEN', `The reply has no ${input.field}.`);
}
