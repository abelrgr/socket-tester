# Command line and CI

The same scenarios run without the screen. The command ends with an error when one fails, so your CI stops.

```bash
docker compose exec app socket-tester run /data/scenarios
```

## With the files of your project

Keep the scenarios and the connections together in your repository:

```text
sockets/
  collections/orders.ws.yaml
  scenarios/order-ships.scenario.yaml
```

Then run them with the image:

```bash
docker run --rm -v "$PWD/sockets:/sockets" -w /sockets -e TOKEN socket-tester \
  socket-tester run scenarios
```

`-e TOKEN` gives the scenario the variable `$TOKEN` of your computer or your CI. Its value is not printed.

## Options

| Option                            | What it does                                                       |
| --------------------------------- | ------------------------------------------------------------------ |
| `--report junit --out report.xml` | A report that GitHub, GitLab and Jenkins read. `json` is there too |
| `--var NAME=value`                | Gives a variable. Can be repeated                                  |
| `--parallel 4`                    | Several scenarios at the same time                                 |
| `--collections <folder>`          | Where the saved connections are, if it is another place            |

Two more commands use the same kind of files: `socket-tester load` for a [load test](load-tests.md) and `socket-tester mock`
for a [mock server](mock-servers.md).

It ends with 0 when all of them passed, 1 when one failed and 2 when it could not start.
