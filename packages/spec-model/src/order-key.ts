/**
 * Manual order of work items (SPC-11): fractional keys over the digits `0-9a-z`, compared as plain strings (byte
 * order, PostgreSQL's `collate "C"`). A key is read as the fraction `0.<digits>` in base 36 and never ends in `0`, so
 * there is always room between two keys: `keyBetween(a, b)` returns the shortest key strictly between them (`a` null
 * is the start, `b` null the end). Keys grow by about one character for every five inserts at the same place, so the
 * server spreads a project's keys again (`spreadKeys`) before one would pass `ORDER_KEY_MAX_CHARS`.
 *
 * Pure and browser-safe: the board places a card at once with the key the server will store.
 */

export const ORDER_KEY_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** The longest key the database keeps (`work_items.order_key`, migration 0050). */
export const ORDER_KEY_MAX_CHARS = 64;

/** A key longer than this spreads the siblings' keys again (a column holds `ORDER_KEY_MAX_CHARS`). */
export const SPREAD_AFTER_CHARS = 48;

const BASE = ORDER_KEY_DIGITS.length;
const KEY = /^[0-9a-z]*[1-9a-z]$/;

/** True for a key `keyBetween` could have made: digits `0-9a-z`, not ending in `0`, at most 64 characters. */
export function isOrderKey(value: string): boolean {
  return value.length <= ORDER_KEY_MAX_CHARS && KEY.test(value);
}

const digit = (c: string | undefined): number => (c === undefined ? 0 : ORDER_KEY_DIGITS.indexOf(c));

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // the digits both share are kept, and the rest is placed between what follows
    let n = 0;
    while (n < b.length && (a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = digit(a[0]);
  const db = b === null ? BASE : digit(b[0]);
  if (db - da > 1) return ORDER_KEY_DIGITS[Math.round((da + db) / 2)] as string;
  // neighbouring digits: b's first digit alone is between them when b goes on, else a's first digit and more
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return (ORDER_KEY_DIGITS[da] as string) + midpoint(a.slice(1), null);
}

/**
 * The shortest key after `a` and before `b` (null: the start, the end). Throws a RangeError for a key that is not one
 * (`isOrderKey`) or when `a` is not before `b`.
 */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && !KEY.test(a)) throw new RangeError(`not an order key: ${JSON.stringify(a)}`);
  if (b !== null && !KEY.test(b)) throw new RangeError(`not an order key: ${JSON.stringify(b)}`);
  if (a !== null && b !== null && a >= b) throw new RangeError(`${JSON.stringify(a)} is not before ${JSON.stringify(b)}`);
  return midpoint(a ?? '', b);
}

/**
 * `n` keys in order, evenly spread and all of the same few characters (3 for up to 46,655 items): what a project's
 * items get when their keys are spread again, so the next inserts start short.
 */
export function spreadKeys(n: number): string[] {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`not a count: ${n}`);
  let width = 1;
  while (BASE ** width <= n) width++;
  const slots = BASE ** width;
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const value = Math.floor((i * slots) / (n + 1));
    out.push(value.toString(BASE).padStart(width, '0').replace(/(?<!0)0+$/, ''));
  }
  return out;
}

/**
 * `n` keys in order strictly between `a` and `b` (null: the start, the end), spread by halving so they stay short, or
 * null when `a` and `b` are not keys in order or a key would pass {@link SPREAD_AFTER_CHARS} characters.
 */
export function keysBetween(a: string | null, b: string | null, n: number): string[] | null {
  if ((a !== null && !isOrderKey(a)) || (b !== null && !isOrderKey(b)) || (a !== null && b !== null && a >= b)) return null;
  if (n <= 0) return [];
  const mid = Math.floor((n - 1) / 2);
  const key = keyBetween(a, b);
  if (key.length > SPREAD_AFTER_CHARS) return null;
  const before = keysBetween(a, key, mid);
  const after = keysBetween(key, b, n - mid - 1);
  return before && after ? [...before, key, ...after] : null;
}
