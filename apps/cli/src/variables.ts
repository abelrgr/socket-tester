import type { VariableSource } from '@socket-tester/engine';

/** What `--var NAME=value` gave, and then the ones of the system. */
export function readVariables(given: string[], env: Record<string, string | undefined>): VariableSource {
  const variables = new Map(
    given.map((text) => {
      const cut = text.indexOf('=');
      if (cut < 1) throw new Error('Write variables like --var NAME=value.');
      return [text.slice(0, cut), text.slice(cut + 1)] as const;
    }),
  );
  return {
    get: (name) => {
      const value = variables.get(name) ?? env[name];
      // Hidden either way: a CI prints its log for everyone to see.
      return value === undefined ? undefined : { value, secret: true };
    },
  };
}
