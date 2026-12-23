import type { Channel, ChannelModel } from 'amqplib';

export const BILLING_EXCHANGE = 'socket-tester.billing';
const EVERY_MS = 1_000;
/** In Docker, finding out that there is no RabbitMQ takes 5 s, because its name cannot be found. */
const SOON_MS = 400;

export interface BillingOptions {
  /** `finished` has to be called for each message that comes back. */
  connect: () => Promise<{ model: ChannelModel; finished: () => void }>;
  /** Without anybody listening for this long, it stops and leaves the broker as it was. Without it, it never stops. */
  idleMs?: number;
  onStop?: () => void;
}

/** Invoices for the AMQP test, sent to a RabbitMQ of ours or of the person. */
export class Billing {
  readonly #options: BillingOptions;
  #model: ChannelModel | null = null;
  #starting: Promise<void> | null = null;
  #timer: NodeJS.Timeout | undefined;
  #closed = false;

  constructor(options: BillingOptions) {
    this.#options = options;
  }

  /** False when RabbitMQ is not running. The start goes on after the answer, so the next time it can be true. */
  isReadySoon(): Promise<boolean> {
    let timer: NodeJS.Timeout;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(resolve, SOON_MS, false);
    });
    const ready = this.start().then(
      () => true,
      () => false,
    );
    return Promise.race([ready, late]).finally(() => clearTimeout(timer));
  }

  /** Does nothing when it is already on. Fails with the reason. */
  start(): Promise<void> {
    if (this.#model) return Promise.resolve();
    this.#starting ??= this.#start().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  close(): void {
    this.#closed = true;
    this.#stop();
  }

  async #start(): Promise<void> {
    const { connect, idleMs } = this.#options;
    try {
      const { model, finished } = await connect();
      model.on('error', () => {});
      if (this.#closed) {
        await model.close();
        return;
      }
      model.on('close', () => this.#stop());
      this.#model = model;
      const channel = await model.createChannel();
      channel.on('error', () => {});
      await channel.assertExchange(BILLING_EXCHANGE, 'topic', { durable: false });
      let count = 0;
      let unheard = 0;
      // The broker gives back what no queue wanted.
      channel.on('return', () => {
        finished();
        unheard++;
        if (idleMs === undefined || unheard * EVERY_MS < idleMs) return;
        clearInterval(this.#timer);
        channel
          .deleteExchange(BILLING_EXCHANGE, { ifUnused: true })
          .catch(() => {})
          .finally(() => this.#stop());
      });
      let before = 0;
      this.#timer = setInterval(() => {
        // Nothing came back since the last one, so somebody is listening.
        if (unheard === before) unheard = 0;
        before = unheard;
        publish(channel, ++count);
      }, EVERY_MS);
    } catch (error) {
      this.#stop();
      throw error;
    }
  }

  #stop(): void {
    clearInterval(this.#timer);
    const model = this.#model;
    this.#model = null;
    model?.close().catch(() => {});
    this.#options.onStop?.();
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
      { contentType: 'application/json', mandatory: true },
    );
  } catch {
    // The channel closed between two ticks. The next check starts it again.
  }
}
