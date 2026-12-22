import type { ConnectionSnapshot, Step } from '@socket-tester/schema';
import { PROTOCOLS } from '../lib/protocols.ts';
import { formatMs, useText } from '../lib/text.ts';

/** What happened at each step of the connection, in order. */
export function StepList({ connection: { steps, config, state } }: { connection: ConnectionSnapshot }) {
  const t = useText();
  const names: Record<Step['name'], string> = {
    resolve: t('Find the server'),
    tcp: t('Open TCP'),
    tls: t('Secure with TLS'),
    handshake: t(PROTOCOLS[config.protocol].handshake),
    firstMessage: t('First message'),
  };
  const words = { waiting: t('Waiting'), passed: t('Passed'), failed: t('Failed'), skipped: t('Not used') };
  const looks = { waiting: 'text-mute', passed: 'text-received', failed: 'text-bad', skipped: 'text-mute' };
  const isOver = state === 'failed' || state === 'closed';
  const detailOf = (step: Step) => {
    if (step.detail) return t(step.detail);
    if (step.status === 'skipped') return t('Traffic can be read on the network');
    if (step.status !== 'waiting') return '';
    if (isOver) return t('Runs once the step above passes');
    return step.name === 'firstMessage' && state === 'open'
      ? t('Some servers wait for you to speak first')
      : '';
  };
  return (
    <ol className="m-0 list-none p-0" aria-live="polite">
      {steps.map((step) => (
        <li key={step.name} className="flex flex-wrap gap-x-3 gap-y-1 border-t border-line py-2.5">
          <span className={`w-16 shrink-0 font-semibold ${looks[step.status]}`}>{words[step.status]}</span>
          <span className="min-w-0 flex-[1_1_180px]">
            <span className="block font-medium">{names[step.name]}</span>
            <span className="block text-sm [overflow-wrap:anywhere] text-mute">{detailOf(step)}</span>
          </span>
          <span className="font-mono text-sm text-mute">
            {step.ms === undefined ? '' : formatMs(step.ms)}
          </span>
        </li>
      ))}
    </ol>
  );
}
