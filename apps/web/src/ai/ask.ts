import type { AiProvider } from '@socket-tester/schema';
import type { Answer } from './prompt.ts';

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
}

/** From this tab straight to the provider, with the key of the person. Our server never sees any of it. */
export async function ask(provider: AiProvider, key: string, options: Options): Promise<Reply> {
  if (provider === 'claude') return (await import('./claude.ts')).askClaude(key, options);
  return (await import('./compatible.ts')).askCompatible(provider, key, options);
}

/** The models this key can use. It also tells if the key works, and it costs nothing. */
export async function listModels(provider: AiProvider, key: string): Promise<Model[]> {
  if (provider === 'claude') return (await import('./claude.ts')).listClaude(key);
  return (await import('./compatible.ts')).listCompatible(provider, key);
}
