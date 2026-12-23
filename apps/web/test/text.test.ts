import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { es } from '../src/lib/es.ts';

const root = new URL('../../../', import.meta.url).pathname;
const read = (pattern: string) => globSync(root + pattern).map((path) => readFileSync(path, 'utf8'));
const find = (texts: string[], pattern: RegExp) =>
  texts.flatMap((text) =>
    [...text.matchAll(pattern)].map((match) => (match[1] ?? match[2] ?? '').replaceAll("\\'", "'")),
  );

it('has every text of the interface in Spanish', () => {
  const code = read('apps/web/src/**/*.{ts,tsx}');
  const used = [
    ...find(code, /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g),
    ...find(code, /new (?:Error|Unreachable)\(\s*'((?:[^'\\]|\\.)*[.?])'/g),
    ...find(code, /handshake: '([^']+)'/g),
  ];
  expect(used.length).toBeGreaterThan(300);
  expect([...new Set(used)].filter((text) => !(text in es))).toEqual([]);
});

it('has the explanations of the server in Spanish', () => {
  const code = read('{packages/engine,packages/runner,apps/server,packages/mock}/src/*.ts');
  const used = [
    ...find(code, /new EngineError\(\s*'[^']+',\s*'((?:[^'\\]|\\.)*)'/g),
    ...find(code, /fail\(\s*c,\s*\d+,\s*'[A-Z_]+',\s*'([^']+)'/g),
    ...find(code, /about: '([^']+)'/g),
  ];
  expect(used.length).toBeGreaterThan(30);
  expect([...new Set(used)].filter((text) => !(text in es))).toEqual([]);
});

it('keeps the places for values', () => {
  const places = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [english, spanish] of Object.entries(es))
    expect(places(spanish), english).toEqual(places(english));
});
