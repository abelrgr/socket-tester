import type { ConnectionSnapshot, Outgoing } from '@socket-tester/schema';
import { lazy, Suspense, useEffect, useState } from 'react';
import { api, type TestServer } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { loadPart } from '../lib/load-part.ts';
import { nameOf, shortAddress } from '../lib/protocols.ts';
import { change as changeSettings, useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, Field, Modal, Problem, useAction } from '../ui/controls.tsx';
import { EMPTY, fromMessage, toMessage, useDraft } from './draft.ts';

const CodeEditor = lazy(() => loadPart(() => import('../ui/code-editor.tsx')));

let testServers: Promise<TestServer[]> | null = null;

export function Composer({ connection }: { connection: ConnectionSnapshot }) {
  const { id, config, state } = connection;
  const { protocol } = config;
  const t = useText();
  const draft = useDraft((drafts) => drafts.drafts[id]) ?? EMPTY;
  const update = useDraft((drafts) => drafts.change);
  const set = (part: Partial<typeof draft>) => update(id, part);
  const [naming, setNaming] = useState<Outgoing | null>(null);
  const saved = useSavedMessages(connection);
  const send = useAction(async (message: Outgoing) => api.send(id, message));
  const [problem, setProblem] = useState<string | null>(null);

  if (protocol === 'sse') {
    return (
      <p className="m-0 shrink-0 border-t border-line bg-panel px-4 py-3 text-mute">
        {t('SSE only receives. There is nothing to send.')}
      </p>
    );
  }

  const read = (): Outgoing | null => {
    try {
      const message = toMessage(protocol, draft);
      setProblem(null);
      return message;
    } catch (error) {
      setProblem((error as Error).message);
      return null;
    }
  };
  const submit = () => {
    const message = read();
    if (message) void send.start(message);
  };
  const hasName = protocol === 'socketio' || protocol === 'mqtt' || protocol === 'amqp';
  const nameLabel = { socketio: t('Event'), mqtt: t('Topic'), amqp: t('Routing key') }[protocol as 'mqtt'];
  const isOpen = state === 'open';

  return (
    <form
      id="composer"
      aria-label={t('Send a message')}
      className="flex shrink-0 flex-col gap-2.5 border-t border-line bg-panel px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {saved.length > 0 && <span className="text-sm text-mute">{t('Saved messages')}</span>}
        {saved.map((one) => (
          <Button key={one.name} className="text-sm" onClick={() => update(id, fromMessage(one.message))}>
            {one.name}
          </Button>
        ))}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {protocol !== 'socketio' && (
            <Choice
              label={t('Format')}
              hideLabel
              options={[
                ['text', t('Text')],
                ['binary', t('Bytes')],
              ]}
              value={draft.kind}
              onChange={(kind) => set({ kind })}
            />
          )}
          <Button onClick={() => setNaming(read())}>{t('Save message')}</Button>
        </span>
      </div>
      {hasName && (
        <div className="flex flex-wrap items-center gap-2">
          {protocol === 'amqp' && (
            <input
              aria-label={t('Exchange')}
              placeholder={t('Exchange, or empty for a queue')}
              className="field flex-[1_1_180px]"
              value={draft.exchange}
              onChange={(event) => set({ exchange: event.target.value })}
            />
          )}
          <input
            aria-label={nameLabel}
            placeholder={nameLabel}
            className="field flex-[2_1_220px]"
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
          />
          {protocol === 'mqtt' && (
            <>
              <Choice
                label={t('Quality of service')}
                hideLabel
                options={[
                  ['0', 'QoS 0'],
                  ['1', 'QoS 1'],
                  ['2', 'QoS 2'],
                ]}
                value={String(draft.qos) as '0' | '1' | '2'}
                onChange={(qos) => set({ qos: Number(qos) as 0 | 1 | 2 })}
              />
              <Check label={t('Keep as retained')} on={draft.retain} onChange={(retain) => set({ retain })} />
            </>
          )}
          {protocol === 'socketio' && (
            <Check label={t('Ask for an acknowledgement')} on={draft.ack} onChange={(ack) => set({ ack })} />
          )}
        </div>
      )}
      <div className="flex items-stretch gap-2.5">
        <Suspense fallback={<div className="field min-h-[80px] flex-1" />}>
          <CodeEditor
            label={t('Message')}
            hint={hintFor(protocol, draft.kind)}
            value={draft.data}
            language={draft.kind === 'text' ? 'json' : 'text'}
            onChange={(data) => set({ data })}
            onSubmit={() => isOpen && submit()}
          />
        </Suspense>
        <Button type="submit" look="primary" disabled={!isOpen || send.busy} title="Ctrl Enter">
          {t('Send')}
        </Button>
      </div>
      <Problem text={problem ?? send.error} />
      {naming && <SaveMessage connection={connection} message={naming} onClose={() => setNaming(null)} />}
    </form>
  );
}

