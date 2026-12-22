import type { ConnectionSnapshot, MessageRecord } from '@socket-tester/schema';
import { describe, expect, it } from 'vitest';
import { buildContext } from '../src/ai/context.ts';
import { readPartial, writePrompt } from '../src/ai/prompt.ts';
import { hideSecrets } from '../src/ai/secrets.ts';

describe('secrets', () => {
  const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123';
  it.each([
    ['{"type":"login","password":"hunter2"}', 'hunter2'],
    ['{"access_token": "abc123", "a": 1}', 'abc123'],
    ['{"userToken":"abc123"}', 'abc123'],
    ['{"pin":4821}', '4821'],
    ['["login",{"apiKey":"abc123"}]', 'abc123'],
    ['{"body":"{\\"secret\\":\\"abc123\\"}"}', 'abc123'],
    ['{"password":"with \\" quote"}', 'quote'],
    [`token is ${JWT}`, JWT],
    ['Authorization: Bearer abc123def', 'abc123def'],
    ['wss://ana:hunter2@example.com/', 'hunter2'],
    ['wss://example.com/?x=1&access_token=abc123&y=2', 'abc123'],
    ['ws://localhost:3000/mock/abcdefgh12345678/v1', 'abcdefgh12345678'],
    [`{"note":"sk-ant-${'a1b2'.repeat(6)}"}`, 'a1b2'],
    [`{"note":"gsk_${'a1b2'.repeat(6)}"}`, 'a1b2'],
    [`{"note":"AIza${'a1b2'.repeat(9)}"}`, 'a1b2'],
    ['{"token":"a1b2","next":"kept"}', 'a1b2'],
  ])('are taken out of %s', (text, secret) => {
    const { text: clean, hidden } = hideSecrets(text);
    expect(clean).not.toContain(secret);
    expect(clean).toContain('[hidden]');
    expect(hidden).toBe(1);
  });

  it('are not confused with the rest', () => {
    for (const text of [
      '{"type":"order.updated","order":"A-7731","total":84.5}',
      '{"password":"$SHOP_PASSWORD"}',
      '{"tokens":["a"],"author":"Ana","pinned":true}',
      'wss://example.com/v1/orders?channel=a',
    ]) {
      expect(hideSecrets(text)).toEqual({ text, hidden: 0 });
    }
    // Still JSON, so the model can read it.
    expect(JSON.parse(hideSecrets('{"a":{"token":"x1","n":2}}').text)).toEqual({
      a: { token: '[hidden]', n: 2 },
    });
  });
});

it('shares the last messages and the ones around the selected one', () => {
  const items = Array.from(
    { length: 500 },
    (_, index): MessageRecord => ({
      seq: index + 1,
      at: index * 10,
      direction: 'in',
      kind: 'text',
      data: index === 99 ? `{"token":"${'x'.repeat(3_000)}"}` : `{"n":${index + 1}}`,
      size: 1,
    }),
  );
  const connection = {
    config: {
      protocol: 'websocket',
      url: 'wss://a.example/?token=abc',
      headers: { 'X-Auth': 'abc', Accept: 'json' },
    },
    state: 'open',
    steps: [],
    failure: null,
  } as unknown as ConnectionSnapshot;
  const { text, messages, hidden } = buildContext(connection, items, 100);
  expect(messages).toBe(60);
  expect(text).toContain('#100 (selected) ');
  expect(text).toContain('#500 ');
  expect(text).toContain('(440 other messages of this session are not here)');
  expect(text).not.toMatch(/xxx|abc/);
  expect(text).toContain('header Accept: json');
  expect(hidden).toBe(3);
  expect(buildContext(connection, items, null).text).toContain('#441 ');
});

it('reads the answer while it is arriving', () => {
  const whole = JSON.stringify({ title: 'Say "hi"', answer: 'Line one\nñ and \\ more' });
  for (let length = 0; length <= whole.length; length++) {
    const part = whole.slice(0, length);
    expect('Say "hi"'.startsWith(readPartial(part, 'title'))).toBe(true);
    expect('Line one\nñ and \\ more'.startsWith(readPartial(part, 'answer'))).toBe(true);
  }
  expect(readPartial(whole, 'answer')).toBe('Line one\nñ and \\ more');
  expect(writePrompt({ question: 'Why?', context: 'x', language: 'Spanish', before: null })).toMatch(
    /Why\?$/,
  );
});
