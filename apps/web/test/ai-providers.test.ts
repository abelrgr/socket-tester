import { afterEach, expect, it, vi } from 'vitest';
import { ask as askProvider } from '../src/ai/ask.ts';
import { askCompatible, listCompatible } from '../src/ai/compatible.ts';
import { readAnswer } from '../src/ai/prompt.ts';
import { maskKey } from '../src/ai/secrets.ts';
import { useLive } from '../src/lib/live.ts';

const ANSWER = { title: 'Fine', answer: 'Ñandú, yes.', basedOn: [1], kind: 'none', name: '', content: '' };
const calls: { url: string; key: string | null; body: Record<string, unknown> | null }[] = [];

function serve(...answers: Response[]) {
  calls.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({
      url,
      key: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    const answer = answers.shift();
    if (!answer) throw new TypeError('Failed to fetch');
    return answer;
  });
}
afterEach(() => vi.unstubAllGlobals());

/** Sent in tiny pieces, so letters, lines and events are cut anywhere. */
function stream(...chunks: object[]) {
  const bytes = new TextEncoder().encode(
    `: hello\n\n${chunks.map((one) => `data: ${JSON.stringify(one)}\r\n\r\n`).join('')}data: [DONE]\n\n`,
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7));
        controller.close();
      },
    }),
  );
}
const says = (content: unknown, finish: string | null = null) => ({
  choices: [{ delta: { content }, finish_reason: finish }],
});
const json = (body: unknown, status = 200) => Response.json(body, { status });

function ask(signal = new AbortController().signal, seen: string[] = []) {
  return askCompatible('openai', 'the-key', {
    model: 'm',
    prompt: 'Why?',
    signal,
    onProgress: ({ answer }) => seen.push(answer),
  });
}

it('asks and reads the answer while it arrives', async () => {
  const text = JSON.stringify(ANSWER);
  serve(
    stream(says(null), says(text.slice(0, 40)), says(text.slice(40), 'stop'), {
      choices: [],
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }),
  );
  const seen: string[] = [];
  expect(await ask(undefined, seen)).toEqual({ answer: ANSWER, tokens: 120 });
  expect(seen).toEqual([expect.stringMatching(/^Ñan/), 'Ñandú, yes.']);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    url: 'https://api.openai.com/v1/chat/completions',
    key: 'Bearer the-key',
    body: { model: 'm', stream: true, response_format: { type: 'json_object' } },
  });
});

it('asks again without the extras when a model does not know them', async () => {
  // This one also thinks out loud, and says it in parts.
  const parts = [
    { type: 'thinking', thinking: [{ type: 'text', text: 'hm' }] },
    { type: 'text', text: JSON.stringify(ANSWER) },
  ];
  serve(json({ detail: 'Extra inputs are not permitted' }, 422), stream(says(parts, 'stop')));
  expect((await ask()).answer).toEqual(ANSWER);
  expect(calls).toHaveLength(2);
  expect(calls[1]?.body).not.toHaveProperty('response_format');
  expect(calls[1]?.body).not.toHaveProperty('stream_options');
});

it.each([
  ['a wrong key', [json({}, 401)], /does not accept this key/],
  ['no credit', [json({}, 402)], /no credit/],
  ['a limit', [json({}, 429)], /limit of your account/],
  ['a missing model', [json({}, 404)], /does not exist/],
  ['a problem of theirs', [json({}, 503)], /has a problem right now/],
  ['a reason in the error', [json({}, 400), json({ error: { message: 'Too long.' } }, 400)], 'Too long.'],
  ['a reason in a list', [json({}, 400), json([{ error: { message: 'Bad.' } }], 400)], 'Bad.'],
  ['a reason that is only text', [json({}, 400), json({ error: 'No.' }, 400)], 'No.'],
  ['no reason', [json({}, 400), new Response('<html>', { status: 400 })], /did not accept the question/],
  ['an error in the middle', [stream(says('{"ti'), { error: { message: 'Overloaded.' } })], 'Overloaded.'],
  ['a refusal', [stream({ choices: [{ delta: { refusal: 'No' } }] })], /did not want/],
  ['a filter', [stream(says('{', 'content_filter'))], /did not want/],
  ['a cut answer', [stream(says('{"title":"a', 'length'))], /too long/],
  ['something else', [stream(says('I cannot do JSON', 'stop'))], /right form/],
  ['no internet', [], /connection with the provider was cut/],
])('explains %s', async (_name, answers, message) => {
  serve(...answers);
  await expect(ask()).rejects.toThrow(message);
});

