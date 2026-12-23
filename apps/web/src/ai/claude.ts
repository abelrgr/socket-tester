import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { Model, Options, Reply } from './ask.ts';
import { badForm, declined, explainStatus, stopped, tooLong, unreachable } from './failures.ts';
import { answerSchema, readPartial, SYSTEM } from './prompt.ts';

const MAX_TOKENS = 32_000;
/** The models that can pass a question to another one when they decline it. */
const HAS_FALLBACK = /^claude-(opus-5|sonnet-5-[56]|fable-5)/;
/** The ones from before adaptive thinking. They answer without it. */
const IS_OLD = /^claude-(\d|haiku-4|(opus|sonnet)-4-([0-5]|\d{8})(-|$))/;

const connect = (key: string, way?: typeof fetch) =>
  new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, ...(way && { fetch: way }) });

export async function askClaude(
  key: string,
  { model, prompt, signal, onProgress, fetch }: Options,
): Promise<Reply> {
  const isOld = IS_OLD.test(model);
  try {
    const stream = connect(key, fetch).beta.messages.stream(
      {
        model,
        max_tokens: MAX_TOKENS,
        ...(!isOld && { thinking: { type: 'adaptive' as const } }),
        output_config: {
          ...(!isOld && { effort: 'medium' as const }),
          format: betaZodOutputFormat(answerSchema),
        },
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
    if (message.stop_reason === 'refusal') throw declined();
    if (message.stop_reason === 'max_tokens') throw tooLong();
    const answer = message.parsed_output;
    if (message.stop_reason !== 'end_turn' || !answer) throw badForm();
    const { input_tokens, output_tokens } = message.usage;
    return { answer, tokens: input_tokens + output_tokens };
  } catch (error) {
    throw explain(error);
  }
}

export async function listClaude(key: string): Promise<Model[]> {
  const models: Model[] = [];
  try {
    for await (const { id, display_name, capabilities } of connect(key).models.list({ limit: 100 })) {
      // Without them the answer would not come in pieces that we can use.
      if (capabilities?.structured_outputs.supported !== false) models.push({ id, name: display_name });
    }
  } catch (error) {
    // The key is good, but it may not see the list.
    if (error instanceof Anthropic.PermissionDeniedError) return [];
    throw explain(error);
  }
  return models;
}

/** Most specific first. */
function explain(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return stopped();
  if (error instanceof Anthropic.APIConnectionError) return unreachable();
  if (error instanceof Anthropic.APIError)
    return error.status === undefined ? new Error(error.message) : explainStatus(error.status, error.message);
  if (error instanceof SyntaxError || error instanceof Anthropic.AnthropicError) return badForm();
  return error as Error;
}
