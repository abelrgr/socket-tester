import type { ConnectionConfig, MessageRecord } from '@socket-tester/schema';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Assistant } from '../ai/assistant.tsx';
import { loadTalk } from '../ai/state.ts';
import { api } from '../lib/api.ts';
import { putMock, useLive } from '../lib/live.ts';
import { MessageList } from '../lib/messages.ts';
import { PROTOCOLS } from '../lib/protocols.ts';
import { useSettings } from '../lib/settings.ts';
import { formatNumber, formatSize, useText } from '../lib/text.ts';
import { MessageBrowser } from '../session/message-browser.tsx';
import { MessageDetail } from '../session/message-detail.tsx';
import { Sidebar } from '../session/sidebar.tsx';
import { Button, buttonClass } from '../ui/button.tsx';
import { Problem, useAction } from '../ui/controls.tsx';

const PAGE = 1_000;
/** What fits comfortably in a browser. The file can be downloaded whole. */
const MAX_LOADED = 50_000;

export function Recording() {
  const { id } = useParams({ from: '/recordings/$id' });
  return <Loaded key={id} id={id} />;
}

function Loaded({ id }: { id: string }) {
  const t = useText();
  const navigate = useNavigate();
  const language = useSettings((state) => state.language);
  const info = useLive((state) => state.recordings.find((one) => one.id === id));
  const [list] = useState(() => new MessageList());
  const [header, setHeader] = useState<{ name: string; config: ConnectionConfig } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const load = useAction(async (isWanted: () => boolean) => {
    const first = await api.recording(id);
    if (isWanted()) setHeader(first);
    // What was asked is part of the recording, so it is shown with it.
    const chat = loadTalk(id).then((exchanges) => {
      if (isWanted() && exchanges.length > 0) setIsAsking(true);
    });
    for (
      let after = 0, page: MessageRecord[];
      isWanted() && list.items.length < MAX_LOADED;
      after = page.at(-1)?.seq ?? 0
    ) {
      page = await api.recordingMessages(id, after, PAGE);
      if (isWanted()) list.add(page, 0);
      if (page.length < PAGE) break;
    }
    await chat;
  });
  useEffect(() => {
    let isWanted = true;
    list.clear();
    void load.start(() => isWanted);
    return () => {
      isWanted = false;
    };
  }, [list, load.start]);
  const act = useAction(async (what: 'scenario' | 'mock' | 'delete') => {
    if (what === 'mock') {
      const made = await api.createMock({ name: name, recording: id });
      putMock(made);
      return navigate({ to: '/mocks/$id', params: { id: made.id } });
    }
    if (what === 'scenario') {
      const made = await api.createScenario({ name: name, recording: id });
      return navigate({ to: '/scenarios/$id', params: { id: made.id } });
    }
    if (!confirm(t('Delete {name}? This cannot be undone.', { name: name }))) return;
    await api.removeRecording(id);
    await navigate({ to: '/' });
  });
  // It can change its name while it is open.
  const name = info?.name ?? header?.name ?? id;
  const message = selected === null ? undefined : list.items.find((one) => one.seq === selected);

  return (
    <div className="flex h-full flex-wrap items-stretch max-lg:h-auto">
      <Sidebar current={id} />
      <main className="flex h-full min-w-0 flex-[999_1_560px] flex-col max-lg:h-auto">
        <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 truncate text-lg font-semibold">{name}</h1>
            <span className="min-w-0 flex-[1_1_160px] truncate text-sm text-mute">
              {info &&
                t('{protocol}, {n} messages, {size}', {
                  protocol: PROTOCOLS[info.protocol].name,
                  n: formatNumber(info.count, language),
                  size: formatSize(info.size),
                })}
            </span>
            <Button disabled={!header} aria-pressed={isAsking} onClick={() => setIsAsking(!isAsking)}>
              {t('Ask AI')}
            </Button>
            <a href={api.recordingFile(id)} download className={buttonClass()}>
              {t('Download')}
            </a>
            <Button disabled={act.busy} onClick={() => act.start('delete')}>
              {t('Delete')}
            </Button>
            <Button disabled={act.busy || !header} onClick={() => act.start('scenario')}>
              {t('Make a scenario')}
            </Button>
            {header?.config.protocol === 'websocket' && (
              <Button disabled={act.busy} onClick={() => act.start('mock')}>
                {t('Make a mock server')}
              </Button>
            )}
            <Link to="/recordings/$id/compare" params={{ id }} className={buttonClass('primary')}>
              {t('Compare with another server')}
            </Link>
          </div>
          <Problem text={act.error ?? load.error} />
          {info && info.count > MAX_LOADED && (
            <p className="m-0 text-mute">
              {t('Only the first {n} messages are shown. Download it to have all of them.', {
                n: formatNumber(MAX_LOADED, language),
              })}
            </p>
          )}
        </div>
        {header && (
          <MessageBrowser
            list={list}
            protocol={header.config.protocol}
            isStill
            selected={selected}
            onSelect={setSelected}
          />
        )}
      </main>
      {message && <MessageDetail list={list} message={message} onClose={() => setSelected(null)} />}
      {isAsking && header && (
        <Assistant
          subject={{
            id,
            about: { config: header.config, state: 'closed', steps: [], failure: null },
            list,
            session: null,
          }}
          selected={selected}
          onSelect={setSelected}
          onClose={() => setIsAsking(false)}
        />
      )}
    </div>
  );
}
