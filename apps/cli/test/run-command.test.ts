import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TestServers } from '@socket-tester/mock';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { runCommand } from '../src/run-command.ts';

let directory: string;
let port: number;
const servers = new TestServers({
  key: 'k',
  maxClients: 100,
  amqpUrl: '',
  connectBroker: () => Promise.reject(new Error('no broker')),
});
const server = createServer();
server.on('upgrade', (request, socket, head) => servers.handleUpgrade(request, socket, head));

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address() as AddressInfo);
  directory = mkdtempSync(join(tmpdir(), 'st-cli-'));
  const write = (path: string, text: string) => writeFileSync(join(directory, path), text);
  for (const folder of ['collections', 'scenarios', 'scenarios/more']) mkdirSync(join(directory, folder));
  write(
    'collections/echo.ws.yaml',
    'name: Echo\nconfig: { protocol: websocket, url: "$SERVER/test/echo?key=$KEY" }\n',
  );
  write(
    'scenarios/good.scenario.yaml',
    'name: Good one\nconnect: echo.ws.yaml\nsteps:\n  - send: { say: $WORD }\n  - expect: { say: hi }\n',
  );
  write(
    'scenarios/more/bad.scenario.yaml',
    'connect: echo.ws.yaml\nsteps:\n  - send: { n: 1 }\n  - expect: { n: 2 }\n    within: 50ms\n',
  );
  write('scenarios/more/notes.yaml', 'not: a scenario');
});
afterAll(() => {
  servers.close();
  server.close();
  rmSync(directory, { recursive: true });
});

async function run(...args: string[]) {
  let output = '';
  const env = { SERVER: `ws://127.0.0.1:${port}`, KEY: 'k', WORD: 'hi' };
  const code = await runCommand(args, {
    env,
    cwd: directory,
    write: (text) => {
      output += text;
    },
  });
  return { code, output };
}

it('passes with the variables of the system, and does not print them', async () => {
  const { code, output } = await run('scenarios/good.scenario.yaml');
  expect(code).toBe(0);
  expect(output).toMatch(/PASS {2}Good one/);
  expect(output).not.toContain('key=k');
});

it('runs a folder, fails if one fails and writes the report', async () => {
  const { code, output } = await run(
    'scenarios',
    '--report',
    'junit',
    '--out',
    'report.xml',
    '--parallel',
    '4',
  );
  expect(code).toBe(1);
  expect(output).toContain('Expected n to be 2, and it is 1.');
  expect(output).toContain('1 of 2 scenarios failed');
  const report = readFileSync(join(directory, 'report.xml'), 'utf8');
  expect(report.match(/<testsuite /g)).toHaveLength(2);
  expect(report).toContain('failures="1"');
});

it('lets a variable be given', async () => {
  const { code, output } = await run('scenarios/good.scenario.yaml', '--var', 'WORD=bye', '--report', 'json');
  expect(code).toBe(1);
  expect(JSON.parse(output)[0].steps[1].status).toBe('failed');
});

it.each([
  [[], 'Say which file or folder'],
  [['nothing'], 'does not exist'],
  [['collections'], 'There are no scenarios there'],
  [['scenarios', '--report', 'pdf'], 'text, junit or json'],
  [['scenarios', '--var', 'X'], 'NAME=value'],
  [['scenarios', '--what'], 'Unknown option'],
])('explains %j', async (args, message) => {
  const { code, output } = await run(...args);
  expect(code).toBe(2);
  expect(output).toContain(message);
  expect(output).toContain('Usage:');
});

it('says when the connection is missing', async () => {
  const { code, output } = await run('scenarios/good.scenario.yaml', '--collections', 'scenarios');
  expect(code).toBe(1);
  expect(output).toContain('There is no echo.ws.yaml in');
});
