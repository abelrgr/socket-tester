/** The same files people read on GitHub, in the docs folder. */
const files = import.meta.glob<string>('../../../../docs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Order and groups. A page appears here once what it explains works. */
const GROUPS: Record<string, string[]> = {
  Start: ['first-connection', 'docker', 'local-server'],
  Guides: [
    'own-app',
    'token',
    'recordings',
    'scenarios',
    'mock-servers',
    'load-tests',
    'ai',
    'agents',
    'message-queues',
    'amqp-server',
  ],
  'Fix a problem': ['does-not-connect', 'disconnects'],
  Reference: ['command-line', 'api', 'server-settings'],
};

export interface Page {
  id: string;
  group: string;
  title: string;
  text: string;
}

export const PAGES: Page[] = Object.entries(GROUPS).flatMap(([group, ids]) =>
  ids.map((id) => {
    const text = files[`../../../../docs/${id}.md`];
    const title = /^# (.+)$/m.exec(text ?? '')?.[1];
    if (!text || !title) throw new Error(`docs/${id}.md is missing or has no title`);
    return { id, group, title, text };
  }),
);

/** Pages that have all the words, best first: the ones with the words in the title. */
export function search(query: string): Page[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = PAGES.filter((page) => words.every((word) => page.text.toLowerCase().includes(word)));
  const inTitle = (page: Page) => words.every((word) => page.title.toLowerCase().includes(word));
  return found.toSorted((a, b) => Number(inTitle(b)) - Number(inTitle(a)));
}
