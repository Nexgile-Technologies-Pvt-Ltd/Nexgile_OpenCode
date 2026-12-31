/**
 * SOU-3: the expression that a database looks through all texts of a project with, before a text is read (`value-places.ts`). It finds every
 * text that may say a value or a name, and some that do not: "5,000 euros" gives one for 5000 with any signs between its digits, 5k, its
 * words in three languages, 4,999.99 and its neighbours. It only uses what JavaScript and PostgreSQL (`~*`) read alike.
 * Pure and browser-safe.
 */
import { numberInWords } from './written-as.ts';
import { DAY, isMoney, monthNameIn, unitNames, type WrittenValue } from './written-values.ts';

const WIDE = '０１２３４５６７８９';
const digit = (d: string): string => (/\d/.test(d) ? `[${d}${WIDE[Number(d)]}]` : d === '.' ? '[.,．，]' : d);
/** Between two digits of a number: 5,000, 5.000, 5 000, 5'000, 5_000. */
const BETWEEN = "[.,．，'’ \\u00a0\\u202f\\u2009_]?";
const START = '(^|[^0-9０-９])';
const END = '($|[^0-9０-９])';
const CJK = '〇一二三四五六七八九';

const digits = (n: number): string => {
  const [whole, decimals] = String(Number(n.toFixed(6))).split('.') as [string, string?];
  return `${whole.length > 3 ? [...whole].map(digit).join(BETWEEN) : [...whole].map(digit).join('')}${decimals ? `[.,．，]${[...decimals].map(digit).join('')}0*` : ''}`;
};
/** With a space or a hyphen where words are joined otherwise: five-thousand, "vingt et un". */
const words = (n: number): string[] =>
  (['en', 'de', 'fr'] as const).flatMap((language) => {
    const text = numberInWords(n, language);
    if (!text) return [];
    const also = language === 'de' ? [text.replace(/^ein(?=hundert|tausend)/, '').replaceAll('ß', '(ß|ss)')] : language === 'en' ? [text.replace(/^one (?=hundred|thousand)/, 'an? ').replaceAll(' and ', ' (and )?').replaceAll(' ', '[- ]')] : [text.replaceAll(/[ -]/g, '[- ]')];
    return also;
  });
const cjk = (n: number): string[] => {
  const out: string[] = [];
  for (const [sign, times] of [['千', 1000], ['万', 10_000], ['萬', 10_000], ['億', 100_000_000], ['亿', 100_000_000], ['百', 100], ['十', 10]] as const) {
    const count = n / times;
    if (count >= 1 && count < 10_000 && Number.isInteger(count * 10)) out.push(`${digits(count)}${sign}`, ...(count < 10 && Number.isInteger(count) ? [`${count === 1 ? '一?' : CJK[count]}${sign}`] : []));
  }
  if (n >= 1 && n < 10 && Number.isInteger(n)) out.push(CJK[n]!);
  // 三十, 二十四, 一万二千: the signs of a number that has more than one
  if (n > 10 && Number.isInteger(n)) out.push('[〇一二三四五六七八九十百千万萬]{2}');
  return out;
};
const SCALES: ReadonlyArray<readonly [number, string]> = [
  [100, '(hundred|hundert)'],
  [1000, '(k|tsd|thousand|tausend|mille)'],
  [100_000, 'lakh'],
  [1_000_000, '(m|mio|mn|million)'],
  [10_000_000, 'crore'],
  [1_000_000_000, '(b|mrd|milliard)'],
];

/** The ways to write a number, as parts of one expression. */
function number(n: number): string[] {
  const size = Math.abs(n);
  const out = [`${START}${digits(size)}${END}`, ...(Number.isInteger(size) ? [...words(size), ...cjk(size)] : [])];
  for (const [times, sign] of SCALES) {
    const count = Number((size / times).toPrecision(12));
    if (count < 1 || count >= 1000 || Number(count.toFixed(2)) !== count) continue;
    out.push(`${START}${digits(count)}[ \\u00a0\\u202f]?${sign}`);
    if (Number.isInteger(count)) for (const w of words(count)) out.push(`${w}[- ]${sign}`);
  }
  return out;
}

