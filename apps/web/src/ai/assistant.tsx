import type { ConnectionSnapshot } from '@socket-tester/schema';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { messagesOf, putMock } from '../lib/live.ts';
import { change, useSettings } from '../lib/settings.ts';
import { formatNumber, useText } from '../lib/text.ts';
import { EMPTY, useDraft } from '../session/draft.ts';
import { Button } from '../ui/button.tsx';
import { CopyButton, Problem, useAction } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { buildContext, type Context } from './context.ts';
import { KeyForm } from './key-form.tsx';
import { type Answer, ASKS, type Ask, writePrompt } from './prompt.ts';
import { addTokens, setKey, useAi, useAiReady } from './state.ts';

interface Exchange {
  question: string;
  context: Context;
  answer: Answer;
}

/** It explains and proposes. Nothing it says is sent or saved until the person presses the button. */
export function Assistant({
  connection,
  selected,
  onSelect,
  onClose,
}: {
  connection: ConnectionSnapshot;
  selected: number | null;
  onSelect: (seq: number) => void;
  onClose: () => void;
}) {
  const t = useText();
  const isReady = useAiReady();
  return (
    <aside
      aria-label={t('AI assistant')}
      className="flex flex-[1_1_380px] flex-col gap-4 overflow-y-auto border-l border-line bg-panel p-4 lg:h-full lg:max-w-[460px] max-lg:border-t max-lg:border-l-0"
    >
      <div className="flex items-center">
        <h2 className="m-0 flex-1 text-base font-semibold">{t('Ask about this session')}</h2>
        <button
          type="button"
          aria-label={t('Close')}
          className="flex rounded-md p-2 hover:bg-raised"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {isReady ? <Conversation connection={connection} selected={selected} onSelect={onSelect} /> : <Start />}
    </aside>
  );
}

function Start() {
  const t = useText();
  const provider = useSettings((settings) => settings.aiProvider);
  return (
    <div className="flex flex-col gap-3">
      <strong className="font-semibold">{t('Add your key to use AI')}</strong>
      <p className="m-0">
        {t(
          'It can explain errors, write scenarios, build mocks and draft messages from this session. The rest of the app works without it.',
        )}
      </p>
      {provider === 'claude' && <KeyForm />}
      <Link to="." search={{ settings: 'ai' }} onClick={() => change({ aiProvider: 'local' })}>
        {t('Use a local model instead')}
      </Link>
      {provider === 'local' && (
        <Button className="self-start" onClick={() => change({ aiProvider: 'claude' })}>
          {t('Use Claude with a key')}
        </Button>
      )}
    </div>
  );
}

function Conversation({
  connection,
  selected,
  onSelect,
}: {
  connection: ConnectionSnapshot;
  selected: number | null;
  onSelect: (seq: number) => void;
}) {
  const t = useText();
  const { language, aiProvider, aiModel, localModel, localAddress } = useSettings();
  const { key, tokens } = useAi();
  const [text, setText] = useState('');
  const [last, setLast] = useState<Exchange | null>(null);
  const [current, setCurrent] = useState<{ question: string; title: string; answer: string } | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const names: Record<Ask, string> = {
    explain: t('Explain the error'),
    test: t('Write a test'),
    mock: t('Build a mock'),
    draft: t('Draft a message'),
  };

  const ask = useAction(async (question: string, shown: string) => {
    const context = buildContext(connection, messagesOf(connection.id).items, selected);
    const stop = new AbortController();
    running.current?.abort();
    running.current = stop;
    setCurrent({ question: shown, title: '', answer: '' });
    try {
      const prompt = writePrompt({
        question,
        context: context.text,
        language: language === 'es' ? 'Spanish' : 'English',
        before: last && { question: last.question, answer: last.answer },
      });
      const { askClaude, askLocal } = await import('./ask.ts');
      const reply =
        aiProvider === 'local'
          ? await askLocal(localAddress, { model: localModel, prompt, signal: stop.signal })
          : await askClaude(key ?? '', {
              model: aiModel,
              prompt,
              signal: stop.signal,
              onProgress: (progress) => {
                if (!stop.signal.aborted) setCurrent({ question: shown, ...progress });
              },
            });
      if (stop.signal.aborted) return;
      addTokens(reply.tokens);
      setLast({ question: shown, context, answer: reply.answer });
      setText('');
    } finally {
      if (running.current === stop) setCurrent(null);
    }
  });

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(ASKS) as Ask[]).map((one) => (
          <Button key={one} disabled={ask.busy} onClick={() => ask.start(ASKS[one], names[one])}>
            {names[one]}
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-3" aria-live="polite">
        {current ? (
          <>
            <Asked text={current.question} />
            {current.title && <strong className="text-lg leading-snug font-semibold">{current.title}</strong>}
            <p className="m-0 whitespace-pre-wrap">{current.answer || t('Reading the session…')}</p>
          </>
        ) : (
          last && <Told exchange={last} connection={connection} onSelect={onSelect} />
        )}
      </div>
      {current && (
        <Button className="self-start" onClick={() => running.current?.abort()}>
          {t('Stop')}
        </Button>
      )}
      <Problem text={ask.error} />
      <div className="mt-auto flex flex-col gap-3 border-t border-line pt-3">
        <Shared connection={connection} selected={selected} last={last?.context ?? null} />
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) void ask.start(text.trim(), text.trim());
          }}
        >
          <input
            className="field"
            aria-label={t('Your question')}
            placeholder={t('Ask anything about this traffic')}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" look="primary" disabled={ask.busy || text.trim() === ''}>
            {t('Ask')}
          </Button>
        </form>
        <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
          <span className="flex-1">
            {aiProvider === 'claude'
              ? t('Your key, in this tab: {n} tokens used.', { n: formatNumber(tokens, language) })
              : t('Local model: {name}', { name: localModel })}
          </span>
          {aiProvider === 'claude' && <Button onClick={() => setKey(null)}>{t('Remove key')}</Button>}
        </div>
      </div>
    </>
  );
}

