import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Connection, type VariableSource } from '@socket-tester/engine';
import { type FileResult, junitReport, runScenario, textReport } from '@socket-tester/runner';
import type { Command } from './command.ts';
import { readScenario, SCENARIO } from './scenario-file.ts';
import { readVariables } from './variables.ts';

export const RUN_HELP = `Usage: socket-tester run <file or folder>... [options]

Runs scenarios and ends with an error when one fails.

Options:
  --collections <folder>  Where the saved connections are. By default, next to
                          the scenario or in a collections folder above it
  --var NAME=value        A variable. Can be repeated. The ones of the system
                          are used too, so a CI can keep the secrets
  --report <text|junit|json>
  --out <file>            Writes the report there, and the text on the screen
  --parallel <n>          Scenarios at the same time. 1 by default`;

/** Gives the exit code: 0 all passed, 1 some failed, 2 it could not run. */
export const runCommand: Command = async (args, { env, cwd, write }) => {
  let options: ReturnType<typeof readArguments>;
  let files: string[];
  try {
    options = readArguments(args, env);
    files = options.paths.flatMap((path) => findScenarios(resolve(cwd, path)));
    if (files.length === 0)
      throw new Error('There are no scenarios there. Their names end in .scenario.yaml.');
  } catch (error) {
    write(`${(error as Error).message}\n\n${RUN_HELP}\n`);
    return 2;
  }
  const results: FileResult[] = Array(files.length);
  const waiting = [...files.entries()];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const [index, file] = next;
      results[index] = await runFile(
        file,
        relative(cwd, file) || file,
        options.collections && resolve(cwd, options.collections),
        options.variables,
      );
    }
  };
  await Promise.all(Array.from({ length: options.parallel }, work));

  const isTerminal = process.stdout.isTTY === true && env.NO_COLOR === undefined;
  const report = {
    text: () => textReport(results, false),
    junit: () => junitReport(results),
    json: () => `${JSON.stringify(results, null, 2)}\n`,
  }[options.report]();
  if (options.out) {
    writeFileSync(resolve(cwd, options.out), report);
    write(textReport(results, isTerminal));
  } else {
    write(options.report === 'text' ? textReport(results, isTerminal) : report);
  }
  return results.every((result) => result.status === 'passed') ? 0 : 1;
};

function readArguments(args: string[], env: Record<string, string | undefined>) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      collections: { type: 'string' },
      var: { type: 'string', multiple: true, default: [] },
      report: { type: 'string', default: 'text' },
      out: { type: 'string' },
      parallel: { type: 'string', default: '1' },
    },
  });
  if (positionals.length === 0) throw new Error('Say which file or folder to run.');
  if (values.report !== 'text' && values.report !== 'junit' && values.report !== 'json') {
    throw new Error('The report is text, junit or json.');
  }
  const parallel = Number(values.parallel);
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 100)
    throw new Error('--parallel goes from 1 to 100.');
  const report: 'text' | 'junit' | 'json' = values.report;
  return {
    paths: positionals,
    collections: values.collections,
    report,
    out: values.out,
    parallel,
    variables: readVariables(values.var, env),
  };
}

function findScenarios(path: string): string[] {
  if (!existsSync(path)) throw new Error(`${path} does not exist.`);
  // A file that was asked for by name is used whatever its name is.
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && SCENARIO.test(entry.name) && !entry.parentPath.includes('node_modules'),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

async function runFile(
  path: string,
  file: string,
  collections: string | undefined,
  variables: VariableSource,
): Promise<FileResult> {
  try {
    const { scenario, config } = readScenario(path, collections);
    const open = () => {
      const connection = new Connection(randomUUID(), config, { policy: { allowPrivate: true }, variables });
      connection.open();
      return connection;
    };
    return { file, ...(await runScenario(scenario, { open })) };
  } catch (error) {
    return { file, name: file, status: 'failed', steps: [], problem: (error as Error).message, ms: 0 };
  }
}
