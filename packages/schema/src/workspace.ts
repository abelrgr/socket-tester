import { z } from 'zod';
import { connectionConfigSchema, outgoingSchema } from './connection.ts';

const variableName = z
  .string()
  .max(100)
  .regex(/^[A-Z][A-Z0-9_]*$/, 'Use capital letters, numbers and _, like ORDERS_TOKEN');
const name = z.string().trim().min(1).max(100);

/** A connection kept in its own file, ready for Git. */
export const savedConnectionSchema = z.object({
  name,
  config: connectionConfigSchema,
  messages: z
    .array(z.object({ name, message: outgoingSchema }))
    .max(200)
    .default([]),
});
export type SavedConnectionInput = z.output<typeof savedConnectionSchema>;
export type SavedConnection = SavedConnectionInput & { id: string };

export const environmentSchema = z.object({
  name,
  variables: z
    .array(
      z.object({
        name: variableName,
        /** Left out to keep a secret as it was, since the screen never gets to see it. */
        value: z.string().max(100_000).optional(),
        secret: z.boolean().default(false),
      }),
    )
    .max(200)
    .refine(
      (list) => new Set(list.map((one) => one.name)).size === list.length,
      'Two variables have the same name',
    )
    .default([]),
});
export type EnvironmentInput = z.output<typeof environmentSchema>;
export interface Environment {
  id: string;
  name: string;
  /** `value` is null for a secret. */
  variables: { name: string; secret: boolean; value: string | null }[];
}

const signInCommon = {
  environment: z.string(),
  /** Where the token is kept. */
  variable: variableName,
  /** Where the token is in the reply, such as access_token or data.token. */
  field: z.string().min(1).max(200),
  renew: z.enum(['early', 'rejected', 'never']).default('early'),
};
const url = z.string().refine((value) => /^https?:$/.test(URL.parse(value)?.protocol ?? ''), {
  error: 'Use an address that starts with http:// or https://',
});
export const signInSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('login'),
    method: z.enum(['GET', 'POST', 'PUT']).default('POST'),
    url,
    headers: z.record(z.string(), z.string()).default({}),
    body: z.string().max(100_000).default(''),
    ...signInCommon,
  }),
  z.object({
    kind: z.literal('oauth'),
    url,
    clientId: z.string(),
    clientSecret: z.string(),
    scope: z.string().default(''),
    ...signInCommon,
  }),
]);
export type SignInInput = z.output<typeof signInSchema>;
export type SignIn = SignInInput & {
  id: string;
  expiresAt: number | null;
  /** Why the last try failed, or null when it went well. */
  error: string | null;
};

/** One value of the reply. Long ones are cut, because one of them is the token. */
export interface ReplyField {
  path: string;
  preview: string;
  looksLikeToken: boolean;
  /** Read from the token itself, when it is a JWT. */
  user: string | null;
  scopes: string | null;
  expiresAt: number | null;
}

export interface SignInReply {
  status: number;
  ms: number;
  fields: ReplyField[];
}

/** An address for your own app. What it sends goes to the real server, and you see it here. */
export const proxySchema = z.object({
  name,
  target: z.string().refine((value) => {
    const url = URL.parse(value);
    return url !== null && /^wss?:$/.test(url.protocol) && url.hostname !== '';
  }, 'Use an address that starts with ws:// or wss://'),
  verifyTls: z.boolean().default(true),
  /** Which messages wait for you: the ones your app sends with `holdText` inside, or all in both directions. */
  hold: z.enum(['nothing', 'text', 'everything']).default('nothing'),
  holdText: z.string().max(1_000).default(''),
  /** Makes the server look slow. */
  delayMs: z.number().int().min(0).max(60_000).default(0),
});
export type ProxyInput = z.output<typeof proxySchema>;
/** `key` is the last part of its address, and it is a secret: the address works without the password. */
export type AppProxy = ProxyInput & { key: string };

export interface Workspace {
  proxies: AppProxy[];
  environments: Environment[];
  saved: SavedConnection[];
  signIns: SignIn[];
  /** Files that could not be read, so a typing mistake does not look like lost work. */
  problems: { file: string; message: string }[];
}
