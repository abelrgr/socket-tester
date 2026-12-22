import type {
  ConnectionSnapshot,
  Job,
  LiveCommand,
  LiveEvent,
  MockInfo,
  RecordingInfo,
  ScenarioInfo,
  Workspace,
} from '@socket-tester/schema';
import { create } from 'zustand';
import { api, type SessionInfo, whenSignedOut } from './api.ts';
import { MessageList } from './messages.ts';

/** How many old messages to ask for when a session is opened. */
const TAIL = 10_000;
const SIGNED_OUT = 4401;

interface LiveState {
  session: SessionInfo | null;
  /** True once the list of sessions arrived. */
  ready: boolean;
  online: boolean;
  connections: Map<string, ConnectionSnapshot>;
  workspace: Workspace | null;
  recordings: RecordingInfo[];
  scenarios: ScenarioInfo[];
  mocks: MockInfo[];
  /** Scenarios, comparisons and load tests started from this browser. */
  jobs: Map<string, Job>;
}

export const useLive = create<LiveState>()(() => ({
  session: null,
  ready: false,
  online: true,
  connections: new Map(),
  workspace: null,
  recordings: [],
  scenarios: [],
  mocks: [],
  jobs: new Map(),
}));

const lists = new Map<string, MessageList>();
const watching = new Map<string, number>();
let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let attempt = 0;
/** Sessions of a new connection, until all of them arrived. It replaces what we had, which may be old. */
let arriving: Map<string, ConnectionSnapshot> | null = null;

export function messagesOf(id: string): MessageList {
  let list = lists.get(id);
  if (!list) {
    list = new MessageList();
    lists.set(id, list);
  }
  return list;
}

export async function loadSession(): Promise<void> {
  const session = await api.session();
  useLive.setState({ session });
  if (session.signedIn) connect();
}

export async function loadWorkspace(): Promise<void> {
  useLive.setState({ workspace: await api.workspace() });
}

export async function loadLibrary(): Promise<void> {
  const [recordings, scenarios, mocks] = await Promise.all([api.recordings(), api.scenarios(), api.mocks()]);
  useLive.setState({ recordings, scenarios, mocks });
}

/** Also used with the answer of the request that started it. A later update may have come first. */
export function putJob(job: Job, isUpdate = false): void {
  useLive.setState(({ jobs }) => {
    if (!isUpdate && jobs.has(job.id)) return {};
    return { jobs: new Map(jobs).set(job.id, job) };
  });
}

/** Also used with the answer of a request, so the screen does not wait for the live update. */
export function putMock(mock: MockInfo): void {
  useLive.setState(({ mocks }) => ({
    mocks: mocks.some((one) => one.id === mock.id)
      ? mocks.map((one) => (one.id === mock.id ? mock : one))
      : [...mocks, mock],
  }));
}

function connect(): void {
  clearTimeout(retry);
  if (socket) return;
  const current = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/live`);
  socket = current;
  current.onopen = () => {
    attempt = 0;
    arriving = new Map();
    loadWorkspace().catch(() => {});
    loadLibrary().catch(() => {});
  };
  current.onmessage = ({ data }) => receive(JSON.parse(data as string) as LiveEvent);
  current.onclose = ({ code }) => {
    socket = null;
    if (code === SIGNED_OUT) return signedOut();
    if (!useLive.getState().session?.signedIn) return;
    useLive.setState({ online: false });
    const delay = Math.min(10_000, 500 * 2 ** attempt++) * (0.5 + Math.random() / 2);
    // Asking for the session first also notices a password that changed while we were away.
    retry = setTimeout(() => loadSession().catch(() => current.onclose?.({ code } as CloseEvent)), delay);
  };
}

export function signedOut(): void {
  clearTimeout(retry);
  socket?.close();
  socket = null;
  lists.clear();
  const { session } = useLive.getState();
  useLive.setState({
    session: session && { ...session, signedIn: false },
    ready: false,
    connections: new Map(),
    workspace: null,
    recordings: [],
    scenarios: [],
    mocks: [],
    jobs: new Map(),
  });
}
whenSignedOut(signedOut);

function receive(event: LiveEvent): void {
  if (event.type === 'messages') {
    messagesOf(event.id).add(event.messages, event.missed);
  } else if (event.type === 'connection') {
    if (arriving) arriving.set(event.connection.id, event.connection);
    else put(event.connection);
  } else if (event.type === 'ready') {
    useLive.setState({ online: true, ready: true, connections: arriving ?? new Map() });
    arriving = null;
    for (const id of watching.keys()) watch(id);
  } else if (event.type === 'removed') {
    lists.delete(event.id);
    useLive.setState(({ connections }) => {
      const next = new Map(connections);
      next.delete(event.id);
      return { connections: next };
    });
  } else if (event.type === 'workspace') {
    loadWorkspace().catch(() => {});
  } else if (event.type === 'library') {
    loadLibrary().catch(() => {});
  } else if (event.type === 'job') {
    putJob(event.job, true);
  } else if (event.type === 'mock') {
    putMock(event.mock);
  }
}

/** Also used with the answer of a request, so the screen does not wait for the live update. */
export function put(connection: ConnectionSnapshot): void {
  useLive.setState(({ connections }) => {
    // A Map keeps the first position of a key, so the list does not jump around.
    const next = new Map(connections);
    next.set(connection.id, connection);
    return { connections: next };
  });
}

function send(command: LiveCommand): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(command));
}

function watch(id: string): void {
  const { cursor } = messagesOf(id);
  const last = useLive.getState().connections.get(id)?.lastSeq ?? 0;
  send({ type: 'watch', id, after: cursor || Math.max(0, last - TAIL) });
}

/** Receives the messages of a session while somebody looks at it. */
export function startWatching(id: string): () => void {
  watching.set(id, (watching.get(id) ?? 0) + 1);
  if (watching.get(id) === 1) watch(id);
  return () => {
    const left = (watching.get(id) ?? 1) - 1;
    if (left > 0) {
      watching.set(id, left);
      return;
    }
    watching.delete(id);
    send({ type: 'unwatch', id });
  };
}
