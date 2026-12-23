import { Link } from '@tanstack/react-router';
import { useText } from '../lib/text.ts';

const look =
  'rounded-md border border-edge bg-panel px-3.5 py-2 font-medium no-underline hover:bg-raised aria-[current=page]:border-received aria-[current=page]:bg-raised';

export function ConnectTabs() {
  const t = useText();
  return (
    <nav aria-label={t('What to connect to')} className="flex flex-wrap gap-1">
      <Link to="/new" className={look}>
        {t('My server')}
      </Link>
      <Link to="/my-app" className={look}>
        {t('My app')}
      </Link>
      <Link to="/test-servers" className={look}>
        {t('Test servers')}
      </Link>
    </nav>
  );
}

export const page = 'mx-auto flex w-full max-w-[1240px] flex-col gap-6 px-6 py-10 max-sm:px-4 max-sm:py-6';
export const pageTitle = 'm-0 text-[30px] leading-tight font-semibold text-balance';
