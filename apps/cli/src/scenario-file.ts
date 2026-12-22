import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseScenario, type Scenario } from '@socket-tester/runner';
import { type ConnectionConfig, savedConnectionSchema } from '@socket-tester/schema';
import { parse } from 'yaml';

export const SCENARIO = /\.scenario\.ya?ml$/;

/** Reads a scenario and the connection it uses. */
export function readScenario(
  path: string,
  collections?: string,
): { scenario: Scenario; config: ConnectionConfig } {
  const scenario = parseScenario(readFileSync(path, 'utf8'), basename(path).replace(SCENARIO, ''));
  const { connect } = scenario;
  const config = typeof connect === 'string' ? readConnection(connect, dirname(path), collections) : connect;
  return { scenario, config };
}

function readConnection(name: string, directory: string, collections: string | undefined): ConnectionConfig {
  const path = collections
    ? [join(collections, name)].find((one) => existsSync(one))
    : findUp(name, directory);
  if (!path) throw new Error(`There is no ${name} in ${collections ?? `${directory} or the folders above`}.`);
  const result = savedConnectionSchema.safeParse(parse(readFileSync(path, 'utf8')));
  if (result.success) return result.data.config;
  const [issue] = result.error.issues;
  throw new Error(`${name}, ${issue?.path.join('.')}: ${issue?.message}`);
}

/** Next to the scenario, in its folder of collections, or in the ones of the folders above. */
function findUp(name: string, directory: string): string | undefined {
  const found = [join(directory, name), join(directory, 'collections', name)].find((one) => existsSync(one));
  const parent = dirname(directory);
  return found ?? (parent === directory ? undefined : findUp(name, parent));
}
