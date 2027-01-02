import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { SchedulerService, setSchedulerPaused, setSchedulesCaredForUntil } from './scheduler-service.ts';

const MINUTE = 60_000;
const at = (time: string) => Date.parse(`2027-03-01T${time}Z`);

describe('each minute has one tick', () => {
  let service: SchedulerService;
  let ticks: string[];
  /** What a tick starts; `go` ends it. */
  let works: Promise<void> | undefined;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(at('09:58:20'));
    ticks = [];
    works = undefined;
    service = new SchedulerService(async ({ timestamp }) => {
      ticks.push(timestamp.slice(11, 19));
      await works;
    });
    service.start();
  });
  afterEach(() => {
    service.stop();
    setSchedulerPaused(false);
    setSchedulesCaredForUntil(-Infinity);
    jest.useRealTimers();
  });
  /** Time passes, and with it the timers that are due. */
  const pass = (ms: number) => { jest.advanceTimersByTime(ms); };

  it('at the start of it', () => {
    pass(39_000);
    expect(ticks).toEqual([]);
    pass(3 * MINUTE);
    expect(ticks).toEqual(['09:59:00', '10:00:00', '10:01:00']);
  });

  it('also while what an earlier one started still works: a long script holds up no other task', () => {
    works = new Promise(() => {});
    pass(4 * MINUTE);
    expect(ticks).toEqual(['09:59:00', '10:00:00', '10:01:00', '10:02:00']);
  });

  it('a clock that is set back a little shows a minute twice, and its tasks run once', () => {
    pass(41_000);
    expect(ticks).toEqual(['09:59:00']);
    jest.setSystemTime(at('09:58:59.500'));
    pass(MINUTE);
    expect(ticks).toEqual(['09:59:00']);
    pass(MINUTE);
    expect(ticks).toEqual(['09:59:00', '10:00:00']);
  });

  it('a minute that was passed over is made up for, and the ticks after it are at the start of theirs again', () => {
    pass(41_000);
    // The process stood still for two minutes and a half
    jest.setSystemTime(at('10:01:31'));
    pass(MINUTE);
    expect(ticks).toEqual(['09:59:00', '10:00:00', '10:01:00', '10:02:30']);
    pass(MINUTE);
    expect(ticks.slice(4)).toEqual(['10:03:00']);
  });

  it('what came due while the computer slept is not run late', () => {
    pass(41_000);
    jest.setSystemTime(at('13:30:10'));
    pass(MINUTE);
    expect(ticks).toEqual(['09:59:00', '13:31:09']);
  });

  it('a clock that is set back by hours goes on with its new time at once', () => {
    pass(41_000);
    jest.setSystemTime(at('03:00:10'));
    pass(MINUTE);
    expect(ticks).toEqual(['09:59:00', '03:01:09']);
  });

  it('no tick while schedules are paused, and none for a minute that somebody else takes care of', () => {
    setSchedulerPaused(true);
    pass(41_000);
    setSchedulerPaused(false);
    setSchedulesCaredForUntil(at('10:00:12'));
    pass(3 * MINUTE);
    expect(ticks).toEqual(['10:01:00', '10:02:00']);
  });
});
