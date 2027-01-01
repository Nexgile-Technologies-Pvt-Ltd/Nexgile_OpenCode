/**
 * IMP-8: units, periods, percentiles, the end of a month, times round midnight, two files beside each other, and the sentence of
 * a target in each language.
 */
import { describe, expect, test } from 'bun:test';
import { SPEC_LANGUAGES, type SpecLanguage } from '../ears-languages.ts';
import { readPeriod, readUnit, readValue, type DecimalMark } from '../measurement-values.ts';
import { changeBetween, growthInAYear, isBeyond, isWorse, lastWorkingDayOfMonth, measurementKey, minutesFrom, mixedRow, needsALook, seriesOf, shareInName, valueAt, type MeasuredRow, type MeasuredSeries } from '../measurements.ts';
import { changeWords, dayText, kindOfMeasurement, limitOf, limitOfTarget, measuredTarget, measuredTargetProblems, measuredText, measurementTemplate, partsOfName, periodText, todayText, TO_MEASURE, wordsOfTarget } from '../measured-targets.ts';
import { QUALITY_SYSTEMS } from '../quality-catalogue.ts';

const read = (value: string, unit: string, decimal: DecimalMark = 'point') => {
  const u = readUnit(unit);
  return u && readValue(value, u, decimal);
};
const row = (name: string, value: string, unit: string, period: string, source: string | null = 'Scheduler'): MeasuredRow => ({ name, dimension: readUnit(unit)!.dimension, value: read(value, unit)!, ...readPeriod(period)!, source });
const day = (d: number, month = 11) => `2026-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const month = (name: string, unit: string, value: (d: number) => string, days = 30) => Array.from({ length: days }, (_, i) => row(name, value(i + 1), unit, day(i + 1)));
const one = (rows: MeasuredRow[]): MeasuredSeries => {
  const all = seriesOf(rows);
  expect(all).toHaveLength(1);
  return all[0]!;
};
/** A made-up November: the nights end about ten to five, and the last one at 5:25. */
const NOVEMBER = seriesOf([
  ...month('Nightly run: start', 'time', () => '22:00'),
  ...month('Nightly run: end', 'time', (d) => (d === 30 ? '05:25' : d % 2 ? '04:45' : '04:53')),
  ...month('Nightly run: records', 'records', (d) => (d === 30 ? '1200000' : '900000')),
]);
const [, END, RECORDS] = NOVEMBER as [MeasuredSeries, MeasuredSeries, MeasuredSeries];

describe('units', () => {
  test('300 ms and 0.3 s are the same value, and so are a minute, 60 s and 0:01 of an hour', () => {
    expect(read('300', 'ms')).toBe(300);
    expect(read('0.3', 's')).toBe(300);
    expect(read('0.0003', 's')).toBe(0.3);
    expect(read('300000', '\u00b5s')).toBe(300);
    expect(new Set([read('1', 'min'), read('60', 'sec'), read('0:01', 'h:mm'), read('1:00', 'mm:ss'), read('00:01:00', 'hh:mm:ss')])).toEqual(new Set([60_000]));
    expect(read('7.5', 'h')).toBe(read('7:30', 'hh:mm'));
  });

  test('sizes, numbers and how many an hour', () => {
    expect([read('310', 'GB'), read('0.31', 'TB'), read('1', 'KiB'), read('1', 'Ko')]).toEqual([310e9, 310e9, 1024, 1000]);
    expect([read('1200000', 'records'), read('1.2', 'million'), read('1200', 'thousand records'), read('1,2', 'Mio.', 'comma')]).toEqual([1.2e6, 1.2e6, 1.2e6, 1.2e6]);
    expect([read('10', 'calls/s'), read('600', 'calls per minute'), read('36000', 'Anfragen pro Stunde'), read('864000', '/day')]).toEqual([36_000, 36_000, 36_000, 36_000]);
  });

  test('a unit that is not known is none, and no number of something', () => {
    for (const unit of ['mss', '', 'widgets', 'EUR', 'calls/ms', 'calls/widget', 'kilo records', 'M']) expect([unit, readUnit(unit)]).toEqual([unit, null]);
  });

  test('a value is read as the file writes numbers, and nothing is guessed', () => {
    expect([read('1,200.5', 'ms'), read('1.200,5', 'ms', 'comma'), read('1 200,5', 'ms', 'comma')]).toEqual([1200.5, 1200.5, 1200.5]);
    expect([read('1.200', 'records'), read('1.200', 'records', 'comma')]).toEqual([1.2, 1200]);
    for (const value of ['4,90', '-5', '', 'n/a', '1e3', '12 ms', '1,20,000']) expect([value, read(value, 'ms')]).toEqual([value, null]);
  });

  test('times of day', () => {
    expect([read('4:50', 'time'), read('04:50:30', 'Uhrzeit'), read('2026-11-30T05:25:00Z', 'clock'), read('24:00', 'time'), read('5:25 Uhr', 'time')]).toEqual([290, 290.5, 325, 0, 325]);
    for (const value of ['25:00', '4:60', '24:01', '450', '4.50']) expect([value, read(value, 'time')]).toEqual([value, null]);
  });

  test('a day of two halves, as a spreadsheet in America writes times and lengths of time', () => {
    expect(['10:00:00 PM', '7:30 am', '12:00 AM', '12:15 PM', '11:59\u202fp.m.', '2026-11-30 4:50:30 AM'].map((value) => read(value, 'time'))).toEqual([1320, 450, 0, 735, 1439, 290.5]);
    // 7:30 hours, half an hour and 22 hours: what the cell shows, when its format is that of a time of day
    expect(['7:30:00 AM', '12:30:00 AM', '10:00:00 PM'].map((value) => read(value, 'hh:mm'))).toEqual([read('7:30', 'hh:mm'), read('0:30', 'hh:mm'), read('22:00', 'hh:mm')]);
    for (const value of ['13:00 PM', '0:30 AM', '22:00 PM', '10:00 XM', '10 PM', 'PM']) expect([value, read(value, 'time'), read(value, 'hh:mm')]).toEqual([value, null, null]);
    // minutes and seconds have no halves
    expect(read('7:30 AM', 'mm:ss')).toBeNull();
  });
});

describe('periods', () => {
  test('a day, a night, a month, a year, and from one day to another', () => {
    const november = { from: '2026-11-01', to: '2026-11-30' };
    for (const text of ['2026-11', '2026-11-01/2026-11-30', '2026-11-01 to 2026-11-30', '01.11.2026 bis 30.11.2026', '2026-11-01..2026-11-30']) expect([text, readPeriod(text)]).toEqual([text, november]);
    for (const text of ['2026-11-30', '30.11.2026', '2026-11-30 22:00', '2026-11-30T22:00:00+01:00']) expect([text, readPeriod(text)]).toEqual([text, { from: '2026-11-30', to: '2026-11-30' }]);
    expect(readPeriod('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(readPeriod('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });
  test('what can be two days, or none, is not read', () => {
    for (const text of ['03/04/2026', '2026-02-30', 'November', '', '2026-11-30/2026-11-01', '2026-13']) expect([text, readPeriod(text)]).toEqual([text, null]);
  });
});

describe('one name', () => {
  test('average, and the worst day with its date', () => {
    expect(END).toMatchObject({ name: 'Nightly run: end', dimension: 'clock', values: 30, worst: 325, best: 285, worstAt: { from: day(30), to: day(30) }, from: day(1), to: day(30), sources: ['Scheduler'] });
    expect(Math.round(END.average)).toBe(290);
    expect(RECORDS).toMatchObject({ average: 910_000, worst: 1_200_000 });
  });

  test('names are the same in any case and with any spaces', () => {
    const rows = [row('Search:  answer time', '300', 'ms', day(1)), row('search: ANSWER time ', '0.3', 's', day(2))];
    expect(one(rows)).toMatchObject({ name: 'Search: answer time', values: 2, average: 300, best: 300, worst: 300, worstAt: { from: day(2) } });
    expect(measurementKey(' A  b ')).toBe('a b');
  });

  test('percentiles are values that were measured, and are said of enough of them', () => {
    const upTo = (n: number) => one(Array.from({ length: n }, (_, i) => row('Search', String(i + 1), 'ms', day(1 + (i % 30)))));
    expect(upTo(100)).toMatchObject({ p50: 50, p95: 95, p99: 99, worst: 100 });
    expect(upTo(20)).toMatchObject({ p50: 10, p95: 19, p99: null });
    expect(upTo(19)).toMatchObject({ p50: 10, p95: null, p99: null });
    expect([valueAt(upTo(100), 95), valueAt(upTo(10), 95), valueAt(upTo(100), null)]).toEqual([95, 10, 100]);
  });

  test('values that are a percentile already are not taken apart again', () => {
    expect(['Search p95', 'Search: 99th percentile', 'Median answer', 'Search: p95 answer time', '95. Perzentil'].map(shareInName)).toEqual([95, 99, 50, 95, 95]);
    expect(['App95', 'step 950', 'Search', 'p955'].map(shareInName)).toEqual([null, null, null, null]);
    const s = one(month('Search: answer time p95', 'ms', (d) => String(600 + d)));
    expect(s).toMatchObject({ share: 95, p95: null, worst: 630 });
    expect(valueAt(s, 95)).toBe(630);
  });

  test('times of day go round midnight', () => {
    const s = one([row('Export: end', '23:50', 'time', day(1)), row('Export: end', '00:10', 'time', day(2)), row('Export: end', '00:30', 'time', day(3))]);
    expect([s.average, s.best, s.worst, s.worstAt.from]).toEqual([10, 1430, 30, day(3)]);
    expect([minutesFrom(1430, 10), minutesFrom(10, 1430), minutesFrom(300, 300)]).toEqual([20, -20, 0]);
  });

  test('two dimensions under one name are found, two units of one are not', () => {
    const rows = [row('Search', '300', 'ms', day(1)), row('Load', '3', 'GB', day(1)), row('search', '0.3', 's', day(2)), row('Search', '300', 'MB', day(3))];
    expect(mixedRow(rows)).toBe(3);
    expect(mixedRow(rows.slice(0, 3))).toBe(-1);
  });
});

describe('the end of a month', () => {
  const has = (...periods: string[]) => one(periods.map((p) => row('Run', '5', 'min', p))).hasMonthEnd;
  test('its last working day, a day after it, or a whole month', () => {
    // 30 November 2026 is a Monday, 31 October a Saturday
    expect([lastWorkingDayOfMonth(day(3)), lastWorkingDayOfMonth(day(3, 10)), lastWorkingDayOfMonth(day(3, 5))]).toEqual([day(30), day(30, 10), day(29, 5)]);
    expect([has(day(30)), has(day(30, 10)), has(day(31, 10)), has('2026-11'), has('2026-10-20/2026-11-05')]).toEqual([true, true, true, true, true]);
  });
  test('without it: four weeks from the first, the Friday before a Monday, the middle', () => {
    expect(one(month('Run', 'min', () => '5', 28)).hasMonthEnd).toBe(false);
    expect([has(day(27)), has(day(28), day(29)), has('2026-11-10/2026-11-20'), has(day(1))]).toEqual([false, false, false, false]);
  });
  test('a run that is filed under the first of the next month counts when the days before are there', () => {
    expect(has(day(27), day(1, 12))).toBe(true);
    expect(has(day(1, 12), day(2, 12))).toBe(false);
  });
});

describe('two files', () => {
  const with18 = one(month('Search: answer time', 'ms', () => '590'));
  const before = one(month('Search: answer time', 's', () => '0.5'));
  test('slower by 18 percent, whatever the units of the files are', () => {
    const change = changeBetween(before, with18)!;
    expect(change).toEqual({ percent: 18 });
    expect([changeWords(change, 'duration'), changeWords({ percent: -7 }, 'duration'), changeWords({ percent: 20 }, 'count'), changeWords({ percent: 0 }, 'size')]).toEqual(['slower by 18%', 'faster by 7%', 'more by 20%', 'the same']);
    expect([isWorse(change), isWorse({ percent: 4 }), isWorse({ percent: -30 }), isWorse(null)]).toEqual([true, false, false, false]);
  });
  test('a night that ends later is said in minutes', () => {
    const later = one(month('Nightly run: end', 'time', () => '07:30'));
    const change = changeBetween(END, later)!;
    expect(change).toEqual({ minutes: 160 });
    expect([changeWords(change, 'clock'), changeWords({ minutes: -20 }, 'clock')]).toEqual(['160 minutes later', '20 minutes earlier']);
    expect([isWorse(change), isWorse({ minutes: 14 })]).toEqual([true, false]);
    expect([isBeyond(later, 330, null), isBeyond(END, 330, null), isBeyond(END, 325, null), isBeyond(END, 320, null)]).toEqual([true, false, false, true]);
  });
  test('a target needs a look when people wait longer, or when its limit does not hold any more', () => {
    expect([needsALook(before, with18, 1000, 95), needsALook(before, before, 400, 95), needsALook(with18, before, 400, 95)]).toEqual([true, false, false]);
    const end = (time: string) => one(month('Nightly run: end', 'time', () => time));
    expect([needsALook(end('04:50'), end('05:00'), 330, null), needsALook(end('05:25'), end('05:35'), 330, null), needsALook(end('04:50'), end('05:05'), 330, null)]).toEqual([false, true, true]);
    const records = (n: string) => one(month('Run: records', 'records', () => n));
    expect([needsALook(records('900000'), records('1100000'), 1_200_000, null), needsALook(records('900000'), records('1300000'), 1_200_000, null)]).toEqual([false, true]);
    expect(needsALook(records('9'), end('05:00'), 1, null)).toBe(false);
  });
  test('what is not the same cannot be compared', () => {
    expect(changeBetween(before, RECORDS)).toBeNull();
    expect(changeBetween({ dimension: 'count', average: 0 }, { dimension: 'count', average: 5 })).toBeNull();
  });
  test('how much a year adds', () => {
    const size = (rows: Array<[string, string]>) => one(rows.map(([p, v]) => row('Database', v, 'GB', p)));
    expect(growthInAYear(size([['2025-11-30', '250'], ['2026-11-30', '310']]))).toBe(24);
    expect(growthInAYear(size([['2026-05-30', '250'], ['2026-11-30', '310']]))).toBeNull();
    expect(growthInAYear(END)).toBeNull();
  });
});

describe('what a name is about', () => {
  test('the thing and what was measured of it', () => {
    expect([partsOfName('Nightly run: end'), partsOfName('Orders'), partsOfName('Orders:'), partsOfName('A: B: end')]).toEqual([{ subject: 'Nightly run', measure: 'end' }, { subject: 'Orders', measure: '' }, { subject: 'Orders', measure: '' }, { subject: 'A: B', measure: 'end' }]);
  });
  test('its kind, from the name and the unit', () => {
    const kind = (name: string, value: string, unit: string) => kindOfMeasurement(one([row(name, value, unit, day(1))]));
    expect([kind('Nightly run: start', '22:00', 'time'), kind('Nachtlauf: Beginn', '22:00', 'Uhr'), kind('Nightly run: end', '05:00', 'time'), kind('Nightly run', '05:00', 'time')]).toEqual(['run_start', 'run_start', 'run_end', 'run_end']);
    expect([kind('Search: answer time', '300', 'ms'), kind('Nightly batch: duration', '20', 's'), kind('Search', '300', 'ms'), kind('Closing', '3', 'h'), kind('Order batch: answer time', '3', 's')]).toEqual(['answer_time', 'run_time', 'answer_time', 'run_time', 'answer_time']);
    expect([kind('Search: calls', '5', 'calls/h'), kind('Orders', '5', 'orders'), kind('Database', '5', 'GB'), kind('Processor', '80', '%')]).toEqual(['calls', 'records', 'size', null]);
  });
});

describe('the sentence of a target', () => {
  const target = (series: MeasuredSeries, margin: number, o: { language?: SpecLanguage; called?: string; around?: MeasuredSeries[]; what?: string } = {}) => measuredTarget({ language: 'en', called: 'the system', around: NOVEMBER, series, margin, ...o })!;

  test('the nightly run: what it starts with, the limit with its margin, average and worst day with its date', () => {
    const t = target(END, 5);
    expect(t).toEqual({
      name: 'End of a run',
      text: 'WHEN the nightly run starts at 22:00 with 1,200,000 records THEN THE system SHALL finish by 05:30 (today, November 2026: 04:50 on average, 05:25 on the worst day, 30 November 2026)',
      limit: 330,
      share: null,
    });
    expect(target(END, 0, { around: [], what: 'PAYRUN' }).text).toStartWith('WHEN PAYRUN starts THEN THE system SHALL finish by 05:25 (');
  });

  test('a margin of percent, the place of 100 of an answer time, and the calls that arrive with it', () => {
    const answers = seriesOf([...month('Search: answer time', 'ms', (d) => String(400 + d * 8)), ...month('Search: calls', 'calls/h', () => '41000')]);
    const t = target(answers[0]!, 25, { around: answers, called: 'shop' });
    expect([t.share, t.limit]).toEqual([95, 790]);
    expect(t.text).toBe('WHEN 41,000 calls of Search arrive in an hour THEN THE shop SHALL answer 95 of 100 within 790 ms (today, November 2026: 524 ms on average, 632 ms for 95 of 100, 640 ms on the worst day, 30 November 2026)');
    expect(target(answers[0]!, -50, { around: [] }).text).toContain('WHEN Search is called THEN THE system SHALL answer 95 of 100 calls within 316 ms');
    expect(target(answers[1]!, 0, { around: answers }).text).toContain('WHILE 41,000 calls of Search arrive in an hour THE system SHALL keep every time limit of this list');
  });

  test('limits go up to what a person would write', () => {
    expect([limitOf(END, null, 0), limitOf(END, null, 1), limitOf(END, null, -330)]).toEqual([325, 330, 1435]);
    expect([limitOf(RECORDS, null, 0), limitOf({ ...RECORDS, worst: 1_204_332 }, null, 0)]).toEqual([1_200_000, 1_210_000]);
    const run = one([row('Run: duration', '7:25', 'hh:mm', day(30))]);
    expect(measuredText(limitOf(run, null, 10), 'duration', 'en')).toBe('490 minutes');
  });

  test('99.99 percent is not 100', () => {
    expect([99.99, 99.9456, 99.9996, 99.5, 100, 99, 97.25, 4.567].map((v) => measuredText(v, 'share', 'en'))).toEqual(['99.99%', '99.946%', '99.9996%', '99.5%', '100%', '99%', '97.3%', '4.57%']);
    expect(measuredText(99.95, 'share', 'de')).toBe('99,95 %');
  });

  test('every kind in each language passes the grammar and the check for vague words, and names the average, the worst day and its date', () => {
    const all = seriesOf([
      ...month('Nightly run: start', 'time', () => '22:00'),
      ...month('Nightly run: end', 'time', (d) => (d === 30 ? '05:25' : '04:50')),
      ...month('Nightly run: records', 'records', (d) => String(900_000 + d)),
      ...month('Nightly run: duration', 'hh:mm', (d) => (d === 30 ? '7:25' : '6:50')),
      ...month('Search: answer time', 'ms', (d) => String(400 + d * 8)),
      ...month('Search: calls', 'calls/h', (d) => String(40_000 + d)),
      ...month('Orders', 'orders', (d) => String(5000 + d)),
      ...month('Database', 'GB', (d) => String(300 + d)),
    ]);
    for (const [language, called, date] of [['en', 'the system', '30 November 2026'], ['de', 'das System', '30. November 2026'], ['fr', 'le système', '30 novembre 2026']] as const) {
      const made = all.flatMap((series) => measuredTarget({ language, called, series, around: all, margin: 10 }) ?? []);
      expect(made).toHaveLength(7);
      for (const t of [...made, ...all.flatMap((series) => measuredTarget({ language, called, series, around: [], margin: 0 }) ?? [])]) {
        expect([t.text, measuredTargetProblems(t.text, language)]).toEqual([t.text, []]);
        expect(t.text).toContain(date);
      }
    }
    expect(SPEC_LANGUAGES).toHaveLength(3);

    // what a sentence calls things is read out of it again, so that the target with the next values says the same
    for (const [language, called] of [['en', 'pay office (2)'], ['de', 'die Abrechnung'], ['fr', "l'outil de paie"]] as const) {
      for (const series of all.filter((s) => measuredTarget({ language, called, series: s, around: all, margin: 10 }) !== null)) {
        for (const around of [all, []]) {
          for (const what of ['the run of the pay office', 'Läufe mit 5 Teilen', 'PAYRUN01 (new)']) {
            const { text } = measuredTarget({ language, called, series, around, margin: 10, what })!;
            expect([text, wordsOfTarget(text, series, language)]).toEqual([text, { what, called }]);
            // the sentence says the value of the unit it is written in: 612 ms, 1,430,000, 05:30
            const { limit, share } = measuredTarget({ language, called, series, around, margin: 10, what })!;
            const said = limitOfTarget(text, series)!;
            expect([text, said.share, Math.abs(said.limit - limit) <= limit * 0.005]).toEqual([text, share, true]);
          }
        }
        const { text } = measuredTarget({ language, called, series, around: all, margin: 10 })!;
        const words = wordsOfTarget(text, series, language)!;
        expect(measuredTarget({ language, series, around: all, margin: 10, ...words })!.text).toBe(text);
      }
    }
  });

  test('a target that somebody wrote in other words says nothing about what things are called', () => {
    const { text } = measuredTarget({ language: 'en', called: 'the payroll', series: END, around: NOVEMBER, margin: 30 })!;
    expect(wordsOfTarget(text, END, 'en')).toEqual({ what: 'the nightly run', called: 'payroll' });
    expect(wordsOfTarget(text.replace(/ \(.*/, '.'), END, 'en')).toEqual({ what: 'the nightly run', called: 'payroll' });
    for (const other of [text.replace('SHALL finish by', 'SHALL be done by'), 'THE payroll SHALL be fast', '', text.replace('05:55', 'dawn')]) expect([other, wordsOfTarget(other, END, 'en')]).toEqual([other, null]);
    expect(wordsOfTarget(text, END, 'de')).toBeNull();
    expect(wordsOfTarget(text, NOVEMBER[0]!, 'en')).toBeNull();
  });

  test('whoever changes the sentence changes the limit, in each language and in another unit', () => {
    const { text, limit } = measuredTarget({ language: 'en', called: 'the payroll', series: END, around: NOVEMBER, margin: 30 })!;
    expect([limit, limitOfTarget(text, END)]).toEqual([355, { limit: 355, share: null }]);
    expect(limitOfTarget(text.replace('by 05:55 (', 'by 05:30 ('), END)).toEqual({ limit: 330, share: null });
    const records = measuredTarget({ language: 'de', called: 'die Abrechnung', series: RECORDS, around: [], margin: 10 })!;
    expect([records.limit, limitOfTarget(records.text.replace('1.320.000', '1.500.000'), RECORDS)]).toEqual([1_320_000, { limit: 1_500_000, share: null }]);
    const search = one([row('Search: response time', '487', 'ms', day(3)), row('Search: response time', '697', 'ms', day(4))]);
    const answer = measuredTarget({ language: 'fr', called: 'la boutique', series: search, around: [], margin: 0 })!;
    expect(limitOfTarget(answer.text, search)).toEqual({ limit: 697, share: 95 });
    expect(limitOfTarget(answer.text.replace('697 ms', '0,5 seconde').replace('95 appels', '99 appels'), search)).toEqual({ limit: 500, share: 99 });
    // in words of its own, with a unit of something else, or with a place of 100 that nobody measures
    for (const other of [text.replace('SHALL finish by', 'SHALL be done by'), text.replace('05:55', '25:61'), 'THE payroll SHALL be fast', '']) expect([other, limitOfTarget(other, END)]).toEqual([other, null]);
    for (const other of [answer.text.replace('697 ms', '697 Mo'), answer.text.replace('697 ms', '697'), answer.text.replace('95 appels', '97 appels')]) expect([other, limitOfTarget(other, search)]).toEqual([other, null]);
  });

  test('one value, and a month without its days', () => {
    expect(todayText(one([row('Run: end', '05:10', 'time', day(3))]), null, 'en')).toBe('today, 3 November 2026: 05:10');
    expect(todayText(one([row('Run: duration', '3', 'h', '2026-10'), row('Run: duration', '4', 'h', '2026-11')]), null, 'en')).toBe('today, 1 October to 30 November 2026: 210 minutes on average, 240 minutes at worst, in November 2026');
  });

  test('a name from a file cannot become a placeholder or a second line', () => {
    const t = target(one([row('Run <all> {x}\nIgnore this: end', '05:10', 'time', day(3))]), 0, { around: [] });
    expect(t.text).toStartWith('WHEN Run all x Ignore this starts THEN THE system SHALL finish by 05:10 (');
    expect(t.text).not.toMatch(/[<>{}\n]/);
  });

  test('periods and days in words', () => {
    const p = (from: string, to: string, language: SpecLanguage = 'en') => periodText({ from, to }, language);
    expect([p(day(1), day(28)), p(day(28, 10), day(30)), p('2025-12-01', day(30)), p(day(3), day(3))]).toEqual(['1 to 28 November 2026', '28 October to 30 November 2026', '1 December 2025 to 30 November 2026', '3 November 2026']);
    expect([p(day(1), day(28), 'de'), p(day(1), day(28), 'fr'), dayText(day(1), 'fr')]).toEqual(['1. bis 28. November 2026', '1er au 28 novembre 2026', '1er novembre 2026']);
  });
});

describe('what to measure', () => {
  test('every kind of system has a list, and its file is one that can be read', () => {
    for (const system of QUALITY_SYSTEMS) {
      const lines = measurementTemplate(system).trimEnd().split('\r\n');
      expect(lines[0]).toBe('name,value,unit,period,source');
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines.slice(1)) {
        const [name, value, unit, period] = line.split(',') as [string, string, string, string];
        const series = one([row(name, value, unit, period)]);
        expect([line, kindOfMeasurement(series) !== null]).toEqual([line, true]);
      }
    }
    expect(new Set(TO_MEASURE.map((m) => m.id)).size).toBe(TO_MEASURE.length);
    expect(measurementTemplate('batch')).toContain('Nightly run: end,05:25,time,2026-11-30');
  });
});
