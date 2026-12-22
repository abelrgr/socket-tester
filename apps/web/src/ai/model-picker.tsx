import { Combobox } from '@base-ui/react/combobox';
import { useId, useMemo, useState } from 'react';
import { useText } from '../lib/text.ts';
import { Icon } from '../ui/icon.tsx';
import type { Model } from './ask.ts';

const contains = ({ id, name }: Model, query: string) => {
  const text = `${id} ${name}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/** A list to choose from that can be searched, because some providers have hundreds of models. */
export function ModelPicker({
  models,
  value,
  onChange,
  help,
}: {
  models: Model[];
  value: string;
  onChange: (id: string) => void;
  help: string;
}) {
  const t = useText();
  const id = useId();
  const [text, setText] = useState(value);
  // Nothing works until one is chosen, so the list is there from the start.
  const [startsOpen] = useState(value === '' && models.length > 0);
  const typed = text.trim();
  // Lists are not always complete, so what is typed can be chosen too.
  const items = useMemo(
    () =>
      typed === '' || models.some((one) => one.id === typed) ? models : [...models, { id: typed, name: '' }],
    [models, typed],
  );
  const selected = useMemo(
    () => (value ? (models.find((one) => one.id === value) ?? { id: value, name: value }) : null),
    [models, value],
  );
  return (
    <Combobox.Root
      items={items}
      value={selected}
      onValueChange={(next: Model | null) => next && onChange(next.id)}
      onInputValueChange={setText}
      itemToStringLabel={(one: Model) => one.id}
      isItemEqualToValue={(a: Model, b: Model) => a.id === b.id}
      filter={contains}
      autoHighlight
      defaultOpen={startsOpen}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="font-medium">
          {t('Model')}
        </label>
        <Combobox.InputGroup className="relative">
          <Combobox.Input
            id={id}
            autoFocus={startsOpen}
            aria-describedby={`${id}-note`}
            className="field pr-10"
            placeholder={t('Choose a model')}
            spellCheck={false}
          />
          <Combobox.Trigger
            aria-label={t('Show the models')}
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-md hover:bg-raised"
          >
            <Icon name="chevron" size={14} />
          </Combobox.Trigger>
        </Combobox.InputGroup>
        <span id={`${id}-note`} className="text-sm text-mute">
          {help}
        </span>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="z-30">
          <Combobox.Popup className="w-(--anchor-width) min-w-[260px] rounded-lg border border-line bg-panel shadow-[0_14px_36px_rgb(0_0_0/0.3)]">
            <Combobox.Empty className="px-3 py-2 text-sm text-mute empty:hidden">
              {t('Type the name of a model.')}
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(300px,var(--available-height))] overflow-y-auto p-1 empty:hidden">
              {(one: Model) => (
                <Combobox.Item
                  key={one.id}
                  value={one}
                  className="cursor-pointer rounded-md px-2.5 py-1.5 [overflow-wrap:anywhere] data-highlighted:bg-raised data-selected:font-semibold"
                >
                  {one.name === '' ? (
                    t('Use "{name}"', { name: one.id })
                  ) : (
                    <>
                      <span className="block">{one.name}</span>
                      {one.name !== one.id && (
                        <span className="block font-mono text-xs font-normal text-mute">{one.id}</span>
                      )}
                    </>
                  )}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
