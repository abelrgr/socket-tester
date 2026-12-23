import { AI_PROVIDERS, type AiProvider } from '@socket-tester/schema';
import { useCallback, useEffect, useState } from 'react';
import type { Model } from '../ai/ask.ts';
import { ModelList } from '../ai/model-list.tsx';
import { canRelay } from '../ai/relay.ts';
import { maskKey } from '../ai/secrets.ts';
import { addKey, removeKey, useAccounts, useAiModel } from '../ai/state.ts';
import { loadPart } from '../lib/load-part.ts';
import { change, type Settings, useSettings } from '../lib/settings.ts';
import { formatNumber, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field, Problem, useAction } from '../ui/controls.tsx';

type Provider = Settings['aiProvider'];
const PROVIDERS = [...(Object.keys(AI_PROVIDERS) as AiProvider[]), 'local'] as const;
const NO_MODELS: Model[] = [];

/** Who answers, with what key and with what model. Choosing changes nothing until it is saved. */
export function AiSettings() {
  const t = useText();
  const settings = useSettings();
  const accounts = useAccounts();
  const active = useAiModel();
  const [provider, setProvider] = useState<Provider>(settings.aiProvider);
  // Empty until something is chosen here. Before that, what was saved for each provider is shown.
  const [chosen, setChosen] = useState<string | null>(null);
  const [address, setAddress] = useState(settings.localAddress);
  const [isNewKey, setIsNewKey] = useState(false);
  /** Changes when discarding, to start the list again without what was searched. */
  const [round, setRound] = useState(0);

  const isLocal = provider === 'local';
  const account = isLocal ? undefined : accounts[provider];
  const saved = (isLocal ? settings.localModel : settings.aiModels[provider]) ?? '';
  const model = chosen ?? saved;
  const isReady = isLocal || account !== undefined;
  const isSaved =
    provider === settings.aiProvider && model === saved && (!isLocal || address === settings.localAddress);
  const canSave = isReady && model !== '' && !isSaved;

  const show = (next: Provider) => {
    setProvider(next);
    setChosen(null);
    setIsNewKey(false);
  };
  const discard = () => {
    show(settings.aiProvider);
    setAddress(settings.localAddress);
    setRound(round + 1);
  };
  const save = () => {
    if (!canSave) return;
    change(
      isLocal
        ? { aiProvider: provider, localModel: model, localAddress: address }
        : { aiProvider: provider, aiModels: { ...settings.aiModels, [provider]: model } },
    );
    setChosen(null);
  };
  const inUse = provider === settings.aiProvider && active ? active.id : null;
  const list = { value: model, inUse, onChange: setChosen };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-7 py-6 max-sm:px-4">
        <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
          <h2 className="m-0 text-xl font-semibold">{t('AI')}</h2>
          <span className="[overflow-wrap:anywhere] text-mute">
            {active ? t('In use: {model}', { model: active.name }) : t('Off. Choose who answers, and save.')}
          </span>
        </div>
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 p-0 font-medium">{t('Provider')}</legend>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(max(140px,30%),1fr))] gap-2">
            {PROVIDERS.map((one) => (
              <label
                key={one}
                className="relative flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-edge px-3 py-1.5 hover:bg-raised has-checked:border-received has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-received"
              >
                <input
                  type="radio"
                  name="ai-provider"
                  className="sr-only"
                  checked={one === provider}
                  onChange={() => show(one)}
                />
                <span className="min-w-0 flex-1 font-medium">
                  {one === 'local' ? t('This computer') : AI_PROVIDERS[one].name}
                </span>
                <span className="text-xs text-mute">
                  {active && one === settings.aiProvider
                    ? t('In use')
                    : one === 'local'
                      ? t('No key')
                      : accounts[one] && t('Key added')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {isLocal ? (
          <LocalModels key={round} address={address} onAddress={setAddress} {...list} />
        ) : account ? (
          <>
            <KeyInUse provider={provider} />
            <ModelList
              key={`${provider} ${round}`}
              models={account.models}
              startHere={isNewKey}
              note={
                account.models.length === 0
                  ? t('{company} did not share its list of models. Type the name of one.', {
                      company: AI_PROVIDERS[provider].company,
                    })
                  : t('{n} for this key', { n: account.models.length })
              }
              {...list}
            />
          </>
        ) : (
          <KeyForm key={provider} provider={provider} onAdded={() => setIsNewKey(true)} />
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-page px-7 py-3 max-sm:px-4">
        <span
          role="status"
          className={`min-w-0 flex-[1_1_220px] text-sm [overflow-wrap:anywhere] ${canSave ? 'text-sent' : 'text-mute'}`}
        >
          {!isReady
            ? t('Add your key to see its models.')
            : model === ''
              ? t('Choose a model, and save it.')
              : isSaved
                ? t('Saved. The next question goes to {model}.', { model: active?.name ?? model })
                : active
                  ? t('Not saved yet. {model} is still in use.', { model: active.name })
                  : t('Not saved yet. AI is off.')}
        </span>
        <div className="ml-auto flex gap-2">
          {canSave && <Button onClick={discard}>{t('Discard')}</Button>}
          {/* Not `disabled`: after pressing it, the keyboard would lose its place. */}
          <Button
            look="primary"
            className="aria-disabled:cursor-default aria-disabled:opacity-55"
            aria-disabled={!canSave}
            onClick={save}
          >
            {t('Save')}
          </Button>
        </div>
      </div>
    </>
  );
}

function KeyForm({ provider, onAdded }: { provider: AiProvider; onAdded: () => void }) {
  const t = useText();
  const { company, keys } = AI_PROVIDERS[provider];
  const [text, setText] = useState('');
  // The list of models is asked with the key, so a wrong one is seen here and not in the first question.
  const add = useAction(async () => {
    const key = text.trim();
    const { listModels } = await loadPart(() => import('../ai/ask.ts'));
    const models = await listModels(provider, key);
    onAdded();
    addKey(provider, key, models);
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void add.start();
      }}
    >
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label={t('Your {company} API key', { company })}
            type="password"
            placeholder={t('Paste your key')}
            required
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button type="submit" look="primary" disabled={add.busy || text.trim() === ''}>
          {add.busy ? t('Checking the key…') : t('Use key')}
        </Button>
      </div>
      <Problem text={add.error} />
      <span className="text-sm text-mute">
        {canRelay()
          ? t(
              'It goes from this tab straight to {company}. If the browser cuts an answer, it goes through Socket Tester on this same computer, which does not keep it. Closing the tab or signing out forgets it. Usage is billed to your {company} account.',
              { company },
            )
          : t(
              'It goes from this tab straight to {company} and never reaches this server. Closing the tab or signing out forgets it. Usage is billed to your {company} account.',
              { company },
            )}
      </span>
      <a href={keys} target="_blank" rel="noreferrer" className="self-start text-received underline">
        {t('Get a key')}
      </a>
    </form>
  );
}

/** Only the last letters of the key are on the page, to know which one it is. */
function KeyInUse({ provider }: { provider: AiProvider }) {
  const t = useText();
  const language = useSettings((settings) => settings.language);
  const account = useAccounts((all) => all[provider]);
  if (!account) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label={t('Your {company} API key', { company: AI_PROVIDERS[provider].company })}
            readOnly
            value={maskKey(account.key)}
          />
        </div>
        <Button onClick={() => removeKey(provider)}>{t('Remove key')}</Button>
      </div>
      <span className="text-sm text-mute">
        {t('Only in this tab. {n} tokens used.', { n: formatNumber(account.tokens, language) })}
      </span>
    </div>
  );
}

function LocalModels({
  address,
  onAddress,
  ...list
}: {
  address: string;
  onAddress: (address: string) => void;
  value: string;
  inUse: string | null;
  onChange: (id: string) => void;
}) {
  const t = useText();
  const [models, setModels] = useState(NO_MODELS);
  const load = useAction(async () => {
    setModels(NO_MODELS);
    const { listLocal } = await loadPart(() => import('../ai/local.ts'));
    setModels(await listLocal(address));
  });
  const { start } = load;
  const look = useCallback(() => void start(), [start]);
  useEffect(look, [look]);
  return (
    <>
      <Field
        label={t('Address of Ollama')}
        help={t('On this computer. No key needed, and nothing leaves it.')}
        value={address}
        onChange={(event) => onAddress(event.target.value.trim())}
        onBlur={look}
      />
      <Problem text={load.error} />
      {load.error && (
        <Button className="self-start" disabled={load.busy} onClick={look}>
          {t('Check again')}
        </Button>
      )}
      <ModelList models={models} startHere={false} note={t('The ones you already downloaded.')} {...list} />
    </>
  );
}
