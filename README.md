<img src="apps/web/public/favicon.svg" alt="" width="72">

# Socket Tester

**See what happens inside a realtime connection, find out why it fails, and test it.**

Socket Tester is an app that you open in your browser. It connects to servers that send messages all the time, with
WebSocket, Socket.IO, SSE, MQTT or AMQP, and lets you read, send, record and check those messages. It is free, and it runs
on your own computer or server. You can see it at [abelrgr.github.io/socket-tester](https://abelrgr.github.io/socket-tester/).

**Try it now, without installing anything: [socket-tester.abelgalloruiz.me](https://socket-tester.abelgalloruiz.me).** That
copy is open to everyone. It does not reach your own computer or private networks, and it does not keep your sessions. For
your own servers and real passwords, [install it](#install-it).

![A session with the difference between two messages](site/images/session.png)

In the picture, 75 messages of the same kind look right in the list. The comparison shows the mistake: the total was a
number, and now it is a text.

## What it is for

A normal request to a server is easy to look at: you ask once and you get one answer. A realtime connection is not. It
stays open for hours, messages come in both directions without being asked for, and it can break in ways that nobody sees:
it goes quiet, a message arrives twice, or a field changes its type.

Chats, prices, orders, games, notifications, sensors and queues between services work like this. Socket Tester gives you
one place to answer the questions that come up with them:

- Why does it not connect?
- What is the server really sending?
- What does my app do when the network fails?
- Did the last release change something?
- How many clients can it take?

## When to use it

| You need to                                        | With Socket Tester                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Know why a connection fails                        | It goes [step by step](docs/does-not-connect.md), stops at the one that failed and tells you what to try                                |
| Try a server before writing the app                | [Connect, send messages](docs/first-connection.md) and save them for the next time                                                      |
| Build the app before the server exists             | Make a [mock server](docs/mock-servers.md) that answers by rules, or from a recording of the real one                                   |
| See what your app sends, changing only its address | Put it [between your app and its server](docs/own-app.md). You can stop, change or drop any message                                     |
| Know what your app does on a bad day               | Cuts, silences, slow answers, broken data and repeated messages, [one or several at once](docs/first-connection.md)                     |
| Explain a bug to someone                           | [Record the session](docs/recordings.md) and send the file. It has the messages, and what you asked the AI                              |
| Check that a release broke nothing                 | [Compare a recording](docs/recordings.md) with the new server, or run [scenarios](docs/scenarios.md) in [your CI](docs/command-line.md) |
| Know how much a server can take                    | A [load test](docs/load-tests.md) with up to 2,000 clients and bad networks, against the limits you choose                              |
| Test a server with tokens that expire              | It [signs in first](docs/token.md), and again when the token expires                                                                    |
| Understand traffic that you did not write          | [Ask the AI](docs/ai.md), with your own key or a model on your computer                                                                 |

![The diagnosis of a connection that the server refused](site/images/diagnosis.png)

## Who it is good for

- **Frontend and mobile developers**, to see what really arrives and to work while the server is not ready.
- **Backend developers**, to try a server by hand, compare two versions and measure it.
- **Testers**, to repeat a problem, keep the proof and turn it into a test. Most of it needs no code.
- **People who work with devices and queues**, to look at the topics of an MQTT broker or the messages of an exchange.
- **People who are learning**, because it comes with test servers and it explains each step.
- **AI agents** such as Claude Code, which can [connect, test and leave scenarios behind](docs/agents.md).

## What works with each protocol

| Protocol  | Read | Send | Record and compare | Scenarios and load | Between your app and its server | Mock server |
| --------- | ---- | ---- | ------------------ | ------------------ | ------------------------------- | ----------- |
| WebSocket | Yes  | Yes  | Yes                | Yes                | Yes                             | Yes         |
| Socket.IO | Yes  | Yes  | Yes                | Yes                | Only its `websocket` transport  | No          |
| SSE       | Yes  | No   | Yes                | Yes                | No                              | No          |
| MQTT      | Yes  | Yes  | Yes                | Yes                | No                              | No          |
| AMQP      | Yes  | Yes  | Yes                | Yes                | No                              | No          |

SSE only goes from the server to you, so there is nothing to send. AMQP is version 0-9-1, the one of RabbitMQ.

## When it is not the right tool

- **For normal HTTP requests** (REST, GraphQL). It only makes the ones that it needs to get a token.
- **To watch a server day and night.** It is for testing. It keeps up to the last 100,000 messages of each session, and it
  does not send alerts.
- **To load a server that is not yours.** For its owner, it looks like an attack.

## Install it

You need [Docker](https://www.docker.com/products/docker-desktop/) and Git.

```bash
git clone https://github.com/abelrgr/socket-tester.git
cd socket-tester
docker compose up -d
docker compose logs app
```

The last command shows the password. It is made on the first start and it is not shown again. Then open
`http://localhost:3000`.

To choose your own password or another port, copy [.env.example](.env.example) to `.env` and change it there. All the
settings are in [Server settings](docs/server-settings.md), and what to do if you lose the password in
[Install with Docker](docs/docker.md).

## Try it in a minute

You do not need a server of your own:

1. Press **New connection**, then **Test servers**.
2. Choose **Orders feed** at 10 messages per second, and press **Start and connect**.
3. Select a message and press **Diff** to see what changed since the one before. Now and then a total comes as text: that
   is the mistake to find.
4. Press **Record**, wait a little and press **Stop recording**. Open the recording and press **Make a scenario**. You
   already have a test.

To test a server on your own computer, use `localhost` as always. On Linux it has to listen on `0.0.0.0`, and
[this page](docs/local-server.md) explains why.

## Your data stays with you

- **It runs where you install it.** There is no account and no tracking.
- **It asks for a password**, and by default only your computer can reach it.
- **What you save are plain files**: connections, scenarios, mock servers and recordings. You can read them and keep them
  in Git.
- **Secrets are not shown again**, and the messages you see have their name instead of their value.
- **AI is off until you add a key.** Before each question, what looks like a secret is taken out, and you can see the exact
  text that is sent. [How the key is used](docs/ai.md).

If people you do not know will use it, start it in [public mode](docs/server-settings.md) and behind HTTPS. It then blocks
private networks, lowers the limits and keeps nothing of the visitors on the disk.

## Documentation

It is in the [docs](docs) folder, and also inside the app, in English. The app itself is in English and Spanish.

- **Start:** [your first connection](docs/first-connection.md), [install with Docker](docs/docker.md),
  [test a server on your computer](docs/local-server.md)
- **Guides:** [watch your own app](docs/own-app.md), [sign in before connecting](docs/token.md),
  [record and compare](docs/recordings.md), [scenarios](docs/scenarios.md), [mock servers](docs/mock-servers.md),
  [load tests](docs/load-tests.md), [the AI](docs/ai.md), [agents](docs/agents.md),
  [MQTT and AMQP](docs/message-queues.md), [get an AMQP server](docs/amqp-server.md)
- **Fix a problem:** [it does not connect](docs/does-not-connect.md), [it keeps disconnecting](docs/disconnects.md)
- **Reference:** [command line and CI](docs/command-line.md), [API](docs/api.md), [server settings](docs/server-settings.md)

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
| `site`            | The website, published by GitHub Pages when it changes                               |
| `docs`            | Documentation. The app shows these same files                                        |
| `patches`         | A small change to `amqplib`, to use a connection that was already opened and checked |

## License

[MIT](LICENSE) © Abel Gallo Ruiz
