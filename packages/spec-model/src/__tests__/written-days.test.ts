import { describe, expect, test } from 'bun:test';
import { readPeriod } from '../measurement-values.ts';
import { dayOrderOf, slashedDay } from '../written-days.ts';

describe('days with slashes', () => {
  test('the days of a column say together which number is the month', () => {
    expect(dayOrderOf(['11/05/2026', '11/30/2026'])).toBe('month_first');
    expect(dayOrderOf(['05/11/2026', '30/11/2026 22:00'])).toBe('day_first');
    // nothing says it, two say the contrary, and what is no such day counts for nothing
    for (const days of [[], ['05/11/2026'], ['30/11/2026', '11/30/2026'], ['2026-11-30', '30.11.2026', '30/11/26', '30/11/20261']]) expect(dayOrderOf(days)).toBeNull();
  });
  test('one day is read in that order, or when both numbers are the same', () => {
    expect(slashedDay('11/5/2026', 'month_first')).toEqual({ parts: ['2026', '11', '5'], rest: '' });
    expect(slashedDay('11/5/2026 22:00', 'day_first')).toEqual({ parts: ['2026', '5', '11'], rest: ' 22:00' });
    expect(slashedDay('5/5/2026', null)).toEqual({ parts: ['2026', '5', '5'], rest: '' });
    for (const text of ['11/5/2026', '2026-11-05', '11/5/26', '']) expect(slashedDay(text, null)).toBeNull();
  });
  test('a period reads them, and nothing that is no day of the calendar', () => {
    expect(readPeriod('11/5/2026', 'month_first')).toEqual(readPeriod('2026-11-05')!);
    expect(readPeriod('11/5/2026', 'day_first')).toEqual(readPeriod('2026-05-11')!);
    for (const [text, order] of [['2/30/2026', 'month_first'], ['30/2/2026', 'day_first'], ['11/5/2026', null], ['13/13/2026', null], ['0/0/2026', null]] as const) expect([text, readPeriod(text, order)]).toEqual([text, null]);
  });
});
