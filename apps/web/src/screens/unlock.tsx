import { useState } from 'react';
import { api } from '../lib/api.ts';
import { loadSession } from '../lib/live.ts';
import { useText } from '../lib/text.ts';
import { Button } from '../ui/button.tsx';
import { Field, Problem, useAction } from '../ui/controls.tsx';
import { Logo } from '../ui/icon.tsx';

export function Unlock() {
  const t = useText();
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const enter = useAction(async () => {
    await api.signIn(password, remember);
    await loadSession();
  });
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 px-5 py-8">
      <Logo size={76} />
      <div className="text-center">
        <h1 className="m-0 mb-1.5 text-[26px] font-semibold">Socket Tester</h1>
        <p className="m-0 text-mute">{t('This server is protected with a password.')}</p>
      </div>
      <form
        className="flex w-full max-w-[380px] flex-col gap-4.5 rounded-lg border border-line bg-panel p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void enter.start();
        }}
      >
        {/* Password managers look for a user name to save the password with. */}
        <input type="text" name="username" autoComplete="username" value="socket-tester" readOnly hidden />
        <Field
          label={t('Password')}
          type="password"
          name="password"
          autoComplete="current-password"
          autoFocus
          required
          className="field py-3"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <label className="flex items-center gap-2.5">
          <input
            type="checkbox"
            className="accent-received-fill"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          {t('Remember this browser for 30 days')}
        </label>
        <Problem text={enter.error} />
        <Button type="submit" look="primary" className="py-3" disabled={enter.busy}>
          {t('Open Socket Tester')}
        </Button>
      </form>
      <details className="w-full max-w-[380px] text-sm">
        <summary className="text-center text-mute">{t('I installed this server and forgot it')}</summary>
        <p className="mt-3 mb-2">
          {t('Run this where Docker is installed. It prints a new password and signs everyone out.')}
        </p>
        <code className="block rounded-md border border-line bg-panel px-3 py-2.5 font-mono [overflow-wrap:anywhere]">
          docker compose exec app socket-tester password --new
        </code>
      </details>
    </main>
  );
}
