import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { parse as parseCookies } from 'hono/utils/cookie';
import { type Access, browserOwner, keyOwner } from './access.ts';
import type { Env } from './env.ts';

export const COOKIE = 'socket_tester';

export type Identity =
  | { kind: 'browser'; owner: string; id: string }
  | { kind: 'key'; owner: string; id: string }
  /** There is no password, so the cookie only keeps each browser's sessions apart. */
  | { kind: 'guest'; owner: string };

/** Works for both HTTP and WebSocket, so the two can never have different rules. */
export class Doorman {
  readonly #access: Access;
  readonly #env: Env;

  constructor(access: Access, env: Env) {
    this.#access = access;
    this.#env = env;
  }

  identify(request: IncomingMessage): Identity | null {
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (bearer) {
      const key = this.#access.findKey(bearer);
      return key && { kind: 'key', id: key.id, owner: keyOwner(key.id) };
    }
    const token = parseCookies(request.headers.cookie ?? '', COOKIE)[COOKIE];
    if (!token) return null;
    if (!this.#access.required) {
      return /^guest_[\w-]{43}$/.test(token) ? { kind: 'guest', owner: token } : null;
    }
    const browser = this.#access.findBrowser(token);
    return browser && { kind: 'browser', id: browser.id, owner: browserOwner(browser.id) };
  }

  newGuest(): string {
    return `guest_${randomBytes(32).toString('base64url')}`;
  }

  /** Why this request may come from another website, or null when it is fine. */
  reject(request: IncomingMessage): string | null {
    const host = request.headers.host ?? '';
    const publicHost = this.#env.PUBLIC_URL ? new URL(this.#env.PUBLIC_URL).host : '';
    const { origin } = request.headers;
    if (origin !== undefined) {
      const from = URL.parse(origin)?.host;
      if (!from || (from !== host && from !== publicHost)) return 'This request comes from another website.';
    }
    if (!this.#access.required && host !== publicHost) {
      // Without a password, a website could point its own name to this computer and use it from there.
      // A name we do not know is the only way to do that.
      const name = URL.parse(`http://${host}`)?.hostname.replace(/^\[|\]$/g, '') ?? '';
      if (name !== 'localhost' && !name.endsWith('.localhost') && !isIP(name)) {
        return 'Set PUBLIC_URL to use this name without a password.';
      }
    }
    return null;
  }

  address(request: IncomingMessage): string {
    if (this.#env.TRUST_PROXY) {
      // The last one is written by our own proxy. The others are whatever the visitor sent.
      const last = header(request, 'x-forwarded-for').split(',').at(-1)?.trim();
      if (last && isIP(last)) return last;
    }
    return request.socket.remoteAddress ?? '';
  }

  isSecure(request: IncomingMessage): boolean {
    return (
      this.#env.TRUST_PROXY && header(request, 'x-forwarded-proto').split(',').at(-1)?.trim() === 'https'
    );
  }
}

function header(request: IncomingMessage, name: string): string {
  const value = request.headers[name];
  return Array.isArray(value) ? value.join(',') : (value ?? '');
}
