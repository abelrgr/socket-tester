import { AI_PROVIDERS, AI_RELAYED, type AiProvider, isThisComputer } from '@socket-tester/schema';
import type { Context } from 'hono';

/** Where each provider takes a question. The page only says which provider, so the key cannot go anywhere else. */
const pathOf = (provider: AiProvider) =>
  provider === 'claude' ? '/v1/messages?beta=true' : '/chat/completions';

/** What the provider needs. The key comes with another name, because ours use the usual one. */
const KEY_HEADER = 'x-ai-key';
const PASSED = ['content-type', 'anthropic-version', 'anthropic-beta'];
const RETURNED = ['content-type', 'request-id', 'retry-after', 'retry-after-ms', 'x-should-retry'];

export const isProvider = (value: string): value is AiProvider => Object.hasOwn(AI_PROVIDERS, value);

/** Only for a page opened on the same computer. From another one, the key of the person never comes here. */
export function canRelay(c: Context, isPublic: boolean): boolean {
  return !isPublic && isThisComputer(URL.parse(`http://${c.req.header('host')}`)?.hostname ?? '');
}

/**
 * Passes one question to the provider and its answer back, as it arrives. Chrome cuts what comes from the internet each
 * time a network of the computer changes, but not what comes from the same computer. Nothing of it is kept or logged.
 */
export async function relay(c: Context, provider: AiProvider): Promise<Response> {
  const headers = new Headers({ authorization: c.req.header(KEY_HEADER) ?? '' });
  for (const name of PASSED) {
    const value = c.req.header(name);
    if (value) headers.set(name, value);
  }
  const answer = await fetch(AI_PROVIDERS[provider].api + pathOf(provider), {
    method: 'POST',
    headers,
    body: await c.req.text(),
    signal: c.req.raw.signal,
    // To another address it would take the key with it.
    redirect: 'error',
  });
  const back = new Headers({ [AI_RELAYED]: '1', 'cache-control': 'no-store' });
  for (const name of RETURNED) {
    const value = answer.headers.get(name);
    if (value) back.set(name, value);
  }
  return new Response(answer.body, { status: answer.status, headers: back });
}