function hintFor(protocol: ConnectionSnapshot['config']['protocol'], kind: 'text' | 'binary'): string {
  if (kind === 'binary') return '01 ff a0';
  if (protocol === 'socketio') return '{"room":"support"}';
  return protocol === 'mqtt' ? 'on' : '{"type":"ping"}';
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input
        type="checkbox"
        className="accent-received-fill"
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** Messages of the saved connection this session came from, or the examples of a test server. */
function useSavedMessages({ id, config }: ConnectionSnapshot) {
  const origin = useSettings((state) => state.origins[id]);
  const saved = useLive((state) => state.workspace?.saved.find((one) => one.id === origin));
  const [examples, setExamples] = useState<Outgoing[]>([]);
  const isTest =
    !saved && (config.url.includes('/test/') || config.protocol === 'socketio' || config.protocol === 'amqp');
  useEffect(() => {
    if (!isTest) return setExamples([]);
    testServers ??= api.testServers();
    testServers.then(
      (servers) => {
        const same = servers.find(
          (one) =>
            one.protocol === config.protocol && shortAddress(one.config.url) === shortAddress(config.url),
        );
        setExamples(same?.examples ?? []);
      },
      () => {
        testServers = null;
      },
    );
  }, [isTest, config.protocol, config.url]);
  return saved?.messages.length
    ? saved.messages
    : examples.map((message) => ({ name: nameOfExample(message), message }));
}

function nameOfExample(message: Outgoing): string {
  if (message.kind === 'event') return message.event;
  if (message.kind === 'publish') return message.topic;
  if (message.kind === 'binary') return 'Bytes';
  if (message.kind !== 'text') return message.topic;
  try {
    return String(JSON.parse(message.data).type);
  } catch {
    return message.data.slice(0, 20);
  }
}

function SaveMessage({
  connection: { id, config },
  message,
  onClose,
}: {
  connection: ConnectionSnapshot;
  message: Outgoing;
  onClose: () => void;
}) {
  const t = useText();
  const [name, setName] = useState(() => nameOfExample(message));
  const save = useAction(async () => {
    const { origins } = useSettings.getState();
    const origin = useLive.getState().workspace?.saved.find((one) => one.id === origins[id]);
    const title = nameOf(config);
    const base = origin ?? { name: title, config: { ...config, name: title }, messages: [] };
    const messages = [
      ...base.messages.filter((one) => one.name !== name.trim()),
      { name: name.trim(), message },
    ];
    const { id: file } = await api.save({ ...base, messages });
    changeSettings({ origins: { ...origins, [id]: file } });
    onClose();
  });
  return (
    <Modal title={t('Save message')} open onClose={onClose}>
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void save.start();
        }}
      >
        <Field
          label={t('Name')}
          help={t('It is kept with the connection, so you find it here next time.')}
          value={name}
          required
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
        />
        <Problem text={save.error} />
        <Button
          type="submit"
          look="primary"
          disabled={save.busy || name.trim() === ''}
          className="self-start"
        >
          {t('Save')}
        </Button>
      </form>
    </Modal>
  );
}
