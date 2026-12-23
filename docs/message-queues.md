# MQTT and AMQP

## MQTT

Write the topics you want in **Subscribe to**, one per line. `+` is any single level and `#` is everything below:

```text
greenhouse/+/temperature
greenhouse/#
```

In the session, **Topics** shows a tree with the last value of each one. It starts with MQTT 5 and falls back to 3.1.1 when
the broker is older.

## AMQP

Choose what to listen to:

| Option      | What happens                                                      |
| ----------- | ----------------------------------------------------------------- |
| An exchange | You get a copy, in a temporary queue. Nobody else loses a message |
| A queue     | Messages leave the queue, so your app does not get them           |

To send, write the exchange and the routing key. With no exchange, the message goes to the queue with that name. If no
queue wants it, a line in the session tells you.

If you do not have a broker to try it with, [get one for free](amqp-server.md).
