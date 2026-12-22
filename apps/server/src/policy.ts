import type { NetworkPolicy } from '@socket-tester/engine';
import { TEST_PREFIX } from '@socket-tester/mock';

/** A mock server: /mock/<key>, and whatever your app adds after it. */
export const MOCK_PATH = /^\/mock\/([\w-]{16})(\/|$)/;

/** Only plain values, so the thread of the load tests can make the same policy. */
export interface PolicySettings {
  isPublic: boolean;
  localhostAlias: string;
  /** RabbitMQ of the AMQP test. */
  amqpUrl: string;
}

export function createPolicy(
  settings: PolicySettings,
  port: () => number,
  isOurMock: (key: string) => boolean,
): NetworkPolicy {
  const broker = settings.amqpUrl && new URL(settings.amqpUrl).host;
  return {
    allowPrivate: !settings.isPublic,
    // Our own servers can always be reached, even from a server that blocks private networks.
    isTrusted: (url) =>
      (url.host === `localhost:${port()}` &&
        (url.pathname.startsWith(TEST_PREFIX) || MOCK_PATH.test(url.pathname))) ||
      (broker !== '' && url.host === broker),
    // From the outside this server can have another port, another name or HTTPS. The key says that it is ours.
    shortcut: (url) => {
      const key = MOCK_PATH.exec(url.pathname)?.[1];
      return key && isOurMock(key) ? new URL(`ws://localhost:${port()}${url.pathname}${url.search}`) : null;
    },
    ...(settings.localhostAlias && { localhostAlias: settings.localhostAlias }),
  };
}
