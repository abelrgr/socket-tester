import type { RunResult } from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import {
  acceptValue,
  addStep,
  junitReport,
  parseScenario,
  runScenario,
  textReport,
  withName,
} from '../src/index.ts';
import { match } from '../src/match.ts';
import { open, shop, testServers } from './helpers.ts';

const run = (text: string, config: Parameters<typeof open>[0]) =>
  runScenario(parseScenario(`connect: x\nsteps:\n${text}`, 'test'), { open: () => open(config) });
const states = (result: RunResult) => result.steps.map((step) => step.status);

describe('match', () => {
  const wrong = (expected: unknown, actual: unknown) =>
    match(expected, actual).mismatches.map((one) => one.path.join('.'));
  it('checks only what was asked', () => {
    expect(wrong({ a: 1 }, { a: 1, b: 2 })).toEqual([]);
    expect(wrong({ a: { b: [1, { c: 2 }] } }, { a: { b: [1, { c: 2, d: 3 }] } })).toEqual([]);
    expect(wrong({ a: 1, b: 2, c: 3 }, { a: 1, b: '2' })).toEqual(['b', 'c']);
    expect(wrong({ list: [1] }, { list: [1, 2] })).toEqual(['list']);
    expect(wrong({ a: null }, { a: null })).toEqual([]);
  });
  it.each([
    ['<number>', 5, true],
    ['<number>', '5', false],
    ['<string>', '', true],
    ['<array>', [], true],
    ['<object>', [], false],
    ['<any>', null, true],
    ['/^A-\\d+$/', 'A-77', true],
    ['/^a-/i', 'A-77', true],
    ['/^A-/', 77, false],
    ['> 5', 5, false],
    ['>= 5', 5, true],
    ['< 1.5', 1.4, true],
    ['> 5', '9', false],
    ['> 5', '> 5', true],
  ])('%s with %j is %s', (expected, actual, isRight) => {
    expect(match(expected, actual).mismatches.length === 0).toBe(isRight);
  });
});

describe('files', () => {
  it.each([
    ['steps: []', 'Line 1: Say what to connect to'],
    ['connect: a\nsteps:\n  - send: hi\n  - expct: { a: 1 }', 'Line 4: Each step is send'],
    ['connect: a\nsteps:\n  - expect: { a: 1 }\n    within: 5', 'Line 4:'],
    ['connect: a\nsteps:\n  - expect: { a: 1 }\n    withn: 5s', 'Line 3: Unrecognized key'],
    ['connect: a\nsteps:\n  - expect:\n      a: /(/', 'Invalid regular expression'],
    ['connect: a\nsteps: [\n', 'Line'],
    ['connect:\n  protocol: websocket\n  url: http://x\nsteps:\n  - wait: 1s', 'Line 3: Use an address'],
  ])('says where the mistake is: %j', (text, message) => {
    expect(() => parseScenario(text, 'x')).toThrow(message);
  });

  it('changes one value and adds steps without losing the comments', () => {
    const text = '# Why this exists\nconnect: a\nsteps:\n  - expect: { type: paid, total: 84.5 } # the bug\n';
    const accepted = acceptValue(text, 0, ['total'], '84.50');
    expect(accepted).toBe(
      '# Why this exists\nconnect: a\nsteps:\n  - expect: { type: paid, total: "84.50" } # the bug\n',
    );
    expect(parseScenario(addStep(accepted, { send: { type: 'ping' } }), 'x').steps).toHaveLength(2);
  });
});

