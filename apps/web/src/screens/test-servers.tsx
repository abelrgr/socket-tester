import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { api, type TestServer } from '../lib/api.ts';
import { put, useLive } from '../lib/live.ts';
import { fromOutside, PROTOCOLS, shortAddress } from '../lib/protocols.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, Choices, CopyButton, Field, Loading, Panel, Problem, useAction } from '../ui/controls.tsx';
import { ConnectTabs, page, pageTitle } from './connect-tabs.tsx';

type Rate = '1' | '10' | '1000';
type Fault = 'drop' | 'slow' | 'bad' | 'silent' | 'repeat';

export function TestServers() {
  const t = useText();
  const navigate = useNavigate();
  const [servers, setServers] = useState<TestServer[]>([]);
  const [chosen, setChosen] = useState('orders');
  const [rate, setRate] = useState<Rate>('1');
  const [faults, setFaults] = useState<Fault[]>([]);
  const load = useAction(async () => setServers(await api.testServers()));
  useEffect(() => {
    void load.start();
  }, [load.start]);

  const server = servers.find((one) => one.id === chosen);
  const hasRate = server?.id !== 'echo' && server?.id !== 'billing';
  const hasFault = server?.id !== 'billing';
  const address = server ? withOptions(server.config.url, hasRate ? rate : '1', hasFault ? faults : []) : '';
  const start = useAction(async () => {
    if (!server) return;
    // The first example wakes up the servers that wait for a message.
    const [first] = server.examples;
    const wakes = server.id === 'orders' || server.id === 'chat';
    const config = {
      ...server.config,
      name: server.name,
      url: address,
      onOpen: wakes && first ? [first] : [],
    };
    const connection = await api.open(config, null);
    put(connection);
    await navigate({ to: '/sessions/$id', params: { id: connection.id } });
  });

  const problems: [Fault, string, string][] = [
    ['drop', t('Drop every 30 s'), t('the connection is cut without a goodbye.')],
    ['slow', t('Slow replies'), t('each reply takes 2 s more.')],
    ['bad', t('Broken data'), t('one of every 20 messages comes cut in half or with a wrong value.')],
    ['silent', t('Silences of 10 s'), t('every 20 s it stays connected, but nothing arrives.')],
    ['repeat', t('Repeated messages'), t('one of every 10 messages arrives twice.')],
  ];

  return (
    <main className={page}>
      <div className="flex flex-col gap-3.5">
        <ConnectTabs />
        <h1 className={pageTitle}>{t('Start a server with test data')}</h1>
        <p className="m-0 max-w-[70ch] text-mute">
          {t('They run inside Socket Tester, so they work offline and never touch a real system.')}
        </p>
      </div>
      <Problem text={load.error} />
      {load.error && !server && (
        <Button className="self-start" onClick={() => load.start()}>
          {t('Try again')}
        </Button>
      )}
      {!server && !load.error && <Loading text={t('Loading the test servers…')} />}
      {server && (
        <div className="flex flex-wrap items-start gap-6">
          <fieldset className="m-0 flex min-w-0 flex-[1_1_380px] flex-col gap-2 border-0 p-0">
            <legend className="sr-only">{t('Test server')}</legend>
            {servers.map((one) => (
              <label
                key={one.id}
                className="flex cursor-pointer flex-wrap gap-x-3 gap-y-1 rounded-lg border border-line bg-panel px-4 py-3 hover:bg-raised has-checked:border-received has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-received"
              >
                <input
                  type="radio"
                  name="test-server"
                  className="sr-only"
                  checked={one.id === chosen}
                  onChange={() => setChosen(one.id)}
                />
                <span className="flex-[1_1_200px]">
                  <span className="block font-semibold">{one.name}</span>
                  <span className="block text-sm text-mute">{t(one.about)}</span>
                </span>
                <span className="text-sm">
                  {PROTOCOLS[one.protocol].name}
                  {!one.available && <span className="block text-mute">{t('With your own server')}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <Panel className="flex flex-[1_1_500px] flex-col gap-5">
            <div>
              <h2 className="m-0 text-lg font-semibold">{server.name}</h2>
              {server.available && (
                <p className="m-0 font-mono text-sm [overflow-wrap:anywhere] text-mute">
                  {shortAddress(fromOutside(server.config.url, location.origin))}
                </p>
              )}
            </div>
            {server.available ? (
              <>
                {hasRate && (
                  <Choice
                    label={t('Messages per second')}
                    options={[
                      ['1', '1'],
                      ['10', '10'],
                      ['1000', '1,000'],
                    ]}
                    value={rate}
                    onChange={setRate}
                  />
                )}
                {hasFault && (
                  <Choices<Fault>
                    label={t('Problems to simulate')}
                    options={problems.map(([fault, name]) => [fault, name])}
                    values={faults}
                    onChange={setFaults}
                  >
                    <p className="m-0 mt-2 text-sm text-mute">
                      {t('Choose none, one or several at the same time.')}
                    </p>
                    <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0 text-sm" aria-live="polite">
                      {problems
                        .filter(([fault]) => faults.includes(fault))
                        .map(([fault, name, about]) => (
                          <li key={fault}>
                            <span className="font-medium">{name}:</span> {about}
                          </li>
                        ))}
                    </ul>
                  </Choices>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    look="primary"
                    className="min-h-11 px-6"
                    disabled={start.busy}
                    onClick={() => start.start()}
                  >
                    {t('Start and connect')}
                  </Button>
                  <CopyButton
                    text={fromOutside(address, location.origin)}
                    label={t('Copy the address for your app')}
                  />
                </div>
                <Problem text={start.error} />
              </>
            ) : (
              <OwnBroker server={server} />
            )}
          </Panel>
        </div>
      )}
    </main>
  );
}

/** The tab remembers it, because it can have a password. Signing out forgets it. */
const useBroker = create<{ address: string }>()(
  persist(() => ({ address: '' }), {
    name: 'socket-tester-amqp',
    version: 1,
    storage: createJSONStorage(() => sessionStorage),
  }),
);
useLive.subscribe(({ session }) => {
  if (session?.signedIn === false) useBroker.setState({ address: '' });
});

const LOCAL_BROKER = 'amqp://localhost:5672';
const START_BROKER = 'docker run -d --name rabbitmq -p 5672:5672 rabbitmq:4-alpine';

/** There is no small AMQP server to put inside the app, so this test uses one of the person. */
function OwnBroker({ server }: { server: TestServer }) {
  const t = useText();
  const navigate = useNavigate();
  const { address } = useBroker();
  // A server open to everyone does not connect to private networks, so only one on the internet works there.
  const isPublic = useLive((state) => state.session?.mode === 'public');
  const start = useAction(async () => {
    const url = readBroker(address);
    if (!url) throw new Error('Write an address that starts with amqp:// or amqps://');
    await api.startBilling(url.href);
    // Apart from the address, so they are never on the screen.
    const [username, password] = [decodeURIComponent(url.username), decodeURIComponent(url.password)];
    url.username = '';
    url.password = '';
    const config = {
      ...server.config,
      protocol: 'amqp',
      name: server.name,
      url: url.href,
      username,
      password,
    };
    const connection = await api.open(config as typeof server.config, null);
    put(connection);
    await navigate({ to: '/sessions/$id', params: { id: connection.id } });
  });
  const link = 'text-received underline';
  return (
    <>
      <p className="m-0">
        {t(
          'This test sends invoices through an AMQP server of your own, such as RabbitMQ. If you do not have one, you can get it below.',
        )}
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void start.start();
        }}
      >
        <Field
          label={t('Address of your AMQP server')}
          help={t('It is kept only in this tab.')}
          placeholder="amqps://user:password@server/vhost"
          required
          value={address}
          onChange={(event) => useBroker.setState({ address: event.target.value })}
        />
        <Button type="submit" look="primary" className="min-h-11 self-start px-6" disabled={start.busy}>
          {start.busy ? t('Connecting…') : t('Start and connect')}
        </Button>
        <Problem text={start.error} />
      </form>
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 className="m-0 font-semibold">{t('Free on the internet, without installing anything')}</h3>
        <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            {t('Make an account at')}{' '}
            <a href="https://www.cloudamqp.com" target="_blank" rel="noreferrer" className={link}>
              CloudAMQP
            </a>
            . {t('It does not ask for a card.')}
          </li>
          <li>{t('Create an instance with the free plan, Little Lemur.')}</li>
          <li>{t('Open the instance, copy its AMQP URL and paste it above.')}</li>
        </ol>
      </div>
      {!isPublic && (
        <div className="flex flex-col gap-2 border-t border-line pt-4">
          <h3 className="m-0 font-semibold">{t('On your computer')}</h3>
          <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
            <li>
              {t('Install')}{' '}
              <a
                href="https://www.docker.com/products/docker-desktop/"
                target="_blank"
                rel="noreferrer"
                className={link}
              >
                Docker Desktop
              </a>{' '}
              {t('and open it.')}
            </li>
            <li>
              {t('Run this in a terminal, and wait half a minute:')}
              <div className="mt-1.5 flex items-start gap-2">
                <code className="field flex-1 [overflow-wrap:anywhere]">{START_BROKER}</code>
                <CopyButton text={START_BROKER} />
              </div>
            </li>
            <li>
              {t('Use this address:')} <code className="font-mono text-sm">{LOCAL_BROKER}</code>{' '}
              <button
                type="button"
                className={link}
                onClick={() => useBroker.setState({ address: LOCAL_BROKER })}
              >
                {t('Write it above')}
              </button>
            </li>
          </ol>
          <p className="m-0 text-sm text-mute">
            {t('It works when Socket Tester runs on that same computer.')}{' '}
            <Link to="/docs/$page" params={{ page: 'amqp-server' }} className="underline">
              {t('Other ways and problems')}
            </Link>
          </p>
        </div>
      )}
    </>
  );
}

function readBroker(address: string): URL | null {
  const url = URL.parse(address.trim());
  return url && /^amqps?:$/.test(url.protocol) && url.hostname !== '' ? url : null;
}

function withOptions(address: string, rate: string, faults: Fault[]): string {
  const extra = [rate !== '1' && `rate=${rate}`, faults.length > 0 && `fault=${faults.join(',')}`].filter(
    Boolean,
  );
  return extra.length === 0 ? address : `${address}${address.includes('?') ? '&' : '?'}${extra.join('&')}`;
}
