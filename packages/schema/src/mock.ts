/** One line of "What happened". Structured, so the screen can say it in any language. */
export interface MockEvent {
  at: number;
  kind:
    | 'connected'
    | 'left'
    | 'unanswered'
    | 'started'
    | 'stopped'
    | 'dropped'
    | 'restarting'
    | 'back'
    | 'silent'
    | 'answering'
    | 'broken'
    | 'flood';
  /** How many clients or messages. */
  count?: number;
  /** The message that no rule answered, cut. */
  text?: string;
}

export interface MockRuleInfo {
  /** What it waits for, in one line. */
  when: string;
  answer: string;
  /** `every` sends by itself, and the others answer. */
  kind: 'when' | 'every';
  /** Times it was used. */
  count: number;
  isOff: boolean;
}

export type MockFault = 'drop' | 'restart' | 'silent' | 'answer' | 'broken' | 'flood';
export const MOCK_FAULTS = ['drop', 'restart', 'silent', 'answer', 'broken', 'flood'] as const;

export interface MockInfo {
  /** The name of its file. */
  id: string;
  name: string;
  /** Last part of its address, and a secret: the address works without the password. */
  key: string;
  state: 'running' | 'stopped' | 'restarting' | 'silent';
  clients: number;
  rules: MockRuleInfo[];
  events: MockEvent[];
  /** Why the file cannot be used, with its line. */
  problem: string | null;
}