/** Some of the answer, and then the network goes away. */
function cutStream(piece: string) {
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify(says(piece))}\n\n`);
  let sent = false;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (sent) return controller.error(new TypeError('network error'));
        sent = true;
        controller.enqueue(bytes);
      },
    }),
  );
}

it('asks again when the answer is cut in the middle, but not for ever', async () => {
  vi.useFakeTimers();
  try {
    const whole = JSON.stringify(ANSWER);
    const seen: string[] = [];
    const options = {
      model: 'm',
      prompt: 'Why?',
      signal: new AbortController().signal,
      onProgress: ({ answer }: { answer: string }) => seen.push(answer),
    };
    serve(cutStream(whole.slice(0, 40)), stream(says(whole, 'stop')));
    const reply = askProvider('openai', 'the-key', options);
    await vi.runAllTimersAsync();
    expect((await reply).answer).toEqual(ANSWER);
    expect(calls).toHaveLength(2);
    // The half that was on the screen goes away before the new one.
    expect(seen).toContain('');

    serve(cutStream('{'), cutStream('{'), cutStream('{'), stream(says(whole, 'stop')));
    const lost = expect(askProvider('openai', 'the-key', options)).rejects.toThrow(/was cut/);
    await vi.runAllTimersAsync();
    await lost;
    expect(calls).toHaveLength(3);

    // What the provider refuses is not repeated.
    serve(json({ error: 'no' }, 401));
    await expect(askProvider('openai', 'the-key', options)).rejects.toThrow(/does not accept this key/);
    expect(calls).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it('goes through our server after a cut, only on this same computer', async () => {
  vi.useFakeTimers();
  const whole = JSON.stringify(ANSWER);
  const relayed = () => {
    const response = stream(says(whole, 'stop'));
    response.headers.set('x-ai-relayed', '1');
    return response;
  };
  const go = async (hostname: string, mode: 'local' | 'public', ...answers: Response[]) => {
    vi.stubGlobal('location', { hostname });
    useLive.setState({ session: { mode } as never });
    serve(...answers);
    const options = {
      model: 'm',
      prompt: 'Why?',
      signal: new AbortController().signal,
      onProgress: () => {},
    };
    const reply = askProvider('openai', 'the-key', options).catch((error: Error) => error.message);
    await vi.runAllTimersAsync();
    await reply;
    return calls.map(({ url, key }) => `${url} ${key}`);
  };
  const direct = 'https://api.openai.com/v1/chat/completions Bearer the-key';
  const ours = '/api/ai/openai null';
  try {
    expect(await go('localhost', 'local', relayed())).toEqual([direct]);
    expect(await go('localhost', 'local', cutStream('{'), relayed())).toEqual([direct, ours]);
    // Without the mark it is our server that answers, so it is not taken for the provider.
    expect(await go('127.0.0.1', 'local', cutStream('{'), json({}, 401), relayed())).toEqual([
      direct,
      ours,
      ours,
    ]);
    expect(await go('192.168.1.20', 'local', cutStream('{'), relayed())).toEqual([direct, direct]);
    expect(await go('tester.example.com', 'local', cutStream('{'), relayed())).toEqual([direct, direct]);
    expect(await go('localhost', 'public', cutStream('{'), relayed())).toEqual([direct, direct]);
  } finally {
    useLive.setState({ session: null });
    vi.useRealTimers();
  }
});

it('can be stopped', async () => {
  serve();
  await expect(ask(AbortSignal.abort())).rejects.toThrow('Stopped.');
});

it('lists only the models that can answer, the newest first', async () => {
  serve(
    json({
      data: [
        { id: 'old-chat', created: 1 },
        { id: 'new-chat', created: 9, name: 'New Chat' },
        { id: 'models/gemini-x' },
        { id: 'llama-70b-instruct', active: true },
        { id: 'gone', active: false },
        { id: 'only-ocr', capabilities: { completion_chat: false } },
        { id: 'text-embedding-3' },
        { id: 'whisper-1' },
        { id: 'gpt-image-2' },
        { id: 'new-chat', created: 9, name: 'New Chat' },
      ],
    }),
  );
  expect(await listCompatible('gemini', 'k')).toEqual([
    { id: 'new-chat', name: 'New Chat' },
    { id: 'old-chat', name: 'old-chat' },
    { id: 'gemini-x', name: 'gemini-x' },
    { id: 'llama-70b-instruct', name: 'llama-70b-instruct' },
  ]);
  expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/models');
});

it('sees a wrong key when it is added', async () => {
  for (const status of [400, 401]) {
    serve(json({ error: 'Incorrect API key' }, status));
    await expect(listCompatible('xai', 'k')).rejects.toThrow(/does not accept this key/);
  }
  // Its list needs no key, so the key is checked first.
  serve(json({}, 401), json({ data: [{ id: 'a' }] }));
  await expect(listCompatible('openrouter', 'k')).rejects.toThrow(/does not accept this key/);
  expect(calls.map((one) => one.url)).toEqual(['https://openrouter.ai/api/v1/key']);
  // A key that may ask but not list is a good key.
  serve(json({}, 403));
  expect(await listCompatible('openai', 'k')).toEqual([]);
});

it('forgives small mistakes in the form, but not a missing answer', () => {
  const loose =
    '<think>{"no":1}</think>```json\n{"title":"A","answer":"B","kind":"other","content":{"a":1}}\n```';
  expect(readAnswer(loose)).toEqual({
    title: 'A',
    answer: 'B',
    basedOn: [],
    kind: 'none',
    name: '',
    content: '{\n  "a": 1\n}',
  });
  expect(readAnswer('{"title":"A"}')).toBeNull();
  expect(readAnswer('nothing')).toBeNull();
});

it('shows only the end of a key', () => {
  expect(maskKey('sk-ant-secret-secret-wxyz')).toBe('****************wxyz');
  expect(maskKey('short')).toBe('****************');
});
