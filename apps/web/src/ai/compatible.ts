import { AI_PROVIDERS, type AiProvider } from '@socket-tester/schema';
import { z } from 'zod';
import type { Model, Options, Reply } from './ask.ts';
import { badForm, declined, explainStatus, stopped, tooLong, unreachable } from './failures.ts';
import { answerSchema, readAnswer, readPartial, SYSTEM } from './prompt.ts';

/** All the providers but Anthropic understand the chat format of OpenAI, so one client is enough for them. */

/** Not all of them can force a schema, and those that can do it in different ways. All of them can read one. */
const INSTRUCTIONS = `${SYSTEM}

Answer with one JSON object and nothing else, without a code fence. Write all its fields, in this order. Its JSON schema:
${JSON.stringify(z.toJSONSchema(answerSchema))}`;

/** The lists mix every kind of model, and most say it only in the name. */
const NOT_CHAT =
  /embed|\btts|whisper|dall-e|image|\bveo|\bsora|audio|speech|voice|realtime|\blive\b|transcri|moderation|guard|rerank|\bocr|\baqa|robotics|computer-use|deep-research|turbo-instruct|babbage|davinci|codex/i;

const text = z.string().nullish().catch(null);
const chunkSchema = z.object({
  error: z.unknown().optional(),
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.unknown().optional(), refusal: text }).nullish(),
        finish_reason: text,
      }),
    )
    .nullish(),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish().catch(null),
});

export async function askCompatible(
  provider: AiProvider,
  key: string,
  { model, prompt, signal, onProgress, fetch: way }: Options,
): Promise<Reply> {
  const body = {
    model,
    stream: true,
    messages: [
      { role: 'system', content: INSTRUCTIONS },
      { role: 'user', content: prompt },
    ],
  };
  const extras = { response_format: { type: 'json_object' }, stream_options: { include_usage: true } };
  const post = (content: object) =>
    call(provider, '/chat/completions', key, { method: 'POST', signal, body: JSON.stringify(content) }, way);

  let response = await post({ ...body, ...extras });
  // Some models do not know the extras. The instructions already ask for JSON, so they are not essential.
  if (response.status === 400 || response.status === 422) response = await post(body);
  if (!response.ok || !response.body) throw explainStatus(response.status, await reasonOf(response));

  let whole = '';
  let tokens = 0;
  let end: string | null | undefined;
  try {
    for await (const data of readEvents(response.body)) {
      const { error, choices, usage } = chunkSchema.parse(JSON.parse(data));
      if (error) throw new ProviderError(messageOf(error));
      if (usage) tokens = usage.prompt_tokens + usage.completion_tokens;
      const choice = choices?.[0];
      if (!choice) continue;
      if (choice.delta?.refusal) throw new ProviderError('', true);
      end = choice.finish_reason ?? end;
      const piece = textOf(choice.delta?.content);
      if (!piece) continue;
      whole += piece;
      onProgress({ title: readPartial(whole, 'title'), answer: readPartial(whole, 'answer') });
    }
  } catch (error) {
    if (signal.aborted) throw stopped();
    if (error instanceof ProviderError) throw error.declined ? declined() : explainStatus(400, error.message);
    // The connection was cut in the middle, or what arrived was not what it should be.
    throw error instanceof TypeError ? unreachable() : badForm();
  }
  if (signal.aborted) throw stopped();
  if (end === 'length') throw tooLong();
  if (end === 'content_filter') throw declined();
  const answer = readAnswer(whole);
  if (!answer) throw badForm();
  return { answer, tokens };
}

class ProviderError extends Error {
  readonly declined: boolean;
  constructor(message: string, isDeclined = false) {
    super(message);
    this.declined = isDeclined;
  }
}

const listSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: text,
      created: z.number().nullish().catch(null),
      active: z.boolean().nullish().catch(null),
      capabilities: z.object({ completion_chat: z.boolean().nullish() }).nullish().catch(null),
    }),
  ),
});

export async function listCompatible(provider: AiProvider, key: string): Promise<Model[]> {
  // The list of OpenRouter is open to everyone, so it says nothing about the key.
  if (provider === 'openrouter') {
    const answer = await call(provider, '/key', key);
    if (!answer.ok) throw explainStatus(answer.status, await reasonOf(answer));
  }
  const response = await call(provider, '/models', key);
  // There is nothing else in the question that could be wrong: some say 400 for a key they do not know.
  if (response.status === 400) throw explainStatus(401, '');
  // The key is good, but it may not see the list.
  if (response.status === 403) return [];
  if (!response.ok) throw explainStatus(response.status, await reasonOf(response));
  const list = listSchema.safeParse(await response.json().catch(() => null));
  if (!list.success) return [];
  const models = new Map<string, Model & { created: number }>();
  for (const { id: full, name, created, active, capabilities } of list.data.data) {
    const id = full.replace(/^models\//, '');
    if (active === false || capabilities?.completion_chat === false || NOT_CHAT.test(id)) continue;
    models.set(id, { id, name: name || id, created: created ?? 0 });
  }
  return [...models.values()]
    .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
    .map(({ id, name }) => ({ id, name }));
}

async function call(
  provider: AiProvider,
  path: string,
  key: string,
  init: RequestInit = {},
  way: typeof fetch = fetch,
) {
  try {
    return await way(AI_PROVIDERS[provider].api + path, {
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        ...(init.body != null && { 'content-type': 'application/json' }),
      },
    });
  } catch {
    throw init.signal?.aborted ? stopped() : unreachable();
  }
}

/** The data of each event. */
async function* readEvents(body: ReadableStream<Uint8Array<ArrayBuffer>>): AsyncGenerator<string> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const lines = (rest + (value ?? '')).split('\n');
    rest = done ? '' : (lines.pop() ?? '');
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (data === '[DONE]') return;
      if (data) yield data;
    }
    if (done) return;
  }
}

/** Usually a text. Mistral sends a list when the model thinks, and only the parts of text are the answer. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .join('');
}

const reasonOf = async (response: Response) => messageOf(await response.json().catch(() => null));

/** Each one puts its explanation in a different place. */
function messageOf(body: unknown): string {
  if (typeof body === 'string') return body;
  if (Array.isArray(body)) return messageOf(body[0]);
  if (typeof body !== 'object' || body === null) return '';
  const { error, message, detail } = body as Record<string, unknown>;
  return messageOf(error) || messageOf(message) || messageOf(detail);
}
