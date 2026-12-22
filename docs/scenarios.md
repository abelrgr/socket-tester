# Write a scenario

A scenario sends messages and checks what comes back. It is a small file, so it can live next to your code.

The easiest way to start is from something real: record a session and press **Make a scenario**, or press **Add to a scenario**
in the details of a message.

```yaml
name: The order ships after a cut
connect: orders.ws.yaml
steps:
  - send: { type: subscribe, channel: orders }
  - expect: { type: subscribed }
    within: 500ms
  - expect: { type: order.updated, status: paid }
    save: { order: $.order }
  - network: drop
    for: 3s
  - expect: { connection: open }
    within: 5s
  - expect: { type: order.updated, order: $order, status: shipped }
    within: 10s
  - expect-none: { type: order.created, order: $order }
    during: 2s
```

`connect` is the file of a saved connection, or its settings written right there.

## Steps

| Step            | What it does                                                            |
| --------------- | ----------------------------------------------------------------------- |
| `send`          | Sends an object as JSON, or a text as it is                             |
| `expect`        | Waits for a message with those fields. 5 seconds, or what `within` says |
| `expect-none`   | Fails if a message like that arrives. 1 second, or what `during` says   |
| `network: drop` | Cuts the connection without a goodbye, for the time in `for`            |
| `wait`          | Waits, for example `wait: 2s`                                           |

Any step can have a `name`, and it is shown instead of its content.

## What to expect

Only the fields you write are checked. The others can be anything.

| Value                                                               | Accepts                                         |
| ------------------------------------------------------------------- | ----------------------------------------------- |
| `84.5`, `paid`                                                      | Exactly that. `84.5` and `"84.5"` are different |
| `<number>`, `<string>`, `<boolean>`, `<array>`, `<object>`, `<any>` | Anything of that type                           |
| `"> 80"`, `"<= 5"`                                                  | A number in that range                          |
| `/^A-\d+$/`                                                         | A text with that pattern                        |

`save` keeps a value for later. After `save: { order: $.order }`, write `$order`. Names in capital letters, like `$TOKEN`, are
the variables of the environment.

## Other protocols

```yaml
# Socket.IO
- send: { event: join, data: { room: support }, ack: true }
- expect: { event: joined, room: support }

# MQTT
- send: { topic: lights/kitchen, data: on, qos: 1 }
- expect: { topic: /temperature$/, data: "> 20" }
```

A message that is not an object is under `data`.

To run them outside the app, see [the command line](command-line.md).
