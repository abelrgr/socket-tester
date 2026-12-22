export interface CommandContext {
  env: Record<string, string | undefined>;
  cwd: string;
  write: (text: string) => void;
}

/** Gives the exit code. */
export type Command = (args: string[], context: CommandContext) => Promise<number>;
