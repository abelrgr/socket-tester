# Make a mock server

A mock server is a fake WebSocket server that answers what you tell it. It is useful when the real one does not exist yet, and
to see what your app does on a bad day.

Create one in **Mocks** and give its address to your app. It works without the password of Socket Tester, because its
address is the secret.

The fastest way to start is a recording of the real server: open it and press **Make a mock server**. What your app sent
becomes `when`, and what came back becomes `reply`.

```yaml
name: Orders
rules:
  - when: { type: subscribe }
    reply: { type: subscribed, id: $id, channel: $channel }
  - when: { type: ping }
    reply: { type: pong, id: $id }
    after: 15ms
  - when: { type: order.cancel }
    reply: { type: order.cancelled, id: $id }
    sometimes: { chance: 10%, reply: { type: error, id: $id } }
  - when: connect
    reply: { type: welcome }
  - every: 2s
    send: { type: order.created, order: <uuid>, total: <number 5.00 90.00> }
```

## Rules

The first rule that fits is the one that answers. A message that no rule fits is shown in **What happened**.

| Rule               | What it does                                                                   |
| ------------------ | ------------------------------------------------------------------------------ |
| `when` and `reply` | Answers a message that has those fields. The same values as in a scenario work |
| `when: connect`    | Says something as soon as a client comes in                                    |
| `replies`          | A list, to answer with several messages                                        |
| `after`            | Waits before answering                                                         |
| `sometimes`        | Gives another answer now and then                                              |
| `every` and `send` | Sends by itself to every client                                                |
| `off: true`        | Leaves the rule out. The switch on the screen writes it                        |

A message that is not a JSON object is under `data`: `when: { data: hello }`.

## Values

| Write                    | And it becomes                                             |
| ------------------------ | ---------------------------------------------------------- |
| `$id`, `$order.total`    | That field of the message that arrived, with the same type |
| `<uuid>`                 | A new id                                                   |
| `<now>`                  | The date and time                                          |
| `<count>`                | How many times this rule was used                          |
| `<number 5.00 90.00>`    | A number between those two, with as many decimals          |
| `<one of paid, shipped>` | One of them                                                |

A field that the message does not have is left out of the answer.

## Break it on purpose

| Button            | What your app sees                                                  |
| ----------------- | ------------------------------------------------------------------- |
| Drop every client | The connection disappears without a goodbye, code 1006              |
| Restart           | It closes with 1012 and nobody can come in for five seconds         |
| Stop answering    | The connection stays open and nothing comes. Press again to go back |
| Send broken data  | Half a message, one with every type wrong and an empty one          |
| Flood             | 5,000 messages in one second, shared between the clients            |

## In the terminal

The same file works without the app, for example in your CI:

```bash
docker run --rm -p 4500:4500 -v "$PWD:/work" -w /work socket-tester \
  socket-tester mock orders.mock.yaml --host 0.0.0.0
```

It reads the file again each time you save it.
