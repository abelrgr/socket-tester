import { change, MODES, type Mode, THEMES, useSettings } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { Choice } from './controls.tsx';

const NAMES = { signal: 'Signal', grove: 'Grove', dusk: 'Dusk' };
const MODE_NAMES: Record<Mode, string> = { light: 'Light', dark: 'Dark', system: 'System' };
/** Up is sent and down is received, as in the timeline. */
const BARS = [34, -26, -40, 22, -32];

export function ThemeCards({ height }: { height: number }) {
  const t = useText();
  const theme = useSettings((state) => state.theme);
  return (
    <fieldset className="m-0 grid grid-cols-3 gap-2 border-0 p-0">
      <legend className="sr-only">{t('Theme')}</legend>
      {THEMES.map((name) => (
        <label
          key={name}
          className="flex cursor-pointer flex-col gap-1.5 rounded-lg border border-line bg-panel p-1.5 text-center text-sm font-medium has-checked:border-received has-checked:bg-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-received"
        >
          <input
            type="radio"
            name="theme"
            className="sr-only"
            checked={theme === name}
            onChange={() => change({ theme: name })}
          />
          <span
            data-theme={name}
            aria-hidden="true"
            style={{ height }}
            className="flex items-center justify-center gap-1 rounded-[5px] border border-line bg-page"
          >
            {BARS.map((size) => (
              <span
                key={size}
                style={{ height: `${Math.abs(size)}%` }}
                className={`w-1.5 ${size > 0 ? '-translate-y-1/2 bg-sent-fill' : 'translate-y-1/2 bg-received-fill'}`}
              />
            ))}
          </span>
          {NAMES[name]}
        </label>
      ))}
    </fieldset>
  );
}

export function ModeChoice() {
  const t = useText();
  const mode = useSettings((state) => state.mode);
  return (
    <Choice
      label={t('Mode')}
      hideLabel
      options={MODES.map((one) => [one, t(MODE_NAMES[one])] as const)}
      value={mode}
      onChange={(next) => change({ mode: next })}
    />
  );
}
