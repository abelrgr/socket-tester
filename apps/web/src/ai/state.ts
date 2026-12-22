import type { AiProvider } from '@socket-tester/schema';
import { create } from 'zustand';
import { type Settings, useSettings } from '../lib/settings.ts';
import type { Model } from './ask.ts';

export interface Account {
  key: string;
  /** What this key can use. Empty when the provider does not say it. */
  models: Model[];
  tokens: number;
}

/** Only here, in the memory of this tab. The keys are never saved, not even in the browser. */
export const useAccounts = create<Partial<Record<AiProvider, Account>>>()(() => ({}));

export const addKey = (provider: AiProvider, key: string, models: Model[]) =>
  useAccounts.setState({ [provider]: { key, models, tokens: 0 } });
export const removeKey = (provider: AiProvider) => useAccounts.setState({ [provider]: undefined });
export const addTokens = (provider: AiProvider, tokens: number) =>
  useAccounts.setState((all) => {
    const account = all[provider];
    return account ? { [provider]: { ...account, tokens: account.tokens + tokens } } : {};
  });

export const chosenModel = ({ aiProvider, aiModels, localModel }: Settings) =>
  (aiProvider === 'local' ? localModel : aiModels[aiProvider]) ?? '';

export function useAiReady(): boolean {
  const provider = useSettings((settings) => settings.aiProvider);
  const hasModel = useSettings((settings) => chosenModel(settings) !== '');
  const hasKey = useAccounts((all) => provider === 'local' || all[provider] !== undefined);
  return hasModel && hasKey;
}
