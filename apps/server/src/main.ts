import { Access, generatePassword } from './access.ts';
import { readEnv } from './env.ts';
import { startServer } from './server.ts';

const HELP = `Usage:
  socket-tester                  Start the server
  socket-tester password --new   Make a new password and sign everyone out`;

async function main(args: string[]): Promise<void> {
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

main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
