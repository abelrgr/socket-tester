import type { WebSocket } from 'ws';
import { isBadTurn, SLOW_MS, type TestOptions } from './options.ts';

/** Returns whatever it gets, as it came: text stays text and binary stays binary. */
export function serveEcho(socket: WebSocket, options: TestOptions): void {
  let count = 0;
  socket.on('message', (data, binary) => {
    count++;
    const bytes = data as Buffer;
    const answer = isBadTurn(options, count) ? bytes.subarray(0, bytes.length / 2) : bytes;
    const send = () => {
      if (socket.readyState === socket.OPEN) socket.send(answer, { binary });
    };
    if (options.fault === 'slow') setTimeout(send, SLOW_MS);
    else send();
  });
}
