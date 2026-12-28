import { describe, expect, test } from 'bun:test';
import { afterWorkingDays, isWorkingHour } from '../working-hours.ts';

const at = (iso: string) => Date.parse(iso);
const BERLIN = 'Europe/Berlin';
/** In December Berlin is an hour before UTC: these are its local times. */
const after = (local: string, days: number, zone = BERLIN) => new Date(afterWorkingDays(at(`${local}:00+01:00`), days, zone)).toISOString();

describe('working days from a moment', () => {
  test.each([
    ['a Monday', '2026-12-07T10:30', 3, '2026-12-10T09:30:00.000Z'],
    ['a Friday: the weekend does not count', '2026-12-04T10:30', 3, '2026-12-09T09:30:00.000Z'],
    ['a Wednesday, a week and more', '2026-12-02T17:59', 7, '2026-12-11T16:59:00.000Z'],
    ['three weekends', '2026-12-04T10:30', 15, '2026-12-25T09:30:00.000Z'],
    ['one day', '2026-12-10T08:00', 1, '2026-12-11T07:00:00.000Z'],
  ])('%s', (_name, since, days, end) => expect(after(since, days)).toBe(end));

  test.each([
    ['Saturday noon', '2026-12-05T12:00', '2026-12-10T07:00:00.000Z'],
    ['Sunday, a minute before midnight', '2026-12-06T23:59', '2026-12-10T07:00:00.000Z'],
    ['Friday at 18 o’clock', '2026-12-04T18:00', '2026-12-10T07:00:00.000Z'],
    ['Friday, a minute before', '2026-12-04T17:59', '2026-12-09T16:59:00.000Z'],
    ['Monday night', '2026-12-07T03:00', '2026-12-10T07:00:00.000Z'],
    ['Monday evening', '2026-12-07T21:00', '2026-12-11T07:00:00.000Z'],
  ])('what begins outside of the hours counts from the next working morning: %s', (_name, since, end) => expect(after(since, 3)).toBe(end));

  test('the clocks are changed on the weekend: still the same time of the day', () => {
    // Berlin: 28 March 2027, one hour forward; 31 October 2027, one back
    expect(new Date(afterWorkingDays(at('2027-03-26T10:00:00+01:00'), 1, BERLIN)).toISOString()).toBe('2027-03-29T08:00:00.000Z');
    expect(new Date(afterWorkingDays(at('2027-10-29T10:00:00+02:00'), 1, BERLIN)).toISOString()).toBe('2027-11-01T09:00:00.000Z');
    // New York changes on other days
    expect(new Date(afterWorkingDays(at('2027-03-12T10:00:00-05:00'), 1, 'America/New_York')).toISOString()).toBe('2027-03-15T14:00:00.000Z');
  });

  test('the day is that of the time zone', () => {
    // Sunday evening in UTC is Monday morning in Tokyo, where Friday evening in UTC is Saturday
    expect(new Date(afterWorkingDays(at('2026-12-06T23:30:00Z'), 1, 'Asia/Tokyo')).toISOString()).toBe('2026-12-07T23:30:00.000Z');
    expect(new Date(afterWorkingDays(at('2026-12-04T17:00:00Z'), 1, 'Asia/Tokyo')).toISOString()).toBe('2026-12-07T23:00:00.000Z');
    expect(new Date(afterWorkingDays(at('2026-12-04T17:00:00Z'), 1, 'UTC')).toISOString()).toBe('2026-12-07T17:00:00.000Z');
    // half an hour beside the others
    expect(new Date(afterWorkingDays(at('2026-12-04T02:29:00Z'), 1, 'Asia/Kolkata')).toISOString()).toBe('2026-12-07T02:30:00.000Z');
  });
});

describe('a working hour', () => {
  test.each([
    ['2026-12-07T07:59', false],
    ['2026-12-07T08:00', true],
    ['2026-12-11T17:59', true],
    ['2026-12-11T18:00', false],
    ['2026-12-12T12:00', false],
    ['2026-12-13T12:00', false],
  ])('%s in Berlin: %p', (local, is) => expect(isWorkingHour(at(`${local}:00+01:00`), BERLIN)).toBe(is));

  test('of the time zone, in summer too', () => {
    expect([isWorkingHour(at('2026-07-01T06:00:00Z'), BERLIN), isWorkingHour(at('2026-07-01T06:00:00Z'), 'UTC')]).toEqual([true, false]);
    expect([isWorkingHour(at('2026-12-06T23:30:00Z'), 'Asia/Tokyo'), isWorkingHour(at('2026-12-06T23:30:00Z'), 'UTC')]).toEqual([true, false]);
  });
});
