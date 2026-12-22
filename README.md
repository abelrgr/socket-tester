# Socket Tester

Test, record and automate WebSocket, Socket.IO, SSE, MQTT and AMQP connections.

## What it does

- **Explains each connection** step by step, and tells you why it failed and how to fix it.
- **Reads fast feeds** without slowing down: 1,000 messages per second at 60 frames per second.
- **Finds what changed** between a message and the one before of the same kind.
- **Comes with test servers**, so you can start with no server of your own.
- **Watches your own app**: put it between your app and its server, and stop, change or drop any message.
- **Records sessions**, and compares them with another server to see what a release changed.
- **Runs scenarios** written in small files, in the app, in the terminal and in your CI.
- **Replaces the server** with a mock that answers by rules, and breaks it on purpose to see what your app does.
- **Tests under load**, with up to 2,000 clients and bad networks, against the limits you choose.
- **Explains with AI**, using your own key (Claude, GPT, Gemini, Mistral and others) or a model on your computer. Secrets are taken out first.
- **Works with agents** such as Claude Code, which can connect, test and leave scenarios behind.
- **Keeps tokens fresh**, by signing in before connecting and again when they expire.
- **Stays yours**: one Docker image, a password, plain files you can keep in Git, no tracking.

## Install with Docker

```bash
docker compose up -d
docker compose logs app
```

The log shows the address and, on the first start only, the password. If you lose it:

```bash
docker compose exec app socket-tester password --new
```

Your data lives in the `data` volume. Settings are in [.env.example](.env.example); copy it to `.env` to change them.

**Testing a server on your own computer.** Use `localhost` as always: in Docker it is redirected to your machine. On
Linux that server has to listen on `0.0.0.0`, because Docker does not reach what only listens on `127.0.0.1`.

**Opening it to the internet.** Put it behind a reverse proxy with HTTPS, set `PUBLIC_URL` and `TRUST_PROXY=1`, and
use `SOCKET_TESTER_MODE=public` if people you do not know will use it: it blocks private networks and lowers the
limits.

## Documentation

It is in the [docs](docs) folder, and also inside the app:

- [Your first connection](docs/first-connection.md)
- [Watch your own app](docs/own-app.md)
- [Record and compare](docs/recordings.md)
- [Write a scenario](docs/scenarios.md) and [run it in your CI](docs/command-line.md)
- [Make a mock server](docs/mock-servers.md) and [run a load test](docs/load-tests.md)
- [Ask the AI](docs/ai.md) and [connect an agent](docs/agents.md)
- [It does not connect](docs/does-not-connect.md)
- [API](docs/api.md)

## Develop

Needs Node 24 or newer and pnpm.

```bash
pnpm install
pnpm --filter @socket-tester/web build
pnpm dev
```

To work on the interface, leave `pnpm dev` running and start `pnpm dev:web` too. It reloads as you write.

`pnpm check` runs the linter, the types and the tests. The tests start real servers on free ports and need `openssl`. The
ones for AMQP need RabbitMQ, and are skipped without it:

```bash
docker run --rm -p 5672:5672 rabbitmq:4-alpine
TEST_AMQP_URL=amqp://guest:guest@127.0.0.1:5672 pnpm test
```

`pnpm test:browser` builds the interface and walks through it in Chrome.

| Folder            | What it has                                                                          |
| ----------------- | ------------------------------------------------------------------------------------ |
| `apps/web`        | The interface                                                                        |
| `apps/server`     | Web server: password, limits, saved files, tokens, API and live updates              |
| `apps/cli`        | The commands `run`, `load` and `mock`, for the terminal                              |
| `packages/engine` | Connections: diagnosis, reconnecting, message log, round trips, your own app         |
| `packages/runner` | Scenarios, recordings, comparisons, load tests and mock servers                      |
| `packages/mock`   | Test servers with example data                                                       |
| `packages/schema` | Types and validation shared by all of them                                           |
| `docs`            | Documentation. The app shows these same files                                        |
| `patches`         | A small change to `amqplib`, to use a connection that was already opened and checked |

## License

[MIT](LICENSE) © Abel Gallo Ruiz
