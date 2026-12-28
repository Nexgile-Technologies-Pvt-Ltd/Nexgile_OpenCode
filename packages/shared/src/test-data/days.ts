/**
 * Days as whole numbers (0 is 1 January 1970), without clocks and time zones, from the year 1 to 9999. The calendar is today's
 * for every year, as databases count (ISO 8601), so 1900 is no leap year and 2000 is one.
 */

export interface CalendarDay {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const daysInMonth = (year: number, month: number): number => (month === 2 ? (isLeap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31);

export const isCalendarDay = ({ year, month, day }: CalendarDay): boolean => year >= 1 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);

export function dayNumber({ year, month, day }: CalendarDay): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const ofEra = y - era * 400;
  const ofYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  return era * 146097 + ofEra * 365 + Math.floor(ofEra / 4) - Math.floor(ofEra / 100) + ofYear - 719468;
}

export function calendarDay(number: number): CalendarDay {
  const z = number + 719468;
  const era = Math.floor(z / 146097);
  const ofEra = z - era * 146097;
  const yearOfEra = Math.floor((ofEra - Math.floor(ofEra / 1460) + Math.floor(ofEra / 36524) - Math.floor(ofEra / 146096)) / 365);
  const ofYear = ofEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const m = Math.floor((5 * ofYear + 2) / 153);
  const month = m < 10 ? m + 3 : m - 9;
  return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day: ofYear - Math.floor((153 * m + 2) / 5) + 1 };
}

export const FIRST_DAY = dayNumber({ year: 1, month: 1, day: 1 });
export const LAST_DAY = dayNumber({ year: 9999, month: 12, day: 31 });

const two = (n: number) => String(n).padStart(2, '0');
/** `2026-12-28`. */
export function isoOf(number: number): string {
  const { year, month, day } = calendarDay(number);
  return `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`;
}

/** The day that `2026-12-28` writes, or null for a text that writes none (`2025-02-29`). */
export function dayOfIso(text: string): number | null {
  const parts = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (!parts) return null;
  const at = { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) };
  return isCalendarDay(at) ? dayNumber(at) : null;
}

/** The full years from one day to another, as an age is counted; somebody born on 29 February is a year older on 1 March. */
export function yearsBetween(from: number, to: number): number {
  const [a, b] = [calendarDay(from), calendarDay(to)];
  return b.year - a.year - (b.month < a.month || (b.month === a.month && b.day < a.day) ? 1 : 0);
}

/** The last day from which it is `years` full years to `to`: whoever was born on it has the birthday on that day. */
export function yearsBefore(to: number, years: number): number {
  const at = calendarDay(to);
  const year = at.year - years;
  if (year < 1) return FIRST_DAY;
  return dayNumber({ year, month: at.month, day: Math.min(at.day, daysInMonth(year, at.month)) });
}
