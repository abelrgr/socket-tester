import type { MockEvent, MockFault, MockInfo } from '@socket-tester/schema';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { putMock, useLive } from '../lib/live.ts';
import { loadPart } from '../lib/load-part.ts';
import { useSettings } from '../lib/settings.ts';
import { formatNumber, useText } from '../lib/text.ts';
import { Button, buttonClass } from '../ui/button.tsx';
import { CopyButton, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { page, pageTitle } from './connect-tabs.tsx';

const CodeEditor = lazy(() => loadPart(() => import('../ui/code-editor.tsx')));

const EXAMPLE = `# The first rule that fits is the one that answers.
rules:
  - when: { type: subscribe }
    reply: { type: subscribed, id: $id, channel: $channel }
  - when: { type: ping }
    reply: { type: pong, id: $id }
    after: 15ms
  - every: 2s
    send: { type: order.created, order: <uuid>, total: <number 5.00 90.00> }
`;

const urlOf = ({ key }: MockInfo) => `${location.origin.replace(/^http/, 'ws')}/mock/${key}`;

export function Mocks() {
  const t = useText();
  const navigate = useNavigate();
  const mocks = useLive((state) => state.mocks);
  const [name, setName] = useState('');
  const create = useAction(async () => {
    const mock = await api.createMock({ name, text: EXAMPLE });
    putMock(mock);
    await navigate({ to: '/mocks/$id', params: { id: mock.id } });
  });
  return (
    <main className={page}>
      <div className="flex flex-col gap-3">
        <h1 className={pageTitle}>{t('Mock servers')}</h1>
        <p className="m-0 max-w-[72ch] text-mute">
          {t(
            'A fake WebSocket server for when the real one does not exist yet, or to see how your app takes a bad day.',
          )}
        </p>
      </div>
      {mocks.length > 0 && (
        <ul className="m-0 list-none overflow-hidden rounded-lg border border-line bg-panel p-0">
          {mocks.map((one) => (
            <li key={one.id} className="border-b border-line last:border-b-0">
              <Link
                to="/mocks/$id"
                params={{ id: one.id }}
                className="flex flex-wrap items-baseline gap-x-4 px-4 py-3 no-underline hover:bg-raised"
              >
                <span className="min-w-0 flex-[1_1_240px] font-semibold">{one.name}</span>
                <span className={`text-sm ${one.problem ? 'text-bad' : 'text-mute'}`}>
                  {one.problem ?? t('{n} rules', { n: one.rules.length })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void create.start();
          }}
        >
          <div className="flex-[1_1_260px]">
            <Field
              label={t('Name of a new mock server')}
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" look="primary" disabled={create.busy}>
            {t('Create')}
          </Button>
        </form>
        <p className="m-0 mt-3 text-sm text-mute">
          {t('A recording can also become a mock server that answers the same.')}
        </p>
        <Problem text={create.error} />
      </Panel>
    </main>
  );
}

export function MockScreen() {
  const { id } = useParams({ from: '/mocks/$id' });
  const mock = useLive((state) => state.mocks.find((one) => one.id === id));
  // It can be missing for a moment, until the list arrives.
  return mock ? <Mock key={id} mock={mock} /> : null;
}

function Mock({ mock }: { mock: MockInfo }) {
  const t = useText();
  const navigate = useNavigate();
  const { id, state } = mock;
  const isUp = state !== 'stopped';
  const control = useAction(async (action: 'start' | 'stop' | MockFault) =>
    putMock(await api.controlMock(id, action)),
  );
  const [text, setText] = useState<string | null>(null);
  const known = useRef<string | null>(null);
  const load = useAction(async () => {
    const file = await api.mock(id);
    known.current = file.text;
    setText(file.text);
  });
  useEffect(() => {
    void load.start();
  }, [load.start]);
  const isDirty = text !== null && text !== known.current;
  const save = useAction(async () => {
    if (text === null || !isDirty) return;
    putMock(await api.saveMock(id, text));
    known.current = text;
    setText(text);
  });
  const flip = useAction(async (rule: number, off: boolean) => {
    // The switch is a line of the file, so what was being written goes first.
    if (!(await save.start())) return;
    putMock(await api.switchRule(id, rule, off));
    await load.start();
  });
  const remove = useAction(async () => {
    if (!confirm(t('Delete {name}? This cannot be undone.', { name: mock.name }))) return;
    await api.removeMock(id);
    await navigate({ to: '/mocks' });
  });
  const states: Record<MockInfo['state'], string> = {
    running: t('Running'),
    stopped: t('Stopped'),
    restarting: t('Restarting, back in 5 s'),
    silent: t('Not answering'),
  };

  return (
    <div className="flex min-h-full flex-wrap items-stretch">
      <main className="flex min-w-0 flex-[999_1_560px] flex-col gap-5 p-6 max-sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-[1_1_260px]">
            <Link to="/mocks" className="text-sm text-mute underline">
              {t('All mock servers')}
            </Link>
            <h1 className="m-0 text-2xl font-semibold text-balance">{mock.name}</h1>
            <p className="m-0 text-mute" role="status">
              <span className={state === 'running' ? 'font-semibold text-received' : 'font-semibold'}>
                {states[state]}
              </span>
              {', '}
              {mock.clients === 1 ? t('1 client') : t('{n} clients', { n: mock.clients })}
            </p>
          </div>
          <Button disabled={control.busy} onClick={() => control.start(isUp ? 'stop' : 'start')}>
            {isUp ? t('Stop server') : t('Start server')}
          </Button>
          <Link to="/new" search={{ url: urlOf(mock) }} className={buttonClass('primary')}>
            {t('Connect to it')}
          </Link>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="font-medium">{t('Address for your app')}</span>
          <div className="flex gap-2">
            <code className="field flex-1 [overflow-wrap:anywhere]">{urlOf(mock)}</code>
            <CopyButton text={urlOf(mock)} />
          </div>
          <span className="text-sm text-mute">
            {t('It works without the password, so only give it to who has to use it.')}
          </span>
        </div>
        <Problem text={control.error ?? flip.error ?? remove.error} />
        <Rules mock={mock} busy={flip.busy} onFlip={(rule, off) => void flip.start(rule, off)} />
        <section aria-labelledby="mock-file" className="flex flex-col gap-3">
          <h2 id="mock-file" className="m-0 font-mono text-base font-semibold [overflow-wrap:anywhere]">
            {id}
          </h2>
          {text !== null && (
            <Suspense fallback={<div className="field min-h-[300px]" />}>
              <CodeEditor
                label={t('Mock server file')}
                language="yaml"
                isTall
                value={text}
                onChange={setText}
                onSubmit={() => save.start()}
              />
            </Suspense>
          )}
          {!isDirty && mock.problem && (
            <p className="m-0 text-bad">
              {mock.problem}. {t('The last version that was right is still in use.')}
            </p>
          )}
          <Problem text={load.error ?? save.error} />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!isDirty || save.busy} onClick={() => save.start()}>
              {t('Save')}
            </Button>
            <Button disabled={remove.busy} onClick={() => remove.start()}>
              {t('Delete')}
            </Button>
            <Link to="/docs/$page" params={{ page: 'mock-servers' }} className="ml-auto underline">
              {t('How to write it')}
            </Link>
          </div>
        </section>
      </main>
      <Trouble mock={mock} busy={control.busy} onBreak={(fault) => void control.start(fault)} />
    </div>
  );
}

function Rules({
  mock,
  busy,
  onFlip,
}: {
  mock: MockInfo;
  busy: boolean;
  onFlip: (rule: number, off: boolean) => void;
}) {
  const t = useText();
  const language = useSettings((settings) => settings.language);
  return (
    <ul aria-label={t('Rules')} className="m-0 flex list-none flex-col gap-2 p-0">
      {mock.rules.map((rule, index) => (
        <li
          key={index}
          className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line px-4 py-3 ${rule.isOff || mock.state === 'stopped' ? '' : 'bg-panel'}`}
        >
          <div className="min-w-0 flex-[1_1_200px]">
            <span className="text-sm text-mute">{rule.kind === 'every' ? t('Every') : t('When')}</span>
            <code className="block font-mono text-sm [overflow-wrap:anywhere]">
              {rule.when === 'connect' ? t('a client connects') : rule.when}
            </code>
          </div>
          <div className="min-w-0 flex-[2_1_280px]">
            <span className="text-sm text-mute">{rule.kind === 'every' ? t('Send') : t('Answer')}</span>
            <code className="block font-mono text-sm [overflow-wrap:anywhere]">{rule.answer}</code>
          </div>
          <span className="w-24 text-right text-sm text-mute tabular-nums">
            {t('Used: {n}', { n: formatNumber(rule.count, language) })}
          </span>
          <Button
            aria-pressed={!rule.isOff}
            aria-label={t('Rule {n}', { n: index + 1 })}
            disabled={busy}
            onClick={() => onFlip(index, !rule.isOff)}
          >
            {rule.isOff ? t('Off') : t('On')}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Trouble({
  mock,
  busy,
  onBreak,
}: {
  mock: MockInfo;
  busy: boolean;
  onBreak: (fault: MockFault) => void;
}) {
  const t = useText();
  const isSilent = mock.state === 'silent';
  const faults: [MockFault, string, string][] = [
    ['drop', t('Drop every client'), t('Without a goodbye, code 1006')],
    ['restart', t('Restart'), t('Closes with 1012, back in 5 s')],
    isSilent
      ? ['answer', t('Answer again'), t('It is quiet now')]
      : ['silent', t('Stop answering'), t('Stays open but goes silent')],
    ['broken', t('Send broken data'), t('Cut JSON, wrong types and nothing')],
    ['flood', t('Flood'), t('5,000 messages in one second')],
  ];
  return (
    <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-3.5 border-l border-line bg-panel p-6 max-lg:border-t max-lg:border-l-0 max-sm:p-4">
      <h2 className="m-0 text-base font-semibold">{t('Break it on purpose')}</h2>
      <ul className="m-0 list-none p-0">
        {faults.map(([fault, name, about]) => (
          <li key={fault} className="flex items-center gap-3 border-t border-line py-2.5">
            <span className="min-w-0 flex-1">
              <span className="font-medium">{name}</span>
              <span className="block text-sm text-mute">{about}</span>
            </span>
            <Button
              aria-label={name}
              disabled={busy || mock.state === 'stopped' || mock.state === 'restarting'}
              onClick={() => onBreak(fault)}
            >
              {t('Do it')}
            </Button>
          </li>
        ))}
      </ul>
      <h2 className="m-0 mt-2 text-base font-semibold">{t('What happened')}</h2>
      {mock.events.length === 0 ? (
        <p className="m-0 text-mute">{t('Nothing yet. Connect your app to its address.')}</p>
      ) : (
        <ol className="m-0 max-h-[420px] list-none overflow-y-auto p-0">
          {mock.events.map((event) => (
            <li key={`${event.at}/${event.kind}`} className="flex gap-3 border-t border-line py-2">
              <time className="shrink-0 font-mono text-sm text-mute">
                {new Date(event.at).toLocaleTimeString('en-GB')}
              </time>
              <Happened event={event} />
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

function Happened({ event: { kind, count = 0, text } }: { event: MockEvent }) {
  const t = useText();
  const language = useSettings((settings) => settings.language);
  const n = formatNumber(count, language);
  if (kind === 'unanswered') {
    return (
      <span className="min-w-0">
        {count > 1 ? t('No rule for this, {n} times:', { n }) : t('No rule for this:')}{' '}
        <code className="font-mono text-sm [overflow-wrap:anywhere]">{text}</code>
      </span>
    );
  }
  const names: Record<Exclude<MockEvent['kind'], 'unanswered'>, string> = {
    connected: t('A client came in. There are {n}.', { n }),
    left: t('A client left. There are {n}.', { n }),
    started: t('Server started'),
    stopped: t('Server stopped'),
    dropped: t('Clients dropped: {n}', { n }),
    restarting: t('Restarting, back in 5 s'),
    back: t('Back again'),
    silent: t('Went silent'),
    answering: t('Answering again'),
    broken: t('Broken messages sent: {n}', { n }),
    flood: t('Messages sent: {n}', { n }),
  };
  return <span className="min-w-0">{names[kind]}</span>;
}
