import type { ServerResponse } from 'node:http';
import { expect, it } from 'vitest';
import { connect, http, reaches, received, stepsOf, until } from './helpers.ts';

const fast = { baseDelayMs: 20, maxDelayMs: 40 };

async function feed(handle: (response: ServerResponse, lastId: string, visit: number) => void) {
  const headers: Record<string, unknown>[] = [];
  const { port } = await http((request, response) => {
    headers.push(request.headers);
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    handle(response, String(request.headers['last-event-id'] ?? ''), headers.length);
  });
  return { url: `http://127.0.0.1:${port}/`, headers };
}

it('reads events, with letters split between chunks', async () => {
  const text = Buffer.from('id: 1\nevent: greeting\ndata: señal\ndata: two\n\n: comment\n\ndata: plain\n\n');
  const cut = text.indexOf(0xc3) + 1;
  const { url, headers } = await feed((response) => {
    response.write(text.subarray(0, cut));
    setTimeout(() => response.write(text.subarray(cut)), 20);
  });
  const connection = connect({ protocol: 'sse', url, headers: { Authorization: 'Bearer abc' } });
  await until(() => received(connection).length === 2);
  expect(received(connection)).toMatchObject([
    { kind: 'text', event: 'greeting', data: 'señal\ntwo', meta: { id: '1' } },
    { kind: 'text', event: 'message', data: 'plain' },
  ]);
  expect(headers[0]).toMatchObject({ accept: 'text/event-stream', authorization: 'Bearer abc' });
  expect(stepsOf(connection)).toMatchObject({ handshake: 'passed', firstMessage: 'passed' });
  await expect(connection.send({ kind: 'text', data: 'x' })).rejects.toMatchObject({ code: 'WRONG_KIND' });
});

it('continues after the last event when it comes back', async () => {
  const { url } = await feed((response, lastId) => {
    const next = Number(lastId || 0) + 1;
    response.write(`id: ${next}\ndata: ${next}\n\n`);
    setTimeout(() => response.end(), 10);
  });
  const connection = connect({ protocol: 'sse', url, reconnect: fast, lastEventId: '4' });
  await until(() => received(connection).length >= 3);
  expect(
    received(connection)
      .slice(0, 3)
      .map((message) => message.data),
  ).toEqual(['5', '6', '7']);
});

it('can show only some events', async () => {
  const { url } = await feed((response) => {
    response.write('event: a\ndata: 1\n\nevent: b\ndata: 2\n\nevent: a\ndata: 3\n\n');
  });
  const connection = connect({ protocol: 'sse', url, events: ['a'] });
  await until(() => received(connection).length === 2);
  expect(received(connection).map((message) => message.data)).toEqual(['1', '3']);
});

it('explains an answer that is not a stream', async () => {
  const { port } = await http((_request, response) =>
    response.writeHead(200, { 'content-type': 'text/html' }).end(),
  );
  const connection = connect({ protocol: 'sse', url: `http://127.0.0.1:${port}/` });
  await reaches(connection, 'failed');
  expect(connection.snapshot().failure).toMatchObject({ code: 'NOT_A_STREAM', step: 'handshake' });
});

it('cuts a server that never finishes an event', async () => {
  const { url } = await feed((response) => {
    const timer = setInterval(() => response.write(`data: ${'x'.repeat(50_000)}\n`), 1);
    response.on('close', () => clearInterval(timer));
  });
  const limits = { maxMessages: 10, maxLogBytes: 1e6, maxPayloadBytes: 200_000, maxStoredBytes: 1_000 };
  const connection = connect({ protocol: 'sse', url, reconnect: { enabled: false } }, undefined, limits);
  await reaches(connection, 'closed');
  expect(connection.log.after(0, 10).find((one) => one.event === 'lost')?.data).toContain('too big');
});
