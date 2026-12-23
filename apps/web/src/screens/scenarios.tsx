import type { Job, Mismatch, StepResult } from '@socket-tester/schema';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { putJob, useLive } from '../lib/live.ts';
import { loadPart } from '../lib/load-part.ts';
import { formatMs, useText } from '../lib/text.ts';
import { useEnvironment } from '../shell.tsx';
import { Button, buttonClass } from '../ui/button.tsx';
import { CopyButton, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { page, pageTitle } from './connect-tabs.tsx';

const CodeEditor = lazy(() => loadPart(() => import('../ui/code-editor.tsx')));

const example = (connect: string) => `# Sends a message and checks what comes back.
connect: ${connect}
steps:
  - send: { type: ping, id: "1" }
  - expect: { type: pong, id: "1" }
    within: 2s
`;

export function Scenarios() {
  const t = useText();
  const navigate = useNavigate();
  const scenarios = useLive((state) => state.scenarios);
  const saved = useLive((state) => state.workspace?.saved);
  const [name, setName] = useState('');
  const create = useAction(async () => {
    const { id } = await api.createScenario({ name, text: example(saved?.[0]?.id ?? 'my-server.ws.yaml') });
    await navigate({ to: '/scenarios/$id', params: { id } });
  });
  return (
    <main className={page}>
      <div className="flex flex-col gap-3">
        <h1 className={pageTitle}>{t('Scenarios')}</h1>
        <p className="m-0 max-w-[72ch] text-mute">
          {t(
            'A scenario sends messages and checks what comes back. The same file runs here, in the terminal and in your CI.',
          )}
        </p>
      </div>
      {scenarios.length > 0 && (
        <ul className="m-0 list-none overflow-hidden rounded-lg border border-line bg-panel p-0">
          {scenarios.map((one) => (
            <li key={one.id} className="border-b border-line last:border-b-0">
              <Link
                to="/scenarios/$id"
                params={{ id: one.id }}
                className="flex flex-wrap items-baseline gap-x-4 px-4 py-3 no-underline hover:bg-raised"
              >
                <span className="min-w-0 flex-[1_1_240px] font-semibold">{one.name}</span>
                <span className={`text-sm ${one.problem ? 'text-bad' : 'text-mute'}`}>
                  {one.problem ?? t('{n} steps', { n: one.steps })}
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
              label={t('Name of a new scenario')}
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
          {t(
            'It is easier to start from something real: record a session and make a scenario from it, or add a message from its details.',
          )}
        </p>
        <Problem text={create.error} />
      </Panel>
    </main>
  );
}

export function ScenarioScreen() {
  const { id } = useParams({ from: '/scenarios/$id' });
  return <Editor key={id} id={id} />;
}

function Editor({ id }: { id: string }) {
  const t = useText();
  const navigate = useNavigate();
  const environment = useEnvironment();
  const info = useLive((state) => state.scenarios.find((one) => one.id === id));
  const job = useLive((state) =>
    [...state.jobs.values()].findLast((one) => one.kind === 'run' && one.scenario === id),
  ) as Extract<Job, { kind: 'run' }> | undefined;
  const [text, setText] = useState<string | null>(null);
  /** What the file had the last time we read or wrote it. */
  const known = useRef<string | null>(null);
  const load = useAction(async () => {
    const file = await api.scenario(id);
    known.current = file.text;
    setText(file.text);
  });
  useEffect(() => {
    void load.start();
  }, [load.start]);
  const isDirty = text !== null && text !== known.current;
  const save = useAction(async () => {
    if (text === null || !isDirty) return;
    await api.saveScenario(id, text);
    known.current = text;
    setText(text);
  });
  const run = useAction(async () => {
    if (!(await save.start())) return;
    putJob(await api.runScenario(id, environment?.id ?? null));
  });
  const accept = useAction(async (step: number, mismatch: Mismatch) => {
    if (!(await save.start())) return;
    await api.acceptValue(id, step, mismatch.path, mismatch.actual);
    await load.start();
    await run.start();
  });
  const remove = useAction(async () => {
    if (!confirm(t('Delete {name}? This cannot be undone.', { name: info?.name ?? id }))) return;
    await api.removeScenario(id);
    await navigate({ to: '/scenarios' });
  });
  const isRunning = job?.result.status === 'running';
  const command = `docker compose exec app socket-tester run /data/scenarios/${id}`;

  return (
    <div className="flex min-h-full flex-wrap items-stretch">
      <main className="flex min-w-0 flex-[999_1_560px] flex-col gap-5 p-6 max-sm:p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-[1_1_260px]">
            <Link to="/scenarios" className="text-sm text-mute underline">
              {t('All scenarios')}
            </Link>
            <h1 className="m-0 text-2xl font-semibold text-balance">{info?.name ?? id}</h1>
          </div>
          <Link to="/load" search={{ scenario: id }} className={buttonClass()}>
            {t('Load test')}
          </Link>
          {isRunning && job ? (
            <Button onClick={() => api.stopJob(job.id)}>{t('Stop')}</Button>
          ) : (
            <Button look="primary" disabled={run.busy || text === null} onClick={() => run.start()}>
              {job ? t('Run again') : t('Run')}
            </Button>
          )}
        </div>
        <Problem text={run.error ?? accept.error ?? remove.error} />
        {job ? (
          <Result job={job} onAccept={(step, mismatch) => void accept.start(step, mismatch)} />
        ) : (
          <p className="m-0 text-mute">{t('Run it, and you see here what happens at each step.')}</p>
        )}
      </main>
      <aside className="flex min-w-0 flex-[1_1_460px] flex-col gap-3.5 border-l border-line bg-panel p-6 max-lg:border-t max-lg:border-l-0 max-sm:p-4">
        <h2 className="m-0 font-mono text-base font-semibold [overflow-wrap:anywhere]">{id}</h2>
        {text !== null && (
          <Suspense fallback={<div className="field min-h-[300px]" />}>
            <CodeEditor
              label={t('Scenario file')}
              language="yaml"
              isTall
              value={text}
              onChange={setText}
              onSubmit={() => run.start()}
            />
          </Suspense>
        )}
        {!isDirty && info?.problem && <p className="m-0 text-bad">{info.problem}</p>}
        <Problem text={load.error ?? save.error} />
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!isDirty || save.busy} onClick={() => save.start()}>
            {t('Save')}
          </Button>
          <Button disabled={remove.busy} onClick={() => remove.start()}>
            {t('Delete')}
          </Button>
          <Link to="/docs/$page" params={{ page: 'scenarios' }} className="ml-auto underline">
            {t('How to write it')}
          </Link>
        </div>
        <h2 className="m-0 mt-2 text-base font-semibold">{t('Run it anywhere')}</h2>
        <div className="flex items-start gap-2">
          <code className="field flex-1 [overflow-wrap:anywhere]">{command}</code>
          <CopyButton text={command} />
        </div>
        <p className="m-0 text-sm text-mute">
          {t('It ends with an error when a step fails, so your CI stops.')}
        </p>
      </aside>
    </div>
  );
}

function Result({
  job: { result, connection },
  onAccept,
}: {
  job: Extract<Job, { kind: 'run' }>;
  onAccept: (step: number, mismatch: Mismatch) => void;
}) {
  const t = useText();
  const title = { running: t('Running…'), passed: t('Passed'), failed: t('Failed') }[result.status];
  const kinds: Record<StepResult['kind'], string> = {
    send: t('Send'),
    expect: t('Expect'),
    'expect-none': t('Never'),
    network: t('Network'),
    wait: t('Wait'),
  };
  const states: Record<StepResult['status'], string> = {
    waiting: '',
    running: t('Running…'),
    passed: t('Passed'),
    failed: t('Failed'),
    skipped: t('Not run'),
  };
  return (
    <section aria-label={t('Result')}>
      <div role="status">
        <h2 className={`m-0 mb-3 text-lg font-semibold ${result.status === 'failed' ? 'text-bad' : ''}`}>
          {title}
          {result.status !== 'running' && (
            <span className="ml-2 font-normal text-mute">{formatMs(result.ms)}</span>
          )}
        </h2>
      </div>
      {result.problem && <p className="m-0 mb-3 text-bad">{t(result.problem)}</p>}
      <ol className="m-0 list-none p-0">
        {result.steps.map((step, index) => (
          <li key={index} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-line py-3">
            <span
              className={`w-[72px] shrink-0 font-semibold ${step.kind === 'send' ? 'text-sent' : step.kind.startsWith('expect') ? 'text-received' : 'text-mute'}`}
            >
              {kinds[step.kind]}
            </span>
            <span className="min-w-0 flex-[1_1_240px] font-mono text-sm [overflow-wrap:anywhere]">
              {index + 1}. {step.title}
              {step.message && (
                <span className="mt-1.5 block font-sans text-base text-bad">{t(step.message)}</span>
              )}
              {step.status === 'failed' && (
                <span className="mt-2 flex flex-wrap gap-2 font-sans">
                  {step.mismatches
                    ?.filter(
                      (one) =>
                        one.actual !== undefined && step.kind === 'expect' && one.path[0] !== 'connection',
                    )
                    .slice(0, 3)
                    .map((one) => (
                      <Button key={one.path.join('.')} onClick={() => onAccept(index, one)}>
                        {t('Accept {value} in {name}', {
                          value: JSON.stringify(one.actual).slice(0, 40),
                          name: one.path.join('.'),
                        })}
                      </Button>
                    ))}
                </span>
              )}
            </span>
            <span className="w-[90px]">
              <span
                className={`block font-semibold ${step.status === 'failed' ? 'text-bad' : step.status === 'passed' ? '' : 'text-mute'}`}
              >
                {states[step.status]}
              </span>
              <span className="block text-sm text-mute">
                {step.status === 'passed' || step.status === 'failed' ? formatMs(step.ms) : ''}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {connection && result.status !== 'running' && (
        <Link to="/sessions/$id" params={{ id: connection }} className={buttonClass('plain', 'mt-4')}>
          {t('See the messages')}
        </Link>
      )}
    </section>
  );
}
