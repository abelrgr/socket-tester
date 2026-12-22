import type { ConnectionConfig, ConnectionSnapshot, SavedConnection } from '@socket-tester/schema';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { put, useLive } from '../lib/live.ts';
import { detect, fits, nameOf, PROTOCOLS } from '../lib/protocols.ts';
import { change, useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { StepList } from '../session/step-list.tsx';
import { useEnvironment } from '../shell.tsx';
import { Button, buttonClass } from '../ui/button.tsx';
import { Choice, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { ConnectTabs, page, pageTitle } from './connect-tabs.tsx';
import { emptyForm, type Form, toConfig, toForm } from './connection-form.ts';

const route = getRouteApi('/new');

export function NewConnection() {
  const { saved: file, url } = route.useSearch();
  const workspace = useLive((state) => state.workspace);
  const saved = workspace?.saved.find((one) => one.id === file);
  // The saved connection arrives with the workspace, a moment after the page.
  if (file && !workspace) return null;
  return <Editor key={file ?? url ?? ''} saved={saved} url={url} />;
}

function Editor({ saved, url }: { saved: SavedConnection | undefined; url: string | undefined }) {
  const t = useText();
  const settings = useSettings();
  const environment = useEnvironment();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>(() => {
    if (saved) return toForm(saved.config, settings);
    return url ? { ...emptyForm(settings), url, protocol: detect(url) } : emptyForm(settings);
  });
  const set = (part: Partial<Form>) => setForm((before) => ({ ...before, ...part }));
  const [attempt, setAttempt] = useState<string | null>(null);
  const connection = useLive((state) => (attempt ? state.connections.get(attempt) : undefined));

  // A try that failed is of no use once the person leaves this page.
  useEffect(
    () => () => {
      if (attempt && useLive.getState().connections.get(attempt)?.state === 'failed') {
        api.remove(attempt).catch(() => {});
      }
    },
    [attempt],
  );

  const connect = useAction(async (next: Form) => {
    const config = toConfig(next, settings, saved?.config);
    if (connection && (connection.state === 'connecting' || connection.state === 'reconnecting')) {
      await api.remove(connection.id).catch(() => {});
    }
    const snapshot = await api.open(config, environment?.id ?? null);
    put(snapshot);
    if (saved) change({ origins: { ...useSettings.getState().origins, [snapshot.id]: saved.id } });
    setAttempt(snapshot.id);
  });
  const save = useAction(async () => {
    const config = toConfig(form, settings, saved?.config);
    const name = saved?.name ?? nameOf(config);
    const { id } = await api.save({ messages: [], ...saved, name, config: { ...config, name } });
    if (connection) change({ origins: { ...useSettings.getState().origins, [connection.id]: id } });
    if (!saved) await navigate({ to: '/new', search: { saved: id } });
  });
  const remove = useAction(async () => {
    if (!saved || !confirm(t('Delete {name}? This cannot be undone.', { name: saved.name }))) return;
    await api.removeSaved(saved.id);
    await navigate({ to: '/new' });
  });
  const retry = (part: Partial<Form>) => {
    const next = { ...form, ...part };
    setForm(next);
    void connect.start(next);
  };

  return (
    <main className={page}>
      <div className="flex flex-col gap-3.5">
        <ConnectTabs />
        <h1 className={pageTitle}>{saved ? saved.name : t('Paste an address to connect')}</h1>
        <form
          className="flex flex-wrap gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void connect.start(form);
          }}
        >
          <input
            aria-label={t('Server address')}
            // biome-ignore lint/a11y/noAutofocus: writing the address is the only reason to be here
            autoFocus
            className="field flex-[1_1_320px] bg-panel px-4 py-3 text-base"
            placeholder={PROTOCOLS[form.protocol].example}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={form.url}
            onChange={({ target }) =>
              set({
                url: target.value,
                ...((!fits(form.protocol, target.value) || form.url === '') && {
                  protocol: detect(target.value),
                }),
              })
            }
          />
          <Button type="submit" look="primary" className="min-h-[50px] px-7" disabled={connect.busy}>
            {t('Connect')}
          </Button>
        </form>
        <Choice
          label={t('Protocol')}
          hideLabel
          options={Object.entries(PROTOCOLS).map(
            ([key, { name }]) => [key as Form['protocol'], name] as const,
          )}
          value={form.protocol}
          onChange={(protocol) => set({ protocol })}
        />
        <Problem text={connect.error} />
      </div>
      <div className="flex flex-wrap items-start gap-6">
        <Panel className="flex flex-[1_1_440px] flex-col gap-4.5">
          <h2 className="m-0 text-lg font-semibold">
            {t('{protocol} settings', { protocol: PROTOCOLS[form.protocol].name })}
          </h2>
          <Options form={form} set={set} />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={save.busy} onClick={() => save.start()}>
              {saved ? t('Save changes') : t('Save connection')}
            </Button>
            {saved && (
              <Button disabled={remove.busy} onClick={() => remove.start()}>
                {t('Delete')}
              </Button>
            )}
          </div>
          <Problem text={save.error ?? remove.error} />
        </Panel>
        <Panel className="flex flex-[1_1_440px] flex-col gap-3">
          {connection ? <Result connection={connection} form={form} retry={retry} /> : <Introduction />}
        </Panel>
      </div>
    </main>
  );
}

