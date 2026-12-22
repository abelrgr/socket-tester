# Your first connection

You do not need a server to begin. Socket Tester comes with a few of its own, with example data.

## With a test server

Open **New connection**, then **Test servers**. Choose Orders feed and press **Start and connect**. One
message arrives each second, so you can read them. Choose 10 or 1,000 per second to see a busy server. Now and then one
has a mistake in it for you to find: a total written as text.

Select a message to read it. **Diff** compares it with the one before of the same kind, which is the fastest way to see
what changed.

## With your own server

Open **New connection** and paste the address. The protocol is guessed from the way it starts, and you can choose
another one:

| Address                 | Protocol         |
| ----------------------- | ---------------- |
| `ws://` or `wss://`     | WebSocket        |
| `http://` or `https://` | Socket.IO or SSE |
| `mqtt://` or `mqtts://` | MQTT             |
| `amqp://` or `amqps://` | AMQP             |

You see each step of the connection. If one fails, [these are the usual reasons](does-not-connect.md).

## Find a message

The filter looks for text anywhere in a message. Write `type:order.updated` to look only at the type, or
`topic:greenhouse/north` for a topic. Several words have to match all. Drag over the timeline to keep one stretch of time.

## Keep it

**Save** keeps the connection for next time, and **Record** keeps the messages. From a recording you can
[compare with another server](recordings.md) or [make a test](scenarios.md).
