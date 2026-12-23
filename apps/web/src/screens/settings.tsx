import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect, useState } from 'react';
import { api, type BrowserInfo, type KeyInfo } from '../lib/api.ts';
import { signedOut, useLive } from '../lib/live.ts';
import { change, type Language, type TimeStyle, useSettings } from '../lib/settings.ts';
import { formatAgo, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Choice, CopyButton, Field, Modal, Problem, Select, Toggle, useAction } from '../ui/controls.tsx';
import { Icon, type IconName, Logo } from '../ui/icon.tsx';
import { ModeChoice, ThemeCards } from '../ui/theme-picker.tsx';
import { AiSettings } from './settings-ai.tsx';
import { DataSettings } from './settings-data.tsx';
import { VariableSettings } from './settings-variables.tsx';

const SECTIONS = {
  general: 'General',
  connections: 'Connections',
  variables: 'Variables',
  data: 'Data',
  ai: 'AI',
  access: 'Access',
  shortcuts: 'Shortcuts',
  about: 'About',
} as const satisfies Partial<Record<IconName, string>>;
export type Section = keyof typeof SECTIONS;
export const isSection = (value: unknown): value is Section =>
  typeof value === 'string' && Object.hasOwn(SECTIONS, value);

export function SettingsDialog() {
  const t = useText();
  const { settings: section } = useSearch({ from: '__root__' });
  const navigate = useNavigate();
  const session = useLive((state) => state.session);
  const go = (next?: Section) => navigate({ to: '.', search: next ? { settings: next } : {}, replace: true });
  const content: Record<Exclude<Section, 'ai'>, () => ReactNode> = {
    general: () => <General />,
    connections: () => <Connections />,
    variables: () => <VariableSettings />,
    data: () => <DataSettings />,
    access: () => (session?.passwordRequired ? <Access /> : <NoPassword />),
    shortcuts: () => <Shortcuts />,
    about: () => <About />,
  };
  return (
    <Modal title={t('Settings')} open={section !== undefined} onClose={() => void go()} wide>
      {section && (
        <div className="flex min-h-0 flex-1 overflow-auto max-sm:flex-col">
          <nav
            aria-label={t('Settings sections')}
            className="flex shrink-0 basis-[200px] flex-col gap-0.5 bg-page p-3 max-sm:basis-auto max-sm:flex-row max-sm:overflow-x-auto"
          >
            {(Object.keys(SECTIONS) as Section[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-current={key === section ? 'page' : undefined}
                className="flex min-h-10 items-center gap-3 rounded-md px-3.5 text-left font-medium hover:bg-raised aria-[current=page]:bg-received-fill aria-[current=page]:text-on-received"
                onClick={() => void go(key)}
              >
                <Icon name={key} />
                {t(SECTIONS[key])}
              </button>
            ))}
          </nav>
          {section === 'ai' ? (
            // It has its own title, and a bar to save that stays in place.
            <div className="flex min-h-[540px] min-w-0 flex-1 flex-col">
              <AiSettings />
            </div>
          ) : (
            <div className="min-h-[540px] min-w-0 flex-1 overflow-y-auto px-7 py-6 max-sm:px-4">
              {section !== 'about' && (
                <h2 className="m-0 mb-3.5 text-xl font-semibold">{t(SECTIONS[section])}</h2>
              )}
              {content[section]()}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function Row({ label, help, children }: { label: string; help?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line py-3.5">
      <div className="min-w-0 flex-[1_1_260px]">
        <span className="font-medium">{label}</span>
        {help && <span className="block text-sm [overflow-wrap:anywhere] text-mute">{help}</span>}
      </div>
      {children}
    </div>
  );
}

function General() {
  const t = useText();
  const { language, compact, times } = useSettings();
  return (
    <>
      <div className="flex flex-col gap-2.5 border-t border-line py-3.5">
        <span className="font-medium">{t('Theme')}</span>
        <ThemeCards height={72} />
      </div>
      <Row label={t('Mode')} help={t('Every theme has both. System follows your computer.')}>
        <ModeChoice />
      </Row>
      <Row label={t('Language')} help={t('Changes the interface, never your messages.')}>
        <Choice<Language>
          label={t('Language')}
          hideLabel
          options={[
            ['en', 'English'],
            ['es', 'Español'],
          ]}
          value={language}
          onChange={(next) => change({ language: next })}
        />
      </Row>
      <Row label={t('Compact rows')} help={t('Fits more messages on screen.')}>
        <Toggle label={t('Compact rows')} on={compact} onChange={(on) => change({ compact: on })} />
      </Row>
      <Row label={t('Show times as')} help={t('The clock, or how long after the message before.')}>
        <Choice<TimeStyle>
          label={t('Show times as')}
          hideLabel
          options={[
            ['clock', t('Clock')],
            ['gap', t('Difference')],
          ]}
          value={times}
          onChange={(next) => change({ times: next })}
        />
      </Row>
    </>
  );
}

function Connections() {
  const t = useText();
  const { reconnect, timeoutMs, pingIntervalMs } = useSettings();
  const mode = useLive((state) => state.session?.mode);
  return (
    <>
      <p className="m-0 mb-3 text-mute">{t('For new connections. The ones already open do not change.')}</p>
      <Row label={t('Reconnect automatically')} help={t('Waits longer after each failed try, up to 30 s.')}>
        <Toggle
          label={t('Reconnect automatically')}
          on={reconnect}
          onChange={(on) => change({ reconnect: on })}
        />
      </Row>
      <Row label={t('Give up connecting after')} help={t('Counts all the steps together.')}>
        <Select
          label={t('Give up connecting after')}
          options={[
            ['5000', '5 s'],
            ['10000', '10 s'],
            ['30000', '30 s'],
            ['60000', '60 s'],
          ]}
          value={String(timeoutMs)}
          onChange={(value) => change({ timeoutMs: Number(value) })}
        />
      </Row>
      <Row label={t('Ping every')} help={t('Keeps quiet connections open and measures the network.')}>
        <Select
          label={t('Ping every')}
          options={[
            ['5000', '5 s'],
            ['15000', '15 s'],
            ['30000', '30 s'],
            ['60000', '60 s'],
            ['0', t('Never')],
          ]}
          value={String(pingIntervalMs)}
          onChange={(value) => change({ pingIntervalMs: Number(value) })}
        />
      </Row>
      <Row label={t('Private networks')} help={t('Decided by whoever installed the server.')}>
        <span className="font-mono text-sm">{mode === 'public' ? t('Blocked') : t('Allowed')}</span>
      </Row>
    </>
  );
}

function NoPassword() {
  const t = useText();
  return (
    <p className="m-0 max-w-[60ch]">
      {t(
        'This server has no password, so anyone who reaches it can use it. To add one, set SOCKET_TESTER_PASSWORD and start it again.',
      )}
    </p>
  );
}

function Access() {
  const t = useText();
  const { language } = useSettings();
  const isFixed = useLive((state) => state.session?.passwordFixed);
  const [browsers, setBrowsers] = useState<BrowserInfo[]>([]);
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [changing, setChanging] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [name, setName] = useState('');
  const load = useAction(async () => {
    const [nextBrowsers, nextKeys] = await Promise.all([api.browsers(), api.keys()]);
    setBrowsers(nextBrowsers);
    setKeys(nextKeys);
  });
  useEffect(() => {
    void load.start();
  }, [load.start]);
  const act = useAction(async (run: () => Promise<unknown>) => {
    await run();
    await load.start();
  });
  const now = Date.now();
  return (
    <>
      <Row
        label={t('Password')}
        help={
          isFixed
            ? t('Set in SOCKET_TESTER_PASSWORD. Change it there.')
            : t('Everyone who has it can use this server.')
        }
      >
        {!isFixed && !changing && <Button onClick={() => setChanging(true)}>{t('Change')}</Button>}
      </Row>
      {changing && <ChangePassword onDone={() => setChanging(false)} />}
      <h3 className="m-0 mt-4 mb-1 font-semibold">{t('Browsers')}</h3>
      {browsers.map((one) => (
        <Row
          key={one.id}
          label={one.current ? t('This browser') : describeBrowser(one.name)}
          help={
            one.current
              ? describeBrowser(one.name)
              : t('Last used {when}', { when: formatAgo(one.lastUsedAt, now, language) })
          }
        >
          <Button
            disabled={act.busy}
            onClick={() =>
              one.current ? api.signOut().then(signedOut) : act.start(() => api.signOutBrowser(one.id))
            }
          >
            {t('Sign out')}
          </Button>
        </Row>
      ))}
      <h3 className="m-0 mt-4 mb-1 font-semibold">{t('Keys for the command line and agents')}</h3>
      <p className="m-0 mb-3 text-sm text-mute">
        {t('They can run tests, but not change the password or make more keys.')}
      </p>
      {keys.map((one) => (
        <Row
          key={one.id}
          label={one.name}
          help={t('Last used {when}', { when: formatAgo(one.lastUsedAt, now, language) })}
        >
          <Button disabled={act.busy} onClick={() => act.start(() => api.removeKey(one.id))}>
            {t('Delete')}
          </Button>
        </Row>
      ))}
      <form
        className="flex flex-wrap items-end gap-2 border-t border-line pt-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void act.start(async () => {
            setCreated((await api.createKey(name)).token);
            setName('');
          });
        }}
      >
        <div className="flex-[1_1_200px]">
          <Field
            label={t('Name of a new key')}
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={act.busy}>
          {t('Create key')}
        </Button>
      </form>
      <p className="m-0 mt-3 text-sm text-mute">
        {t('An agent such as Claude Code connects to {address} with one of these keys.', {
          address: `${location.origin}/mcp`,
        })}{' '}
        <Link to="/docs/$page" params={{ page: 'agents' }} search={{}} className="underline">
          {t('How to connect an agent')}
        </Link>
      </p>
      {created && (
        <div className="mt-3 rounded-md border border-received p-3" role="status">
          <p className="m-0 mb-2">{t('Copy it now. It is not shown again.')}</p>
          <div className="flex items-center gap-2">
            <code className="field flex-1 [overflow-wrap:anywhere]">{created}</code>
            <CopyButton text={created} />
          </div>
        </div>
      )}
      <Problem text={load.error ?? act.error} />
    </>
  );
}

function ChangePassword({ onDone }: { onDone: () => void }) {
  const t = useText();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const save = useAction(async () => {
    await api.changePassword(current, next);
    onDone();
  });
  return (
    <form
      className="flex max-w-[360px] flex-col gap-3 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save.start();
      }}
    >
      <Field
        label={t('Current password')}
        type="password"
        autoComplete="current-password"
        required
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <Field
        label={t('New password')}
        help={t('At least 8 characters. Every other browser has to sign in again.')}
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        value={next}
        onChange={(event) => setNext(event.target.value)}
      />
      <Problem text={save.error} />
      <div className="flex gap-2">
        <Button type="submit" look="primary" disabled={save.busy}>
          {t('Change password')}
        </Button>
        <Button onClick={onDone}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

/** "Firefox, Linux" says more than the long text browsers send. */
function describeBrowser(agent: string): string {
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : agent.slice(0, 40);
  const system =
    /iPhone|iPad/.exec(agent)?.[0] ??
    /Android|Windows|Mac OS X|Linux/.exec(agent)?.[0]?.replace('Mac OS X', 'macOS');
  return system ? `${browser}, ${system}` : browser;
}

function Shortcuts() {
  const t = useText();
  const keys = [
    ['Ctrl K', t('Search or run anything')],
    ['Ctrl ,', t('Open settings')],
    ['Ctrl Enter', t('Send the message, from its box')],
    ['↑ ↓', t('Move between messages, from the table')],
    ['Home, End', t('Go to the first or the last message')],
    ['Esc', t('Close what is open')],
  ];
  return (
    <dl className="m-0">
      {keys.map(([key, action]) => (
        <div key={key} className="flex gap-4 border-t border-line py-2.5">
          <dt className="w-32 shrink-0 font-mono text-sm">{key}</dt>
          <dd className="m-0">{action}</dd>
        </div>
      ))}
    </dl>
  );
}

const LINKS = [
  ['https://abelgalloruiz.me', 'abelgalloruiz.me'],
  ['https://github.com/abelrgr/socket-tester', 'GitHub'],
  ['https://www.linkedin.com/in/abel-gallo-ruiz/', 'LinkedIn'],
  ['mailto:abelgalloruiz@gmail.com', 'abelgalloruiz@gmail.com'],
];

function About() {
  const t = useText();
  const version = useLive((state) => state.session?.version);
  return (
    <div className="flex flex-col items-center gap-1.5 pt-3 text-center">
      <Logo size={76} />
      <h2 className="mt-2.5 mb-0 text-2xl font-semibold">Socket Tester</h2>
      <span className="text-mute">{t('Version {version}', { version: version ?? '' })}</span>
      <p className="m-0 mt-1 max-w-[52ch] text-pretty">
        {t('Test, record and automate WebSocket, Socket.IO, SSE, MQTT and AMQP connections.')}
      </p>
      <span className="text-mute">{t('Free software, under the MIT license.')}</span>
      <hr className="my-4 w-full border-0 border-t border-line" />
      <span className="text-mute">{t('Created by')}</span>
      <strong className="text-lg font-semibold">Abel Gallo Ruiz</strong>
      <div className="mt-2.5 flex flex-wrap justify-center gap-x-6 gap-y-2">
        {LINKS.map(([href, name]) => (
          <a
            key={href}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-received underline underline-offset-3"
          >
            {name}
          </a>
        ))}
      </div>
    </div>
  );
}
