import { z } from 'zod';

const flag = z
  .enum(['0', '1', 'true', 'false', ''])
  .default('')
  .transform((value) => value === '1' || value === 'true');
const count = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

const envSchema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  DATA_DIR: z.string().default('./data'),
  /** The built interface. Found by itself when it is in the usual place. */
  WEB_DIR: z.string().default(''),
  /** Empty: one is made on the first start. "off": no password. */
  SOCKET_TESTER_PASSWORD: z.string().default(''),
  /** "public" blocks private networks and lowers the limits. */
  SOCKET_TESTER_MODE: z.enum(['local', 'public']).default('local'),
  /** The address people use, when it is not localhost. For example https://sockets.example.com */
  PUBLIC_URL: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).default(''),
  /** Only behind your own reverse proxy, because it trusts the X-Forwarded headers. */
  TRUST_PROXY: flag,
  /** What `localhost` means for the connections. Docker sets it to the host machine. */
  LOCALHOST_ALIAS: z.string().default(''),
  /** RabbitMQ for the AMQP test server. Compose sets it when you start the brokers. */
  AMQP_TEST_URL: z.union([z.literal(''), z.url({ protocol: /^amqps?$/ })]).default(''),
  MAX_CONNECTIONS_PER_BROWSER: count(20),
  MAX_CONNECTIONS: count(500),
  IDLE_MINUTES: z.coerce.number().int().min(1).optional(),
});

export type Env = z.infer<typeof envSchema>;

export function readEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  // Names only. The value could be the password.
  const problems = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Check these settings:\n  ${problems.join('\n  ')}`);
}
