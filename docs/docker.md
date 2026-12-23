# Install with Docker

Download the project and start it from its folder:

```bash
docker compose up -d
```

The first time, the log shows the password. It is not shown again.

```bash
docker compose logs app
```

Then open `http://localhost:3000`.

## If you lose the password

This makes a new one and signs everyone out:

```bash
docker compose exec app socket-tester password --new
```

## Your data

Saved connections, variables and the password are in the volume called `data`. They stay when you update.

## The AMQP test server

Each person can use [an AMQP server of their own](amqp-server.md) for this test. If you want to give one to everyone who
uses this Socket Tester, start RabbitMQ next to the app:

```bash
docker compose --profile brokers up -d
```

## Open it to other people

By default only your computer can reach it. Use a reverse proxy with HTTPS, and read
[the server settings](server-settings.md) first.
