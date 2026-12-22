# Watch your own app

Socket Tester can sit between your app and its server. You see both directions, and you can stop, change or drop any
message.

## Set it up

1. Open **New connection**, then **My app**.
2. Write the address your app uses now, and press **Make the address**.
3. Use the new address in your app in place of the old one. Nothing else in your code changes.

Your app connects to the real server through it. Its headers, its cookies and what it adds to the address go along.

## Stop a message

In the session of your app, choose what to stop:

| Option                           | What waits for you                                |
| -------------------------------- | ------------------------------------------------- |
| Nothing                          | Everything goes through                           |
| What my app sends with this text | For example `order.cancel`. The others go through |
| Everything                       | Both directions, one by one                       |

A message that waits can be sent as it is, edited or dropped. Dropping one is a good way to see what your app does when no
answer comes. **Delay the server** makes the real server look slow.

## Good to know

- The address works without the password, because your app does not know it. Keep it private, and delete it when you
  finish.
- If your app is on a page with HTTPS, Socket Tester needs HTTPS too, except on `localhost`. Browsers ask for it.
- It works with WebSocket. For Socket.IO, tell your app to use only the `websocket` transport.
