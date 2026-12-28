/**
 * Working days counted from a moment, in the time zone of whoever waits (DFT-5): "after 3 working days". Monday to Friday, 8 to
 * 18 o'clock; public holidays differ by country and are not known here. Pure.
 */
import { instantOf, localAt } from './cutover.ts';
import { addWorkingDays, isWorkingDay } from './urgent-fix.ts';

const [OPENS, CLOSES] = ['08:00', '18:00'];

/** Whether a message that can wait goes out at `ms`: never at night or on a weekend. */
export function isWorkingHour(ms: number, timeZone: string): boolean {
  const [date, time] = localAt(ms, timeZone).split('T') as [string, string];
  return isWorkingDay(date) && time >= OPENS && time < CLOSES;
}

/**
 * The moment `days` working days after `since`: at the same time of the day, also when the clocks were changed in between. What begins
 * at night or on a weekend counts from the next working morning, so that nobody has less than the whole days.
 */
export function afterWorkingDays(since: number, days: number, timeZone: string): number {
  const [date, time] = localAt(since, timeZone).split('T') as [string, string];
  const isOver = !isWorkingDay(date) || time >= CLOSES;
  const from = isOver ? { date: addWorkingDays(date, 1), time: OPENS } : { date, time: time < OPENS ? OPENS : time };
  return instantOf(`${addWorkingDays(from.date, days)}T${from.time}`, timeZone).at;
}
