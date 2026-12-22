import { Link, Navigate, useNavigate, useParams } from '@tanstack/react-router';
import { Marked, type Token, type Tokens } from 'marked';
import { type MouseEvent, useMemo, useState } from 'react';
import { useText } from '../lib/text.ts';
import { buttonClass } from '../ui/button.tsx';
import { CopyButton } from '../ui/controls.tsx';
import { PAGES, search } from './docs-pages.ts';

const marked = new Marked();

export function Docs() {
  const t = useText();
  const { page: id } = useParams({ from: '/docs/$page' });
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const index = PAGES.findIndex((one) => one.id === id);
  const page = PAGES[index];
  const next = PAGES[index + 1];
  const found = useMemo(() => search(query), [query]);
  if (!page) return <Navigate to="/docs/$page" params={{ page: 'first-connection' }} replace />;
  const groups = [...new Set(PAGES.map((one) => one.group))];

  // The text comes from our own files. Links between them end in .md so they also work on GitHub.
  const onClick = (event: MouseEvent) => {
    const href = (event.target as Element).closest('a')?.getAttribute('href');
    const target = /^([\w-]+)\.md$/.exec(href ?? '')?.[1];
    if (!target || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    void navigate({ to: '/docs/$page', params: { page: target } });
  };

  return (
    <div className="flex min-h-full flex-wrap items-stretch">
      <aside className="flex flex-[1_1_270px] flex-col gap-4.5 border-r border-line px-4 py-6 max-md:border-r-0 max-md:border-b">
        <input
          type="search"
          aria-label={t('Search the documentation')}
          placeholder={t('Search')}
          className="field"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <nav aria-label={t('Documentation')} className="flex flex-col gap-4.5">
          {groups.map((group) => {
            const pages = found.filter((one) => one.group === group);
            if (pages.length === 0) return null;
            return (
              <div key={group} className="flex flex-col gap-0.5">
                <h2 className="m-0 mx-2.5 mb-1 text-sm font-medium text-mute">{group}</h2>
                {pages.map((one) => (
                  <Link
                    key={one.id}
                    to="/docs/$page"
                    params={{ page: one.id }}
                    className="rounded-md px-2.5 py-2 no-underline hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:font-semibold"
                  >
                    {one.title}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
        {found.length === 0 && (
          <p className="m-0 mx-2.5">
            {t('Nothing found. Try the exact error or a close code, such as 1006.')}
          </p>
        )}
      </aside>
      <main className="min-w-0 flex-[999_1_560px] px-6 py-10 max-sm:px-4 max-sm:py-6">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the links inside already work with the keyboard */}
        <article key={page.id} lang="en" className="prose-docs mx-auto max-w-[760px]" onClick={onClick}>
          <Blocks text={page.text} />
          {next && (
            <div className="mt-8 flex justify-end border-t border-line pt-4 text-base">
              <Link to="/docs/$page" params={{ page: next.id }} className={buttonClass('plain', 'text-ink!')}>
                {t('Next: {title}', { title: next.title })}
              </Link>
            </div>
          )}
        </article>
      </main>
    </div>
  );
}

/** Markdown, except that each block of code gets a button to copy it. */
function Blocks({ text }: { text: string }) {
  const tokens = useMemo(() => marked.lexer(text), [text]);
  return tokens.map((token: Token, index) => {
    if (token.type === 'code') return <Code key={index} text={(token as Tokens.Code).text} />;
    return <div key={index} dangerouslySetInnerHTML={{ __html: marked.parser([token]) }} />;
  });
}

function Code({ text }: { text: string }) {
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-line bg-panel py-3 pr-3 pl-4">
      <pre className="py-1.5 font-mono text-sm">{text}</pre>
      <CopyButton text={text} />
    </div>
  );
}
