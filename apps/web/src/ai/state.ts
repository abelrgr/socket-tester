import { create } from 'zustand';
import { type Settings, useSettings } from '../lib/settings.ts';

interface AiState {
  /** Only here, in the memory of this tab. It is never saved, not even in the browser. */
  key: string | null;
  tokens: number;
}

export const useAi = create<AiState>()(() => ({ key: null, tokens: 0 }));

export const setKey = (key: string | null) => useAi.setState({ key, tokens: 0 });
export const addTokens = (tokens: number) => useAi.setState((state) => ({ tokens: state.tokens + tokens }));

const isReady = ({ aiProvider, localModel }: Settings, key: string | null) =>
  aiProvider === 'claude' ? key !== null : localModel.trim() !== '';

export function useAiReady(): boolean {
  const key = useAi((state) => state.key);
  return useSettings((settings) => isReady(settings, key));
}
