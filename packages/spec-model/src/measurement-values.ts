/**
 * IMP-8: one line of a file with measurements of today's system: what its value, its unit and its period say
 * (docs/specs/measurements.md). Pure and browser-safe.
 *
 * - **Every value has one base unit** for what it measures (`MeasuredDimension`): milliseconds, minutes of the day, bytes, a
 *   number, a number an hour, percent. So 300 ms and 0.3 s are the same value, and what is said of it never depends on how
 *   the file wrote it. KB, MB and GB are thousands, KiB, MiB and GiB are 1,024.
 * - **A unit that is not known is refused**, never taken for a number of something: `mss` is a typing mistake.
 * - **Nothing is guessed that can mean two things**: `1.200` is one thousand two hundred only where the file has decimal
 *   commas, and `03/04/2026` is no day unless another day of its column says which number is the month.
 */
import { slashedDay, type DayOrder } from './written-days.ts';

/** What a value measures. `clock`: a time of day. */
export const MEASURED_DIMENSIONS = ['duration', 'clock', 'size', 'count', 'rate', 'share'] as const;
export type MeasuredDimension = (typeof MEASURED_DIMENSIONS)[number];

export interface ReadUnit {
  dimension: MeasuredDimension;
  /** Of one of this unit in the base unit. */
  factor: number;
  /** How a duration is written, when it is no plain number: `7:30` as hours and minutes. */
  form?: 'h:m' | 'm:s';
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const words = (list: string) => list.split(' ');
const table = <T>(rows: ReadonlyArray<readonly [string, T]>) => new Map(rows.flatMap(([names, value]) => words(names).map((n) => [n, value] as const)));

const DURATIONS = table<number>([
  ['ns nanosecond nanoseconds nanosekunden nanosecondes', 1e-6],
  // the micro sign and the Greek letter
  ['\u00b5s \u03bcs us microsecond microseconds mikrosekunden microsecondes', 1e-3],
  ['ms msec millisecond milliseconds millisekunde millisekunden milliseconde millisecondes', 1],
  ['s sec secs second seconds sek sekunde sekunden seconde secondes', SECOND],
  ['min mins minute minutes minuten', MINUTE],
  ['h hr hrs hour hours std stunde stunden heure heures', HOUR],
  ['d day days tag tage jour jours', DAY],
]);
const FORMS: ReadonlyMap<string, 'h:m' | 'm:s'> = new Map([['hh:mm', 'h:m'], ['h:mm', 'h:m'], ['hh:mm:ss', 'h:m'], ['h:mm:ss', 'h:m'], ['mm:ss', 'm:s'], ['m:ss', 'm:s']]);
const CLOCKS = new Set(['time', 'clock', 'clock time', 'time of day', 'uhr', 'uhrzeit', 'horaire', 'heure du jour']);
const SIZES = table<number>([
  ['b byte bytes octet octets', 1],
  ['kb ko', 1e3],
  ['mb mo', 1e6],
  ['gb go', 1e9],
  ['tb to', 1e12],
  ['pb po', 1e15],
  ['kib', 1024],
  ['mib', 1024 ** 2],
  ['gib', 1024 ** 3],
  ['tib', 1024 ** 4],
]);
const SHARES = new Set(['%', 'percent', 'per cent', 'prozent', 'pourcent', 'pour cent']);
/** What is counted. The measurement's name says of what; a word that is not here is refused with `count` as the way out. */
const COUNTED = new Set(
  words(
    'count number pieces records rows lines items entries orders invoices calls requests queries transactions messages events jobs files documents pages users people customers visits searches ' +
      'anzahl stück datensätze zeilen einträge bestellungen aufträge rechnungen belege aufrufe anfragen abfragen buchungen nachrichten ereignisse dateien dokumente seiten benutzer nutzer personen kunden besuche suchen ' +
      'nombre enregistrements lignes éléments commandes factures appels requêtes écritures événements fichiers utilisateurs personnes clients visites recherches',
  ),
);
const MANY = table<number>([
  ['k thousand tausend tsd mille', 1e3],
  ['million millions mio millionen', 1e6],
]);
const PER = /^(.*?)(?<!\s)\s*(?:\/|\s(?:per|an|a|pro|je|in der|par)\s)\s*([\p{L}]+)$/u;

const plain = (text: string) => text.normalize('NFC').replace(/[\s\u00a0\u202f]+/g, ' ').trim().toLowerCase();

function countOf(unit: string): number | null {
  if (COUNTED.has(unit)) return 1;
  const [first = '', ...rest] = unit.split(' ');
  const many = MANY.get(first.replace(/\.$/, ''));
  return many !== undefined && (rest.length === 0 || (rest.length === 1 && COUNTED.has(rest[0]!))) ? many : null;
}

/** What a unit says, or null when it is none that is known. */
export function readUnit(text: string): ReadUnit | null {
  const unit = plain(text);
  const bare = unit.replace(/\.$/, '');
  const form = FORMS.get(unit);
  if (form) return { dimension: 'duration', factor: 1, form };
  if (CLOCKS.has(bare)) return { dimension: 'clock', factor: 1 };
  if (SHARES.has(bare)) return { dimension: 'share', factor: 1 };
  const [duration, size, count] = [DURATIONS.get(bare), SIZES.get(bare), countOf(bare)];
  if (duration !== undefined) return { dimension: 'duration', factor: duration };
  if (size !== undefined) return { dimension: 'size', factor: size };
  if (count !== null) return { dimension: 'count', factor: count };
  const per = PER.exec(bare);
  const [counted, each] = per ? [per[1] === '' ? 1 : countOf(per[1]!), DURATIONS.get(per[2]!)] : [null, undefined];
  return counted !== null && each !== undefined && each >= SECOND ? { dimension: 'rate', factor: counted * (HOUR / each) } : null;
}

export type DecimalMark = 'point' | 'comma';
const NUMBERS: Readonly<Record<DecimalMark, RegExp>> = {
  point: /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/,
  comma: /^(?:\d{1,3}(?:[. \u00a0\u202f]\d{3})+|\d+)(?:,\d+)?$/,
};
// a spreadsheet in America writes 22:00 as 10:00:00 PM, also where it is a length of time
const CLOCK = /^(?:\d{4}-\d\d-\d\d[T ])?(\d{1,2}):(\d\d)(?::(\d\d)(?:[.,]\d+)?)?(?:\s?Uhr|Z|[+-]\d\d:?\d\d|[\s\u202f]?([ap])\.?m\.?)?$/i;
const PARTS = /^(\d{1,5}):(\d\d)(?::(\d\d)(?:[.,]\d+)?)?(?:[\s\u202f]?([ap])\.?m\.?)?$/i;
/** The hour of a day with two halves; null for one that no half has. */
function hourOf(hour: string, half: string | undefined): number | null {
  if (!half) return Number(hour);
  return Number(hour) >= 1 && Number(hour) <= 12 ? (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : null;
}

/** Without what floating point adds at the end: 0.0003 s are 0.3 ms. */
const tidy = (value: number) => Number(value.toPrecision(12));

/** A value in the base unit, or null when it is not one: no sign, because nothing here is below zero. */
export function readValue(text: string, unit: ReadUnit, decimal: DecimalMark): number | null {
  const value = text.trim();
  if (unit.dimension === 'clock') {
    const m = CLOCK.exec(value);
    if (!m) return null;
    const [h, min, s] = [hourOf(m[1]!, m[4]), Number(m[2]), Number(m[3] ?? 0)];
    if (h === null || min > 59 || s > 59 || h > 24 || (h === 24 && min + s > 0)) return null;
    return tidy((h % 24) * 60 + min + s / 60);
  }
  if (unit.form) {
    const m = PARTS.exec(value);
    if (!m || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59 || (unit.form === 'm:s' && (m[3] ?? m[4]) !== undefined)) return null;
    const h = hourOf(m[1]!, m[4]);
    if (h === null) return null;
    return unit.form === 'h:m' ? h * HOUR + Number(m[2]) * MINUTE + Number(m[3] ?? 0) * SECOND : Number(m[1]) * MINUTE + Number(m[2]) * SECOND;
  }
  // a spreadsheet writes the sign of a share into its cell
  const number = unit.dimension === 'share' ? value.replace(/\s?%$/, '') : value;
  if (!NUMBERS[decimal].test(number)) return null;
  const digits = decimal === 'point' ? number.replaceAll(',', '') : number.replace(/[. \u00a0\u202f]/g, '').replace(',', '.');
  const read = tidy(Number(digits) * unit.factor);
  return Number.isFinite(read) && read <= Number.MAX_SAFE_INTEGER ? read : null;
}

/** Days, the last one included. */
export interface MeasuredPeriod {
  from: string;
  to: string;
}

const utcDay = (year: number, month: number, day: number): string | null => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1970 && year <= 2999 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
};
/** The last day of the month a day is in. */
export const lastDayOfMonth = (day: string): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);

