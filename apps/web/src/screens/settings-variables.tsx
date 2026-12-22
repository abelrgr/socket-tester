import type { Environment } from '@socket-tester/schema';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useLive } from '../lib/live.ts';
import { change } from '../lib/settings.ts';
import { useText } from '../lib/text.ts';
import { useEnvironment } from '../shell.tsx';
import { Button } from '../ui/button.tsx';
import { Field, Problem, Select, useAction } from '../ui/controls.tsx';

interface Row {
  key: number;
  name: string;
  value: string;
  secret: boolean;
  /** It has a value on the server that the screen does not know. */
  kept: boolean;
}

export function VariableSettings() {
  const t = useText();
  const environments = useLive((state) => state.workspace?.environments) ?? [];
  const current = useEnvironment();
  const add = useAction(async () => {
    const { id } = await api.saveEnvironment({ name: t('New environment'), variables: [] });
    change({ environment: id });
  });
  if (!current) return null;
  return (
    <>
      <p className="m-0 mb-4 max-w-[64ch] text-mute">
        {t(
          'Write $NAME in an address, a header or a message, and it takes the value from the environment you choose.',
        )}{' '}
        <Link to="/token" className="text-received underline">
          {t('Get a token by itself')}
        </Link>
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          label={t('Environment')}
          options={environments.map((one) => [one.id, one.name] as const)}
          value={current.id}
          onChange={(id) => change({ environment: id })}
        />
        <Button disabled={add.busy} onClick={() => add.start()}>
          {t('Add environment')}
        </Button>
      </div>
      <Problem text={add.error} />
      <Editor
        key={current.id + JSON.stringify(current)}
        environment={current}
        isOnly={environments.length === 1}
      />
    </>
  );
}

let nextKey = 0;

function Editor({ environment, isOnly }: { environment: Environment; isOnly: boolean }) {
  const t = useText();
  const [name, setName] = useState(environment.name);
  const [rows, setRows] = useState<Row[]>(() =>
    environment.variables.map((one) => ({
      key: nextKey++,
      name: one.name,
      value: one.value ?? '',
      secret: one.secret,
      kept: one.secret,
    })),
  );
  const [done, setDone] = useState(false);
  const set = (key: number, part: Partial<Row>) => {
    setDone(false);
    setRows((before) => before.map((row) => (row.key === key ? { ...row, ...part } : row)));
  };
  const save = useAction(async () => {
    const variables = rows
      .filter((row) => row.name.trim() !== '')
      .map((row) => ({
        name: row.name.trim(),
        secret: row.secret,
        // Left out when nobody wrote a new one, and the server keeps the old value.
        ...(!(row.kept && row.value === '') && { value: row.value }),
      }));
    await api.saveEnvironment({ name, variables }, environment.id);
    setDone(true);
  });
  const remove = useAction(async () => {
    if (confirm(t('Delete {name}? This cannot be undone.', { name: environment.name }))) {
      await api.removeEnvironment(environment.id);
    }
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save.start();
      }}
    >
      <Field
        label={t('Name')}
        required
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 p-0 font-medium">{t('Variables')}</legend>
        {rows.map((row) => (
          <div key={row.key} className="flex flex-wrap items-center gap-2">
            <input
              aria-label={t('Variable name')}
              placeholder="TOKEN"
              className="field flex-[1_1_130px]"
              pattern="[A-Z][A-Z0-9_]*"
              title={t('Use capital letters, numbers and _, like ORDERS_TOKEN')}
              value={row.name}
              onChange={(event) => set(row.key, { name: event.target.value.toUpperCase(), kept: false })}
            />
            <input
              aria-label={t('Value of {name}', { name: row.name })}
              type={row.secret ? 'password' : 'text'}
              autoComplete="new-password"
              placeholder={row.kept ? t('Saved. Write to replace it') : t('Value')}
              className="field flex-[2_1_180px]"
              value={row.value}
              onChange={(event) => set(row.key, { value: event.target.value })}
            />
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-received-fill"
                checked={row.secret}
                onChange={(event) => set(row.key, { secret: event.target.checked })}
              />
              {t('Secret')}
            </label>
            <Button
              aria-label={t('Remove {name}', { name: row.name })}
              onClick={() => setRows((before) => before.filter((one) => one.key !== row.key))}
            >
              {t('Remove')}
            </Button>
          </div>
        ))}
        <Button
          className="self-start"
          onClick={() =>
            setRows((before) => [
              ...before,
              { key: nextKey++, name: '', value: '', secret: false, kept: false },
            ])
          }
        >
          {t('Add variable')}
        </Button>
      </fieldset>
      <p className="m-0 text-sm text-mute">
        {t('Secrets are never shown again, and they do not appear in the messages you see.')}
      </p>
      <Problem text={save.error ?? remove.error} />
      <div className="flex items-center gap-2">
        <Button type="submit" look="primary" disabled={save.busy}>
          {t('Save')}
        </Button>
        {!isOnly && (
          <Button disabled={remove.busy} onClick={() => remove.start()}>
            {t('Delete environment')}
          </Button>
        )}
        <span role="status" className="text-mute">
          {done && t('Saved')}
        </span>
      </div>
    </form>
  );
}
