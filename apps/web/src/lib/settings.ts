import type { AiProvider } from '@socket-tester/schema';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const THEMES = ['signal', 'grove', 'dusk'] as const;
export const MODES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export type Mode = (typeof MODES)[number];
export type Language = 'en' | 'es';
export type TimeStyle = 'clock' | 'gap';

export interface Settings {
  theme: Theme;
  mode: Mode;
  language: Language;
  compact: boolean;
  times: TimeStyle;
  /** For new connections. */
  reconnect: boolean;
  pingIntervalMs: number;
  timeoutMs: number;
  /** The environment new connections take their variables from. */
  environment: string | null;
  aiProvider: AiProvider | 'local';
  /** The one saved for each provider. The person always chooses it, and without one there is no AI. */
  aiModels: Partial<Record<AiProvider, string>>;
  /** Ollama. The model is empty until one is chosen. */
  localAddress: string;
  localModel: string;
  /** Saved connection each open session came from. */
  origins: Record<string, string>;
}

const firstLanguage = (): Language => (navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en');

/** What belongs to this browser and not to the server. The key is also read by public/theme.js. */
export const useSettings = create<Settings>()(
  persist(
    (): Settings => ({
      theme: 'signal',
      mode: 'system',
      language: firstLanguage(),
      compact: false,
      times: 'clock',
      reconnect: true,
      pingIntervalMs: 15_000,
      timeoutMs: 10_000,
      environment: null,
      aiProvider: 'claude',
      aiModels: {},
      localAddress: 'http://localhost:11434',
      localModel: '',
      origins: {},
    }),
    { name: 'socket-tester', version: 1 },
  ),
);

export const change = (settings: Partial<Settings>) => useSettings.setState(settings);

function apply({ theme, mode, language }: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.mode = mode;
  root.lang = language;
}
apply(useSettings.getState());
useSettings.subscribe(apply);
