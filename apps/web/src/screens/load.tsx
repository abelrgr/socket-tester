import type { Job, LoadOptions, LoadResult, NetworkName } from '@socket-tester/schema';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';
import { api } from '../lib/api.ts';
import { putJob, useLive } from '../lib/live.ts';
import { useSettings } from '../lib/settings.ts';
import { formatAgo, formatMs, formatNumber, useText } from '../lib/text.ts';
import { useEnvironment } from '../shell.tsx';
import { Button, buttonClass } from '../ui/button.tsx';
import { Field, Problem, useAction } from '../ui/controls.tsx';
import { LoadChart } from './load-chart.tsx';

const PUBLIC_CLIENTS = 50;

export function Load() {
  const t = useText();
  const scenarios = useLive((state) => state.scenarios).filter((one) => one.problem === null);
  const { scenario } = useSearch({ from: '/load' });
  const chosen = scenarios.find((one) => one.id === scenario) ?? scenarios[0];
  if (!chosen) {
    return (
      <main className="mx-auto flex max-w-[620px] flex-col items-start gap-4 px-6 py-10">
        <h1 className="m-0 text-2xl font-semibold">{t('Load test')}</h1>
        <p className="m-0">
          {t('A load test repeats a scenario with many clients at once. Write a scenario first.')}
        </p>
        <Link to="/scenarios" className={buttonClass('primary')}>
          {t('Go to the scenarios')}
        </Link>
      </main>
    );
  }
  return <Test key={chosen.id} scenario={chosen.id} />;
}

/** What is written in the boxes, before knowing if it is right. */
interface Form {
  clients: number;
  up: string;
  hold: string;
  down: string;
  network: NetworkName;
  p95: string;
  failed: string;
}

function readForm(form: Form): LoadOptions {
  const number = (text: string, scale = 1) => {
    const value = Number(text.replace(',', '.'));
    if (text.trim() === '' || !Number.isFinite(value) || value < 0) throw new Error('Write a number.');
    return Math.round(value * scale * 100) / 100;
  };
  const limit = (text: string) => (text.trim() === '' ? null : number(text));
  return {
    clients: form.clients,
    upMs: number(form.up, 1_000),
    holdMs: number(form.hold, 1_000),
    downMs: number(form.down, 1_000),
    everyMs: 1_000,
    network: form.network,
    maxP95Ms: limit(form.p95),
    maxFailedPercent: limit(form.failed),
  };
}

const formOf = ({
  clients,
  upMs,
  holdMs,
  downMs,
  network,
  maxP95Ms,
  maxFailedPercent,
}: LoadOptions): Form => ({
  clients,
  up: String(upMs / 1_000),
  hold: String(holdMs / 1_000),
  down: String(downMs / 1_000),
  network,
  p95: String(maxP95Ms ?? ''),
  failed: String(maxFailedPercent ?? ''),
});

