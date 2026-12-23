import type { ConnectionSnapshot, Exchange } from '@socket-tester/schema';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { putMock, useLive } from '../lib/live.ts';
import { loadPart } from '../lib/load-part.ts';
import type { MessageList } from '../lib/messages.ts';
import { useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { EMPTY, useDraft } from '../session/draft.ts';
import { Button, buttonClass } from '../ui/button.tsx';
import { CopyButton, Problem, useAction } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import type { Model } from './ask.ts';
import { buildContext, type Context } from './context.ts';
import { type Answer, ASKS, type Ask, writePrompt } from './prompt.ts';
import { addExchange, addTokens, saveTalk, useAccounts, useAiModel, useTalks } from './state.ts';

/** What the questions are about: a session that is open, or a recording. */
export interface Subject {
  /** Of the session, or the file of the recording. */
  id: string;
  about: Parameters<typeof buildContext>[0];
  list: MessageList;
  /** Null for a recording. */
  session: ConnectionSnapshot | null;
}

/** It explains and proposes. Nothing it says is sent or saved until the person presses the button. */
export function Assistant({
  subject,
  selected,
  onSelect,
  onClose,
}: {
  subject: Subject;
  selected: number | null;
  onSelect: (seq: number) => void;
  onClose: () => void;
}) {
  const t = useText();
  const model = useAiModel();
  const hasTalk = useTalks((all) => (all[subject.id]?.exchanges.length ?? 0) > 0);
  return (
    <aside
      aria-label={t('AI assistant')}
      className="flex min-h-0 flex-[1_1_380px] flex-col border-l border-line bg-panel lg:h-full lg:max-w-[460px] max-lg:max-h-[85dvh] max-lg:border-t max-lg:border-l-0"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line py-2.5 pr-2.5 pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-base font-semibold">{t('Ask about this session')}</h2>
          {model && (
            <span className="block text-sm [overflow-wrap:anywhere] text-mute">
              {model.name} ·{' '}
              <Link to="." search={{ settings: 'ai' }} className="text-received underline">
                {t('Change in Settings')}
              </Link>
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={t('Close')}
          className="flex rounded-md p-2 hover:bg-raised"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {model || hasTalk ? (
        <Conversation subject={subject} model={model} selected={selected} onSelect={onSelect} />
      ) : (
        <Start />
      )}
    </aside>
  );
}

function Start() {
  const t = useText();
  return (
    <div className="flex flex-1 flex-col items-start justify-center gap-3.5 overflow-y-auto px-6 py-7">
      <strong className="text-xl font-semibold">{t('AI is not set up yet')}</strong>
      <p className="m-0">
        {t(
          'It can explain errors, write scenarios, build mocks and draft messages from this session. The rest of the app works without it.',
        )}
      </p>
      <Link to="." search={{ settings: 'ai' }} className={buttonClass('primary')}>
        {t('Set up AI')}
      </Link>
      <span className="text-sm text-mute">
        {t('You choose the provider, your key and the model in Settings. Then you come back here.')}
      </span>
    </div>
  );
}

const NOTHING: Exchange[] = [];

function Conversation({
  subject,
  model,
  selected,
  onSelect,
}: {
  subject: Subject;
  /** Without one, what was said can still be read. */
  model: Model | null;
  selected: number | null;
  onSelect: (seq: number) => void;
}) {
  const t = useText();
  const { language, aiProvider: provider, localAddress } = useSettings();
  const { id, about, list, session } = subject;
  const talk = useTalks((all) => all[id]);
  const exchanges = talk?.exchanges ?? NOTHING;
  const [text, setText] = useState('');
  const [notSaved, setNotSaved] = useState(false);
  const [current, setCurrent] = useState<{ question: string; title: string; answer: string } | null>(null);
  /** Kept to show it and to repeat it when it fails. */
  const [asked, setAsked] = useState<{ question: string; shown: string } | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const names: Record<Ask, string> = {
    explain: t('Explain error'),
    test: t('Write test'),
    mock: t('Build mock'),
    draft: t('Draft message'),
  };

  const ask = useAction(async (question: string, shown: string) => {
    if (!model) return;
    const context = buildContext(about, list.items, selected);
    const stop = new AbortController();
    running.current?.abort();
    running.current = stop;
    setCurrent({ question: shown, title: '', answer: '' });
    try {
      const prompt = writePrompt({
        question,
        context: context.text,
        language: language === 'es' ? 'Spanish' : 'English',
        before: exchanges.at(-1) ?? null,
      });
      const options = {
        model: model.id,
        prompt,
        signal: stop.signal,
        onProgress: (progress: { title: string; answer: string }) => {
          if (!stop.signal.aborted) setCurrent({ question: shown, ...progress });
        },
      };
      const reply =
        provider === 'local'
          ? await (await loadPart(() => import('./local.ts'))).askLocal(localAddress, options)
          : await (await loadPart(() => import('./ask.ts'))).ask(
              provider,
              useAccounts.getState()[provider]?.key ?? '',
              options,
            );
      if (stop.signal.aborted) return;
      if (provider !== 'local') addTokens(provider, reply.tokens);
      setText('');
      const exchange = { at: Date.now(), model: model.name, question: shown, answer: reply.answer };
      // It is part of the conversation from now on, and saving it can take a moment.
      setCurrent(null);
      const kept = addExchange(id, exchange, context, session ? session.recording : id);
      setNotSaved(
        await kept.then(
          () => false,
          () => true,
        ),
      );
    } finally {
      if (running.current === stop) setCurrent(null);
    }
  });

  // The last question goes up until it reaches the top and stays there, so its answer is read from the start.
  // It stops when the person scrolls.
  const box = useRef<HTMLElement>(null);
  const lastQuestion = useRef<HTMLDivElement>(null);
  const follows = useRef(true);
  const letGo = () => {
    follows.current = false;
  };
  useLayoutEffect(() => {
    if (follows.current && box.current && lastQuestion.current)
      box.current.scrollTop = lastQuestion.current.offsetTop - 16;
  }, [current, exchanges, ask.error]);
  const failed = current === null && ask.error !== null ? asked : null;
  const start = (question: string, shown: string) => {
    follows.current = true;
    setAsked({ question, shown });
    void ask.start(question, shown);
  };

  return (
    <>
      <section
        ref={box}
        aria-label={t('Conversation')}
        aria-live="polite"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to be able to reach it
        tabIndex={0}
        className="relative flex min-h-[160px] flex-1 flex-col gap-6 overflow-y-auto p-4 -outline-offset-2"
        onWheel={letGo}
        onTouchMove={letGo}
        onKeyDown={letGo}
        onPointerDown={letGo}
      >
        {exchanges.length === 0 && !current && !failed && (
          <p className="m-auto max-w-[34ch] text-center text-mute">
            {t('Ask something, or start with one of the buttons below.')}
          </p>
        )}
        {exchanges.map((exchange, index) => (
          <div
            key={index}
            ref={current || failed || index < exchanges.length - 1 ? undefined : lastQuestion}
            className="flex flex-col gap-3"
          >
            <Told exchange={exchange} subject={subject} onSelect={onSelect} />
          </div>
        ))}
        {current && (
          <div ref={lastQuestion} className="flex flex-col gap-3">
            <Asked text={current.question} />
            {current.title && <strong className="text-lg leading-snug font-semibold">{current.title}</strong>}
            <p className="m-0 whitespace-pre-wrap">{current.answer || t('Reading the session…')}</p>
          </div>
        )}
        {failed && (
          <div ref={lastQuestion} className="flex flex-col items-start gap-3">
            <Asked text={failed.shown} />
            <Problem text={ask.error} />
            <Button onClick={() => start(failed.question, failed.shown)}>{t('Ask again')}</Button>
          </div>
        )}
      </section>
      <div className="flex shrink-0 flex-col gap-2.5 border-t border-line px-4 pt-3 pb-4">
        {model ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(ASKS) as Ask[]).map((one) => (
                <button
                  key={one}
                  type="button"
                  disabled={ask.busy}
                  className="rounded-md border border-edge bg-panel px-2.5 py-1.5 text-sm hover:bg-raised"
                  onClick={() => start(ASKS[one], names[one])}
                >
                  {names[one]}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (text.trim() && !ask.busy) start(text.trim(), text.trim());
              }}
            >
              <input
                className="field"
                aria-label={t('Your question')}
                placeholder={t('Ask anything about this traffic')}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              {current ? (
                <Button onClick={() => running.current?.abort()}>{t('Stop')}</Button>
              ) : (
                <Button type="submit" look="primary" disabled={text.trim() === ''}>
                  {t('Ask')}
                </Button>
              )}
            </form>
            <Shared subject={subject} selected={selected} last={talk?.shared ?? null} />
          </>
        ) : (
          <Link to="." search={{ settings: 'ai' }} className={buttonClass('primary', 'self-start')}>
            {t('Set up AI to go on')}
          </Link>
        )}
        {talk && exchanges.length > 0 && <Kept session={session} saved={talk.saved} />}
        <Problem text={notSaved ? 'The last answer could not be saved in the recording.' : null} />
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

/** Where the conversation is, and how to keep it with the session. */
function Kept({ session, saved }: { session: ConnectionSnapshot | null; saved: string | null }) {
  const t = useText();
  const isPublic = useLive((live) => live.session?.mode === 'public');
  const save = useAction(async () => session && saveTalk(session));
  if (isPublic) return null;
  if (!session || session.recording)
    return <span className="text-sm text-mute">{t('This chat is saved with the recording.')}</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" role="status">
      {saved ? (
        <>
          <span className="text-mute">{t('Session and chat saved.')}</span>
          <Link to="/recordings/$id" params={{ id: saved }} className="text-received underline">
            {t('Open the recording')}
          </Link>
        </>
      ) : (
        <Button disabled={save.busy} onClick={() => save.start()}>
          {t('Save the session with this chat')}
        </Button>
      )}
      <Problem text={save.error} />
    </div>
  );
}

/** What was sent with the last answer or, before the first one, what would be sent now. */
function Shared({
  subject,
  selected,
  last,
}: {
  subject: Subject;
  selected: number | null;
  last: Context | null;
}) {
  const t = useText();
  const [open, setOpen] = useState(false);
  // Not on every message that arrives: it is a preview, and the real one is made when asking.
  const next = useMemo(
    () => (last || !open ? null : buildContext(subject.about, subject.list.items, selected)),
    [last, open, subject, selected],
  );
  const context = last ?? next;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="flex-1 text-mute">
          {last
            ? t('Messages shared: {n}. Secrets hidden: {hidden}.', {
                n: last.messages,
                hidden: last.hidden,
              })
            : t('Each question shares the last messages of this session, without its secrets.')}
        </span>
        <button
          type="button"
          aria-expanded={open}
          className="py-1 text-received underline"
          onClick={() => setOpen(!open)}
        >
          {open ? t('Hide') : t('See what')}
        </button>
      </div>
      {open && context && (
        <Text label={t('What is shared')} text={context.text} className="field max-h-[140px]" />
      )}
    </div>
  );
}

function Told({
  exchange: { question, answer },
  subject,
  onSelect,
}: {
  exchange: Exchange;
  subject: Subject;
  onSelect: (seq: number) => void;
}) {
  const t = useText();
  // One that is not there cannot be opened. It could also be invented.
  const { items } = subject.list;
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
        <div className="overflow-hidden rounded-lg border border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line py-1.5 pr-1.5 pl-3">
            <span className="flex-1 font-medium">{titles[answer.kind]}</span>
            <Use answer={answer} session={subject.session} />
          </div>
          <pre className="m-0 bg-page p-3 font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            {answer.content}
          </pre>
        </div>
      )}
    </>
  );
}

function Use({ answer, session }: { answer: Answer; session: ConnectionSnapshot | null }) {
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
    } else if (session) {
      draft(session.id, { ...EMPTY, data: content, name: answer.name });
      document.getElementById('composer')?.scrollIntoView({ block: 'nearest' });
      setDone(true);
    }
  });
  const canSend = session !== null && session.proxy === null && session.config.protocol !== 'sse';
  return (
    <>
      {kind === 'report' || (kind === 'message' && !canSend) ? (
        <CopyButton text={content} label={kind === 'report' ? t('Copy as bug report') : t('Copy')} />
      ) : (
        <Button disabled={act.busy} onClick={() => act.start()}>
          {kind === 'scenario'
            ? t('Save scenario')
            : kind === 'mock'
              ? t('Create mock')
              : t('Put in the editor')}
        </Button>
      )}
      <span role="status" className="basis-full text-sm text-mute empty:hidden">
        {done && t('In the editor. Nothing was sent.')}
      </span>
      <Problem text={act.error} />
    </>
  );
}
