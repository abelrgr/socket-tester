import { Dialog } from '@base-ui/react/dialog';
import { Switch } from '@base-ui/react/switch';
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useText } from '../lib/text.ts';
import { Button } from './button.tsx';
import { Icon } from './icon.tsx';

const option =
  'cursor-pointer rounded-md border border-edge bg-panel px-3 py-[7px] hover:bg-raised has-checked:border-received has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-received';

/** A few choices side by side. They are radio buttons, so the arrow keys work. */
export function Choice<T extends string>({
  label,
  hideLabel = false,
  options,
  value,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className={hideLabel ? 'sr-only' : 'mb-2 p-0 font-medium'}>{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([key, text]) => (
          <label key={key} className={option}>
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={key === value}
              onChange={() => onChange(key)}
            />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The same look, for when more than one can be chosen. */
export function Choices<T extends string>({
  label,
  options,
  values,
  onChange,
  children,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  values: readonly T[];
  onChange: (values: T[]) => void;
  children?: ReactNode;
}) {
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-2 p-0 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([key, text]) => (
          <label key={key} className={`${option} flex items-center gap-2`}>
            <input
              type="checkbox"
              className="m-0 size-4 accent-received-fill outline-none"
              checked={values.includes(key)}
              // In the order of the list, whatever the order they were pressed in.
              onChange={({ target }) =>
                onChange(
                  options
                    .map(([one]) => one)
                    .filter((one) => (one === key ? target.checked : values.includes(one))),
                )
              }
            />
            {text}
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

export function Toggle({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Switch.Root
      aria-label={label}
      checked={on}
      onCheckedChange={onChange}
      className="flex h-[26px] w-11 shrink-0 cursor-pointer rounded-full border border-edge bg-page p-[3px] data-checked:justify-end data-checked:bg-received-fill"
    >
      <Switch.Thumb className="block size-[18px] rounded-full bg-ink data-checked:bg-on-received" />
    </Switch.Root>
  );
}

export function Field({
  label,
  help,
  error,
  children,
  ...input
}: {
  label: string;
  help?: ReactNode;
  error?: string | undefined;
  children?: ReactNode;
} & ComponentProps<'input'>) {
  const id = useId();
  const note = error ?? help;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children ?? (
        <input
          id={id}
          className="field"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          {...input}
        />
      )}
      {note && (
        <span id={`${id}-note`} className={`text-sm ${error ? 'text-bad' : 'text-mute'}`}>
          {note}
        </span>
      )}
    </div>
  );
}

export function Select<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={label}
      className="field w-auto"
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}

export function Modal({
  title,
  open,
  onClose,
  wide = false,
  startAt,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  wide?: boolean;
  /** Where the cursor goes when it opens. Without it, to the first thing. */
  startAt?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const t = useText();
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-20 bg-black/65" />
        <Dialog.Popup
          {...(startAt && { initialFocus: startAt })}
          className={`fixed top-1/2 left-1/2 z-20 flex max-h-[calc(100dvh-24px)] w-[calc(100vw-24px)] -translate-1/2 flex-col overflow-hidden rounded-[10px] border border-line bg-panel ${wide ? 'max-w-[900px]' : 'max-w-[480px]'}`}
        >
          <div className="flex items-center border-b border-line py-2 pr-2.5 pl-5">
            <Dialog.Title className="m-0 flex-1 text-[15px] font-semibold">{title}</Dialog.Title>
            <Dialog.Close aria-label={t('Close')} className="flex rounded-md p-2.5 hover:bg-raised">
              <Icon name="close" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const t = useText();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2_000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      onClick={() =>
        copy(text).then(
          () => setState('copied'),
          () => setState('failed'),
        )
      }
    >
      <span aria-live="polite">
        {state === 'copied' ? t('Copied') : state === 'failed' ? t('Could not copy') : (label ?? t('Copy'))}
      </span>
    </Button>
  );
}

/** The modern way only exists over HTTPS or on localhost, and this app is often opened by its address. */
async function copy(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  (document.querySelector('[role=dialog]') ?? document.body).append(area);
  area.select();
  const done = document.execCommand('copy');
  area.remove();
  if (!done) throw new Error('not copied');
}

/** Runs something that can fail, and keeps the reason to show it next to the button. */
export function useAction<A extends unknown[]>(run: (...args: A) => Promise<unknown>) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const latest = useRef(run);
  latest.current = run;
  const start = useCallback(async (...args: A): Promise<boolean> => {
    setState({ busy: true, error: null });
    try {
      await latest.current(...args);
      setState({ busy: false, error: null });
      return true;
    } catch (error) {
      setState({ busy: false, error: (error as Error).message });
      return false;
    }
  }, []);
  return { ...state, start };
}

export function Problem({ text }: { text: string | null }) {
  const t = useText();
  if (!text) return null;
  return (
    <p role="alert" className="m-0 text-bad">
      {t(text)}
    </p>
  );
}

/** For what can take a while to arrive. */
export function Loading({ text }: { text: string }) {
  return (
    <p role="status" className="m-0 flex items-center gap-3 text-mute">
      <span
        aria-hidden="true"
        className="size-5 shrink-0 motion-safe:animate-spin rounded-full border-2 border-line border-t-received"
      />
      {text}
    </p>
  );
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-lg border border-line bg-panel p-5 ${className}`}>
      {children}
    </section>
  );
}
