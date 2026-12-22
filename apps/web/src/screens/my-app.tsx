import type { AppProxy, ConnectionSnapshot } from '@socket-tester/schema';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { complete, nameOf } from '../lib/protocols.ts';
import { useText } from '../lib/text.ts';
import { Button, buttonClass } from '../ui/button.tsx';
import { CopyButton, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { ConnectTabs, page, pageTitle } from './connect-tabs.tsx';

export const addressOf = ({ key }: Pick<AppProxy, 'key'>) =>
  `${location.origin.replace(/^http/, 'ws')}/via/${key}`;

export function MyApp() {
  const t = useText();
  const proxies = useLive((state) => state.workspace?.proxies) ?? [];
  const connections = useLive((state) => state.connections);
  return (
    <main className={page}>
      <div className="flex flex-col gap-3.5">
        <ConnectTabs />
        <h1 className={pageTitle}>{t('See what your own app sends')}</h1>
        <p className="m-0 max-w-[72ch] text-mute">
          {t(
            'Your app connects to an address of Socket Tester, and every message goes on to the real server. You can stop it, change it or drop it.',
          )}
        </p>
      </div>
      {proxies.map((proxy) => (
        <ProxyCard
          key={proxy.key}
          proxy={proxy}
          sessions={[...connections.values()].filter((one) => one.proxy?.key === proxy.key)}
        />
      ))}
      <NewAddress isFirst={proxies.length === 0} />
    </main>
  );
}

function ProxyCard({ proxy, sessions }: { proxy: AppProxy; sessions: ConnectionSnapshot[] }) {
  const t = useText();
  const open = sessions.filter((one) => one.state === 'open').length;
  const remove = useAction(async () => {
    if (confirm(t('Delete {name}? This cannot be undone.', { name: proxy.name })))
      await api.removeProxy(proxy.key);
  });
  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 min-w-0 flex-1 truncate text-lg font-semibold">{proxy.name}</h2>
        <span className={open > 0 ? 'font-semibold text-received' : 'text-mute'} role="status">
          {open === 0
            ? t('Waiting for your app')
            : open === 1
              ? t('1 app connected')
              : t('{n} apps connected', { n: open })}
        </span>
        <Button disabled={remove.busy} onClick={() => remove.start()}>
          {t('Delete')}
        </Button>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-1.5">
          <span className="font-medium">{t('Address for your app')}</span>
          <div className="flex gap-2">
            <code className="field flex-1 truncate">{addressOf(proxy)}</code>
            <CopyButton text={addressOf(proxy)} />
          </div>
        </div>
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-1.5">
          <span className="font-medium">{t('Real server')}</span>
          <code className="field truncate">{proxy.target}</code>
        </div>
      </div>
      {sessions.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {sessions.slice(-6).map((one, index) => (
            <li key={one.id}>
              <Link
                to="/sessions/$id"
                params={{ id: one.id }}
                className={buttonClass(one.state === 'open' ? 'primary' : 'plain')}
              >
                {one.state === 'open'
                  ? t('See its messages')
                  : t('{name}, before', { name: `${nameOf(one.config)} ${index + 1}` })}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Problem text={remove.error} />
    </Panel>
  );
}

function NewAddress({ isFirst }: { isFirst: boolean }) {
  const t = useText();
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const create = useAction(async () => {
    const url = complete('websocket', target);
    await api.saveProxy({
      name: name.trim() || nameOf({ url }),
      target: url,
      verifyTls: true,
      hold: 'nothing',
      holdText: '',
      delayMs: 0,
    });
    setTarget('');
    setName('');
  });
  return (
    <Panel>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void create.start();
        }}
      >
        <h2 className="m-0 text-lg font-semibold">
          {isFirst ? t('Make an address for your app') : t('Another address')}
        </h2>
        <Field
          label={t('Real server')}
          help={t('The address your app uses now. Only WebSocket.')}
          placeholder="wss://example.com/socket"
          required
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />
        <Field
          label={t('Name')}
          help={t('Optional.')}
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" look="primary" className="self-start" disabled={create.busy}>
          {t('Make the address')}
        </Button>
        <Problem text={create.error} />
      </form>
    </Panel>
  );
}
