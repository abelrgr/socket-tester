import { readFileSync, watchFile } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MockServer, parseMock } from '@socket-tester/runner';
import type { CommandContext } from './command.ts';

export const MOCK_HELP = `Usage: socket-tester mock <file> [options]

Starts a WebSocket server that answers what the file says. It reads the file
again when you save it.

Options:
  --port <n>              4500 by default. 0 takes any that is free
  --host <address>        127.0.0.1 by default`;

const CHECK_MS = 500;

/** Runs until it is closed. Gives null when it could not start. */
export async function mockCommand(
  args: string[],
  { cwd, write }: Pick<CommandContext, 'cwd' | 'write'>,
): Promise<{ url: string; close: () => void } | null> {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        port: { type: 'string', default: '4500' },
        host: { type: 'string', default: '127.0.0.1' },
      },
    });
    const [file, ...others] = positionals;
    if (!file || others.length > 0) throw new Error('Say which file to use, only one.');
    const path = resolve(cwd, file);
    const read = () => parseMock(readFileSync(path, 'utf8'), basename(path).replace(/(\.mock)?\.ya?ml$/, ''));
    const mock = new MockServer(read());
    const server = createServer((_request, response) => response.writeHead(426).end('Use a WebSocket.\n'));
    server.on('upgrade', (request, socket, head) => {
      if (!mock.handleUpgrade(request, socket, head)) socket.destroy();
    });
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(Number(values.port), values.host, done);
    });
    // Looks at the file instead of listening for changes, which does not work on every disk that Docker mounts.
    const watcher = watchFile(path, { interval: CHECK_MS }, () => {
      try {
        mock.load(read());
        write('The file changed and it is in use.\n');
      } catch (error) {
        write(`${(error as Error).message}\nThe last version that was right is still in use.\n`);
      }
    });
    const url = `ws://${values.host}:${(server.address() as AddressInfo).port}`;
    write(`The mock server is at ${url}\n`);
    return {
      url,
      close: () => {
        watcher.removeAllListeners();
        watcher.unref();
        mock.dispose();
        server.close();
      },
    };
  } catch (error) {
    write(`${(error as Error).message}\n\n${MOCK_HELP}\n`);
    return null;
  }
}
