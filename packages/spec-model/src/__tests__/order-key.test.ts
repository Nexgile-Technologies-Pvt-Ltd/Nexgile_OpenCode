/**
 * SPC-11: fractional order keys (`keyBetween`, `spreadKeys`): the shortest key between two, string order equal to
 * the intended order, and 10,000 random inserts staying under 64 characters.
 */
import { describe, expect, it } from 'bun:test';
import { isOrderKey, keyBetween, ORDER_KEY_MAX_CHARS, spreadKeys } from '../order-key.ts';

/** A small deterministic generator (mulberry32), so a failure names the seed that made it. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sorted = (keys: readonly string[]) => [...keys].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

describe('keyBetween', () => {
  it('starts in the middle and places keys before, after and between', () => {
    expect(keyBetween(null, null)).toBe('i');
    expect(keyBetween('i', null)).toBe('r');
    expect(keyBetween(null, 'i')).toBe('9');
    expect(keyBetween('1', '2')).toBe('1i');
    expect(keyBetween('1', '1i')).toBe('19');
    expect(keyBetween('a1', 'a2')).toBe('a1i');
    expect(keyBetween('az', 'b')).toBe('azi');
    expect(keyBetween('a', 'a01')).toBe('a00i');
  });

  it('returns a key strictly between, never ending in 0', () => {
    const next = random(7);
    const pool = ['i'];
    for (let n = 0; n < 2000; n++) {
      const ordered = sorted(pool);
      const at = Math.floor(next() * (ordered.length + 1));
      const a = at === 0 ? null : (ordered[at - 1] as string);
      const b = at === ordered.length ? null : (ordered[at] as string);
      const k = keyBetween(a, b);
      expect(isOrderKey(k)).toBe(true);
      if (a !== null) expect(a < k).toBe(true);
      if (b !== null) expect(k < b).toBe(true);
      pool.push(k);
    }
  });

  it('refuses keys that are not keys, and a range that is empty', () => {
    expect(() => keyBetween('a0', null)).toThrow(RangeError);
    expect(() => keyBetween('A', null)).toThrow(RangeError);
    expect(() => keyBetween('', null)).toThrow(RangeError);
    expect(() => keyBetween('b', 'a')).toThrow(RangeError);
    expect(() => keyBetween('a', 'a')).toThrow(RangeError);
  });

  it('keeps 10,000 random inserts under 64 characters, in the order they were placed', () => {
    for (const seed of [1, 2, 3]) {
      const next = random(seed);
      // the intended order is the list itself; each insert goes to a random place in it
      const list: string[] = [];
      let longest = 0;
      for (let n = 0; n < 10_000; n++) {
        const at = Math.floor(next() * (list.length + 1));
        const k = keyBetween(at === 0 ? null : (list[at - 1] as string), at === list.length ? null : (list[at] as string));
        list.splice(at, 0, k);
        longest = Math.max(longest, k.length);
      }
      expect(longest).toBeLessThan(ORDER_KEY_MAX_CHARS);
      expect(sorted(list)).toEqual(list);
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('grows by about one character per five inserts at one place (why the server spreads keys again)', () => {
    let first = keyBetween(null, null);
    for (let n = 0; n < 50; n++) first = keyBetween(null, first);
    expect(first.length).toBeGreaterThan(8);
    expect(first.length).toBeLessThan(16);
  });
});

describe('spreadKeys', () => {
  it('spreads n keys evenly, short, in order and distinct', () => {
    expect(spreadKeys(0)).toEqual([]);
    expect(spreadKeys(1)).toEqual(['i']);
    for (const n of [5, 35, 36, 1000, 20_000]) {
      const keys = spreadKeys(n);
      expect(keys).toHaveLength(n);
      expect(sorted(keys)).toEqual(keys);
      expect(new Set(keys).size).toBe(n);
      for (const k of keys) expect(isOrderKey(k)).toBe(true);
      expect(Math.max(...keys.map((k) => k.length))).toBeLessThanOrEqual(n < 36 ? 1 : n < 1296 ? 2 : 3);
    }
  });

  it('leaves room before, between and after every key', () => {
    const keys = spreadKeys(20_000);
    expect(keyBetween(null, keys[0] as string).length).toBeLessThanOrEqual(4);
    expect(keyBetween(keys[19_999] as string, null).length).toBeLessThanOrEqual(4);
    for (let i = 1; i < keys.length; i += 997) expect(keyBetween(keys[i - 1] as string, keys[i] as string).length).toBeLessThanOrEqual(4);
  });
});