function Test({ scenario }: { scenario: string }) {
  const t = useText();
  const navigate = useNavigate();
  const environment = useEnvironment();
  const isPublic = useLive((state) => state.session?.mode === 'public');
  const scenarios = useLive((state) => state.scenarios).filter((one) => one.problem === null);
  const job = useLive((state) =>
    [...state.jobs.values()].findLast((one) => one.kind === 'load' && one.scenario === scenario),
  ) as Extract<Job, { kind: 'load' }> | undefined;
  const [form, setForm] = useState<Form>({
    clients: isPublic ? PUBLIC_CLIENTS : 100,
    up: '10',
    hold: '40',
    down: '10',
    network: 'office',
    p95: '250',
    failed: '1',
  });
  const change = (part: Partial<Form>) => setForm((before) => ({ ...before, ...part }));
  const [past, setPast] = useState<LoadResult[]>([]);
  const load = useAction(async () => {
    const results = await api.loadResults(scenario);
    setPast(results);
    // The same test again is what makes the two comparable.
    if (results[0]) setForm(formOf(results[0].options));
  });
  useEffect(() => {
    void load.start();
  }, [load.start]);
  const run = useAction(async () => {
    const options = readForm(form);
    // What is shown now becomes the one before.
    setPast(await api.loadResults(scenario));
    putJob(await api.startLoad(scenario, { ...options, environment: environment?.id ?? null }));
  });
  const isRunning = job?.result.status === 'running';
  const now = job?.result ?? past[0];
  const before = past.find((one) => one.startedAt !== now?.startedAt);
  const networks: [NetworkName, string, string][] = [
    ['office', t('Office'), t('no limits')],
    ['mobile', t('Mobile 4G'), t('60 ms, 0.5% loss')],
    ['wifi', t('Bad Wi-Fi'), t('120 ms, 3% loss')],
    ['tunnel', t('Tunnel'), t('cuts every 30 s')],
  ];
  const slider = useId();
  const network = useId();
  const parts: [keyof Form & ('up' | 'hold' | 'down'), string][] = [
    ['up', t('Come in, s')],
    ['hold', t('Stay, s')],
    ['down', t('Leave, s')],
  ];

  return (
    <div className="flex min-h-full flex-wrap items-stretch">
      <aside className="min-w-0 flex-[1_1_300px] border-r border-line bg-panel max-lg:border-r-0 max-lg:border-b">
        <form
          className="flex flex-col gap-5 p-6 max-sm:p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run.start();
          }}
        >
          <h1 className="m-0 text-2xl font-semibold">{t('Load test')}</h1>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">{t('What each client does')}</span>
            <select
              className="field"
              value={scenario}
              onChange={(event) =>
                void navigate({ to: '/load', search: { scenario: event.target.value }, replace: true })
              }
            >
              {scenarios.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
            <span className="text-sm text-mute">{t('It starts again every second.')}</span>
          </label>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={slider} className="flex justify-between font-medium">
              {t('Clients at once')} <output className="font-mono tabular-nums">{form.clients}</output>
            </label>
            <input
              id={slider}
              type="range"
              min={isPublic ? 5 : 50}
              max={isPublic ? PUBLIC_CLIENTS : 2_000}
              step={isPublic ? 5 : 50}
              value={form.clients}
              className="w-full accent-received-fill"
              onChange={(event) => change({ clients: Number(event.target.value) })}
            />
          </div>
          <div className="flex gap-3">
            {parts.map(([key, label]) => (
              <div key={key} className="min-w-0 flex-1">
                <Field
                  label={label}
                  inputMode="decimal"
                  required
                  value={form[key]}
                  onChange={(event) => change({ [key]: event.target.value })}
                />
              </div>
            ))}
          </div>
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 p-0 font-medium">{t('Network')}</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {networks.map(([key, name, about]) => (
                <label
                  key={key}
                  className="cursor-pointer rounded-md border border-line px-3 py-2 hover:bg-raised has-checked:border-received has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-received"
                >
                  <input
                    type="radio"
                    name={network}
                    className="sr-only"
                    checked={form.network === key}
                    onChange={() => change({ network: key })}
                  />
                  <span className="block font-medium">{name}</span>
                  <span className="block text-sm text-mute">{about}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 p-0 font-medium">{t('Fail the run above')}</legend>
            <div className="flex gap-3">
              <div className="min-w-0 flex-1">
                <Field
                  label={t('p95, in ms')}
                  inputMode="decimal"
                  value={form.p95}
                  onChange={(event) => change({ p95: event.target.value })}
                />
              </div>
              <div className="min-w-0 flex-1">
                <Field
                  label={t('Failed, in %')}
                  inputMode="decimal"
                  value={form.failed}
                  onChange={(event) => change({ failed: event.target.value })}
                />
              </div>
            </div>
            <span className="mt-1.5 block text-sm text-mute">{t('Leave one empty to not look at it.')}</span>
          </fieldset>
          {isRunning && job ? (
            <Button onClick={() => api.stopJob(job.id)}>{t('Stop')}</Button>
          ) : (
            <Button type="submit" look="primary" disabled={run.busy}>
              {t('Run test')}
            </Button>
          )}
          <Problem text={run.error ?? load.error} />
          <p className="m-0 text-sm text-mute">
            {isPublic
              ? t('Only for servers you own. Here it has 50 clients and two minutes at most.')
              : t('Only for servers you own.')}{' '}
            <Link to="/docs/$page" params={{ page: 'load-tests' }}>
              {t('How it measures')}
            </Link>
          </p>
        </form>
      </aside>
      <main className="flex min-w-0 flex-[999_1_560px] flex-col gap-6 p-6 max-sm:p-4">
        {now ? (
          <Result now={now} before={before} />
        ) : (
          <p className="m-0 text-mute">{t('Run it, and you see here how your server takes it.')}</p>
        )}
      </main>
    </div>
  );
}