/** It scrolls, so the keyboard has to be able to reach it. */
const Text = ({ label, text, className }: { label: string; text: string; className: string }) => (
  // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
  <section tabIndex={0} aria-label={label} className={`overflow-auto ${className}`}>
    <pre className="m-0 font-[inherit] whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
  </section>
);

const Asked = ({ text }: { text: string }) => (
  <p className="m-0 self-end rounded-lg bg-raised px-3 py-2">{text}</p>
);

/** What was sent with the last answer or, before the first one, what would be sent now. */
function Shared({
  connection,
  selected,
  last,
}: {
  connection: ConnectionSnapshot;
  selected: number | null;
  last: Context | null;
}) {
  const t = useText();
  const [open, setOpen] = useState(false);
  // Not on every message that arrives: it is a preview, and the real one is made when asking.
  const next = useMemo(
    () => (last || !open ? null : buildContext(connection, messagesOf(connection.id).items, selected)),
    [last, open, connection, selected],
  );
  const context = last ?? next;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="flex-1">
          {last
            ? t('Messages shared: {n}. Secrets hidden: {hidden}.', {
                n: last.messages,
                hidden: last.hidden,
              })
            : t('Each question shares the last messages of this session, without its secrets.')}
        </span>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('Hide') : t('See what')}
        </Button>
      </div>
      {open && context && (
        <Text label={t('What is shared')} text={context.text} className="field max-h-[240px]" />
      )}
    </div>
  );
}

function Told({
  exchange: { question, answer },
  connection,
  onSelect,
}: {
  exchange: Exchange;
  connection: ConnectionSnapshot;
  onSelect: (seq: number) => void;
}) {
  const t = useText();
  // One that is not there cannot be opened. It could also be invented.
  const { items } = messagesOf(connection.id);
  const refs = [...new Set(answer.basedOn)].filter((seq) => items.some((one) => one.seq === seq)).slice(0, 8);
  const titles: Record<Answer['kind'], string> = {
    none: '',
    report: t('Bug report'),
    scenario: t('Scenario'),
    mock: t('Mock server'),
    message: t('Message to send'),
  };
  return (
    <>
      <Asked text={question} />
      <strong className="text-lg leading-snug font-semibold">{answer.title}</strong>
      <p className="m-0 whitespace-pre-wrap">{answer.answer}</p>
      {refs.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-mute">{t('Based on')}</span>
          {refs.map((seq) => (
            <button key={seq} type="button" className="text-received underline" onClick={() => onSelect(seq)}>
              {t('Message {n}', { n: seq })}
            </button>
          ))}
        </div>
      )}
      {answer.kind !== 'none' && answer.content.trim() !== '' && (
        <>
          <div className="overflow-hidden rounded-md border border-line">
            <div className="border-b border-line bg-raised px-3 py-1.5 text-sm font-medium">
              {titles[answer.kind]}
            </div>
            <Text
              label={titles[answer.kind]}
              text={answer.content}
              className="max-h-[320px] bg-page p-3 font-mono text-sm"
            />
          </div>
          <Use answer={answer} connection={connection} />
        </>
      )}
    </>
  );
}

function Use({ answer, connection }: { answer: Answer; connection: ConnectionSnapshot }) {
  const t = useText();
  const navigate = useNavigate();
  const { change: draft } = useDraft();
  const [done, setDone] = useState(false);
  const { kind, content } = answer;
  const name = (answer.name.trim() || answer.title).slice(0, 100) || 'AI';
  const act = useAction(async () => {
    if (kind === 'scenario') {
      const { id } = await api.createScenario({ name, text: content });
      await navigate({ to: '/scenarios/$id', params: { id } });
    } else if (kind === 'mock') {
      const mock = await api.createMock({ name, text: content });
      putMock(mock);
      await navigate({ to: '/mocks/$id', params: { id: mock.id } });
    } else {
      draft(connection.id, { ...EMPTY, data: content, name: answer.name });
      document.getElementById('composer')?.scrollIntoView({ block: 'nearest' });
      setDone(true);
    }
  });
  const canSend = connection.proxy === null && connection.config.protocol !== 'sse';
  return (
    <div className="flex flex-wrap items-center gap-3">
      {kind === 'report' || (kind === 'message' && !canSend) ? (
        <CopyButton text={content} label={kind === 'report' ? t('Copy as bug report') : t('Copy')} />
      ) : (
        <Button look="primary" disabled={act.busy} onClick={() => act.start()}>
          {kind === 'scenario'
            ? t('Save scenario')
            : kind === 'mock'
              ? t('Create mock')
              : t('Put in the editor')}
        </Button>
      )}
      <span className="min-w-0 flex-1 text-sm text-mute" role="status">
        {done ? t('In the editor. Nothing was sent.') : t('Nothing happens until you press it.')}
      </span>
      <Problem text={act.error} />
    </div>
  );
}
