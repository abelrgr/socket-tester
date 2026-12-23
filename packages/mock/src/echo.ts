import type { WebSocket } from 'ws';
import { type TestOptions, Trouble } from './options.ts';

/** Returns whatever it gets, as it came: text stays text and binary stays binary. */
export function serveEcho(socket: WebSocket, options: TestOptions): void {
  const trouble = new Trouble(options);
  let count = 0;
  socket.on('message', (data, binary) => {
    count++;
    const bytes = data as Buffer;
    const answer = trouble.isBad(count) ? bytes.subarray(0, bytes.length / 2) : bytes;
    const times = trouble.times(count);
    trouble.answer(() => {
      if (socket.readyState !== socket.OPEN) return;
      for (let time = 0; time < times; time++) socket.send(answer, { binary });
    });
  });
}
