import { AI_RELAYED, type AiProvider, isThisComputer } from '@socket-tester/schema';
import { useLive } from '../lib/live.ts';

/** Only when the server is on this computer, so the key does not leave it except to go to the provider. */
export const canRelay = () =>
  isThisComputer(globalThis.location?.hostname ?? '') && useLive.getState().session?.mode === 'local';

/** A `fetch` that asks the provider through our server. The server knows the address, so the one given is not used. */
export const relayTo =
  (provider: AiProvider): typeof fetch =>
  async (_address, init) => {
    const headers = new Headers(init?.headers);
    headers.set('x-ai-key', headers.get('authorization') ?? '');
    headers.delete('authorization');
    const response = await fetch(`/api/ai/${provider}`, { ...init, headers });
    // It is our server that speaks, not the provider: it could not reach it, or the person is signed out.
    if (!response.headers.has(AI_RELAYED)) throw new TypeError('The question was not passed on');
    return response;
  };
