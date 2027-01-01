/**
 * `nextCronTime`: the days on which the clock changes, and the same answer as croner on all others.
 */

import { describe, expect, it } from 'bun:test';
import { Cron } from 'croner';
import { nextCronTime, nextCronTimes } from './cron-next.ts';

/** The times `cron` runs in `(from, until]`, as the zone's clock shows them. */
function runs(cron: string, timezone: string, from: string, until: string): string[] {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const out: string[] = [];
  let next = nextCronTime(cron, timezone, new Date(from));
  while (next && next.getTime() <= Date.parse(until)) {
    out.push(clock.format(next));
    next = nextCronTime(cron, timezone, next);
  }
  return out;
}

describe('the night the clocks go forward', () => {
  // Europe/Berlin, 28 March 2027: 02:00 becomes 03:00 at 01:00 UTC
  const berlin = (cron: string) => runs(cron, 'Europe/Berlin', '2027-03-27T12:00:00Z', '2027-03-28T12:00:00Z');

  it('runs a time in the missing hour as much later as the clock jumped', () => {
    expect(berlin('30 2 * * *')).toEqual(['28, 03:30']);
    expect(berlin('15,45 2 * * *')).toEqual(['28, 03:15', '28, 03:45']);
  });

  it('runs the times around it as always, and none twice', () => {
    expect(berlin('30 1 * * *')).toEqual(['28, 01:30']);
    expect(berlin('0 2 * * *')).toEqual(['28, 03:00']);
    expect(berlin('0 3 * * *')).toEqual(['28, 03:00']);
    expect(berlin('0 2,3 * * *')).toEqual(['28, 03:00']);
    expect(berlin('0 9 * * *')).toEqual(['28, 09:00']);
  });

  it('still finds the moved time after the clock has jumped', () => {
    expect(nextCronTime('30 2 * * *', 'Europe/Berlin', new Date('2027-03-28T01:10:00Z'))).toEqual(new Date('2027-03-28T01:30:00Z'));
    expect(nextCronTime('30 2 * * *', 'Europe/Berlin', new Date('2027-03-28T01:30:00Z'))).toEqual(new Date('2027-03-29T00:30:00Z'));
  });

  it('knows zones whose clock jumps by half an hour or by two', () => {
    // Lord Howe Island: 02:00 becomes 02:30. Troll station: 01:00 becomes 03:00.
    expect(runs('10 2 * * *', 'Australia/Lord_Howe', '2027-10-02T12:00:00Z', '2027-10-03T03:00:00Z')).toEqual(['03, 02:40']);
    expect(runs('30 1 * * *', 'Antarctica/Troll', '2027-03-27T12:00:00Z', '2027-03-28T12:00:00Z')).toEqual(['28, 03:30']);
  });
});

describe('the night the clocks go back', () => {
  // Europe/Berlin, 31 October 2027: 03:00 becomes 02:00 at 01:00 UTC
  const berlin = (cron: string) => runs(cron, 'Europe/Berlin', '2027-10-30T22:00:00Z', '2027-10-31T22:00:00Z');

  it('runs a time in the repeated hour once, the first time', () => {
    expect(berlin('30 2 * * *')).toEqual(['31, 02:30']);
    expect(nextCronTime('30 2 * * *', 'Europe/Berlin', new Date('2027-10-30T22:00:00Z'))).toEqual(new Date('2027-10-31T00:30:00Z'));
  });

  it('goes on through both hours with a schedule for every hour', () => {
    expect(berlin('0 * * * *')).toHaveLength(24);
    expect(berlin('*/15 * * * *')).toHaveLength(96);
    expect(berlin('*/30 * * * *').slice(1, 7)).toEqual(['31, 01:00', '31, 01:30', '31, 02:00', '31, 02:30', '31, 02:00', '31, 02:30']);
  });

  it('never answers with a time that has passed, from any minute of that day', () => {
    for (const cron of ['* * * * *', '*/15 * * * *', '30 2 * * *', '45 2 * * *', '40 2,3 * * *', '0 3 * * *', '0 */2 * * *']) {
      for (let at = Date.parse('2027-10-30T23:30:00Z'); at < Date.parse('2027-10-31T03:00:00Z'); at += 5 * 60_000) {
        expect(nextCronTime(cron, 'Europe/Berlin', new Date(at))!.getTime()).toBeGreaterThan(at);
      }
    }
  });
});

