import { type ClientRequest, request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { SseConfig } from '@socket-tester/schema';
import { createParser } from 'eventsource-parser';
import { type Adapter, type AdapterContext, limitUnfinished } from './adapter.ts';
import { EngineError, fromHttpStatus, fromNetworkError } from './failure.ts';

export interface SseMemory {
  /** Kept between reconnects, to continue where it was. */
  lastEventId: string;
}

export function openSse(config: SseConfig, context: AdapterContext, memory: SseMemory): Adapter {
  const { dialer, hooks, maxPayloadBytes } = context;
  const lastEventId = memory.lastEventId || config.lastEventId;
  const url = new URL(config.url);
  let ended = false;
  const end = (reason: string, error?: EngineError) => {
    if (ended) return;
    ended = true;
    request.destroy();
    hooks.onEnd({ reason, ...(error && { error }) });
  };

  const request: ClientRequest = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
    url,
    {
      agent: dialer,
      headers: {
        accept: 'text/event-stream',
        'cache-control': 'no-cache',
        ...(lastEventId && { 'last-event-id': lastEventId }),
        ...config.headers,
      },
    },
    (response) => {
      if (response.statusCode !== 200) return end('', fromHttpStatus(response.statusCode ?? 0));
      const type = response.headers['content-type'] ?? '';
      if (!/^text\/event-stream\b/i.test(type)) {
        const message = `The server answered with ${type || 'no type'}, and not with an event stream.`;
        return end('', new EngineError('NOT_A_STREAM', message, { step: 'handshake' }));
      }
      hooks.onOpen(lastEventId ? `Continues after ${lastEventId}` : 'From the beginning');
      read(response);
    },
  );
  request.on('error', (cause) => end('', dialer.failure ?? fromNetworkError(cause)));
  request.end();

  function read(response: IncomingMessage): void {
    const finished = limitUnfinished(response, maxPayloadBytes);
    const parser = createParser({
      onEvent: ({ id, event = 'message', data }) => {
        finished();
        if (id !== undefined) memory.lastEventId = id;
        if (config.events.length > 0 && !config.events.includes(event)) return;
        hooks.onMessage({ kind: 'text', event, data: Buffer.from(data), ...(id && { meta: { id } }) });
      },
    });
    // One decoder for the whole stream, because a letter can be split between two chunks.
    const decoder = new TextDecoder();
    response.on('data', (chunk: Buffer) => parser.feed(decoder.decode(chunk, { stream: true })));
    response.on('error', (cause) => end('', fromNetworkError(cause)));
    response.on('end', () => end('The server ended the stream'));
  }

  return {
    send: () =>
      Promise.reject(new EngineError('WRONG_KIND', 'SSE only receives. The server does not listen here.')),
    close: () => end(''),
    destroy: () => end(''),
  };
}
