# Test a server on your computer

Use `localhost` as always:

```text
ws://localhost:8080/socket
```

When Socket Tester runs in Docker, `localhost` would be the container itself. That is why it is redirected to your
computer.

## On Linux

Your server has to listen on `0.0.0.0`. Docker cannot reach a server that only listens on `127.0.0.1`, and you will see
"Nothing is listening on that port".

## With a self-signed certificate

The connection stops at **Secure with TLS**. If the server is yours, press **Connect without checking the certificate**.
