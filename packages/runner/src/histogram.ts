/** Each step is 2% bigger than the one before, which is closer than anyone reads a time. */
const STEP = Math.log(1.02);

/** Counts times by size, so millions of them take no more memory than a few. */
export class Histogram {
  readonly #counts: number[] = [];
  count = 0;

  add(ms: number): void {
    const place = Math.floor(Math.log(ms + 1) / STEP);
    this.#counts[place] = (this.#counts[place] ?? 0) + 1;
    this.count++;
  }

  /** The time that this part of them did not pass, or null when there are none. */
  at(share: number): number | null {
    if (this.count === 0) return null;
    let left = Math.ceil(share * this.count);
    for (let place = 0; place < this.#counts.length; place++) {
      left -= this.#counts[place] ?? 0;
      // The middle of the step.
      if (left <= 0) return Math.exp((place + 0.5) * STEP) - 1;
    }
    return null;
  }
}
