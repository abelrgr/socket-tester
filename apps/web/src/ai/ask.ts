import type { AiProvider } from '@socket-tester/schema';
import { loadPart } from '../lib/load-part.ts';
import { stopped, Unreachable } from './failures.ts';
import type { Answer } from './prompt.ts';
import { canRelay, relayTo } from './relay.ts';

/** Loaded only when AI is used, because most people never need it. */

export interface Model {
  /** What is sent. */
  id: string;
  /** What people call it. Often the same. */
  name: string;
}
export interface Progress {
  title: string;
  answer: string;
}
export interface Reply {
  answer: Answer;
  tokens: number;
}
export interface Options {
  model: string;
  prompt: string;
  signal: AbortSignal;
  onProgress: (progress: Progress) => void;
  /** Another way to the provider. */
  fetch?: typeof fetch;
}

/**
 * From this tab straight to the provider, with the key of the person. Chrome cuts every answer that is arriving when a
 * network of the computer appears or goes away, and Docker does that each time a project starts or stops. When it
 * happens, the question is asked again: through our server if it is on this same computer, and if not the same way.
 */
export async function ask(provider: AiProvider, key: string, options: Options): Promise<Reply> {
  const { signal, onProgress } = options;
  let way = options;
  for (let tries = 0; ; tries++) {
    try {
      if (provider === 'claude')
        return await (await loadPart(() => import('./claude.ts'))).askClaude(key, way);
      return await (await loadPart(() => import('./compatible.ts'))).askCompatible(provider, key, way);
    } catch (error) {
      const wait = WAITS_MS[tries];
      if (!(error instanceof Unreachable) || wait === undefined) throw error;
      // What had arrived is lost, because the new answer starts from the beginning.
      onProgress({ title: '', answer: '' });
      if (canRelay()) way = { ...options, fetch: relayTo(provider) };
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (signal.aborted) throw stopped();
    }
  }
}

const WAITS_MS = [500, 1_500];

/** The models this key can use. It also tells if the key works, and it costs nothing. */
export async function listModels(provider: AiProvider, key: string): Promise<Model[]> {
  if (provider === 'claude') return (await loadPart(() => import('./claude.ts'))).listClaude(key);
  return (await loadPart(() => import('./compatible.ts'))).listCompatible(provider, key);
}
