import { type Channel, type ChannelModel, connect } from 'amqplib';

export const BILLING_EXCHANGE = 'socket-tester.billing';
const EVERY_MS = 500;
const TIMEOUT_MS = 2_000;
/** In Docker, finding out that there is no RabbitMQ takes 5 s, because its name cannot be found. */
const SOON_MS = 400;

/**
 * Invoices for the AMQP test. It needs RabbitMQ, which is optional. With nobody listening the exchange throws the
 * messages away, so leaving it on costs nothing.
 */
export class Billing {
  readonly #url: string;
  #model: ChannelModel | null = null;
  #starting: Promise<boolean> | null = null;
  #timer: NodeJS.Timeout | undefined;
  #closed = false;

  constructor(url: string) {
    this.#url = url;
  }

  /** Like `isReady`, but it does not hold the answer for long. The start goes on, so the next time it can be true. */
  isReadySoon(): Promise<boolean> {
    let timer: NodeJS.Timeout;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(resolve, SOON_MS, false);
    });
    return Promise.race([this.isReady(), late]).finally(() => clearTimeout(timer));
  }

  /** Starts it when needed. False when RabbitMQ is not running. */
  isReady(): Promise<boolean> {
    if (this.#model) return Promise.resolve(true);
    this.#starting ??= this.#start().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  close(): void {
    this.#closed = true;
    this.#stop();
  }

  async #start(): Promise<boolean> {
    try {
      const model = await connect(this.#url, { timeout: TIMEOUT_MS });
      if (this.#closed) {
        await model.close();
        return false;
      }
      model.on('error', () => {});
      model.on('close', () => this.#stop());
      this.#model = model;
      const channel = await model.createChannel();
      channel.on('error', () => {});
      await channel.assertExchange(BILLING_EXCHANGE, 'topic', { durable: false });
      let count = 0;
      this.#timer = setInterval(() => publish(channel, ++count), EVERY_MS);
      return true;
    } catch {
      this.#stop();
      return false;
    }
  }

  #stop(): void {
    clearInterval(this.#timer);
    const model = this.#model;
    this.#model = null;
    model?.close().catch(() => {});
  }
}

function publish(channel: Channel, count: number): void {
  const failed = count % 5 === 0;
  const invoice = {
    invoice: `F-${1_000 + count}`,
    total: 20 + ((count * 13) % 200),
    ...(failed && { error: 'card declined' }),
  };
  try {
    channel.publish(
      BILLING_EXCHANGE,
      failed ? 'invoice.failed' : 'invoice.created',
      Buffer.from(JSON.stringify(invoice)),
      {
        contentType: 'application/json',
      },
    );
  } catch {
    // The channel closed between two ticks. The next check starts it again.
  }
}
