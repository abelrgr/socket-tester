import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useText } from '../lib/text.ts';
import type { Model } from './ask.ts';

const contains = ({ id, name }: Model, query: string) => {
  const text = `${id} ${name}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/** A list that can be searched, because some providers have hundreds of models. */
export function ModelList({
  models,
  value,
  inUse,
  note,
  startHere,
  onChange,
}: {
  models: Model[];
  value: string;
  /** The one that answers now, if it is in this list. */
  inUse: string | null;
  note: string;
  /** Puts the cursor in the search, when choosing is what comes next. */
  startHere: boolean;
  onChange: (id: string) => void;
}) {
  const t = useText();
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const shown = useMemo(() => {
    const known = (name: string) => models.some((one) => one.id === name);
    if (typed === '') return value === '' || known(value) ? models : [{ id: value, name: value }, ...models];
    const found = models.filter((one) => contains(one, typed));
    // Lists are not always complete, so what is typed can be chosen too.
    return known(typed) ? found : [...found, { id: typed, name: '' }];
  }, [models, typed, value]);
  // The chosen one can be far down in a long list.
  useEffect(() => {
    const row = list.current?.querySelector('input:checked')?.closest('label');
    if (list.current && row) list.current.scrollTop = row.offsetTop - list.current.clientHeight / 2;
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <label htmlFor={id} className="font-medium">
          {t('Model')}
        </label>
        <span id={`${id}-note`} className="text-sm text-mute">
          {note}
        </span>
      </div>
      <div className="overflow-hidden rounded-md border border-edge bg-page">
        <input
          id={id}
          type="search"
          className="w-full border-b border-line bg-transparent px-3 py-2.5 font-mono text-sm -outline-offset-2"
          placeholder={t('Search, or type the name of another one')}
          aria-describedby={`${id}-note`}
          autoComplete="off"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: only after adding a key, and this is the next step
          autoFocus={startHere}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            const [first] = shown;
            if (event.key !== 'Enter' || typed === '' || !first) return;
            event.preventDefault();
            onChange(first.id);
          }}
        />
        <div
          ref={list}
          role="radiogroup"
          aria-label={t('Models')}
          className="relative max-h-[188px] overflow-y-auto"
        >
          {shown.map((one) => (
            <label
              key={one.id}
              className="relative flex min-h-[47px] cursor-pointer items-center gap-3 px-3 py-1 hover:bg-raised has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-received"
            >
              <input
                type="radio"
                name={id}
                className="peer sr-only"
                checked={one.id === value}
                onChange={() => onChange(one.id)}
              />
              <span
                aria-hidden="true"
                className="size-4 shrink-0 rounded-full border border-edge peer-checked:border-[5px] peer-checked:border-received"
              />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block font-medium">
                  {one.name === '' ? t('Use "{name}"', { name: one.id }) : one.name}
                </span>
                {one.name !== '' && one.name !== one.id && (
                  <span className="block font-mono text-xs text-mute">{one.id}</span>
                )}
              </span>
              {one.id === inUse && <span className="text-xs font-medium text-received">{t('In use')}</span>}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
