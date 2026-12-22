# Connect an agent

Agents such as Claude Code can use Socket Tester by themselves, with MCP. They connect to your server, send messages, read the
answers and leave scenarios and mock servers ready. What they open appears in your list of sessions, so you can watch.

Create a key in **Settings**, **Access**, and add it to your agent. In Claude Code:

```bash
claude mcp add --transport http socket-tester http://localhost:3000/mcp \
  --header "Authorization: Bearer $SOCKET_TESTER_KEY"
```

In others, use the address `http://localhost:3000/mcp` with the header `Authorization: Bearer <key>`.

Then ask for what you need: "connect to ws://localhost:4000, find out why the subscription fails and write a scenario that
checks it".

## What it can do

| Tool                            | What it does                                                   |
| ------------------------------- | -------------------------------------------------------------- |
| `list`                          | Sessions, saved connections, scenarios, mocks and test servers |
| `connect`, `close`              | Opens and closes a session, with the diagnosis when it fails   |
| `send`                          | Sends a message                                                |
| `read_messages`                 | Reads the messages of a session                                |
| `wait_for_message`              | Waits for one with the fields it expects                       |
| `save_scenario`, `run_scenario` | Writes a test and runs it                                      |
| `save_mock`                     | Makes a mock server, and gives its address                     |
| `read_file`                     | Reads a scenario or a mock server                              |

It cannot change the password, make keys or start load tests.

## Before giving it a key

The agent can connect to whatever this server can reach, and read the messages of the sessions it opens. It sees the names of
your variables and never their values, but it can send them in a message. Delete the key when you do not need it.

On a public server there is no access for agents.
