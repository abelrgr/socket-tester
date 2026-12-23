# Your first connection

You do not need a server to begin. Socket Tester comes with a few of its own, with example data.

## With a test server

Open **New connection**, then **Test servers**. Choose Orders feed and press **Start and connect**. One
message arrives each second, so you can read them. Choose 10 or 1,000 per second to see a busy server. Now and then one
has a mistake in it for you to find: a total written as text.

To see how your eyes, or your app, take a bad day, choose one or several **Problems to simulate**:

| Problem           | What happens                                                                          |
| ----------------- | ------------------------------------------------------------------------------------- |
| Drop every 30 s   | The connection is cut without a goodbye, and Socket Tester connects again             |
| Slow replies      | Each reply takes 2 s more. Notifications and Greenhouse sensors start 2 s late        |
| Broken data       | One of every 20 messages comes cut in half or with a wrong value                      |
| Silences of 10 s  | Every 20 s it stays connected, but for 10 s nothing arrives, and what is sent is lost |
| Repeated messages | One of every 10 messages arrives twice                                                |

They work together. With the silences and the drop, for example, it goes quiet and then it falls, like a network that dies.
**Copy the address for your app** includes them, so you can try your own app with the same problems.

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
