import { useMemo } from 'react';
import { es } from './es.ts';
import { type Language, useSettings } from './settings.ts';

export type Translate = (text: string, values?: Record<string, string | number>) => string;

/** The English text is the key, so a missing translation shows English and never a code. */
export function translator(language: Language): Translate {
  return (text, values = {}) => {
    const found = language === 'es' ? (es[text] ?? text) : text;
    return found.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
  };
}

export function useText(): Translate {
  const language = useSettings((state) => state.language);
  return useMemo(() => translator(language), [language]);
}

export const formatNumber = (value: number, language: Language) => value.toLocaleString(language);

export function formatMs(ms: number): string {
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  if (ms < 10_000) return `${Math.round(ms)} ms`;
  return `${(ms / 1_000).toFixed(1)} s`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_024 * 1_024) return `${(bytes / 1_024).toFixed(1)} KB`;
  return `${(bytes / 1_024 / 1_024).toFixed(1)} MB`;
}

export function formatClock(at: number): string {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}

export function formatAgo(at: number, now: number, language: Language): string {
  const seconds = Math.round((at - now) / 1_000);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  for (const [unit, size] of [
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ] as const) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return format.format(seconds, 'second');
}

export const formatDay = (at: number, language: Language) =>
  new Date(at).toLocaleDateString(language, { day: 'numeric', month: 'short' });
