import { AiSetup } from '../ai/setup.tsx';
import { useText } from '../lib/text.ts';
import { Row } from './settings.tsx';

export function AiSettings() {
  const t = useText();
  return (
    <>
      <p className="m-0 mb-3.5 text-mute">{t('AI stays off until you add a key or choose a local model.')}</p>
      <div className="border-t border-line py-3.5">
        <AiSetup />
      </div>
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
