import {
  type Environment,
  environmentSchema,
  type SavedConnection,
  savedConnectionSchema,
} from '@socket-tester/schema';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { formatSize, useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Problem, useAction } from '../ui/controls.tsx';
import { Row } from './settings.tsx';

const backupSchema = z.object({
  app: z.literal('socket-tester'),
  version: z.literal(2),
  saved: z.array(savedConnectionSchema),
  environments: z.array(environmentSchema),
});

export function DataSettings() {
  const t = useText();
  const workspace = useLive((state) => state.workspace);
  const mode = useLive((state) => state.session?.mode);
  const recordings = useLive((state) => state.recordings);
  const picker = useRef<HTMLInputElement>(null);
  const add = useAction(async (file: File) => {
    setDone(null);
    await api.addRecording(file);
    setDone(t('Recording added.'));
  });
  const input = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useAction(async (file: File) => {
    setDone(null);
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not a Socket Tester backup.');
    }
    const backup = backupSchema.safeParse(data);
    if (!backup.success) throw new Error('That file is not a Socket Tester backup.');
    const { saved, environments } = backup.data;
    for (const one of saved) await api.save(one);
    for (const one of environments) await api.saveEnvironment(one);
    setDone(t('Added {n} connections and {m} environments.', { n: saved.length, m: environments.length }));
  });
  if (!workspace) return null;
  const count = workspace.saved.length;
  return (
    <>
      <Row
        label={t('Saved connections')}
        help={
          mode === 'public'
            ? t('On this server they are only kept while you use it. Export them to keep them.')
            : t('One file each in the collections folder of the server, ready for Git.')
        }
      >
        <span className="font-mono text-sm">{count}</span>
      </Row>
      {mode !== 'public' && (
        <Row
          label={t('Recordings')}
          help={t('{n} recordings, {size}. One file each in the recordings folder.', {
            n: recordings.length,
            size: formatSize(recordings.reduce((sum, one) => sum + one.size, 0)),
          })}
        >
          <input
            ref={picker}
            type="file"
            accept=".jsonl"
            aria-label={t('Add a recording')}
            className="hidden"
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              if (file) void add.start(file);
              event.target.value = '';
            }}
          />
          <Button disabled={add.busy} onClick={() => picker.current?.click()}>
            {t('Add a recording')}
          </Button>
        </Row>
      )}
      <Row
        label={t('Export everything')}
        help={t('One file with your connections and variables, without the secrets.')}
      >
        <Button onClick={() => download(workspace.saved, workspace.environments)}>{t('Export')}</Button>
      </Row>
      <Row label={t('Import a file')} help={t('Adds what is inside. Nothing you have is replaced.')}>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          aria-label={t('Import a file')}
          className="hidden"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            if (file) void load.start(file);
            event.target.value = '';
          }}
        />
        <Button disabled={load.busy} onClick={() => input.current?.click()}>
          {t('Choose file')}
        </Button>
      </Row>
      <p role="status" className="m-0 text-mute">
        {done}
      </p>
      <Problem text={load.error ?? add.error} />
    </>
  );
}

function download(saved: SavedConnection[], environments: Environment[]): void {
  const backup = {
    app: 'socket-tester',
    version: 2,
    saved: saved.map(({ id: _, ...one }) => one),
    environments: environments.map(({ name, variables }) => ({
      name,
      variables: variables.map(({ name, secret, value }) => ({ name, secret, value: value ?? '' })),
    })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `socket-tester-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
