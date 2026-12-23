import type { AiProvider, ConnectionSnapshot, Exchange } from '@socket-tester/schema';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { nameOf } from '../lib/protocols.ts';
import { change, useSettings } from '../lib/settings.ts';
import type { Model } from './ask.ts';
import type { Context } from './context.ts';

export interface Account {
  key: string;
  /** What this key can use. Empty when the provider does not say it. */
  models: Model[];
  tokens: number;
}

type Accounts = Partial<Record<AiProvider, Account>>;

/** Only for this tab: reloading keeps the keys, and other tabs and our server never have them. */
export const useAccounts = create<Accounts>()(
  persist((): Accounts => ({}), {
    name: 'socket-tester-ai',
    version: 1,
    storage: createJSONStorage(() => sessionStorage),
  }),
);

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

export interface Talk {
  exchanges: Exchange[];
  /** What was sent with the last question. Null when it comes from a file, which does not keep it. */
  shared: Context | null;
  /** The recording that has all of it. */
  saved: string | null;
}

const isRecording = (id: string) => id.endsWith('.session.jsonl');

/** A long conversation may not fit. It is still on the screen, and saving it must not lose the answer that arrived. */
const storage: StateStorage = {
  getItem: (name) => sessionStorage.getItem(name),
  removeItem: (name) => sessionStorage.removeItem(name),
  setItem: (name, value) => {
    try {
      sessionStorage.setItem(name, value);
    } catch {
      sessionStorage.removeItem(name);
    }
  },
};

/** The conversation of each session, by its id, and of each recording that is open, by its file. */
export const useTalks = create<Record<string, Talk>>()(
  persist((): Record<string, Talk> => ({}), {
    name: 'socket-tester-chat',
    version: 1,
    storage: createJSONStorage(() => storage),
    // The ones of the recordings are in their files.
    partialize: (all) => Object.fromEntries(Object.entries(all).filter(([id]) => !isRecording(id))),
  }),
);

/** `file` is the recording that keeps it, or null when it is only in this tab. */
export async function addExchange(
  id: string,
  exchange: Exchange,
  shared: Context,
  file: string | null,
): Promise<void> {
  useTalks.setState((all) => ({
    [id]: { exchanges: [...(all[id]?.exchanges ?? []), exchange], shared, saved: null },
  }));
  if (file) await api.addChat(file, [exchange]);
}

/** Starts to record, with the conversation that there already was. */
export async function record({ id, config, recording }: ConnectionSnapshot): Promise<string> {
  const { id: file } = await api.record(id, nameOf(config).slice(0, 100));
  const talk = useTalks.getState()[id];
  if (talk && !recording) await api.addChat(file, talk.exchanges);
  return file;
}

export async function stopRecording(id: string): Promise<void> {
  const { id: file } = await api.stopRecording(id);
  useTalks.setState((all) => {
    const talk = all[id];
    return talk ? { [id]: { ...talk, saved: file } } : {};
  });
}

/** Keeps the messages that are in memory and the conversation, in one step. */
export async function saveTalk(connection: ConnectionSnapshot): Promise<void> {
  await record(connection);
  await stopRecording(connection.id);
}

export async function loadTalk(file: string): Promise<Exchange[]> {
  const exchanges = await api.recordingChat(file);
  useTalks.setState({ [file]: { exchanges, shared: null, saved: file } });
  return exchanges;
}

useLive.subscribe(({ session, ready, connections }) => {
  // Whoever opens the app next in this browser must not find the keys or the conversations of the last person.
  if (session?.signedIn === false) {
    useAccounts.setState({}, true);
    useTalks.setState({}, true);
  } else if (ready) {
    // A session that is gone takes its conversation with it.
    const all = Object.entries(useTalks.getState());
    const left = all.filter(([id]) => isRecording(id) || connections.has(id));
    if (left.length < all.length) useTalks.setState(Object.fromEntries(left), true);
  }
});
