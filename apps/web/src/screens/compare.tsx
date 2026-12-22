import type { ComparedMessage, Job, MessageRecord } from '@socket-tester/schema';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { putJob, useLive } from '../lib/live.ts';
import { bodyOf } from '../lib/messages.ts';
import { formatMs, useText } from '../lib/text.ts';
import { compareLines, type Line } from '../session/compare-lines.ts';
import { useEnvironment } from '../shell.tsx';
import { Button, buttonClass } from '../ui/button.tsx';
import { Choice, Field, Panel, Problem, useAction } from '../ui/controls.tsx';
import { page, pageTitle } from './connect-tabs.tsx';

const MAX_ROWS = 500;

export function Compare() {
  const { id } = useParams({ from: '/recordings/$id/compare' });
  return <Comparison key={id} id={id} />;
}

function Comparison({ id }: { id: string }) {
  const t = useText();
  const environment = useEnvironment();
  const info = useLive((state) => state.recordings.find((one) => one.id === id));
  const [url, setUrl] = useState('');
  const [look, setLook] = useState<'values' | 'shape'>('values');
  const [ignore, setIgnore] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useLive((state) => (jobId ? state.jobs.get(jobId) : undefined)) as
    | Extract<Job, { kind: 'comparison' }>
    | undefined;
  const load = useAction(async () => setUrl((await api.recording(id)).config.url));
  useEffect(() => {
    void load.start();
  }, [load.start]);
  const start = useAction(async (fields: string[]) => {
    const next = await api.compare({
      recording: id,
      url: url.trim(),
      environment: environment?.id ?? null,
      look,
      ignore: fields,
    });
    putJob(next);
    setJobId(next.id);
  });
  const ignoreField = (path: string) => {
    const next = [...ignore, path];
    setIgnore(next);
    void start.start(next);
  };
  const isRunning = job?.status === 'running';
  return (
    <main className={page}>
      <div className="flex flex-col items-start gap-3">
        <Link to="/recordings/$id" params={{ id }} className="text-mute underline">
          {t('Back to the recording')}
        </Link>
        <h1 className={pageTitle}>{t('Compare {name} with another server', { name: info?.name ?? id })}</h1>
        <p className="m-0 max-w-[72ch] text-mute">
          {t(
            'The same messages are sent again, at the same pace, and the answers are compared. Ids and times are left out, because they always change.',
          )}
        </p>
      </div>
      <Panel>
        <form
          className="flex flex-wrap items-end gap-x-6 gap-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void start.start(ignore);
          }}
        >
          <div className="min-w-0 flex-[1_1_340px]">
            <Field
              label={t('Server')}
              help={t('Variables come from {name}.', { name: environment?.name ?? '…' })}
              required
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <Choice
            label={t('What to compare')}
            options={[
              ['values', t('Values')],
              ['shape', t('Only the shape')],
            ]}
            value={look}
            onChange={setLook}
          />
          {isRunning && job ? (
            <Button onClick={() => api.stopJob(job.id)}>{t('Stop')}</Button>
          ) : (
            <Button type="submit" look="primary" disabled={start.busy}>
              {job ? t('Compare again') : t('Compare')}
            </Button>
          )}
        </form>
        {ignore.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-mute">{t('Ignored')}</span>
            {ignore.map((field) => (
              <Button
                key={field}
                className="font-mono text-sm"
                aria-label={t('Look at {name} again', { name: field })}
                onClick={() => setIgnore(ignore.filter((one) => one !== field))}
              >
                {field} ×
              </Button>
            ))}
          </div>
        )}
        <div className="mt-3">
          <Problem text={start.error ?? load.error ?? job?.problem ?? null} />
        </div>
      </Panel>
      {job && job.status !== 'failed' && <Result key={job.id} job={job} onIgnore={ignoreField} />}
    </main>
  );
}

