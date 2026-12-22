export interface Line {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Above this the exact answer takes too long, so everything is shown as changed. */
const MAX_CELLS = 1_000_000;

/** Lines that changed between two texts, keeping the longest common part. */
export function compareLines(before: string[], after: string[]): Line[] {
  const bare = (line: string) => line.replace(/,$/, '');
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  const old = before.slice(head).map(bare);
  const now = after.slice(head).map(bare);
  const same = after.slice(0, head).map((text): Line => ({ kind: 'same', text }));
  if (old.length * now.length > MAX_CELLS) {
    return [
      ...same,
      ...before.slice(head).map((text): Line => ({ kind: 'removed', text })),
      ...after.slice(head).map((text): Line => ({ kind: 'added', text })),
    ];
  }
  const width = now.length + 1;
  // lengths[i * width + j]: longest common part of old[i..] and now[j..].
  const lengths = new Uint32Array((old.length + 1) * width);
  const at = (i: number, j: number) => lengths[i * width + j] ?? 0;
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        old[i] === now[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const lines: Line[] = same;
  let i = 0;
  let j = 0;
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && old[i] === now[j]) {
      lines.push({ kind: 'same', text: after[head + j] ?? '' });
      i++;
      j++;
    } else if (i < old.length && (j >= now.length || at(i + 1, j) >= at(i, j + 1))) {
      lines.push({ kind: 'removed', text: before[head + i++] ?? '' });
    } else {
      lines.push({ kind: 'added', text: after[head + j++] ?? '' });
    }
  }
  return lines;
}
