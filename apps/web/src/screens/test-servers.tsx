import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api, type TestServer } from '../lib/api.ts';
import { put } from '../lib/live.ts';
import { PROTOCOLS, shortAddress } from '../lib/protocols.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, CopyButton, Loading, Panel, Problem, useAction } from '../ui/controls.tsx';
import { ConnectTabs, page, pageTitle } from './connect-tabs.tsx';

type Rate = '1' | '10' | '1000';
type Fault = 'none' | 'drop' | 'slow' | 'bad';

export function TestServers() {
  const t = useText();
  const navigate = useNavigate();
  const [servers, setServers] = useState<TestServer[]>([]);
  const [chosen, setChosen] = useState('orders');
  const [rate, setRate] = useState<Rate>('1');
  const [fault, setFault] = useState<Fault>('none');
  const load = useAction(async (wait: boolean) => setServers(await api.testServers(wait)));
  useEffect(() => {
    void load.start(false);
  }, [load.start]);

  const server = servers.find((one) => one.id === chosen);
  const hasRate = server?.id !== 'echo' && server?.id !== 'billing';
  const hasFault = server?.id !== 'billing';
  const address = server
    ? withOptions(server.config.url, hasRate ? rate : '1', hasFault ? fault : 'none')
    : '';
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
        <Button className="self-start" onClick={() => load.start(false)}>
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
                  {!one.available && <span className="block text-mute">{t('Needs RabbitMQ')}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <Panel className="flex flex-[1_1_500px] flex-col gap-5">
            <div>
              <h2 className="m-0 text-lg font-semibold">{server.name}</h2>
              <p className="m-0 font-mono text-sm [overflow-wrap:anywhere] text-mute">
                {shortAddress(server.config.url)}
              </p>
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
                  <Choice
                    label={t('Problems to simulate')}
                    options={[
                      ['none', t('None')],
                      ['drop', t('Drop every 30 s')],
                      ['slow', t('Slow replies')],
                      ['bad', t('Broken data')],
                    ]}
                    value={fault}
                    onChange={setFault}
                  />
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
                  <CopyButton text={address} label={t('Copy the address for your app')} />
                </div>
                <Problem text={start.error} />
              </>
            ) : (
              <>
                <p className="m-0">
                  {t(
                    'This one needs RabbitMQ. It is optional, so it is not running yet. Start it with this command:',
                  )}
                </p>
                <div className="flex items-start gap-2">
                  <code className="field flex-1 [overflow-wrap:anywhere]">
                    docker compose --profile brokers up -d
                  </code>
                  <CopyButton text="docker compose --profile brokers up -d" />
                </div>
                <Button className="self-start" disabled={load.busy} onClick={() => load.start(true)}>
                  {load.busy ? t('Checking…') : t('Check again')}
                </Button>
              </>
            )}
          </Panel>
        </div>
      )}
    </main>
  );
}

function withOptions(address: string, rate: string, fault: string): string {
  const extra = [rate !== '1' && `rate=${rate}`, fault !== 'none' && `fault=${fault}`].filter(Boolean);
  return extra.length === 0 ? address : `${address}${address.includes('?') ? '&' : '?'}${extra.join('&')}`;
}