function Result({
  job,
  onIgnore,
}: {
  job: Extract<Job, { kind: 'comparison' }>;
  onIgnore: (path: string) => void;
}) {
  const t = useText();
  const [show, setShow] = useState<'different' | 'all'>('different');
  const [chosen, setChosen] = useState<ComparedMessage | null>(null);
  const different = useMemo(() => job.rows.filter((row) => row.kind !== 'same'), [job.rows]);
  const rows = show === 'all' ? job.rows : different;
  const current = chosen ?? different[0] ?? null;
  const words = {
    same: t('Same'),
    changed: t('Changed'),
    slower: t('Slower'),
    missing: t('Missing'),
    extra: t('New'),
  };
  if (job.status === 'running')
    return (
      <p className="m-0 text-lg" role="status">
        {t('Sending the messages again…')}
      </p>
    );
  return (
    <>
      <div role="status">
        <h2 className="m-0 text-2xl font-semibold">
          {different.length === 0
            ? t('No differences')
            : different.length === 1
              ? t('1 difference')
              : t('{n} differences', { n: different.length })}
        </h2>
      </div>
      {job.partial && (
        <p className="m-0 text-mute">{t('The recording is long, so only its first minute was compared.')}</p>
      )}
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[1_1_480px] flex-col gap-3">
          <Choice
            label={t('Show')}
            hideLabel
            options={[
              ['different', t('Only differences')],
              ['all', t('All messages')],
            ]}
            value={show}
            onChange={setShow}
          />
          <ul className="m-0 list-none overflow-hidden rounded-lg border border-line bg-panel p-0">
            {rows.slice(0, MAX_ROWS).map((row) => (
              <li key={`${row.kind === 'extra'}/${row.seq}`}>
                <button
                  type="button"
                  aria-pressed={row === current}
                  className="flex w-full items-baseline gap-4 border-b border-line px-4 py-3 text-left hover:bg-raised aria-pressed:bg-raised"
                  onClick={() => setChosen(row)}
                >
                  <span className="w-10 shrink-0 font-mono text-sm text-mute">{row.seq}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono font-semibold">{row.type || t('Text')}</span>
                    <span className="block truncate text-sm text-mute">{summary(row, t)}</span>
                  </span>
                  <span
                    className={`font-semibold ${row.kind === 'same' ? 'text-mute' : row.kind === 'slower' ? 'text-sent' : 'text-bad'}`}
                  >
                    {words[row.kind]}
                  </span>
                </button>
              </li>
            ))}
            {rows.length === 0 && <li className="px-4 py-5">{t('Both servers answered the same.')}</li>}
          </ul>
          {rows.length > MAX_ROWS && (
            <p className="m-0 text-sm text-mute">{t('Only the first {n} are shown.', { n: MAX_ROWS })}</p>
          )}
        </div>
        {current && (
          <Panel className="flex flex-[1_1_440px] flex-col gap-4">
            <h3 className="m-0 truncate text-lg font-semibold">{current.type || t('Text')}</h3>
            <div className="flex flex-wrap gap-3.5">
              <Side
                title={t('In the recording')}
                message={current.before}
                other={current.after}
                kind="removed"
              />
              <Side title={t('Now')} message={current.after} other={current.before} kind="added" />
            </div>
            {current.changes.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-mute">{t('Does not matter?')}</span>
                {current.changes.slice(0, 5).map((change) => (
                  <Button key={change.path} className="text-sm" onClick={() => onIgnore(change.path)}>
                    {t('Ignore {name}', { name: change.path })}
                  </Button>
                ))}
              </div>
            )}
            {job.connection && (
              <Link
                to="/sessions/$id"
                params={{ id: job.connection }}
                className={buttonClass('plain', 'self-start')}
              >
                {t('See the whole session')}
              </Link>
            )}
          </Panel>
        )}
      </div>
    </>
  );
}

function summary(row: ComparedMessage, t: ReturnType<typeof useText>): string {
  if (row.kind === 'missing') return t('It never arrived');
  if (row.kind === 'extra') return t('It is not in the recording');
  if (row.kind === 'slower') {
    return t('From {a} to {b}', { a: formatMs(row.before?.rttMs ?? 0), b: formatMs(row.after?.rttMs ?? 0) });
  }
  const [first] = row.changes;
  if (!first) return '';
  const short = (value: unknown) => (JSON.stringify(value) ?? '').slice(0, 60);
  const more = row.changes.length > 1 ? ` (+${row.changes.length - 1})` : '';
  if (first.kind === 'added') return t('{name} is new', { name: first.path }) + more;
  if (first.kind === 'removed') return t('{name} is gone', { name: first.path }) + more;
  return `${first.path}: ${short(first.before)} → ${short(first.after)}${more}`;
}

const linesOf = (message: MessageRecord | null) => {
  if (!message) return [];
  const body = bodyOf(message);
  return (body === undefined ? message.data : JSON.stringify(body, null, 2)).slice(0, 50_000).split('\n');
};

function Side({
  title,
  message,
  other,
  kind,
}: {
  title: string;
  message: MessageRecord | null;
  other: MessageRecord | null;
  kind: 'added' | 'removed';
}) {
  const t = useText();
  const lines = useMemo((): Line[] => {
    if (!message || !other) return linesOf(message).map((text) => ({ kind: 'same', text }));
    const both =
      kind === 'added'
        ? compareLines(linesOf(other), linesOf(message))
        : compareLines(linesOf(message), linesOf(other));
    return both.filter((line) => line.kind === 'same' || line.kind === kind);
  }, [message, other, kind]);
  return (
    <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1.5">
      <span className="flex gap-2">
        <strong className="flex-1 font-semibold">{title}</strong>
        <span className="font-mono text-sm text-mute">
          {message?.rttMs === undefined ? '' : formatMs(message.rttMs)}
        </span>
      </span>
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
        tabIndex={0}
        className="m-0 max-h-[50vh] overflow-auto rounded-md border border-line bg-page py-2.5 font-mono text-sm leading-[1.6]"
      >
        {lines.map((line, index) => (
          <div
            key={index}
            className={`px-2.5 whitespace-pre-wrap [overflow-wrap:anywhere] ${line.kind === 'same' ? '' : `bg-raised ${kind === 'added' ? 'text-bad' : 'text-received'}`}`}
          >
            {line.text || ' '}
          </div>
        ))}
        {!message && <div className="px-2.5 text-bad">{t('Nothing arrived')}</div>}
      </pre>
    </div>
  );
}