describe('running', () => {
  it('sends, expects in order, keeps values and checks what must not happen', async () => {
    const config = await shop(({ type }) =>
      type === 'buy'
        ? [
            { type: 'created', order: 7 },
            { type: 'paid', order: 7, total: 84.5 },
          ]
        : [{ type: 'other' }],
    );
    const result = await run(
      `  - send: { type: buy }
  - expect: { type: created }
    save: { order: $.order }
  - expect: { type: paid, order: $order, total: "> 80" }
  - expect-none: { type: created }
    during: 50ms
  - send: '{"type":"order $order"}'
  - expect: { type: other }`,
      config,
    );
    expect(result.status).toBe('passed');
    expect(result.steps[2]).toMatchObject({ kind: 'expect', status: 'passed', seq: 4 });
  });

  it('says what was different in the message that came closest', async () => {
    const config = await shop(() => [{ type: 'noise' }, { type: 'paid', total: '84.50' }, { type: 'noise' }]);
    const result = await run(
      `  - send: { type: buy }
  - expect: { type: paid, total: 84.5 }
    within: 100ms
  - send: { type: buy }`,
      config,
    );
    expect(states(result)).toEqual(['passed', 'failed', 'skipped']);
    expect(result.steps[1]).toMatchObject({
      message: 'Expected total to be 84.5, and it is "84.50".',
      mismatches: [{ path: ['total'], expected: 84.5, actual: '84.50' }],
      seq: 4,
    });
  });

  it('fails when something arrives that should not', async () => {
    const config = await shop((_message, socket) => {
      setTimeout(() => socket.send('{"type":"error"}'), 20);
      return [];
    });
    const result = await run(
      '  - send: { type: x }\n  - expect-none: { type: error }\n    during: 1s',
      config,
    );
    expect(states(result)).toEqual(['passed', 'failed']);
    expect(result.steps[1]?.ms).toBeLessThan(500);
  });

  it('cuts the network and sees the connection come back', async () => {
    const orders = await testServers();
    const config = { ...orders('echo'), reconnect: { baseDelayMs: 20, maxDelayMs: 20 } } as Parameters<
      typeof open
    >[0];
    const result = await run(
      `  - network: drop
    for: 300ms
  - expect: { connection: open }
    within: 1s
  - send: hello
  - expect: { data: hello }`,
      config,
    );
    expect(result.problem).toBeNull();
    expect(states(result)).toEqual(['passed', 'passed', 'passed', 'passed']);
    expect(result.steps[0]?.ms).toBeGreaterThan(280);
  });

  it('works with events and with topics', async () => {
    const servers = await testServers();
    const chat = await run(
      `  - send: { event: join, data: { room: support }, ack: true }
  - expect: { event: joined, room: support }
  - expect: { event: join, ok: true, people: <number> }`,
      servers('chat'),
    );
    expect(chat.steps).toMatchObject([{ status: 'passed' }, { status: 'passed' }, { status: 'passed' }]);
    const greenhouse = await run(
      `  - expect: { topic: greenhouse/alarm, data: none }
  - send: { topic: greenhouse/south/fan/set, data: on, qos: 1 }
  - expect: { topic: greenhouse/south/fan/set, data: on }
  - expect: { topic: /temperature$/, data: "> 20" }`,
      servers('greenhouse'),
    );
    expect(greenhouse.steps.map((step) => step.message)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('explains when it cannot connect, and can be stopped', async () => {
    const result = await run('  - send: hi', { protocol: 'websocket', url: 'ws://127.0.0.1:1/' });
    expect(result).toMatchObject({ status: 'failed', problem: 'Nothing is listening on that port.' });
    expect(states(result)).toEqual(['skipped']);

    const servers = await testServers();
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    const scenario = parseScenario('connect: x\nsteps:\n  - wait: 10s', 'long');
    const stopped = await runScenario(scenario, { open: () => open(servers('echo')), signal: stop.signal });
    expect(stopped).toMatchObject({ status: 'failed', problem: 'It was stopped.' });
    expect(stopped.ms).toBeLessThan(1_000);
  });
});

it('writes reports that a person and a CI can read', () => {
  const result = {
    file: 'a.scenario.yaml',
    name: 'Order <1>',
    status: 'failed' as const,
    problem: null,
    ms: 1_234,
    steps: [
      { kind: 'send' as const, title: '{"a":"b"}', status: 'passed' as const, ms: 2 },
      {
        kind: 'expect' as const,
        title: 'paid',
        status: 'failed' as const,
        ms: 100,
        message: 'Expected "x" & more',
      },
      { kind: 'wait' as const, title: '1s', status: 'skipped' as const, ms: 0 },
    ],
  };
  expect(textReport([result], false)).toContain('FAIL  Order <1>  a.scenario.yaml, 1.23s');
  expect(textReport([result], false)).toContain('FAIL  2. Expect  paid\n            Expected "x" & more');
  const junit = junitReport([result, { ...result, problem: 'No server', steps: [] }]);
  expect(junit).toContain(
    '<testsuite name="Order &lt;1&gt;" file="a.scenario.yaml" tests="3" failures="1" errors="0" skipped="1"',
  );
  expect(junit).toContain('<failure message="Expected &quot;x&quot; &amp; more"/>');
  expect(junit).toContain('<error message="No server"/>');
});

it('writes the name in a file that has none', () => {
  expect(withName('# Mine\nsteps: []\n', 'A: b')).toBe('name: "A: b"\n# Mine\nsteps: []\n');
  for (const text of ['name: x\nsteps: []\n', 'steps: [', '- 1\n', ''])
    expect(withName(text, 'A')).toBe(text);
});

it('gives up on a pattern that would never end', () => {
  const start = performance.now();
  const { mismatches } = match({ name: '/^(a+)+$/' }, { name: `${'a'.repeat(40)}b` });
  expect(mismatches).toHaveLength(1);
  expect(performance.now() - start).toBeLessThan(1_000);
});
