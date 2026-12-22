import { performance } from 'node:perf_hooks';
import type { Outgoing, WebSocketConfig } from '@socket-tester/schema';
import { type RawData, WebSocket } from 'ws';
import { type Adapter, type AdapterContext, MAX_QUEUED_BYTES } from './adapter.ts';
import { EngineError, fromHttpStatus, fromNetworkError } from './failure.ts';

export function openWebSocket(config: WebSocketConfig, context: AdapterContext): Adapter {
  const { dialer, hooks } = context;
  const socket = new WebSocket(config.url, config.subprotocols, {
    agent: dialer,
    headers: config.headers,
    maxPayload: context.maxPayloadBytes,
    followRedirects: false,
  });
  let error: EngineError | undefined;
  let ended = false;
  let pinger: NodeJS.Timeout | undefined;
  let lastHeard = performance.now();

  const end = (code: number | undefined, reason: string) => {
    if (ended) return;
    ended = true;
    clearInterval(pinger);
    hooks.onEnd({ ...(code !== undefined && { code }), reason, ...(error && { error }) });
  };

  socket.on('open', () => {
    lastHeard = performance.now();
    hooks.onOpen(socket.protocol ? `Subprotocol ${socket.protocol}` : 'No subprotocol');
    if (config.pingIntervalMs === 0) return;
    pinger = setInterval(() => {
      // Some servers never answer pings, so only complete silence counts as a dead connection.
      if (performance.now() - lastHeard > config.pingIntervalMs * 2.5) {
        error = new EngineError('SILENT', 'The server stopped answering.');
        socket.terminate();
        return;
      }
      socket.ping(String(performance.now()));
    }, config.pingIntervalMs);
  });
  socket.on('pong', (data) => {
    lastHeard = performance.now();
    const sentAt = Number(data.toString());
    if (data.length > 0 && Number.isFinite(sentAt)) hooks.onPing(performance.now() - sentAt);
  });
  socket.on('ping', () => {
    lastHeard = performance.now();
  });
  socket.on('message', (data, isBinary) => {
    lastHeard = performance.now();
    hooks.onMessage({ kind: isBinary ? 'binary' : 'text', data: toBuffer(data) });
  });
  socket.on('unexpected-response', (request, response) => {
    error = fromHttpStatus(response.statusCode ?? 0);
    request.destroy();
    end(undefined, '');
  });
  socket.on('error', (cause) => {
    error ??=
      dialer.failure ??
      fromNetworkError(cause, socket.readyState === WebSocket.CONNECTING ? 'handshake' : undefined);
  });
  socket.on('close', (code, reason) => end(code, reason.toString()));

  return {
    send(message: Outgoing) {
      if (message.kind !== 'text' && message.kind !== 'binary') {
        throw new EngineError('WRONG_KIND', 'WebSocket sends text or binary, without names or topics.');
      }
      if (socket.bufferedAmount > MAX_QUEUED_BYTES) throw notReading();
      const data = message.kind === 'text' ? message.data : Buffer.from(message.data, 'base64');
      return new Promise<void>((resolve, reject) => {
        socket.send(data, { binary: message.kind === 'binary' }, (cause) =>
          cause ? reject(fromNetworkError(cause)) : resolve(),
        );
      });
    },
    close: (code, reason) => socket.close(code, reason),
    destroy: () => {
      socket.terminate();
      end(undefined, '');
    },
  };
}

export function notReading(): EngineError {
  return new EngineError(
    'NOT_READING',
    'The server is not reading, so messages are piling up. Try again later.',
  );
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  return Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
}
