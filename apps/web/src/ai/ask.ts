import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { type Answer, answerSchema, readPartial, SYSTEM } from './prompt.ts';

/** Loaded only when the first question is asked, because it is big and most people never need it. */

export interface Progress {
  title: string;
  answer: string;
}
export interface Reply {
  answer: Answer;
  tokens: number;
}
interface Options {
  model: string;
  prompt: string;
  signal: AbortSignal;
  onProgress: (progress: Progress) => void;
}

const MAX_TOKENS = 32_000;
/** The models that can pass a question to another one when they decline it. */
const HAS_FALLBACK = /^claude-(opus-5|sonnet-5-[56]|fable-5)/;

/** From this tab straight to Anthropic, with the key of the person. Our server never sees any of it. */
export async function askClaude(key: string, { model, prompt, signal, onProgress }: Options): Promise<Reply> {
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  try {
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: betaZodOutputFormat(answerSchema) },
        ...(HAS_FALLBACK.test(model) && {
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default' as const,
        }),
        system: SYSTEM,
        messages: [{ role: 'user', content: prompt }],
      },
      { signal },
    );
    stream.on('text', (_delta, all) =>
      onProgress({ title: readPartial(all, 'title'), answer: readPartial(all, 'answer') }),
    );
    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') throw new Error('Claude did not want to answer this question.');
    if (message.stop_reason === 'max_tokens')
      throw new Error('The answer was too long and it was cut. Ask for something smaller.');
    const answer = message.parsed_output;
    if (message.stop_reason !== 'end_turn' || !answer)
      throw new Error('The answer did not come in the right form. Ask again.');
    const { input_tokens, output_tokens } = message.usage;
    return { answer, tokens: input_tokens + output_tokens };
  } catch (error) {
    throw explain(error);
  }
}

/** Most specific first. What the API says is shown when it is about the request, such as a model that does not exist. */
function explain(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return new Error('Stopped.');
  if (error instanceof Anthropic.AuthenticationError)
    return new Error('Anthropic does not accept this key. Check it and add it again.');
  if (error instanceof Anthropic.PermissionDeniedError) return new Error('This key cannot use that model.');
  if (error instanceof Anthropic.NotFoundError)
    return new Error('That model does not exist. Change it in Settings.');
  if (error instanceof Anthropic.RateLimitError)
    return new Error('You reached the limit of your Anthropic account. Try again in a while.');
  if (error instanceof Anthropic.APIConnectionError)
    return new Error('Could not reach Anthropic. Check your internet connection.');
  if (error instanceof Anthropic.APIError)
    return error.status !== undefined && error.status >= 500
      ? new Error('Anthropic has a problem right now. Try again in a while.')
      : new Error(error.message);
  if (error instanceof SyntaxError || error instanceof Anthropic.AnthropicError)
    return new Error('The answer did not come in the right form. Ask again.');
  return error as Error;
}

const localReply = z.object({
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().default(0),
  eval_count: z.number().default(0),
});

/** Ollama, on the computer of the person. */
export async function askLocal(
  address: string,
  { model, prompt, signal }: Omit<Options, 'onProgress'>,
): Promise<Reply> {
  let response: Response;
  try {
    response = await fetch(`${address.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        stream: false,
        format: z.toJSONSchema(answerSchema),
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: prompt },
        ],
      }),
    });
  } catch {
    if (signal.aborted) throw new Error('Stopped.');
    throw new Error('Could not reach the local model. Is Ollama running, and does it allow this address?');
  }
  if (response.status === 404) throw new Error('That model does not exist. Change it in Settings.');
  const reply = localReply.safeParse(await response.json().catch(() => null));
  if (!response.ok || !reply.success) throw new Error('The local model could not answer.');
  try {
    const answer = answerSchema.parse(JSON.parse(reply.data.message.content));
    return { answer, tokens: reply.data.prompt_eval_count + reply.data.eval_count };
  } catch {
    throw new Error('The answer did not come in the right form. Ask again.');
  }
}
