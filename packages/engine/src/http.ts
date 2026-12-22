import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { performance } from 'node:perf_hooks';
import { Dialer } from './dialer.ts';
import { EngineError, fromNetworkError } from './failure.ts';
import type { NetworkPolicy } from './policy.ts';

export interface HttpReply {
  status: number;
  ms: number;
  body: string;
}

interface HttpCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** One HTTP request under the same network rules as the connections. It does not follow redirects. */
export async function requestOnce(
  call: HttpCall,
  policy: NetworkPolicy,
  { timeoutMs = 15_000, maxBytes = 1024 * 1024 } = {},
): Promise<HttpReply> {
  const url = URL.parse(call.url);
  if (!url || !/^https?:$/.test(url.protocol))
    throw new EngineError('BAD_ADDRESS', 'The address is not valid.');
  const secure = url.protocol === 'https:';
  const dialer = new Dialer({
    secure,
    verifyTls: true,
    policy,
    trusted: policy.isTrusted?.(url) ?? false,
    onStep: () => {},
    alpn: ['http/1.1'],
  });
  const start = performance.now();
  try {
    return await new Promise<HttpReply>((resolve, reject) => {
      const request = (secure ? httpsRequest : httpRequest)(
        url,
        { method: call.method, headers: call.headers, agent: dialer, signal: AbortSignal.timeout(timeoutMs) },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) request.destroy(new EngineError('TOO_BIG', 'The reply is too big.'));
            else chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () =>
            resolve({
              status: response.statusCode ?? 0,
              ms: performance.now() - start,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      request.on('error', reject);
      request.end(call.body || undefined);
    });
  } catch (error) {
    if ((error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError') {
      throw new EngineError('ETIMEDOUT', 'The server did not answer in time.');
    }
    throw dialer.failure ?? fromNetworkError(error);
  } finally {
    dialer.destroy();
  }
}
