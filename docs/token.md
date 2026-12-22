# Sign in before connecting

Many servers want a token that expires after a few minutes. Socket Tester can ask for it and keep it fresh.

## Set it up

1. In **Settings**, **Variables**, add the user and the password. Mark the password as secret.
2. Open **Get the token before connecting** from the search box, with `Ctrl K`.
3. Write the address and what to send, and press **Try it now**.
4. Choose which value of the reply is the token, and save it.

## Use it

The token is kept in a variable. Write its name with a dollar sign in an address, a header or a message:

```text
Authorization: Bearer $TOKEN
```

It is renewed before it expires. If the server rejects it earlier, Socket Tester signs in again and retries once.

## What happens with secrets

A secret is never sent back to the browser, and the messages you see keep its name instead of its value. On the server it
is kept in a file that only the app can read. It is not encrypted, so protect the `data` volume like any other secret.
