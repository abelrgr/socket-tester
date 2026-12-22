# It keeps disconnecting

A WebSocket says why it closed with a number. These are the usual ones:

| Code         | Meaning                                                                   |
| ------------ | ------------------------------------------------------------------------- |
| 1000         | Normal. Someone closed it on purpose                                      |
| 1001         | The server is stopping, or the page was closed                            |
| 1005         | It closed without giving a reason                                         |
| 1006         | It was cut without a goodbye. Often a proxy that closes quiet connections |
| 1008         | Your message broke a rule of the server                                   |
| 1009         | The message was too big                                                   |
| 1011         | The server had an error                                                   |
| 1012         | The server is restarting                                                  |
| 4000 to 4999 | Defined by each app. Look in its own documentation                        |

## If it is always after the same time

A proxy is closing connections with no traffic. In **Settings**, **Connections**, choose a ping shorter than that time.

## What Socket Tester does

It tries again, waiting longer each time up to 30 seconds. When it comes back it subscribes again, and an SSE stream
continues after the last event it saw. It stops if the server refuses the credentials, because trying again would not help.
