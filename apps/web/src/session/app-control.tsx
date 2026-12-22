import type { AppProxy, ConnectionSnapshot, HeldMessage } from '@socket-tester/schema';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { put, useLive } from '../lib/live.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, Problem, useAction } from '../ui/controls.tsx';

/** In place of the message box: what to do with what your app and its server say. */
export function AppControl({ connection }: { connection: ConnectionSnapshot }) {
  const t = useText();
  const key = connection.proxy?.key;
  const proxy = useLive((state) => state.workspace?.proxies.find((one) => one.key === key));
  const held = connection.proxy?.held ?? [];
  return (
    <section
      aria-label={t('Control')}
      className="flex max-h-[50vh] shrink-0 flex-col gap-4 overflow-y-auto border-t border-line bg-panel px-4 py-3"
    >
      {held.length > 0 && (
        <div aria-live="polite" className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-semibold">
            {held.length === 1
              ? t('A message is waiting for you')
              : t('{n} messages are waiting for you', { n: held.length })}
          </h2>
          {held.slice(0, 5).map((message) => (
            <Held key={message.id} connection={connection.id} message={message} />
          ))}
        </div>
      )}
      {proxy && <Rules proxy={proxy} />}
    </section>
  );
}

function Held({ connection, message }: { connection: string; message: HeldMessage }) {
  const t = useText();
  const [text, setText] = useState(() => pretty(message));
  const [first] = useState(text);
  const isEdited = text !== first;
  const decide = useAction(async (action: 'send' | 'drop') => {
    // Without changes it goes exactly as it was, spaces included.
    put(await api.decide(connection, message.id, action, isEdited ? text : undefined));
  });
  const isBinary = message.kind === 'binary';
  return (
    <div className="flex flex-col gap-2 rounded-md border border-sent p-3">
      <span className="text-sm text-mute">
        {message.direction === 'out' ? t('From your app to the server') : t('From the server to your app')}
      </span>
      <textarea
        aria-label={t('Message that is waiting')}
        className="field resize-y"
        rows={Math.min(10, text.split('\n').length + 1)}
        spellCheck={false}
        readOnly={isBinary}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button look="primary" disabled={decide.busy} onClick={() => decide.start('send')}>
          {isEdited ? t('Send edited') : t('Send')}
        </Button>
        <Button disabled={decide.busy} onClick={() => decide.start('drop')}>
          {t('Drop it')}
        </Button>
        {!isBinary && isEdited && !isJson(text) && isJson(first) && (
          <span className="text-sm text-bad">
            {t('This is not valid JSON. You can still send it to see how the other side reacts.')}
          </span>
        )}
      </div>
      <Problem text={decide.error} />
    </div>
  );
}

function Rules({ proxy }: { proxy: AppProxy }) {
  const t = useText();
  const [text, setText] = useState(proxy.holdText);
  const save = useAction(async (part: Partial<AppProxy>) => {
    const { key, ...input } = { ...proxy, holdText: text, ...part };
    await api.saveProxy(input, key);
  });
  return (
    <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
      <Choice
        label={t('Stop and wait for me')}
        options={[
          ['nothing', t('Nothing')],
          ['text', t('What my app sends with this text')],
          ['everything', t('Everything')],
        ]}
        value={proxy.hold}
        onChange={(hold) => save.start({ hold })}
      />
      {proxy.hold === 'text' && (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save.start({});
          }}
        >
          <input
            aria-label={t('Text to look for')}
            placeholder="order.cancel"
            className="field w-[180px]"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" disabled={save.busy || text === proxy.holdText}>
            {t('Apply')}
          </Button>
        </form>
      )}
      <Choice
        label={t('Delay the server by')}
        options={[
          ['0', t('No delay')],
          ['500', '0.5 s'],
          ['2000', '2 s'],
          ['10000', '10 s'],
        ]}
        value={String(proxy.delayMs) as '0'}
        onChange={(ms) => save.start({ delayMs: Number(ms) })}
      />
      <Problem text={save.error} />
    </div>
  );
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const pretty = ({ kind, data }: HeldMessage) =>
  kind === 'text' && /^\s*[{[]/.test(data) && isJson(data) ? JSON.stringify(JSON.parse(data), null, 2) : data;
