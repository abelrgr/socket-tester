import { useState } from 'react';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field } from '../ui/controls.tsx';
import { setKey } from './state.ts';

/** The same in the panel and in Settings. */
export function KeyForm() {
  const t = useText();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const key = text.trim();
        // A wrong paste is seen here. If the key works, only Anthropic knows.
        if (!/^sk-ant-\S{10,}$/.test(key)) return setError(t('A key of Anthropic starts with sk-ant-.'));
        setKey(key);
      }}
    >
      <Field
        label={t('Your Anthropic API key')}
        type="password"
        placeholder="sk-ant-..."
        required
        value={text}
        error={error}
        onChange={(event) => {
          setText(event.target.value);
          setError(undefined);
        }}
      />
      <Button type="submit" look="primary" className="self-start">
        {t('Use key')}
      </Button>
      <span className="text-sm text-mute">
        {t(
          'It goes from this tab straight to Anthropic and never reaches this server. Closing or reloading the tab forgets it. Usage is billed to your Anthropic account.',
        )}
      </span>
    </form>
  );
}
