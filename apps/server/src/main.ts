import { isMainThread } from 'node:worker_threads';
import { LOAD_HELP, loadCommand, MOCK_HELP, mockCommand, RUN_HELP, runCommand } from '@socket-tester/cli';
import { Access, generatePassword } from './access.ts';
import { readEnv } from './env.ts';
import { runLoadWorker } from './load-worker.ts';
import { startServer } from './server.ts';

const HELP = `Usage:
  socket-tester                  Start the server
  socket-tester password --new   Make a new password and sign everyone out
  socket-tester run <files>      Run scenarios
  socket-tester load <file>      Many clients repeat a scenario at once
  socket-tester mock <file>      Start a mock server

Add --help to run, load or mock to see their options.`;

const COMMANDS = {
  run: { help: RUN_HELP, command: runCommand },
  load: { help: LOAD_HELP, command: loadCommand },
};

async function main(args: string[]): Promise<void> {
  const [name = '', ...rest] = args;
  const context = {
    env: process.env,
    cwd: process.cwd(),
    write: (text: string) => void process.stdout.write(text),
  };
  if (name === 'run' || name === 'load') {
    const { help, command } = COMMANDS[name];
    if (rest.includes('--help')) return console.log(help);
    // Set and not called, so a long report is written whole before the program ends.
    process.exitCode = await command(rest, context);
    return;
  }
  if (name === 'mock') {
    if (rest.includes('--help')) return console.log(MOCK_HELP);
    if (!(await mockCommand(rest, context))) process.exitCode = 2;
    // Docker stops the first program with this, and it does nothing by default there.
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));
    return;
  }
  const env = readEnv(process.env);
  if (args[0] === 'password' && args[1] === '--new' && args.length === 2) {
    if (env.SOCKET_TESTER_PASSWORD) {
      throw new Error('The password comes from SOCKET_TESTER_PASSWORD. Change it there and restart.');
    }
    const { access, created } = await Access.open(env.DATA_DIR, '');
    const password = created ?? generatePassword();
    if (!created) await access.setPassword(password);
    console.log(`New password: ${password}`);
    return;
  }
  if (args.length > 0) {
    console.log(HELP);
    process.exitCode = args[0] === '--help' ? 0 : 1;
    return;
  }

  const server = await startServer(env);
  console.log(`Socket Tester is at ${server.url}`);
  if (server.createdPassword) {
    console.log(`\n  Password: ${server.createdPassword}\n\n  Keep it. It is not shown again.\n`);
  }
  if (env.SOCKET_TESTER_PASSWORD === 'off') {
    console.warn('There is no password. Anyone who reaches this address can use it.');
  }

  const stop = () => {
    server.close().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 5_000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

// The thread of a load test starts from this same file.
const run = isMainThread ? main(process.argv.slice(2)) : runLoadWorker();
run.catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