describe('every other day', () => {
  it('agrees with croner', () => {
    let seed = 39;
    const pick = <T>(from: readonly T[]): T => from[(seed = (seed * 1103515245 + 12345) % 2147483648) % from.length]!;
    for (let i = 0; i < 400; i++) {
      const cron = [
        pick(['0', '30', '*/5', '15,45', '10-20', '*', '59']), pick(['*', '0', '9', '*/3', '8-18', '23', '6,12']), pick(['*', '1', '31', '*/10', '15']),
        pick(['*', '2', '*/4', '6-8', '12']), pick(['*', '1-5', '0', 'MON', '2,4']),
      ].join(' ');
      const timezone = pick(['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney', 'Pacific/Kiritimati', 'America/St_Johns']);
      const from = new Date(Date.UTC(2027, pick([0, 1, 4, 5, 6, 11]), pick([5, 12, 20]), pick([0, 7, 13, 22]), pick([0, 17, 59]), pick([0, 31])));
      const expected = new Cron(cron, { timezone, paused: true }).nextRun(from);
      // A date far ahead can fall into a night the clock changes, which is what the two do not agree about
      if (expected && expected.getTime() - from.getTime() > 20 * 86_400_000) continue;
      expect({ cron, timezone, from, next: nextCronTime(cron, timezone, from) }).toEqual({ cron, timezone, from, next: expected });
    }
  });

  it('uses this computer\'s zone when none is given', () => {
    const next = nextCronTime('30 9 * * *', undefined, new Date('2027-06-10T00:00:00Z'))!;
    expect([next.getHours(), next.getMinutes()]).toEqual([9, 30]);
  });

  it('answers null for a date that never comes, and throws for what it cannot read', () => {
    expect(nextCronTime('0 9 31 2 *', 'Europe/Berlin', new Date())).toBeNull();
    expect(() => nextCronTime('99 9 * * *', 'Europe/Berlin', new Date())).toThrow();
    expect(() => nextCronTime('0 9 * * *', 'Mars/Olympus', new Date())).toThrow();
  });
});

describe('nextCronTimes', () => {
  const minutesBetween = (times: Date[]) => times.slice(1).map((at, i) => (at.getTime() - times[i]!.getTime()) / 60_000);

  it('names no time twice and none before the last one where the clock changes', () => {
    for (const from of ['2027-03-28T00:20:00Z', '2027-10-30T23:20:00Z', '2027-10-31T00:20:00Z']) {
      expect(minutesBetween(nextCronTimes('0 * * * *', 'Europe/Berlin', new Date(from), 6))).toEqual([60, 60, 60, 60, 60]);
      expect(minutesBetween(nextCronTimes('*/30 * * * *', 'Europe/Berlin', new Date(from), 6))).toEqual([30, 30, 30, 30, 30]);
    }
  });

  it('gives as many as asked for, and fewer when it stops before', () => {
    expect(nextCronTimes('0 9 * * *', 'UTC', new Date('2027-01-31T12:00:00Z'), 2).map((at) => at.toISOString())).toEqual(['2027-02-01T09:00:00.000Z', '2027-02-02T09:00:00.000Z']);
    expect(nextCronTimes('0 9 * * *', 'UTC', new Date('2027-01-31T12:00:00Z'), 0)).toEqual([]);
    expect(nextCronTimes('0 0 30 2 *', 'UTC', new Date('2027-01-31T12:00:00Z'), 5)).toEqual([]);
  });
});
