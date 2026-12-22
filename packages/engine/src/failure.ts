import type { Failure, StepName } from '@socket-tester/schema';

/** An error we can explain to the person. `code` is stable, `message` is for reading. */
export class EngineError extends Error {
  readonly code: string;
  readonly step: StepName | undefined;
  readonly httpStatus: number | undefined;
  /** The server did not accept who we are. New credentials may help. */
  readonly unauthorized: boolean;

  constructor(
    code: string,
    message: string,
    extra: { step?: StepName; httpStatus?: number; unauthorized?: boolean } = {},
  ) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.step = extra.step;
    this.httpStatus = extra.httpStatus;
    this.unauthorized = extra.unauthorized ?? (extra.httpStatus === 401 || extra.httpStatus === 403);
  }

  toFailure(): Failure {
    return {
      code: this.code,
      message: this.message,
      ...(this.step && { step: this.step }),
      ...(this.httpStatus && { httpStatus: this.httpStatus }),
    };
  }
}

const NETWORK: Record<string, string> = {
  ENOTFOUND: 'No server has that name. Check the address.',
  EAI_AGAIN: 'The name could not be looked up. Check your internet connection.',
  ECONNREFUSED: 'Nothing is listening on that port.',
  ECONNRESET: 'The server cut the connection.',
  ETIMEDOUT: 'The server did not answer in time.',
  EHOSTUNREACH: 'There is no route to that server.',
  ENETUNREACH: 'There is no route to that network.',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'The server uses a self-signed certificate.',
  SELF_SIGNED_CERT_IN_CHAIN: 'The certificate chain includes one that nobody vouches for.',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'The server did not send its full certificate chain.',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'The certificate comes from an authority this server does not know.',
  CERT_HAS_EXPIRED: 'The certificate has expired.',
  ERR_TLS_CERT_ALTNAME_INVALID: 'The certificate belongs to another name.',
  EPROTO: 'The server does not speak TLS on that port.',
};

export function fromNetworkError(error: unknown, step?: StepName): EngineError {
  if (error instanceof EngineError) return error;
  const cause = error as NodeJS.ErrnoException & { errors?: NodeJS.ErrnoException[] };
  // Trying several addresses gives an AggregateError, and its first cause is the useful one.
  const code = cause?.code ?? cause?.errors?.[0]?.code ?? 'UNKNOWN';
  const message = NETWORK[code] ?? (cause?.message || 'The connection failed.');
  return new EngineError(code, message, step ? { step } : {});
}

const HTTP: Record<number, string> = {
  204: 'The server says there is nothing more to send.',
  400: 'The server did not accept the request. Check the path and the options.',
  401: 'The server wants credentials.',
  403: 'The server refused these credentials or this origin.',
  404: 'There is no socket at that path.',
  426: 'The server asks for a different protocol.',
  429: 'The server says there are too many connections.',
  502: 'The proxy could not reach the real server.',
  503: 'The server is not available right now.',
  504: 'The proxy waited too long for the real server.',
};

export function fromHttpStatus(status: number): EngineError {
  const message =
    status >= 300 && status < 400
      ? 'The server redirects to another address. Use that one instead.'
      : (HTTP[status] ?? 'The server answered, but did not open a socket.');
  return new EngineError(`HTTP_${status}`, message, { step: 'handshake', httpStatus: status });
}

/** Trying again with the same settings would get the same answer. */
export function isPermanent(error: EngineError): boolean {
  if (error.unauthorized || error.code === 'MISSING_VARIABLE') return true;
  return error.httpStatus !== undefined && [204, 400, 404, 426].includes(error.httpStatus);
}
