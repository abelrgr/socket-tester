import { AI_PROVIDERS, type AiProvider } from '@socket-tester/schema';
import { useEffect, useState } from 'react';
import { change, type Settings, useSettings } from '../lib/settings.ts';
import { formatNumber, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field, Problem, Select, useAction } from '../ui/controls.tsx';
import type { Model } from './ask.ts';
import { ModelPicker } from './model-picker.tsx';
import { maskKey } from './secrets.ts';
import { addKey, removeKey, useAccounts } from './state.ts';

/** Who answers, with what key and with what model. The same in the panel and in Settings. */
export function AiSetup() {
  const t = useText();
  const provider = useSettings((settings) => settings.aiProvider);
  const hasKey = useAccounts((all) => provider !== 'local' && all[provider] !== undefined);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1.5">
        <span aria-hidden="true" className="font-medium">
          {t('Provider')}
        </span>
        <Select
          label={t('Provider')}
          options={[
            ...(Object.keys(AI_PROVIDERS) as AiProvider[]).map((id) => [id, AI_PROVIDERS[id].name] as const),
            ['local', t('A model on this computer (Ollama)')],
          ]}
          value={provider}
          onChange={(next: Settings['aiProvider']) => change({ aiProvider: next })}
        />
      </div>
      {provider === 'local' ? (
        <LocalModel />
      ) : hasKey ? (
        <>
          <KeyInUse provider={provider} />
          <CloudModel provider={provider} />
        </>
      ) : (
        <KeyForm key={provider} provider={provider} />
      )}
    </div>
  );
}

function KeyForm({ provider }: { provider: AiProvider }) {
  const t = useText();
  const { company, keys } = AI_PROVIDERS[provider];
  const [text, setText] = useState('');
  // The list of models is asked with the key, so a wrong one is seen here and not in the first question.
  const add = useAction(async () => {
    const key = text.trim();
    const { listModels } = await import('./ask.ts');
    addKey(provider, key, await listModels(provider, key));
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void add.start();
      }}
    >
      <Field
        label={t('Your {company} API key', { company })}
        type="password"
        required
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" look="primary" disabled={add.busy || text.trim() === ''}>
          {add.busy ? t('Checking the key…') : t('Use key')}
        </Button>
        <a href={keys} target="_blank" rel="noreferrer" className="text-received underline">
          {t('Get a key')}
        </a>
      </div>
      <Problem text={add.error} />
      <span className="text-sm text-mute">
        {t(
          'It goes from this tab straight to {company} and never reaches this server. Closing or reloading the tab forgets it. Usage is billed to your {company} account.',
          { company },
        )}
      </span>
    </form>
  );
}

/** The key that is in use. Only its last letters are on the page, to know which one it is. */
export function KeyInUse({ provider }: { provider: AiProvider }) {
  const t = useText();
  const language = useSettings((settings) => settings.language);
  const account = useAccounts((all) => all[provider]);
  if (!account) return null;
  return (
    <div className="flex flex-col gap-1.5">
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

const NO_MODELS: Model[] = [];

export function CloudModel({ provider }: { provider: AiProvider }) {
  const t = useText();
  const chosen = useSettings((settings) => settings.aiModels);
  const models = useAccounts((all) => all[provider]?.models) ?? NO_MODELS;
  return (
    <ModelPicker
      key={provider}
      models={models}
      value={chosen[provider] ?? ''}
      onChange={(model) => change({ aiModels: { ...chosen, [provider]: model } })}
      help={
        models.length === 0
          ? t('{company} did not share its list of models. Type the name of one.', {
              company: AI_PROVIDERS[provider].company,
            })
          : t('Models for this key: {n}. You can also type the name of another one.', { n: models.length })
      }
    />
  );
}

function LocalModel() {
  const t = useText();
  const { localAddress, localModel } = useSettings();
  const [models, setModels] = useState(NO_MODELS);
  const load = useAction(async () => {
    setModels(NO_MODELS);
    const { listLocal } = await import('./local.ts');
    setModels(await listLocal(localAddress));
  });
  useEffect(() => {
    void load.start();
  }, [load.start]);
  return (
    <>
      <Field
        label={t('Address of Ollama')}
        help={t('On this computer. No key needed, and nothing leaves it.')}
        value={localAddress}
        onChange={(event) => change({ localAddress: event.target.value.trim() })}
        onBlur={() => load.start()}
      />
      <ModelPicker
        models={models}
        value={localModel}
        onChange={(model) => change({ localModel: model })}
        help={t('The ones you already downloaded. You can also type the name of another one.')}
      />
      <Problem text={load.error} />
      {load.error && (
        <Button className="self-start" disabled={load.busy} onClick={() => load.start()}>
          {t('Check again')}
        </Button>
      )}
    </>
  );
}
