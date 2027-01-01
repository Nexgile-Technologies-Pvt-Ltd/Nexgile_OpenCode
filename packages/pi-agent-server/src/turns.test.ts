import { describe, expect, it } from 'bun:test';
import { turns } from './turns.ts';

/** Pieces of work that end when the test says so. */
function work() {
  const began: number[] = [];
  const ends = new Map<number, (error?: Error) => void>();
  return {
    began,
    piece: (n: number) => () => new Promise<number>((resolve, reject) => {
      began.push(n);
      ends.set(n, error => (error ? reject(error) : resolve(n)));
    }),
    end: async (n: number, error?: Error) => {
      ends.get(n)!(error);
      await Bun.sleep(0);
    },
  };
}

describe('commands take turns (LST-4)', () => {
  it('lets so many work at once, and the others in the order in which they came', async () => {
    const { began, piece, end } = work();
    const take = turns(2);
    const all = [1, 2, 3, 4, 5].map(n => take(piece(n)));
    await Bun.sleep(0);
    expect(began).toEqual([1, 2]);
    await end(2);
    expect(began).toEqual([1, 2, 3]);
    await end(1);
    await end(3);
    expect(began).toEqual([1, 2, 3, 4, 5]);
    await end(4);
    await end(5);
    expect(await Promise.all(all)).toEqual([1, 2, 3, 4, 5]);
  });

  it('gives the place on after a mistake too', async () => {
    const { began, piece, end } = work();
    const take = turns(1);
    const first = take(piece(1)).catch((error: Error) => error.message);
    const second = take(piece(2));
    await Bun.sleep(0);
    await end(1, new Error('no such command'));
    expect(await first).toBe('no such command');
    expect(began).toEqual([1, 2]);
    await end(2);
    expect(await second).toBe(2);
  });

  it('forgets the one who is stopped while waiting, and nobody loses a place by it', async () => {
    const { began, piece, end } = work();
    const take = turns(1);
    const first = take(piece(1));
    const stopped = new AbortController();
    const second = take(piece(2), stopped.signal).catch((error: Error) => error.message);
    const third = take(piece(3));
    stopped.abort();
    expect(await second).toBe('Operation aborted');
    expect(await take(piece(4), stopped.signal).catch((error: Error) => error.message)).toBe('Operation aborted');
    await end(1);
    expect(began).toEqual([1, 3]);
    await end(3);
    expect(await Promise.all([first, third])).toEqual([1, 3]);
    // the place is free again
    const fifth = take(piece(5));
    await Bun.sleep(0);
    await end(5);
    expect(await fifth).toBe(5);
  });
});
