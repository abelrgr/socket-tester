import { lookup } from 'node:dns/promises';
import { Agent } from 'node:http';
import { isIP, connect as netConnect, type Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import type { Duplex } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import type { Step } from '@socket-tester/schema';
import { EngineError, fromNetworkError } from './failure.ts';
import { isLoopbackName, isPublicAddress, type NetworkPolicy } from './policy.ts';
import { type NetworkConditions, SlowSocket } from './slow-socket.ts';

export interface Target {
  host: string;
  port: number | string;
  servername?: string;
}

interface DialerOptions {
  secure: boolean;
  verifyTls: boolean;
  policy: NetworkPolicy;
  trusted: boolean;
  onStep: (step: Step) => void;
  /** Makes the network worse on purpose. */
  network?: NetworkConditions | undefined;
  /** Protocol names to offer over TLS. */
  alpn?: string[];
}

/**
 * Opens every TCP and TLS connection of a session, for WebSocket and for Socket.IO.
 *
 * The name is looked up once, the result is checked against the policy and that same result is used to
 * connect. A server cannot pass the check with one address and be reached at another.
 */
export class Dialer extends Agent {
  /** What went wrong below HTTP, which the libraries on top tend to hide. */
  failure: EngineError | null = null;
  readonly #options: DialerOptions;
  readonly #open = new Set<Socket>();
  #closed = false;

  constructor(options: DialerOptions) {
    super({ keepAlive: true, maxSockets: 8 });
    this.#options = options;
    // Node checks these two before it accepts the agent for an https: request.
    Object.assign(this, {
      protocol: options.secure ? 'https:' : 'http:',
      defaultPort: options.secure ? 443 : 80,
    });
  }

  override createConnection(target: object, done?: (error: Error | null, stream: Duplex) => void): undefined {
    this.dial(target as Target).then(
      (socket) => done?.(null, socket),
      (error) => done?.(error, undefined as unknown as Duplex),
    );
  }

  override destroy(): void {
    this.#closed = true;
    super.destroy();
    for (const socket of this.#open) socket.destroy();
  }

  /** For the protocols that are not HTTP and want the socket itself. */
  async dial(target: Target): Promise<Socket> {
    try {
      const socket = await this.#dial(target);
      return this.#options.network
        ? (new SlowSocket(socket, this.#options.network) as unknown as Socket)
        : socket;
    } catch (error) {
      this.failure ??= fromNetworkError(error);
      throw this.failure;
    }
  }

  async #dial(target: Target): Promise<Socket> {
    const host = target.host.replace(/^\[|\]$/g, '');
    const addresses = await this.#step(
      'resolve',
      () => this.#resolve(host),
      (found) => found.map((entry) => entry.address).join(', '),
    );
    const tcp = await this.#step('tcp', () =>
      this.#ready('connect', () =>
        netConnect({
          host,
          port: Number(target.port),
          autoSelectFamily: true,
          noDelay: true,
          keepAlive: true,
          // Reuse what was already checked. Node skips this when `host` is an address, which is why
          // an alias of an address goes through `host` itself.
          ...(isIP(host) && addresses[0]?.address !== host ? { host: addresses[0]?.address ?? host } : {}),
          lookup: (_name, options, callback) => {
            const first = addresses[0];
            if (options.all) callback(null, addresses);
            else callback(null, first?.address ?? '', first?.family ?? 4);
          },
        }),
      ),
    );
    if (!this.#options.secure) {
      this.#options.onStep({ name: 'tls', status: 'skipped' });
      return tcp;
    }
    return this.#step(
      'tls',
      () =>
        this.#ready('secureConnect', () =>
          tlsConnect({
            socket: tcp,
            servername: target.servername ?? (isIP(host) ? '' : host),
            // With no server name Node would check the certificate against "localhost".
            host,
            rejectUnauthorized: this.#options.verifyTls,
            ...(this.#options.alpn && { ALPNProtocols: this.#options.alpn }),
          }),
        ),
      (socket) => {
        const until = Date.parse(socket.getPeerCertificate().valid_to);
        const days = Math.floor((until - Date.now()) / 86_400_000);
        const checked = socket.authorized ? `valid for ${days} days` : 'not verified';
        return `${socket.getProtocol()}, certificate ${checked}`;
      },
    );
  }

  async #resolve(host: string): Promise<{ address: string; family: number }[]> {
    const { policy, trusted } = this.#options;
    const name = policy.localhostAlias && !trusted && isLoopbackName(host) ? policy.localhostAlias : host;
    const family = isIP(name);
    const found = family ? [{ address: name, family }] : await lookup(name, { all: true });
    if (!policy.allowPrivate && !trusted && !found.every((entry) => isPublicAddress(entry.address))) {
      throw new EngineError('PRIVATE_NETWORK', 'This server does not connect to private networks.', {
        step: 'resolve',
      });
    }
    return found;
  }

  #ready<T extends Socket>(event: 'connect' | 'secureConnect', open: () => T): Promise<T> {
    if (this.#closed) return Promise.reject(new EngineError('CANCELLED', 'The attempt was cancelled.'));
    return new Promise((resolve, reject) => {
      const socket = open();
      this.#open.add(socket);
      socket.once('close', () => {
        this.#open.delete(socket);
        reject(new EngineError('ECONNRESET', 'The server cut the connection.'));
      });
      socket.once('error', reject);
      socket.once(event, () => {
        socket.off('error', reject);
        resolve(socket);
      });
    });
  }

  async #step<T>(name: Step['name'], run: () => Promise<T>, detail?: (value: T) => string): Promise<T> {
    const start = performance.now();
    try {
      const value = await run();
      const ms = performance.now() - start;
      this.#options.onStep({ name, status: 'passed', ms, ...(detail && { detail: detail(value) }) });
      return value;
    } catch (error) {
      const failure = fromNetworkError(error, name);
      this.#options.onStep({
        name,
        status: 'failed',
        ms: performance.now() - start,
        detail: failure.message,
      });
      throw failure;
    }
  }
}
