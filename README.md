# Socket Tester

Test, record and automate WebSocket, Socket.IO, SSE, MQTT and AMQP connections.

> **Version 2 is being built.** The server, WebSocket, Socket.IO and the test servers work today, through the API.
> The screen, SSE, MQTT and AMQP come next.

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

## Develop

Needs Node 24 or newer and pnpm.

```bash
pnpm install
pnpm dev
```

`pnpm check` runs the linter, the types and the tests. The tests start real servers on free ports and need `openssl`.

| Folder            | What it has                                                                   |
| ----------------- | ----------------------------------------------------------------------------- |
| `apps/web`        | The interface                                                                 |
| `apps/server`     | Web server: password, limits, saved connections, tokens, API and live updates |
| `packages/engine` | Connections: diagnosis, reconnecting, message log, round trips                |
| `packages/mock`   | Test servers with example data                                                |
| `packages/schema` | Types and validation shared by all of them                                    |
| `docs`            | Documentation. The app shows these same files                                 |
| `patches`         | A small change to `amqplib`, to use a connection that was already checked     |

## API

See [docs/api.md](docs/api.md).

## License

[MIT](LICENSE) © Abel Gallo Ruiz
