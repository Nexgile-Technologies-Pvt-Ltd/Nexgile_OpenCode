/**
 * Days as a spreadsheet writes them with slashes. `03/04/2026` is a day in March or in April, and which one it is only the other
 * days of its column can say: `11/30/2026` has no thirtieth month.
 */
export type DayOrder = 'day_first' | 'month_first' | null;

const SLASHED = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/;

/** Which number of a day with slashes is the day of the month, as the days of a column show it; null when they do not, or say both. */
export function dayOrderOf(days: Iterable<string>): DayOrder {
  let day = false;
  let month = false;
  for (const text of days) {
    const found = SLASHED.exec(text);
    if (!found) continue;
    if (Number(found[1]) > 12) day = true;
    if (Number(found[2]) > 12) month = true;
  }
  return day === month ? null : day ? 'day_first' : 'month_first';
}

/** Year, month and day of a day with slashes at the start of a text, with whatever stands behind it; null when it is none, or could be two. */
export function slashedDay(text: string, order: DayOrder): { parts: [string, string, string]; rest: string } | null {
  const found = SLASHED.exec(text);
  if (!found || !(order || found[1] === found[2])) return null;
  const [first, second, year] = [found[1]!, found[2]!, found[3]!];
  return { parts: order === 'month_first' ? [year, first, second] : [year, second, first], rest: text.slice(found[0].length) };
}
