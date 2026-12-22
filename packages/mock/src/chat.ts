import type { Server, Socket } from 'socket.io';
import { everySecond, isBadTurn, readOptions, SLOW_MS } from './options.ts';

const LINES = ['Hi', 'My order is late', 'It is A-7731', 'Thanks', 'Can I change the address?'];
const ROOM = 'support';

type Reply = (answer: object) => void;

export function serveChat(io: Server): void {
  io.on('connection', (socket) => {
    const query = new URLSearchParams(socket.handshake.query as Record<string, string>);
    const options = readOptions(query);
    const wait = (run: () => void) => {
      if (options.fault === 'slow') setTimeout(run, SLOW_MS);
      else run();
    };
    let stop: (() => void) | undefined;

    socket.on('join', (data: { room?: unknown } | undefined, reply?: Reply) => {
      const room = typeof data?.room === 'string' ? data.room : ROOM;
      wait(() => {
        // Each person gets their own room, so two testers never see each other's messages.
        const joined = { room, people: 3 };
        socket.emit('joined', joined);
        answer(reply, { ok: true, ...joined });
        stop ??= everySecond(options.rate, (count) => talk(socket, room, count, isBadTurn(options, count)));
      });
    });
    socket.on('message', (data: unknown, reply?: Reply) => {
      wait(() => {
        socket.emit('message', { user: 'You', message: data });
        answer(reply, { ok: true });
      });
    });
    const drop =
      options.fault === 'drop' ? setTimeout(() => socket.conn.close(), options.dropAfterMs) : undefined;
    socket.on('disconnect', () => {
      clearTimeout(drop);
      stop?.();
    });
  });
}

function talk(socket: Socket, room: string, count: number, bad: boolean): void {
  if (bad) socket.emit('message', null);
  else if (count % 2 === 1) socket.emit('typing', { room, user: 'Marta' });
  else socket.emit('message', { room, user: 'Marta', text: LINES[(count / 2) % LINES.length] });
}

function answer(reply: Reply | undefined, body: object): void {
  if (typeof reply === 'function') reply(body);
}
