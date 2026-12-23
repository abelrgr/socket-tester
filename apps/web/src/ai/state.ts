import type { AiProvider } from '@socket-tester/schema';
import { create } from 'zustand';
import { change, useSettings } from '../lib/settings.ts';
import type { Model } from './ask.ts';
import type { Context } from './context.ts';
import type { Answer } from './prompt.ts';

export interface Account {
  key: string;
  /** What this key can use. Empty when the provider does not say it. */
  models: Model[];
  tokens: number;
}

/** Only here, in the memory of this tab. The keys are never saved, not even in the browser. */
export const useAccounts = create<Partial<Record<AiProvider, Account>>>()(() => ({}));

/** The model is chosen again with each key, because another account may have others or pay more for them. */
export function addKey(provider: AiProvider, key: string, models: Model[]): void {
  const { [provider]: _, ...others } = useSettings.getState().aiModels;
  change({ aiModels: others });
  useAccounts.setState({ [provider]: { key, models, tokens: 0 } });
}
export const removeKey = (provider: AiProvider) => useAccounts.setState({ [provider]: undefined });
export const addTokens = (provider: AiProvider, tokens: number) =>
  useAccounts.setState((all) => {
    const account = all[provider];
    return account ? { [provider]: { ...account, tokens: account.tokens + tokens } } : {};
  });

/** The model that answers now, or null when AI is off. */
export function useAiModel(): Model | null {
  const { aiProvider, aiModels, localModel } = useSettings();
  const accounts = useAccounts();
  if (aiProvider === 'local') return localModel ? { id: localModel, name: localModel } : null;
  const account = accounts[aiProvider];
  const id = aiModels[aiProvider];
  if (!account || !id) return null;
  return account.models.find((one) => one.id === id) ?? { id, name: id };
}

/** One question and what came back. */
export interface Exchange {
  question: string;
  answer: Answer;
}
export interface Talk {
  exchanges: Exchange[];
  /** What was sent with the last question. */
  shared: Context;
}

/** The conversation of each session, so closing the panel does not lose it. Reloading the page does. */
export const useTalks = create<Record<string, Talk>>()(() => ({}));

export const addExchange = (connection: string, exchange: Exchange, shared: Context) =>
  useTalks.setState((all) => ({
    [connection]: { exchanges: [...(all[connection]?.exchanges ?? []), exchange], shared },
  }));
