# Server settings

Write them in a file called `.env` next to `compose.yaml`, then run `docker compose up -d` again. All of them are optional.

| Setting                  | What it does                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `SOCKET_TESTER_PASSWORD` | Your own password. Leave it empty to get one made for you                            |
| `SOCKET_TESTER_MODE`     | Use `public` if people you do not know can enter                                     |
| `BIND`                   | Who can reach it. `127.0.0.1` is only this computer, `0.0.0.0` is your whole network |
| `PORT`                   | The port on your computer. 3000 by default                                           |
| `PUBLIC_URL`             | The address people use, when it is not localhost                                     |
| `TRUST_PROXY`            | Set it to 1 only behind your own reverse proxy                                       |

## The public mode

It blocks private networks, so nobody can use your server to look inside them. It also lowers the limits, and keeps
nothing of the visitors on the disk.

## Behind a reverse proxy

Set `PUBLIC_URL` to the address with `https://`, and `TRUST_PROXY=1`. The proxy has to let WebSocket through and send
`X-Forwarded-For` and `X-Forwarded-Proto`.
