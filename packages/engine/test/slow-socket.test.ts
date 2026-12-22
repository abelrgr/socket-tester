import { type AddressInfo, connect, createServer } from 'node:net';
import { expect, it } from 'vitest';
import { SlowSocket } from '../src/slow-socket.ts';

it('is slower but never changes the order or loses anything', async () => {
  const server = createServer((socket) => socket.pipe(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  const slow = new SlowSocket(socket, { delayMs: 20, lossPercent: 10 });
  let got = '';
  slow.on('data', (chunk: Buffer) => {
    got += chunk;
  });
  const ended = new Promise((resolve) => slow.once('end', resolve));
  let sent = '';
  const start = performance.now();
  for (let index = 0; index < 400; index++) {
    sent += `${index},`;
    slow.write(`${index},`);
    if (index % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 1));
  }
  slow.end();
  await ended;
  expect(got).toBe(sent);
  expect(performance.now() - start).toBeGreaterThan(20);
  server.close();
});
