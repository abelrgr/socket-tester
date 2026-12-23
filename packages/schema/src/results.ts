import type { MessageRecord, Protocol } from './connection.ts';
import type { LoadResult } from './load.ts';

export interface Mismatch {
  /** Names and positions from the top, such as ["items", 0, "price"]. */
  path: (string | number)[];
  expected: unknown;
  /** Missing when the field is not there. */
  actual?: unknown;
}

export interface StepResult {
  kind: 'send' | 'expect' | 'expect-none' | 'network' | 'wait';
  /** The name from the file, or the step in short. */
  title: string;
  status: 'waiting' | 'running' | 'passed' | 'failed' | 'skipped';
  ms: number;
  /** Why it failed. */
  message?: string;
  mismatches?: Mismatch[];
  /** The message that passed, or the one that came closest. */
  seq?: number;
}

export interface RunResult {
  name: string;
  status: 'running' | 'passed' | 'failed';
  steps: StepResult[];
  /** Why it could not even begin. */
  problem: string | null;
  ms: number;
}

export interface Change {
  path: string;
  kind: 'value' | 'type' | 'added' | 'removed';
  before?: unknown;
  after?: unknown;
}

export interface ComparedMessage {
  /** Number in the recording, or in the replay for an extra message. */
  seq: number;
  type: string;
  kind: 'same' | 'changed' | 'slower' | 'missing' | 'extra';
  changes: Change[];
  before: MessageRecord | null;
  after: MessageRecord | null;
}

export interface CompareOptions {
  /** `shape` looks at which fields there are and their types, for data that changes all the time. */
  look: 'values' | 'shape';
  /** Fields to leave out, besides ids and times. */
  ignore: string[];
}

export interface RecordingInfo {
  /** The name of its file. */
  id: string;
  name: string;
  protocol: Protocol;
  startedAt: number;
  ms: number;
  count: number;
  /** Questions to the AI that are kept with it. */
  chat: number;
  size: number;
  /** It is still being written. */
  isActive: boolean;
}

export interface ScenarioInfo {
  id: string;
  name: string;
  steps: number;
  /** Why the file cannot be used, with its line. */
  problem: string | null;
}

/** Something that takes a while. The screen gets it again each time it changes. */
export type Job =
  | { id: string; kind: 'run'; scenario: string; connection: string | null; result: RunResult }
  | { id: string; kind: 'load'; scenario: string; result: LoadResult }
  | {
      id: string;
      kind: 'comparison';
      recording: string;
      connection: string | null;
      status: 'running' | 'done' | 'failed';
      problem: string | null;
      rows: ComparedMessage[];
      partial: boolean;
    };