function Result({ now, before }: { now: LoadResult; before: LoadResult | undefined }) {
  const t = useText();
  const language = useSettings((settings) => settings.language);
  const n = (value: number) => formatNumber(value, language);
  const ms = (value: number | null | undefined) =>
    value === null || value === undefined ? '' : formatMs(value);
  const share = (one: LoadResult | undefined) => {
    const tries = one ? one.answered + one.failed : 0;
    return one && tries > 0 ? `${Math.floor((one.answered / tries) * 10_000) / 100}%` : '';
  };
  const { maxP95Ms, maxFailedPercent, clients } = now.options;
  const tries = now.answered + now.failed;
  const isSlow = maxP95Ms !== null && now.p95Ms !== null && now.p95Ms > maxP95Ms;
  const title = {
    running: t('Running…'),
    passed: t('Passed'),
    failed: t('Failed'),
    stopped: t('Stopped'),
  }[now.status];
  const text = now.problem
    ? t(now.problem)
    : now.status === 'running'
      ? t('{n} answers so far.', { n: n(now.answered) })
      : now.status === 'passed'
        ? t('Every limit was respected with {n} clients.', { n: n(now.connected) })
        : now.status === 'stopped'
          ? t('This is what there was until then. It is not kept.')
          : isSlow
            ? t('The 95th percentile reached {ms}, over the limit of {limit}.', {
                ms: ms(now.p95Ms),
                limit: ms(maxP95Ms),
              })
            : t('{n} of {total} answers failed.', { n: n(now.failed), total: n(tries) });
  const rows: [string, string, string, string][] = [
    [
      t('Clients connected'),
      t('{n} of {total}', { n: n(now.connected), total: n(clients) }),
      before ? t('{n} of {total}', { n: n(before.connected), total: n(before.options.clients) }) : '',
      '',
    ],
    [
      t('Messages answered'),
      share(now),
      share(before),
      maxFailedPercent === null ? '' : `${100 - maxFailedPercent}%`,
    ],
    [t('Round trip, median'), ms(now.p50Ms), ms(before?.p50Ms), ''],
    [t('Round trip, 95th percentile (peak)'), ms(now.p95Ms), ms(before?.p95Ms), ms(maxP95Ms)],
    [t('Time to reconnect after a cut'), ms(now.reconnectMs), ms(before?.reconnectMs), ''],
  ];
  return (
    <>
      <div role="status" className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className={`m-0 text-2xl font-semibold ${now.status === 'failed' ? 'text-bad' : ''}`}>{title}</h2>
        <span>{text}</span>
      </div>
      {now.isBusy && (
        <p className="m-0 rounded-md border border-line bg-raised px-3 py-2">
          {t(
            'This computer could not keep up with so many clients, so the real times are better than these.',
          )}
        </p>
      )}
      <LoadChart now={now} before={before} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-sm text-mute">
              {[t('Result'), t('This run'), t('Last run'), t('Limit')].map((name) => (
                <th key={name} scope="col" className="border-b border-line py-2 pr-4 font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, ...values]) => (
              <tr key={name}>
                <th scope="row" className="border-b border-line py-2.5 pr-4 font-normal">
                  {name}
                </th>
                {values.map((value, index) => (
                  <td key={index} className="border-b border-line py-2.5 pr-4 font-mono text-sm tabular-nums">
                    {value || <span className="text-mute">–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {before && (
        <p className="m-0 text-sm text-mute">
          {t('The last run was {when}.', { when: formatAgo(before.startedAt, Date.now(), language) })}
        </p>
      )}
      {now.reasons.length > 0 && (
        <section>
          <h3 className="m-0 mb-2 text-base font-semibold">{t('Why some failed')}</h3>
          <ul className="m-0 list-none p-0">
            {now.reasons.map(({ message, count }) => (
              <li key={message} className="flex gap-4 border-t border-line py-2">
                <span className="w-16 shrink-0 text-right font-mono text-sm tabular-nums">{n(count)}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{t(message)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
