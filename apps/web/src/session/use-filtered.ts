import type { MessageRecord } from '@socket-tester/schema';
import { useMemo, useRef } from 'react';
import { type Filter, type MessageList, matcher } from '../lib/messages.ts';

/** Messages that pass the filter. New ones are checked as they come, and old ones are not checked again. */
export function useFiltered(list: MessageList, filter: Filter): MessageRecord[] {
  const matches = useMemo(() => matcher(filter), [filter]);
  const cache = useRef({ matches, epoch: -1, read: 0, found: [] as MessageRecord[] });
  const isEverything = filter.text.trim() === '' && filter.direction === 'all' && filter.range === null;
  if (isEverything) return list.items;
  const state = cache.current;
  if (state.matches !== matches || state.epoch !== list.epoch) {
    cache.current = { matches, epoch: list.epoch, read: 0, found: [] };
  }
  const { read, found } = cache.current;
  for (let index = read; index < list.items.length; index++) {
    const message = list.items[index];
    if (message && matches(message)) found.push(message);
  }
  cache.current.read = list.items.length;
  return found;
}
