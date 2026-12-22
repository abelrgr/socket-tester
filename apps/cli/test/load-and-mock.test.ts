import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadCommand, mockCommand } from '../src/index.ts';

const MOCK = 'rules:\n  - when: { type: ping }\n    reply: { type: pong, id: $id }\n';
let directory: string;
let output = '';
const write = (text: string) => {
  output += text;
};
let mock: Awaited<ReturnType<typeof mockCommand>>;

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'st-cli-'));
  writeFileSync(join(directory, 'pong.mock.yaml'), MOCK);
  writeFileSync(
    join(directory, 'ping.scenario.yaml'),
    'connect: { protocol: websocket, url: $SERVER }\nsteps:\n  - send: { type: ping, id: $turn }\n  - expect: { type: pong, id: $turn }\n    within: 200ms\n',
  );
  mock = await mockCommand(['pong.mock.yaml', '--port', '0'], { cwd: directory, write });
});
afterAll(() => {
  mock?.close();
  rmSync(directory, { recursive: true });
});

const load = (...args: string[]) =>
  loadCommand(
    [
      'ping.scenario.yaml',
      '--clients',
      '20',
      '--up',
      '100ms',
      '--hold',
      '1s',
      '--down',
      '100ms',
      '--every',
      '50ms',
      ...args,
    ],
    { env: { SERVER: mock?.url }, cwd: directory, write },
  );

it('a load test in the terminal ends with an error when it is over the limits', async () => {
  output = '';
  expect(await load('--out', 'result.json')).toBe(0);
  expect(output).toMatch(/^PASS {2}ping\n {6}Clients connected {12}20 of 20\n/);
  expect(JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8')).status).toBe('passed');
  expect(await load('--network', 'mobile', '--max-p95', '10')).toBe(1);
  expect(await load('--network', 'moon')).toBe(2);
  expect(output).toContain('The network is office, mobile, wifi, tunnel.');
});

it('a mock server reads its file again when it changes', async () => {
  output = '';
  writeFileSync(join(directory, 'pong.mock.yaml'), 'rules: 1');
  await vi.waitFor(() => expect(output).toContain('Line 1: Write a list of rules'), 3_000);
  expect(await load()).toBe(0);
  writeFileSync(join(directory, 'pong.mock.yaml'), MOCK.replace('pong', 'other'));
  await vi.waitFor(() => expect(output).toContain('The file changed'), 3_000);
  expect(await load()).toBe(1);
  expect(output).toContain('No message like that arrived in time.');
  expect(await mockCommand(['nothing.yaml'], { cwd: directory, write })).toBeNull();
});
