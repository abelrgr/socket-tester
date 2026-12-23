# API

Everything the screen does is also available over HTTP. Create a key in **Settings**, **Access**, and send it with each
request:

```bash
curl http://localhost:3000/api/test-servers \
  -H "Authorization: Bearer $SOCKET_TESTER_KEY"
```

## Open a connection

```bash
curl http://localhost:3000/api/connections \
  -H "Authorization: Bearer $SOCKET_TESTER_KEY" \
  -d '{"config":{"protocol":"websocket","url":"wss://example.com/socket"}}'
```

The answer has its `id`. Ask for it again to see the state and the steps.

## Requests

| Request                                     | What it does                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/test-servers`                     | Test servers, ready to connect to                                                    |
| `POST /api/connections`                     | Opens a connection                                                                   |
| `GET /api/connections/:id`                  | State, diagnosis and counters                                                        |
| `POST /api/connections/:id/messages`        | Sends a message                                                                      |
| `GET /api/connections/:id/messages?after=0` | Reads messages                                                                       |
| `POST /api/connections/:id/close`           | Closes it. `/open` opens it again                                                    |
| `DELETE /api/connections/:id`               | Closes it and forgets its messages                                                   |
| `GET /api/workspace`                        | Saved connections, environments and tokens                                           |
| `POST /api/connections/:id/recording`       | Starts recording. `DELETE` stops it                                                  |
| `GET /api/recordings`                       | Recordings. Add `/:id/file` to download one, or `/:id/chat` for its chat with the AI |
| `PATCH /api/recordings/:id`                 | Changes its name: `{"name":"Checkout bug"}`                                          |
| `POST /api/comparisons`                     | Replays a recording against another address and compares                             |
| `POST /api/scenarios/:id/run`               | Runs a scenario                                                                      |
| `POST /api/scenarios/:id/load`              | Starts a load test. `GET` gives the last results                                     |
| `GET /api/jobs/:id`                         | Result of a comparison, a scenario or a load test                                    |
| `POST /api/mocks`                           | Makes a mock server with `name` and `text`                                           |
| `POST /api/mocks/:id/control`               | `stop`, `start`, `drop`, `restart`, `silent`, `flood`…                               |
| `WS /api/live`                              | Everything, as it happens                                                            |

## Messages

| Protocol   | What to send                                                                    |
| ---------- | ------------------------------------------------------------------------------- |
| WebSocket  | `{"kind":"text","data":"hello"}` or `{"kind":"binary","data":"AQL/"}` in base64 |
| Socket.IO  | `{"kind":"event","event":"join","args":[{"room":"support"}],"ack":true}`        |
| MQTT, AMQP | `{"kind":"publish","topic":"lights/kitchen","data":"on"}`                       |

A key only sees the connections it opened, and the ones opened with `"shared": true`, which everyone sees.

For an agent there is something better: see [Connect an agent](agents.md).
