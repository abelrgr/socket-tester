import './lib/no-eval.ts';
import './styles.css';
import { createRootRoute, createRoute, createRouter, Navigate, RouterProvider } from '@tanstack/react-router';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { loadSession, useLive } from './lib/live.ts';
import { useText } from './lib/text.ts';
import { Compare } from './screens/compare.tsx';
import { Docs } from './screens/docs.tsx';
import { Load } from './screens/load.tsx';
import { MockScreen, Mocks } from './screens/mocks.tsx';
import { MyApp } from './screens/my-app.tsx';
import { NewConnection } from './screens/new-connection.tsx';
import { Recording } from './screens/recording.tsx';
import { ScenarioScreen, Scenarios } from './screens/scenarios.tsx';
import { isSection, type Section } from './screens/settings.tsx';
import { TestServers } from './screens/test-servers.tsx';
import { TokenSetup } from './screens/token-setup.tsx';
import { Unlock } from './screens/unlock.tsx';
import { SessionScreen } from './session/session-screen.tsx';
import { Shell } from './shell.tsx';
import { Button } from './ui/button.tsx';

/** Settings is a part of the address, so it can be linked to and Back closes it. */
const root = createRootRoute({
  component: Gate,
  validateSearch: (search: Record<string, unknown>): { settings?: Section } =>
    isSection(search.settings) ? { settings: search.settings } : {},
  notFoundComponent: () => <Navigate to="/" replace />,
});

function Gate() {
  const t = useText();
  const { session, ready } = useLive();
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    loadSession().catch(() => setFailed(true));
  };
  useEffect(load, []);
  if (failed) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="m-0 text-lg">{t('Socket Tester is not answering. Is it running?')}</p>
        <Button onClick={load}>{t('Try again')}</Button>
      </main>
    );
  }
  if (session && !session.signedIn) return <Unlock />;
  // Usually a few milliseconds, too short for a spinner to help.
  return ready ? <Shell /> : null;
}

/** The last session if there is one, or the place to start. */
function Home() {
  const last = useLive((state) => [...state.connections.keys()].at(-1));
  return last ? (
    <Navigate to="/sessions/$id" params={{ id: last }} replace />
  ) : (
    <Navigate to="/new" replace />
  );
}

const at = <P extends string>(path: P, component: () => React.ReactNode) =>
  createRoute({ getParentRoute: () => root, path, component });

export const newRoute = createRoute({
  getParentRoute: () => root,
  path: '/new',
  component: NewConnection,
  validateSearch: (search: Record<string, unknown>): { saved?: string; url?: string } => ({
    ...(typeof search.saved === 'string' && { saved: search.saved }),
    ...(typeof search.url === 'string' && { url: search.url }),
  }),
});

const loadRoute = createRoute({
  getParentRoute: () => root,
  path: '/load',
  component: Load,
  validateSearch: (search: Record<string, unknown>): { scenario?: string } =>
    typeof search.scenario === 'string' ? { scenario: search.scenario } : {},
});

const router = createRouter({
  routeTree: root.addChildren([
    at('/', Home),
    at('/sessions/$id', SessionScreen),
    newRoute,
    at('/test-servers', TestServers),
    at('/token', TokenSetup),
    at('/my-app', MyApp),
    at('/recordings/$id', Recording),
    at('/recordings/$id/compare', Compare),
    at('/scenarios', Scenarios),
    at('/scenarios/$id', ScenarioScreen),
    at('/mocks', Mocks),
    at('/mocks/$id', MockScreen),
    loadRoute,
    at('/docs/$page', Docs),
  ]),
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
