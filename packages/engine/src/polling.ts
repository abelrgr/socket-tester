import { type ClientRequest, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Fetch, NodeWebSocket } from 'engine.io-client';
import type { Dialer } from './dialer.ts';

export type TransportFailure = (status: number) => void;

/**
 * HTTP long polling for Socket.IO.
 *
 * The one in the library follows redirects by itself, outside our dialer. That would let a public server send
 * us to a private address and would hand it the person's headers, so here a redirect is just an error.
 */
export function pollingTransport(dialer: Dialer, maxBytes: number, onStatus: TransportFailure) {
  return class Polling extends Fetch {
    readonly #requests = new Set<ClientRequest>();

    override doPoll(): void {
      this.#exchange().then(
        (body) => this.onData(body),
        (error) => this.onError('polling read error', error),
      );
    }

    override doWrite(data: string, callback: () => void): void {
      this.#exchange(data).then(
        () => callback(),
        (error) => this.onError('polling write error', error),
      );
    }

    override doClose(): void {
      super.doClose();
      // A poll can stay open for as long as the server likes. Nobody is waiting for it any more.
      setTimeout(() => {
        for (const request of this.#requests) request.destroy();
      }, 1_000).unref();
    }

    #exchange(body?: string): Promise<string> {
      return new Promise((resolve, reject) => {
        const url = new URL(this.uri());
        const headers: Record<string, string> = { ...this.opts.extraHeaders };
        if (body !== undefined) headers['content-type'] = 'text/plain;charset=UTF-8';
        const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
          url,
          { method: body === undefined ? 'GET' : 'POST', headers, agent: dialer },
          (response) => {
            const chunks: Buffer[] = [];
            let size = 0;
            response.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > maxBytes) request.destroy(new Error('The reply is too big.'));
              else chunks.push(chunk);
            });
            response.on('error', reject);
            response.on('end', () => {
              if (response.statusCode === 200) return resolve(Buffer.concat(chunks).toString());
              onStatus(response.statusCode ?? 0);
              reject(new Error(`HTTP ${response.statusCode}`));
            });
          },
        );
        this.#requests.add(request);
        request.on('close', () => this.#requests.delete(request));
        request.on('error', reject);
        request.end(body);
      });
    }
  };
}

export function websocketTransport(maxPayload: number, onStatus: TransportFailure) {
  return class LimitedWebSocket extends NodeWebSocket {
    override createSocket(
      uri: string,
      protocols: string | string[] | undefined,
      opts: Record<string, unknown>,
    ) {
      const socket = super.createSocket(uri, protocols, { ...opts, maxPayload, followRedirects: false });
      socket.on('unexpected-response', (request: ClientRequest, response: { statusCode?: number }) => {
        onStatus(response.statusCode ?? 0);
        request.destroy();
        socket.emit('error', new Error(`HTTP ${response.statusCode}`));
        socket.emit('close', 1006, Buffer.alloc(0));
      });
      return socket;
    }
  };
}
