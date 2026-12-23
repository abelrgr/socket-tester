/** What went wrong, in words that do not depend on who answers. The most useful ones say what to do. */
export function explainStatus(status: number, said: string): Error {
  if (status === 401) return new Error('The provider does not accept this key. Check it and add it again.');
  if (status === 402) return new Error('Your account with this provider has no credit left.');
  if (status === 403) return new Error('This key cannot use that model.');
  if (status === 404) return new Error('That model does not exist. Choose another one.');
  if (status === 429)
    return new Error('You reached the limit of your account, or it has no credit. Try again in a while.');
  if (status >= 500) return new Error('The provider has a problem right now. Try again in a while.');
  // It is about the request, and nobody explains it better than the one who refused it.
  return said ? new Error(said) : new Error('The provider did not accept the question.');
}

export const stopped = () => new Error('Stopped.');
/** The only failure that can go away by itself in a moment. */
export class Unreachable extends Error {}
export const unreachable = () =>
  new Unreachable(
    'The connection with the provider was cut. It happens without internet, or when a network of this computer changes.',
  );
export const badForm = () => new Error('The answer did not come in the right form. Ask again.');
export const tooLong = () => new Error('The answer was too long and it was cut. Ask for something smaller.');
export const declined = () => new Error('The model did not want to answer this question.');
