import { z } from 'zod';
import type { Model, Options, Reply } from './ask.ts';
import { badForm, explainStatus, stopped } from './failures.ts';
import { answerSchema, readAnswer, SYSTEM } from './prompt.ts';

/** Ollama, on the computer of the person. */

const replySchema = z.object({
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().default(0),
  eval_count: z.number().default(0),
});
const tagsSchema = z.object({ models: z.array(z.object({ name: z.string() })) });

export async function askLocal(
  address: string,
  { model, prompt, signal }: Omit<Options, 'onProgress'>,
): Promise<Reply> {
  const response = await call(address, '/api/chat', {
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
  if (response.status === 404) throw explainStatus(404, '');
  const reply = replySchema.safeParse(await response.json().catch(() => null));
  if (signal.aborted) throw stopped();
  if (!response.ok || !reply.success) throw new Error('The local model could not answer.');
  const answer = readAnswer(reply.data.message.content);
  if (!answer) throw badForm();
  return { answer, tokens: reply.data.prompt_eval_count + reply.data.eval_count };
}

/** The ones that are already downloaded. */
export async function listLocal(address: string): Promise<Model[]> {
  const response = await call(address, '/api/tags');
  const list = tagsSchema.safeParse(await response.json().catch(() => null));
  if (!response.ok || !list.success) throw new Error('What answers at that address is not Ollama.');
  return list.data.models.map(({ name }) => ({ id: name, name }));
}

async function call(address: string, path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(address.replace(/\/+$/, '') + path, init);
  } catch {
    if (init?.signal?.aborted) throw stopped();
    throw new Error('Could not reach the local model. Is Ollama running, and does it allow this address?');
  }
}