function Introduction() {
  const t = useText();
  return (
    <>
      <h2 className="m-0 text-lg font-semibold">{t('What happens when you connect')}</h2>
      <p className="m-0 max-w-[60ch] text-mute">
        {t('You see each step as it happens. If one fails, you see which one, why and how to fix it.')}
      </p>
      <p className="m-0 max-w-[60ch] text-mute">
        {t('No server at hand?')}{' '}
        <Link to="/test-servers" className="text-received underline">
          {t('Start one with test data')}
        </Link>
      </p>
    </>
  );
}

function Result({
  connection,
  form,
  retry,
}: {
  connection: ConnectionSnapshot;
  form: Form;
  retry: (part: Partial<Form>) => void;
}) {
  const t = useText();
  const { state, failure, steps, id } = connection;
  const total = steps.reduce((sum, step) => sum + (step.name === 'firstMessage' ? 0 : (step.ms ?? 0)), 0);
  const failedAt = steps.findIndex((step) => step.status === 'failed') + 1;
  const title = {
    connecting: t('Connecting…'),
    reconnecting: t('Reconnecting…'),
    open: t('Connected in {n} ms', { n: Math.round(total) }),
    closed: t('Disconnected.'),
    failed:
      failedAt > 0
        ? t('Stopped at step {n} of {total}', { n: failedAt, total: steps.length })
        : t('Not connected.'),
  }[state];
  return (
    <>
      <h2 className="m-0 text-lg font-semibold" aria-live="polite">
        {title}
      </h2>
      <StepList connection={connection} />
      {state === 'open' && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-received p-3.5">
          <span className="flex-[1_1_200px]">{t('Connected. The messages are waiting for you.')}</span>
          <Link to="/sessions/$id" params={{ id }} className={buttonClass('primary')}>
            {t('Open session')}
          </Link>
        </div>
      )}
      {state === 'failed' && failure && (
        <div className="flex flex-col items-start gap-2.5 rounded-md border border-bad p-3.5">
          <strong className="font-semibold text-bad">{t(failure.message)}</strong>
          <Fixes
            code={failure.code}
            status={failure.httpStatus}
            config={connection.config}
            form={form}
            retry={retry}
          />
          <Link to="/docs/$page" params={{ page: 'does-not-connect' }} className="underline">
            {t('Why this happens')}
          </Link>
        </div>
      )}
    </>
  );
}

const CERTIFICATE =
  /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID)/;

/** What the person can do next, with a button when we can do it for them. */
function Fixes({
  code,
  status,
  config,
  form,
  retry,
}: {
  code: string;
  status: number | undefined;
  config: ConnectionConfig;
  form: Form;
  retry: (part: Partial<Form>) => void;
}) {
  const t = useText();
  const environment = useEnvironment();
  const isRefused = status === 401 || status === 403 || /^(MQTT_(4|5|134|135)|AMQP_403)$/.test(code);
  if (CERTIFICATE.test(code)) {
    return (
      <>
        <span>{t('If you trust this server, for example your own, you can connect anyway.')}</span>
        <Button look="primary" onClick={() => retry({ verifyTls: false })}>
          {t('Connect without checking the certificate')}
        </Button>
      </>
    );
  }
  if (!isRefused) return null;
  const usesHeaders = config.protocol !== 'mqtt' && config.protocol !== 'amqp';
  const secrets = usesHeaders ? (environment?.variables.filter((one) => one.secret) ?? []) : [];
  const hasAuthorization = /^authorization:/im.test(form.headers);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
      {!hasAuthorization &&
        secrets.slice(0, 3).map(({ name }) => (
          <Button
            key={name}
            look="primary"
            onClick={() => retry({ headers: `${form.headers}\nAuthorization: Bearer $${name}`.trim() })}
          >
            {t('Use {name}', { name })}
          </Button>
        ))}
      {usesHeaders ? (
        <Link to="/token" className="underline">
          {t('Sign in to get a new one')}
        </Link>
      ) : (
        <span>{t('Write the user and the password on the left and connect again.')}</span>
      )}
    </div>
  );
}