const TIMES: readonly number[] = [0.001, 1, 60, 3600, DAY, 7 * DAY];
const SIZES: readonly number[] = [1, 1024, 1024 ** 2, 1024 ** 3];
const LENGTHS: readonly number[] = [1, 10, 1000, 1_000_000];

/** How many of each unit a value is: 14 days, 2 weeks, 336 hours. */
function counts(value: WrittenValue): number[] {
  const { amount, unit } = value;
  const whole = (list: readonly number[]) => list.map((t) => Number((amount / t).toPrecision(12))).filter((n) => n >= 1 && n < 1e9 && Number(n.toFixed(2)) === n);
  if (unit === 's') return whole(TIMES);
  if (unit === 'months') return [amount, ...(amount % 12 === 0 ? [amount / 12] : [])];
  if (unit === 'KB') return whole(SIZES);
  if (unit === 'mm') return whole(LENGTHS);
  if (unit === 'g') return whole([1, 1000]);
  return [amount];
}

const two = (n: number) => String(n).padStart(2, '0');
function days(value: WrittenValue): string[] {
  const [year, month, day] = [Math.floor(value.amount / 10_000), Math.floor((value.amount % 10_000) / 100), value.amount % 100];
  const names = [...new Set((['en', 'de', 'fr'] as const).map((l) => monthNameIn(month, l).slice(0, 3).toLowerCase()))].join('|');
  return [...(year ? [`${year}-${two(month)}-${two(day)}`] : []), `${START}0?${day}\\. ?0?${month}\\.`, `${START}${day}(st|nd|rd|th|er|\\.)?( of)? (${names})`, `(${names})[a-zäéû]*\\.? ${day}${END}`, `${month} ?月 ?${day} ?[日号號]`];
}
function clock(minutes: number): string[] {
  const [hour, rest] = [Math.floor(minutes / 60), minutes % 60];
  const said = hour % 12 || 12;
  return [`${START}0?${hour}:${two(rest)}`, `${START}${said}${rest ? `[:.]${two(rest)}` : '([:.]00)?'} ?[ap]\\.? ?m`, `${START}${hour} ?(uhr|h)`];
}

/** The numbers beside a value that a test may ask for, and the time in another unit that is nearly the same. */
function neighbours(value: WrittenValue): number[] {
  const count = value.amount / value.times;
  if (isMoney(value.unit) || value.unit === '' || value.unit === '%') return [value.amount - 1, value.amount + 1, ...(isMoney(value.unit) || value.unit === '%' ? [value.amount - 0.01, value.amount + 0.01, value.amount - 0.1, value.amount + 0.1] : [])];
  if (value.unit === 's' && value.times >= DAY) {
    const inDays = value.amount / DAY;
    return [count - 1, count + 1, inDays, ...(inDays >= 28 ? [Math.round(inDays / 30.4), ...(inDays >= 360 ? [Math.round(inDays / 365)] : [])] : [])];
  }
  if (value.unit === 'months') return [count - 1, count + 1, ...[28, 30, 31].map((d) => d * value.amount), Math.round(value.amount * 30.4), Math.round(value.amount * 30.4375), Math.floor(value.amount * 30.5), ...(value.amount % 12 === 0 ? [(value.amount / 12) * 365, (value.amount / 12) * 366, (value.amount / 12) * 360] : [])];
  return [count - 1, count + 1];
}

/** For `text ~* …`: true for every text that `placesOfValue` finds a place in. */
export function valuePattern(value: WrittenValue): string {
  if (value.unit === 'date' || value.unit === 'day') return days(value).join('|');
  if (value.unit === 'clock') return [value.amount - 1, value.amount, value.amount + 1].flatMap(clock).join('|');
  const near = new Set(neighbours(value).filter((n) => n > 0));
  const own = counts(value);
  for (const n of own) near.delete(n);
  return [...new Set([...own.flatMap(number), ...[...near].flatMap((n) => (Math.abs(n) >= 100 || !Number.isInteger(n) ? [`${START}${digits(Number(n.toFixed(2)))}${END}`] : number(n)))])].join('|');
}

