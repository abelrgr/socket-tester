import { performance } from 'node:perf_hooks';
import type { Outgoing, SocketIoConfig } from '@socket-tester/schema';
import { io } from 'socket.io-client';
import type { Adapter, AdapterContext } from './adapter.ts';
import { EngineError, fromHttpStatus } from './failure.ts';
import { pollingTransport, websocketTransport } from './polling.ts';

export function openSocketIo(config: SocketIoConfig, context: AdapterContext): Adapter {
  const { dialer, hooks, maxPayloadBytes } = context;
  let httpStatus: number | undefined;
  const onStatus = (status: number) => {
    httpStatus = status;
  };
  const transports = {
    polling: pollingTransport(dialer, maxPayloadBytes, onStatus),
    websocket: websocketTransport(maxPayloadBytes, onStatus),
  };
  const url = new URL(config.url);
  const socket = io(url.origin.replace(/^ws/, 'http') + config.namespace, {
    path: config.path,
    query: Object.fromEntries(url.searchParams),
    auth: config.auth,
    extraHeaders: config.headers,
    transports: config.transports.map((name) => transports[name]),
    agent: dialer as unknown as string,
    // Reconnecting is ours, so every protocol does it the same way.
    reconnection: false,
    forceNew: true,
    autoConnect: false,
  });
  let ended = false;
  const end = (reason: string, error?: EngineError) => {
    if (ended) return;
    ended = true;
    socket.disconnect();
    hooks.onEnd({ reason, ...(error && { error }) });
  };

  socket.on('connect', () => hooks.onOpen(`Over ${socket.io.engine.transport.name}, id ${socket.id}`));
  socket.on('connect_error', (cause) => {
    const refused = new EngineError('REFUSED', cause.message, { step: 'handshake' });
    end('', dialer.failure ?? (httpStatus !== undefined ? fromHttpStatus(httpStatus) : refused));
  });
  socket.on('disconnect', (reason) => end(reason));
  socket.onAny((event: string, ...args: unknown[]) => {
    // A function in last place is the server asking for an acknowledgement, not data.
    if (typeof args.at(-1) === 'function') args.pop();
    hooks.onMessage({ kind: 'event', event, data: encodeArgs(args) });
  });
  socket.connect();

  return {
    async send(message: Outgoing) {
      if (message.kind === 'binary') {
        socket.send(Buffer.from(message.data, 'base64'));
      } else if (message.kind === 'text') {
        socket.send(message.data);
      } else if (message.kind !== 'event') {
        throw new EngineError('WRONG_KIND', 'Socket.IO sends events. It has no topics.');
      } else if (message.ack) {
        const start = performance.now();
        socket.emit(message.event, ...decodeArgs(message.args), (...reply: unknown[]) => {
          hooks.onMessage({
            kind: 'event',
            event: message.event,
            data: encodeArgs(reply),
            ack: true,
            rttMs: performance.now() - start,
          });
        });
      } else {
        socket.emit(message.event, ...decodeArgs(message.args));
      }
    },
    close: () => {
      socket.disconnect();
    },
    destroy: () => end(''),
  };
}

/** Bytes inside an event travel as {"$binary": "base64"} in our JSON. */
export function encodeArgs(args: unknown[]): string {
  return JSON.stringify(
    args.map((arg) =>
      mapDeep(arg, (value) =>
        value instanceof ArrayBuffer || ArrayBuffer.isView(value)
          ? { $binary: Buffer.from(value as Uint8Array).toString('base64') }
          : undefined,
      ),
    ),
  );
}

export function decodeArgs(args: unknown[]): unknown[] {
  return args.map((arg) =>
    mapDeep(arg, (value) => {
      if (typeof value !== 'object' || value === null) return undefined;
      const keys = Object.keys(value);
      const data = (value as { $binary?: unknown }).$binary;
      return keys.length === 1 && typeof data === 'string' ? Buffer.from(data, 'base64') : undefined;
    }),
  );
}

function mapDeep(value: unknown, replace: (value: unknown) => unknown): unknown {
  const other = replace(value);
  if (other !== undefined) return other;
  if (Array.isArray(value)) return value.map((item) => mapDeep(item, replace));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapDeep(item, replace)]));
  }
  return value;
}