const TIME = String.raw`(?:[T ]\d{1,2}(?::\d\d(?::\d\d(?:[.,]\d+)?)?)?(?:Z|[+-]\d\d:?\d\d)?)?`;
const ISO_DAY = new RegExp(String.raw`^(\d{4})-(\d\d)-(\d\d)${TIME}$`);
const DOTTED_DAY = new RegExp(String.raw`^(\d{1,2})\.(\d{1,2})\.(\d{4})${TIME}$`);
const MONTH = /^(\d{4})-(\d\d)$/;
const YEAR = /^(\d{4})$/;

function readPart(written: string, order: DayOrder): MeasuredPeriod | null {
  const slashed = slashedDay(written, order);
  const text = slashed ? `${slashed.parts.map((part) => part.padStart(2, '0')).join('-')}${slashed.rest}` : written;
  const iso = ISO_DAY.exec(text);
  const dotted = iso ? null : DOTTED_DAY.exec(text);
  if (iso || dotted) {
    const day = iso ? utcDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) : utcDay(Number(dotted![3]), Number(dotted![2]), Number(dotted![1]));
    return day ? { from: day, to: day } : null;
  }
  const month = MONTH.exec(text);
  if (month) {
    const from = utcDay(Number(month[1]), Number(month[2]), 1);
    return from ? { from, to: lastDayOfMonth(from) } : null;
  }
  const year = YEAR.exec(text);
  const from = year && utcDay(Number(year[1]), 1, 1);
  return from ? { from, to: `${year![1]}-12-31` } : null;
}

/** Longer than two days with their times, and spaces between them. */
const PERIOD_MAX_CHARS = 200;

/**
 * The days a period names: `2026-11-30`, `2026-11-30 22:00`, `30.11.2026`, `2026-11`, `2026`, or two of them with `/`, `..` or
 * `to` between. Null for everything else, also for `03/04/2026`, which is a day in March or in April, unless `order` says which.
 */
export function readPeriod(text: string, order: DayOrder = null): MeasuredPeriod | null {
  const value = text.trim();
  if (value.length > PERIOD_MAX_CHARS) return null;
  const one = readPart(value, order);
  if (one) return one;
  const two = value.split(/\s*(?:\/|\.\.+|\s(?:to|bis|au|-|–)\s)\s*/);
  if (two.length !== 2) return null;
  const [from, to] = [readPart(two[0]!, order), readPart(two[1]!, order)];
  return from && to && from.from <= to.to ? { from: from.from, to: to.to } : null;
}
