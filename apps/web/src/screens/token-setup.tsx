import type { SignInInput, SignInReply } from '@socket-tester/schema';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { useSettings } from '../lib/settings.ts';
import { formatAgo, formatMs, useText } from '../lib/text.ts';
import { useEnvironment } from '../shell.tsx';
import { Button } from '../ui/button.tsx';
import { Choice, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { page, pageTitle } from './connect-tabs.tsx';

type Renew = SignInInput['renew'];

export function TokenSetup() {
  const t = useText();
  const navigate = useNavigate();
  const environment = useEnvironment();
  const language = useSettings((state) => state.language);
  const signIns = useLive((state) => state.workspace?.signIns) ?? [];
  const [kind, setKind] = useState<'login' | 'oauth'>('login');
  const [url, setUrl] = useState('');
  const [body, setBody] = useState('{"user":"$USER","password":"$PASSWORD"}');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [scope, setScope] = useState('');
  const [variable, setVariable] = useState('TOKEN');
  const [renew, setRenew] = useState<Renew>('early');
  const [reply, setReply] = useState<SignInReply | null>(null);
  const [field, setField] = useState('');

  const input = (path: string): SignInInput => {
    if (!environment) throw new Error('There is no environment.');
    const common = {
      environment: environment.id,
      variable: variable.trim(),
      field: path,
      renew,
      url: url.trim(),
    };
    return kind === 'login'
      ? { ...common, kind, method: 'POST', headers: {}, body }
      : { ...common, kind, clientId, clientSecret, scope };
  };
  const attempt = useAction(async () => {
    const answer = await api.trySignIn(input('access_token'));
    setReply(answer);
    setField((answer.fields.find((one) => one.looksLikeToken) ?? answer.fields[0])?.path ?? '');
  });
  const save = useAction(async () => {
    await api.saveSignIn(input(field));
    await navigate({ to: '/new' });
  });
  const remove = useAction((id: string) => api.removeSignIn(id));
  const picked = reply?.fields.find((one) => one.path === field);
  const isGood = reply !== null && reply.status >= 200 && reply.status < 300;
  const mine = signIns.filter((one) => one.environment === environment?.id);

  return (
    <main className={page}>
      <div className="flex flex-col items-start gap-3">
        <Link to="/new" className="text-mute underline">
          {t('Back to New connection')}
        </Link>
        <h1 className={pageTitle}>{t('Get the token before connecting')}</h1>
        <p className="m-0 max-w-[72ch] text-mute">
          {t(
            'Socket Tester signs in, keeps the token in a variable and renews it for you. Every connection that uses the variable gets the new one.',
          )}
        </p>
      </div>
      {mine.length > 0 && (
        <Panel>
          <h2 className="m-0 mb-2 text-lg font-semibold">
            {t('Tokens in {name}', { name: environment?.name ?? '' })}
          </h2>
          <ul className="m-0 list-none p-0">
            {mine.map((one) => (
              <li
                key={one.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-2.5"
              >
                <span className="font-mono font-semibold">${one.variable}</span>
                <span
                  className={`min-w-0 flex-[1_1_200px] truncate text-sm ${one.error ? 'text-bad' : 'text-mute'}`}
                >
                  {one.error
                    ? t(one.error)
                    : one.expiresAt
                      ? t('Expires {when}', { when: formatAgo(one.expiresAt, Date.now(), language) })
                      : one.url}
                </span>
                <Button onClick={() => remove.start(one.id)}>{t('Remove')}</Button>
              </li>
            ))}
          </ul>
          <Problem text={remove.error} />
        </Panel>
      )}
      <div className="flex flex-wrap items-start gap-6">
        <Panel className="flex-[1_1_460px]">
          <form
            className="flex flex-col gap-4.5"
            onSubmit={(event) => {
              event.preventDefault();
              void attempt.start();
            }}
          >
            <Choice
              label={t('How to get it')}
              options={[
                ['login', t('Login request')],
                ['oauth', 'OAuth 2'],
              ]}
              value={kind}
              onChange={setKind}
            />
            <Field
              label={kind === 'login' ? t('Address to sign in') : t('Token address')}
              type="url"
              required
              placeholder="https://example.com/login"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            {kind === 'login' ? (
              <Field
                label={t('What to send')}
                help={
                  <>
                    {t('Keep the user and the password in secret variables.')}{' '}
                    <Link to="." search={{ settings: 'variables' }} className="text-received underline">
                      {t('Edit variables')}
                    </Link>
                  </>
                }
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            ) : (
              <>
                <Field
                  label={t('Client id')}
                  required
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                />
                <Field
                  label={t('Client secret')}
                  help={t('Better as a secret variable, such as $CLIENT_SECRET.')}
                  required
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                />
                <Field label={t('Scope')} value={scope} onChange={(event) => setScope(event.target.value)} />
              </>
            )}
            <Field
              label={t('Save the token as')}
              help={t('Use it anywhere as {name}.', { name: `$${variable || 'TOKEN'}` })}
              required
              pattern="[A-Z][A-Z0-9_]*"
              title={t('Use capital letters, numbers and _, like ORDERS_TOKEN')}
              value={variable}
              onChange={(event) => setVariable(event.target.value.toUpperCase())}
            />
            <Choice
              label={t('Renew it')}
              options={[
                ['early', t('Before it expires')],
                ['rejected', t('When rejected')],
                ['never', t('Never')],
              ]}
              value={renew}
              onChange={setRenew}
            />
            <Button type="submit" look="primary" className="self-start" disabled={attempt.busy}>
              {t('Try it now')}
            </Button>
            <Problem text={attempt.error} />
          </form>
        </Panel>
        <Panel className="flex flex-[1_1_460px] flex-col gap-4">
          {!reply ? (
            <p className="m-0 text-mute">
              {t('Try it, and the reply appears here so you can choose the token.')}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline gap-3">
                <h2
                  className={`m-0 flex-1 text-lg font-semibold ${isGood ? '' : 'text-bad'}`}
                  aria-live="polite"
                >
                  {isGood ? t('Signed in') : t('The server refused')}
                </h2>
                <span className="font-mono text-sm text-mute">
                  {reply.status}, {formatMs(reply.ms)}
                </span>
              </div>
              {reply.fields.length > 0 && (
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-2 p-0 font-medium">
                    {isGood ? t('Which value is the token?') : t('What it said')}
                  </legend>
                  <div className="max-h-[320px] overflow-auto rounded-md border border-line">
                    {reply.fields.map((one) => (
                      <label
                        key={one.path}
                        className="flex cursor-pointer items-center gap-3 bg-page px-3 py-2.5 font-mono text-sm hover:bg-raised has-checked:bg-raised"
                      >
                        <input
                          type="radio"
                          name="token-field"
                          className="accent-received-fill"
                          disabled={!isGood}
                          checked={one.path === field}
                          onChange={() => setField(one.path)}
                        />
                        <span className="min-w-0 flex-1 truncate">{one.path}</span>
                        <span className="min-w-0 truncate text-mute">{one.preview}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {isGood && picked && !picked.looksLikeToken && (
                <p className="m-0 rounded-md border border-bad p-3">
                  <strong className="block font-semibold text-bad">
                    {t('That does not look like a token')}
                  </strong>
                  {/refresh/i.test(picked.path)
                    ? t('This one only renews the token. Most servers refuse it on a connection.')
                    : t('Tokens are long and have no spaces.')}
                </p>
              )}
              {isGood && picked?.looksLikeToken && (
                <dl className="m-0">
                  {(
                    [
                      [t('User'), picked.user],
                      [t('Allowed to'), picked.scopes],
                      [t('Expires'), picked.expiresAt && formatAgo(picked.expiresAt, Date.now(), language)],
                      [t('Sent as'), `Authorization: Bearer $${variable}`],
                    ] as const
                  ).map(
                    ([name, value]) =>
                      value && (
                        <div key={name} className="flex flex-wrap gap-x-4 border-t border-line py-2.5">
                          <dt className="flex-[0_0_110px] text-mute">{name}</dt>
                          <dd className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere]">{value}</dd>
                        </div>
                      ),
                  )}
                </dl>
              )}
              {isGood && (
                <Button
                  look="primary"
                  className="self-start"
                  disabled={save.busy || !field}
                  onClick={() => save.start()}
                >
                  {t('Save and use it')}
                </Button>
              )}
              <Problem text={save.error} />
            </>
          )}
        </Panel>
      </div>
    </main>
  );
}