/** The numbers from `low` to `high`, both whole, by their digits: 5001 to 9999 is "500[1-9]", "50[1-9][0-9]" and so on. */
function digitsBetween(low: number, high: number): string {
  const ends = new Set([high]);
  for (let nines = 1, end = 0; nines < 16; nines++) {
    end = Math.floor(low / 10 ** nines) * 10 ** nines + 10 ** nines - 1;
    if (end >= high) break;
    ends.add(end);
  }
  for (let zeros = 1, end = 0; zeros < 16; zeros++) {
    end = Math.floor((high + 1) / 10 ** zeros) * 10 ** zeros - 1;
    if (end <= low) break;
    ends.add(end);
  }
  let from = low;
  const out: string[] = [];
  for (const to of [...ends].sort((a, b) => a - b)) {
    const [a, b] = [String(from), String(to)];
    const signs = [...a].map((d, i) => (d === b[i] ? d : `[${d}-${b[i]}]`));
    out.push(signs.join(signs.length > 3 ? BETWEEN : ''));
    from = to + 1;
  }
  return `(${out.join('|')})`;
}

const GAP = '[ \\u00a0\\u202f\\u2009-]?';
/**
 * For `text ~* …`: true for every text that `placesBetween` finds a value in that lies between the two. Null where there is none: a day, a time of
 * the clock, or two values with nothing between them.
 */
export function betweenPattern(was: WrittenValue, now: WrittenValue): string | null {
  if (was.unit !== now.unit || ['date', 'day', 'clock'].includes(was.unit)) return null;
  const [low, high] = [Math.min(was.amount, now.amount), Math.max(was.amount, now.amount)];
  if (low < 0) return null;
  /** The numbers with this many of the smallest unit each, with or without decimals. */
  const between = (times: number): string | null => {
    // 5.5 lies between 5 and 6
    const [from, to] = [Math.floor(low / times), Math.ceil(high / times) - 1];
    // nobody writes thirty days in seconds
    return high / times - low / times <= 0.01 || to < from || to >= (times === 1 && was.times === 1 ? 1e15 : 1e5) ? null : `${START}${digitsBetween(from, to)}([.,．，][0-9]+)?`;
  };
  const out: string[] = [];
  const names = was.unit === '' ? [] : unitNames(was.unit);
  if (was.unit === '') {
    const number = between(1);
    if (number && was.counted.length > 0) out.push(`${number}[^0-9]{1,40}(${was.counted.map(special).join('|')})`);
    return out.length > 0 ? out.join('|') : null;
  }
  for (const times of new Set(names.map((n) => n.times))) {
    const number = between(times);
    if (!number) continue;
    const signs = names.filter((n) => n.times === times).map((n) => special(n.name)).join('|');
    out.push(`${number}${GAP}(${signs})($|[^a-zà-ÿ])`);
    if (!isMoney(was.unit)) continue;
    const thousands = between(1000);
    const many = thousands ? `${thousands}${GAP}(k|tsd|thousand|tausend|mille)` : null;
    out.push(`(${signs}|${special(was.unit)})${GAP}${number.slice(START.length)}`, ...(many ? [many] : []));
    // six thousand euros: the round ones are written in words
    const size = 10 ** (String(Math.floor(low)).length - 1);
    const step = Math.max(1, (high - low) / size < 4 ? size / 10 : size);
    for (let n = Math.floor(low / step + 1) * step, count = 0; n < high && count < 20; n += step, count++) out.push(...words(n));
  }
  return out.length > 0 ? out.join('|') : null;
}

const special = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** For a name or the number of a rule: its first word is enough, for its endings differ. */
export function namePattern(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => special(w.length > 5 ? w.slice(0, -2) : w))
    .join('\\S*\\s+');
}
