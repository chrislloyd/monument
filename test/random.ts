// Makes up random things. The same seed always makes up the same things, so a
// problem that was found once can be found again.

export class Random {
  #state: number;

  constructor(readonly seed: number) {
    this.#state = seed;
  }

  /** A number from 0 up to, but not including, 1. */
  next(): number {
    // Known as "mulberry32": small, fast and random enough for tests.
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  }

  /** A whole number from 0 up to, but not including, the limit. */
  below(limit: number): number {
    return Math.floor(this.next() * limit);
  }

  chance(likelihood: number): boolean {
    return this.next() < likelihood;
  }

  pick<Thing>(things: readonly Thing[]): Thing {
    return things[this.below(things.length)]!;
  }

  list<Thing>(longest: number, make: () => Thing): Thing[] {
    return Array.from({ length: this.below(longest + 1) }, make);
  }
}

/** Set RANDOM_TESTS=100 to try 100 times as many. */
const times = Number(process.env.RANDOM_TESTS ?? 1);

/** Runs a check with many different seeds, and says which seed went wrong. */
export async function tryMany(
  count: number,
  check: (random: Random) => void | Promise<void>,
): Promise<void> {
  const only = process.env.SEED;
  if (only !== undefined) return await check(new Random(Number(only)));

  for (let seed = 0; seed < count * times; seed++) {
    try {
      await check(new Random(seed));
    } catch (error) {
      console.error(`This went wrong with SEED=${seed}. Set that to try only this one again.`);
      throw error;
    }
  }
}
