import { z } from 'zod';

export const NETWORKS = ['office', 'mobile', 'wifi', 'tunnel'] as const;
export type NetworkName = (typeof NETWORKS)[number];

const MAX_PART_MS = 10 * 60_000;
const part = z.number().int().min(0).max(MAX_PART_MS);

export const loadOptionsSchema = z.object({
  clients: z.number().int().min(1).max(2_000).default(100),
  /** The clients come in little by little, stay, and leave little by little. */
  upMs: part.default(20_000),
  holdMs: part.min(1_000).default(80_000),
  downMs: part.default(20_000),
  /** Each client starts the scenario again this often, or as soon as it ends when that takes longer. */
  everyMs: z.number().int().min(10).max(MAX_PART_MS).default(1_000),
  network: z.enum(NETWORKS).default('office'),
  /** The run fails above these. Null does not look at it. */
  maxP95Ms: z.number().min(1).nullable().default(250),
  maxFailedPercent: z.number().min(0).max(100).nullable().default(1),
});
export type LoadOptions = z.output<typeof loadOptionsSchema>;

export interface LoadPoint {
  /** Milliseconds from the start. */
  at: number;
  clients: number;
  answered: number;
  failed: number;
  /** Null when nothing was answered in that time. */
  p95Ms: number | null;
}

export interface LoadResult {
  startedAt: number;
  options: LoadOptions;
  status: 'running' | 'passed' | 'failed' | 'stopped';
  /** Why it could not go on. */
  problem: string | null;
  ms: number;
  points: LoadPoint[];
  /** The most that were connected at once. */
  connected: number;
  answered: number;
  /** Answers that did not come, came wrong or could not be asked for. */
  failed: number;
  p50Ms: number | null;
  /** The worst moment of the run. */
  p95Ms: number | null;
  /** Median from the end of a cut to being connected again. */
  reconnectMs: number | null;
  /** The most common reasons of the failures. */
  reasons: { message: string; count: number }[];
  /** This computer could not keep up, so the times are worse than the real ones. */
  isBusy: boolean;
}
