const RELOADED = 'socket-tester-reloaded';
const isUp = () =>
  fetch('/api/session').then(
    (response) => response.ok,
    () => false,
  );

/**
 * Loads a part of the page that is not there from the start. It fails when the server is restarting, or when it was
 * updated with this tab open and the old file is gone. Reloading fixes both, once the server answers.
 */
export async function loadPart<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    // Reloading did not help a moment ago, so it would not help now.
    if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < 30_000) throw error;
    while (!(await isUp())) await new Promise((resolve) => setTimeout(resolve, 1_000));
    sessionStorage.setItem(RELOADED, String(Date.now()));
    location.reload();
    return new Promise<never>(() => {});
  }
}
