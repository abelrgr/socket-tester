# It does not connect

The diagnosis stops at the step that failed. Each step points to a different cause.

| Step            | What to look at                                                                            |
| --------------- | ------------------------------------------------------------------------------------------ |
| Find the server | The name does not exist. Look for a typing mistake, or a VPN that is off                   |
| Open TCP        | The machine is there, but nothing listens on that port or a firewall blocks it             |
| Secure with TLS | The certificate has expired, belongs to another name or is self-signed                     |
| Handshake       | The server answered, but refused. 401 and 403 are about credentials, 404 is about the path |
| First message   | You are connected. Some servers wait for you to speak first                                |

## It works in the browser but not here

The server may check where the page comes from. Add a header with the address of your site:

```text
Origin: https://example.com
```

## This server does not connect to private networks

Whoever installed it opened it to the public, so it only reaches the internet. Install your own copy to test servers on
your network.

If it is your own computer, see [how localhost works in Docker](local-server.md).
