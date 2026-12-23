import type {
  ConnectionConfig,
  ConnectionConfigInput,
  ConnectionSnapshot,
  EnvironmentInput,
  Exchange,
  Job,
  LoadOptions,
  LoadResult,
  MessageRecord,
  MockFault,
  MockInfo,
  Outgoing,
  Protocol,
  ProxyInput,
  RecordingInfo,
  SavedConnection,
  ScenarioInfo,
  SignInInput,
  SignInReply,
  Workspace,
} from '@socket-tester/schema';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SessionInfo {
  signedIn: boolean;
  passwordRequired: boolean;
  passwordFixed: boolean;
  mode: 'local' | 'public';
  version: string;
}

export interface TestServer {
  id: string;
  name: string;
  protocol: Protocol;
  about: string;
  available: boolean;
  config: ConnectionConfigInput;
  examples: Outgoing[];
}

export interface BrowserInfo {
  id: string;
  name: string;
  lastUsedAt: number;
  current: boolean;
}

export interface KeyInfo {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
}

let onSignedOut = () => {};
export const whenSignedOut = (run: () => void) => {
  onSignedOut = run;
};

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && {
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Socket Tester is not answering. Is it running?');
  }
  if (response.ok)
    return (response.status === 204 || response.status === 202 ? undefined : await response.json()) as T;
  const { error } = await response.json().catch(() => ({ error: null }));
  if (error?.code === 'SIGN_IN') onSignedOut();
  throw new ApiError(
    response.status,
    error?.code ?? 'UNKNOWN',
    error?.message ?? 'Something went wrong on the server.',
  );
}

const id = encodeURIComponent;

