import { KeyForm } from '../ai/key-form.tsx';
import { setKey, useAi } from '../ai/state.ts';
import { change, DEFAULT_MODEL, useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, Field } from '../ui/controls.tsx';
import { Row } from './settings.tsx';

export function AiSettings() {
  const t = useText();
  const { aiProvider, aiModel, localModel, localAddress } = useSettings();
  const key = useAi((state) => state.key);
  return (
    <>
      <Row label={t('Provider')} help={t('AI stays off until you add a key or choose a local model.')}>
        <Choice
          label={t('Provider')}
          hideLabel
          options={[
            ['claude', 'Claude'],
            ['local', t('Local model')],
          ]}
          value={aiProvider}
          onChange={(next) => change({ aiProvider: next })}
        />
      </Row>
      {aiProvider === 'claude' ? (
        <>
          <div className="border-t border-line py-3.5">
            {key ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex-1 font-medium" role="status">
                  {t('There is a key, only in this tab.')}
                </span>
                <Button onClick={() => setKey(null)}>{t('Remove key')}</Button>
              </div>
            ) : (
              <KeyForm />
            )}
          </div>
          <div className="border-t border-line py-3.5">
            <Field
              label={t('Model')}
              help={t('You can type another one. Anthropic keeps what is sent to this one for 30 days.')}
              value={aiModel}
              onChange={(event) => change({ aiModel: event.target.value.trim() })}
              onBlur={() => aiModel === '' && change({ aiModel: DEFAULT_MODEL })}
            />
          </div>
        </>
      ) : (
        <>
          <div className="border-t border-line py-3.5">
            <Field
              label={t('Address of Ollama')}
              help={t('On this computer. No key needed, and nothing leaves it.')}
              value={localAddress}
              onChange={(event) => change({ localAddress: event.target.value.trim() })}
            />
          </div>
          <div className="border-t border-line py-3.5">
            <Field
              label={t('Model')}
              help={t('One that you already downloaded, as "ollama list" shows it.')}
              value={localModel}
              onChange={(event) => change({ localModel: event.target.value.trim() })}
            />
          </div>
        </>
      )}
      <Row label={t('Hide secrets before sending')} help={t('Tokens, passwords and secret variables.')}>
        <span className="font-mono text-sm">{t('Always')}</span>
      </Row>
      <Row
        label={t('Ask before touching a connection')}
        help={t('The AI proposes a message, and you send it.')}
      >
        <span className="font-mono text-sm">{t('Always')}</span>
      </Row>
    </>
  );
}
