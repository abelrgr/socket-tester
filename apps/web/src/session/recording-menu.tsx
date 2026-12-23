import { Menu } from '@base-ui/react/menu';
import type { RecordingInfo } from '@socket-tester/schema';
import { useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field, Modal, Problem, useAction } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';

const item =
  'block w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left no-underline outline-none data-disabled:cursor-default data-disabled:text-mute data-highlighted:bg-raised';

/** What can be done with a recording from the list, without opening it. */
export function RecordingMenu({ recording, isOpen }: { recording: RecordingInfo; isOpen: boolean }) {
  const { id, name, isActive } = recording;
  const t = useText();
  const navigate = useNavigate();
  const [isRenaming, setIsRenaming] = useState(false);
  const remove = useAction(async () => {
    if (!confirm(t('Delete {name}? This cannot be undone.', { name }))) return;
    await api.removeRecording(id);
    if (isOpen) await navigate({ to: '/' });
  });
  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          aria-label={t('Options for {name}', { name })}
          className="flex shrink-0 rounded-md p-1.5 text-mute hover:bg-raised hover:text-ink data-popup-open:bg-raised data-popup-open:text-ink"
        >
          <Icon name="more" size={16} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={4} align="end" className="z-10">
            <Menu.Popup className="min-w-[180px] rounded-lg border border-line bg-panel p-1 shadow-[0_14px_36px_rgb(0_0_0/0.3)] outline-none">
              {/* While it is written, its name cannot change. */}
              <Menu.Item className={item} disabled={isActive} onClick={() => setIsRenaming(true)}>
                {t('Rename')}
                {isActive && <span className="block text-xs">{t('When you stop recording')}</span>}
              </Menu.Item>
              <Menu.LinkItem className={item} href={api.recordingFile(id)} download closeOnClick>
                {t('Download')}
              </Menu.LinkItem>
              <Menu.Item className={`${item} text-bad`} onClick={() => void remove.start()}>
                {t('Delete')}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {remove.error && (
        <div className="basis-full px-2 text-sm">
          <Problem text={remove.error} />
        </div>
      )}
      {isRenaming && <Rename id={id} name={name} onClose={() => setIsRenaming(false)} />}
    </>
  );
}

function Rename({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const t = useText();
  const [text, setText] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const save = useAction(async () => {
    if (text.trim() !== name) await api.renameRecording(id, text.trim());
    onClose();
  });
  return (
    <Modal title={t('Rename the recording')} open onClose={onClose} startAt={field}>
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save.start();
        }}
      >
        <Field
          ref={field}
          label={t('Name')}
          required
          maxLength={100}
          value={text}
          // Ready to write another one on top.
          onFocus={(event) => event.target.select()}
          onChange={(event) => setText(event.target.value)}
        />
        <Problem text={save.error} />
        <div className="flex gap-2">
          <Button type="submit" look="primary" disabled={save.busy || text.trim() === ''}>
            {t('Save')}
          </Button>
          <Button onClick={onClose}>{t('Cancel')}</Button>
        </div>
      </form>
    </Modal>
  );
}