export const api = {
  session: () => call<SessionInfo>('GET', '/session'),
  signIn: (password: string, remember: boolean) => call<unknown>('POST', '/session', { password, remember }),
  signOut: () => call<void>('DELETE', '/session'),

  testServers: () => call<TestServer[]>('GET', '/test-servers'),
  startBilling: (address: string) => call<void>('POST', '/test-servers/billing', { address }),
  open: (config: ConnectionConfigInput, environment: string | null) =>
    call<ConnectionSnapshot>('POST', '/connections', { config, environment }),
  reopen: (connection: string) => call<ConnectionSnapshot>('POST', `/connections/${id(connection)}/open`),
  close: (connection: string) => call<ConnectionSnapshot>('POST', `/connections/${id(connection)}/close`),
  remove: (connection: string) => call<void>('DELETE', `/connections/${id(connection)}`),
  send: (connection: string, message: Outgoing) =>
    call<void>('POST', `/connections/${id(connection)}/messages`, message),

  workspace: () => call<Workspace>('GET', '/workspace'),
  save: ({ id: file, ...input }: Omit<SavedConnection, 'id'> & { id?: string }) =>
    file
      ? call<{ id: string }>('PUT', `/saved/${id(file)}`, input)
      : call<{ id: string }>('POST', '/saved', input),
  removeSaved: (file: string) => call<void>('DELETE', `/saved/${id(file)}`),
  saveEnvironment: (input: EnvironmentInput, environment?: string) =>
    environment
      ? call<{ id: string }>('PUT', `/environments/${id(environment)}`, input)
      : call<{ id: string }>('POST', '/environments', input),
  removeEnvironment: (environment: string) => call<void>('DELETE', `/environments/${id(environment)}`),
  trySignIn: (input: SignInInput) => call<SignInReply>('POST', '/sign-ins/try', input),
  saveSignIn: (input: SignInInput) => call<{ id: string }>('POST', '/sign-ins', input),
  runSignIn: (signIn: string) => call<SignInReply>('POST', `/sign-ins/${id(signIn)}/run`),
  removeSignIn: (signIn: string) => call<void>('DELETE', `/sign-ins/${id(signIn)}`),

  decide: (connection: string, held: string, action: 'send' | 'drop', data?: string) =>
    call<ConnectionSnapshot>('POST', `/connections/${id(connection)}/held/${id(held)}`, { action, data }),
  saveProxy: (input: ProxyInput, key?: string) =>
    key
      ? call<{ key: string }>('PUT', `/proxies/${id(key)}`, input)
      : call<{ key: string }>('POST', '/proxies', input),
  removeProxy: (key: string) => call<void>('DELETE', `/proxies/${id(key)}`),

  record: (connection: string, name: string) =>
    call<{ id: string }>('POST', `/connections/${id(connection)}/recording`, { name }),
  stopRecording: (connection: string) =>
    call<{ id: string }>('DELETE', `/connections/${id(connection)}/recording`),
  recordings: () => call<RecordingInfo[]>('GET', '/recordings'),
  recording: (file: string) =>
    call<{ name: string; startedAt: number; config: ConnectionConfig }>('GET', `/recordings/${id(file)}`),
  recordingMessages: (file: string, after: number, limit: number) =>
    call<MessageRecord[]>('GET', `/recordings/${id(file)}/messages?after=${after}&limit=${limit}`),
  recordingChat: (file: string) => call<Exchange[]>('GET', `/recordings/${id(file)}/chat`),
  addChat: (file: string, exchanges: Exchange[]) =>
    call<void>('POST', `/recordings/${id(file)}/chat`, exchanges),
  recordingFile: (file: string) => `/api/recordings/${id(file)}/file`,
  addRecording: async (file: File) => call<{ id: string }>('POST', '/recordings', await file.text()),
  renameRecording: (file: string, name: string) => call<void>('PATCH', `/recordings/${id(file)}`, { name }),
  removeRecording: (file: string) => call<void>('DELETE', `/recordings/${id(file)}`),
  compare: (input: {
    recording: string;
    url: string;
    environment: string | null;
    look: 'values' | 'shape';
    ignore: string[];
  }) => call<Job>('POST', '/comparisons', input),

  scenarios: () => call<ScenarioInfo[]>('GET', '/scenarios'),
  scenario: (file: string) => call<{ text: string }>('GET', `/scenarios/${id(file)}`),
  createScenario: (
    input: { name: string } & (
      | { text: string }
      | { recording: string }
      | { connection: string; seq: number }
    ),
  ) => call<{ id: string }>('POST', '/scenarios', input),
  saveScenario: (file: string, text: string) => call<void>('PUT', `/scenarios/${id(file)}`, { text }),
  removeScenario: (file: string) => call<void>('DELETE', `/scenarios/${id(file)}`),
  addStep: (file: string, connection: string, seq: number) =>
    call<void>('POST', `/scenarios/${id(file)}/steps`, { connection, seq }),
  acceptValue: (file: string, step: number, path: (string | number)[], value: unknown) =>
    call<void>('POST', `/scenarios/${id(file)}/accept`, { step, path, value }),
  runScenario: (file: string, environment: string | null) =>
    call<Job>('POST', `/scenarios/${id(file)}/run`, { environment }),
  stopJob: (job: string) => call<void>('DELETE', `/jobs/${id(job)}`),

  mocks: () => call<MockInfo[]>('GET', '/mocks'),
  mock: (file: string) => call<MockInfo & { text: string }>('GET', `/mocks/${id(file)}`),
  createMock: (
    input: { name: string } & ({ text: string } | { recording: string } | { connection: string }),
  ) => call<MockInfo>('POST', '/mocks', input),
  saveMock: (file: string, text: string) => call<MockInfo>('PUT', `/mocks/${id(file)}`, { text }),
  removeMock: (file: string) => call<void>('DELETE', `/mocks/${id(file)}`),
  switchRule: (file: string, rule: number, off: boolean) =>
    call<MockInfo>('PUT', `/mocks/${id(file)}/rules/${rule}`, { off }),
  controlMock: (file: string, action: 'start' | 'stop' | MockFault) =>
    call<MockInfo>('POST', `/mocks/${id(file)}/control`, { action }),

  loadResults: (file: string) => call<LoadResult[]>('GET', `/scenarios/${id(file)}/load`),
  startLoad: (file: string, options: LoadOptions & { environment: string | null }) =>
    call<Job>('POST', `/scenarios/${id(file)}/load`, options),

  browsers: () => call<BrowserInfo[]>('GET', '/access/browsers'),
  signOutBrowser: (browser: string) => call<void>('DELETE', `/access/browsers/${id(browser)}`),
  changePassword: (current: string, next: string) => call<void>('PUT', '/access/password', { current, next }),
  keys: () => call<KeyInfo[]>('GET', '/access/keys'),
  createKey: (name: string) => call<{ token: string; key: KeyInfo }>('POST', '/access/keys', { name }),
  removeKey: (key: string) => call<void>('DELETE', `/access/keys/${id(key)}`),
};
