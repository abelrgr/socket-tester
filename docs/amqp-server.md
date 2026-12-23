# Get an AMQP server to test with

The **Billing queue** test sends invoices through an AMQP server of your own. RabbitMQ is the usual one. Get it in one of
these ways, write its address in **Test servers**, **Billing queue**, and press **Start and connect**.

## Free on the internet

You install nothing, and it also works when Socket Tester is on another computer.

1. Make an account at [CloudAMQP](https://www.cloudamqp.com). The free plan does not ask for a card.
2. Create an instance with the plan **Little Lemur**.
3. When it is ready, open it and copy its **AMQP URL**. It has the user and the password inside.

The free plan allows a million messages a month. The test sends one per second, and stops a minute after nobody listens.

## On your computer

With [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and open, run:

```bash
docker run -d --name rabbitmq -p 5672:5672 rabbitmq:4-alpine
```

After half a minute, use this address:

```text
amqp://localhost:5672
```

While it runs, other computers in your network can reach it too, so use it only for tests. To stop it and delete it:

```bash
docker rm -f rabbitmq
```

RabbitMQ can also be [installed without Docker](https://www.rabbitmq.com/docs/download).

## What it does in your server

It makes one exchange, `socket-tester.billing`, and a temporary queue while you listen. It does not touch anything else, and
it deletes the exchange when the test stops. If you come back later and the session says that the exchange does not exist,
start the test again from **Test servers**.

## If it does not connect

| What you see                            | What to do                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| Nothing is listening on that port       | RabbitMQ is still starting, or it is not running. Wait a little and try again        |
| The user or the password is not right   | The user `guest` only works from the same computer. Make another one, as shown below |
| It does not connect to private networks | This Socket Tester is open to everyone. Use a server on the internet                 |

`localhost` is the computer where Socket Tester runs. If you open Socket Tester from another one, use the free server on the
internet, or the address of your computer in your network.

To make a user in a RabbitMQ installed without Docker, choose your own password:

```bash
rabbitmqctl add_user tester YOUR_PASSWORD
rabbitmqctl set_permissions -p / tester ".*" ".*" ".*"
```

Its address is then `amqp://tester:YOUR_PASSWORD@localhost:5672`.
