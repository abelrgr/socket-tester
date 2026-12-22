import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

export interface WebFile {
  body: Uint8Array<ArrayBuffer>;
  type: string;
  /** Its name changes with its content, so the browser can keep it forever. */
  isFixed: boolean;
}

/**
 * The interface, read once when the server starts. A request can only ask for one of these names, so it can never
 * reach another file.
 */
export function readWeb(setting: string): Map<string, WebFile> | null {
  const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  // Next to the built server, or in its own folder while developing.
  const places = setting ? [setting] : [here('./web'), here('../../web/dist')];
  const directory = places.find((place) => existsSync(join(place, 'index.html')));
  if (!directory) return null;
  const files = new Map<string, WebFile>();
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const path = join(entry.parentPath, entry.name);
    const name = `/${relative(directory, path).split(sep).join('/')}`;
    files.set(name, { body: new Uint8Array(readFileSync(path)), type, isFixed: name.startsWith('/assets/') });
  }
  return files;
}
