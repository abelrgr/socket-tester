# Run a load test

A load test repeats a scenario with many clients at the same time. Use it only with servers that are yours: for anyone else it
looks like an attack.

1. Write a scenario that sends something and expects the answer.
2. Open **Load** and choose it.
3. Say how many clients, and how slow is too slow.

Each client connects once and starts the scenario again every second. The first ones come in little by little, and leave the
same way.

## What it measures

A round trip goes from a `send` to the message that the next `expect` was waiting for. You say in the scenario which
message is the answer, so nothing is guessed.

| Result                | What it means                                                           |
| --------------------- | ----------------------------------------------------------------------- |
| Messages answered     | How many of the `expect` found their message in time                    |
| Round trip, median    | Half of them were faster than this                                      |
| 95th percentile, peak | 95 of every 100 were faster than this, in the worst moment of the run   |
| Time to reconnect     | From the end of a cut until being connected again. Only with **Tunnel** |

The clients run apart from the app, so looking at the screen does not change the result. When the computer itself cannot
keep up, it says so.

`$client` is the number of the client and `$turn` the number of the repetition, so each one can use its own data:

```yaml
- send: { type: login, user: user-$client }
- send: { type: ping, id: $client-$turn }
- expect: { type: pong, id: $client-$turn }
```

## Networks

| Network   | What it does                                                    |
| --------- | --------------------------------------------------------------- |
| Office    | Nothing                                                         |
| Mobile 4G | 60 ms more in each round trip, and 0.5% of the packets are lost |
| Bad Wi-Fi | 120 ms more, and 3% are lost                                    |
| Tunnel    | Each client is cut for two seconds, every 30 seconds            |

A lost packet does not lose a message. TCP sends it again, so that message and the ones behind it arrive later.

## In your CI

```bash
socket-tester load ping.scenario.yaml --clients 500 --up 10s --hold 60s --down 10s \
  --max-p95 250 --max-failed 1 --out result.json
```

It ends with an error when it is over a limit. `socket-tester load --help` has all the options.