function Options({ form, set }: { form: Form; set: (part: Partial<Form>) => void }) {
  const t = useText();
  const input = (name: keyof Form, label: string, help?: string, more = {}) => (
    <Field
      label={label}
      help={help}
      value={form[name] as string}
      onChange={(event) => set({ [name]: event.target.value })}
      {...more}
    />
  );
  const check = (name: keyof Form, label: string, help: string) => (
    <label className="flex items-start gap-2.5">
      <input
        type="checkbox"
        className="mt-1 accent-received-fill"
        checked={form[name] as boolean}
        onChange={(event) => set({ [name]: event.target.checked })}
      />
      <span>
        {label}
        <span className="block text-sm text-mute">{help}</span>
      </span>
    </label>
  );
  const credentials = (
    <>
      {input('username', t('User'))}
      {input(
        'password',
        t('Password'),
        t('Use a secret variable, such as $PASSWORD, to keep it out of saved files.'),
        {
          type: form.password.startsWith('$') ? 'text' : 'password',
          autoComplete: 'new-password',
        },
      )}
    </>
  );
  const byProtocol: Record<Form['protocol'], ReactNode> = {
    websocket: input(
      'subprotocols',
      t('Subprotocols'),
      t('Separated by commas. Most servers do not need any.'),
    ),
    socketio: (
      <>
        {input('namespace', t('Namespace'))}
        {input('path', t('Path'), t('Where Socket.IO listens. Almost always /socket.io/'))}
        {input('auth', t('Credentials'), t('A JSON object, sent when connecting.'), {
          placeholder: '{"token":"$TOKEN"}',
        })}
        {check('onlyWebSocket', t('Only WebSocket'), t('Skips the HTTP polling that Socket.IO starts with.'))}
      </>
    ),
    sse: (
      <>
        {input('events', t('Event names'), t('Separated by commas. Empty shows all of them.'))}
        {input('lastEventId', t('Continue after'), t('The id of the last event you saw.'))}
      </>
    ),
    mqtt: (
      <>
        <Lines
          label={t('Subscribe to')}
          help={t('One topic per line. + is one level and # is everything below.')}
          value={form.topics}
          onChange={(topics) => set({ topics })}
        />
        {credentials}
        {input('clientId', t('Client id'), t('Empty makes a new one each time.'))}
        <Choice
          label={t('Version')}
          options={[
            ['auto', t('Automatic')],
            ['5', '5'],
            ['3.1.1', '3.1.1'],
          ]}
          value={form.version}
          onChange={(version) => set({ version })}
        />
        {check(
          'cleanStart',
          t('Start clean'),
          t('Turn it off so the broker keeps messages while you are away.'),
        )}
      </>
    ),
    amqp: (
      <>
        {credentials}
        <Choice
          label={t('Listen to')}
          options={[
            ['nothing', t('Nothing')],
            ['exchange', t('An exchange')],
            ['queue', t('A queue')],
          ]}
          value={form.consume}
          onChange={(consume) => set({ consume })}
        />
        {form.consume === 'exchange' && (
          <>
            {input('exchange', t('Exchange'), t('You get a copy. Nobody else loses a message.'))}
            {input('routingKey', t('Routing key'), t('# is everything.'))}
          </>
        )}
        {form.consume === 'queue' &&
          input(
            'queue',
            t('Queue'),
            t('Careful: messages you read here leave the queue, and your app will not get them.'),
          )}
      </>
    ),
  };
  return (
    <>
      {byProtocol[form.protocol]}
      {form.protocol !== 'amqp' && !/^mqtts?:/.test(form.url) && (
        <Lines
          label={t('Headers')}
          help={t('One per line. $NAME takes the value of a variable.')}
          placeholder="Authorization: Bearer $TOKEN"
          value={form.headers}
          onChange={(headers) => set({ headers })}
        />
      )}
      {check('reconnect', t('Reconnect automatically'), t('Waits longer after each failed try, up to 30 s.'))}
      {/^(wss|https|mqtts|amqps):|^(?!\w+:)/.test(form.url) &&
        check('verifyTls', t('Check the certificate'), t('Turn it off only for a server you trust.'))}
    </>
  );
}

function Lines({
  label,
  help,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  help: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <textarea
        className="field resize-y"
        rows={Math.min(8, Math.max(2, value.split('\n').length))}
        spellCheck={false}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="text-sm text-mute">{help}</span>
    </label>
  );
}
