/** DFT-1: the fingerprint of a difference, the value of a side, and when the sides agree. */
import { describe, expect, test } from 'bun:test';
import {
  changedAgainst,
  codeIdentity,
  differenceFingerprint,
  differIn,
  followValue,
  holdsValue,
  likeness,
  locateCode,
  numbersOf,
  partsOfValue,
  passageAsWritten,
  passageNow,
  placeOfQuote,
  placesOfQuote,
  sameCode,
  sameValue,
  sidesAgree,
  withoutComments,
  wordsUnder,
  writtenAs,
  type DifferencePlaceKey,
  type SideValue,
} from '../differences.ts';
import { sourceAnchorsOf } from '../source-anchors.ts';

const REQUIREMENTS = 'a1111111-0000-4000-8000-000000000001';
const DESIGN = 'a1111111-0000-4000-8000-000000000002';
const SPEC = 'a1111111-0000-4000-8000-000000000003';
const SHOP = 'a1111111-0000-4000-8000-000000000004';
const BACK_OFFICE = 'a1111111-0000-4000-8000-000000000005';

const requirement = (anchor = 'AC-002.2', value: string | null = '90 days'): DifferencePlaceKey => ({ kind: 'requirement', documentId: REQUIREMENTS, specId: SPEC, anchor, value });
const design = (anchor = '#saved-basket', value: string | null = '90 days'): DifferencePlaceKey => ({ kind: 'design', documentId: DESIGN, specId: SPEC, anchor, value });
const code = (lines: string, o: { path?: string; value?: string | null; repositoryId?: string } = {}): DifferencePlaceKey => {
  const value = o.value === undefined ? '60 days' : o.value;
  return { kind: 'code', repositoryId: o.repositoryId ?? SHOP, path: o.path ?? 'jobs/clear-baskets.ts', value, code: codeIdentity(lines, { value }) };
};
const KEEP = 'const KEEP_DAYS = 60';

describe('numbers', () => {
  test('of a sentence: digits, thousands, days, times and words; never a part of an ID or a name', () => {
    expect(numbersOf('AC-002.2 says 90 days, at most 1,000 baskets, until 2026-12-03 at 14:30 (REQ-CHK-003.1, sha256).', 'requirement')).toEqual(['90', '1000', '2026-12-03', '14:30']);
    expect(numbersOf('A basket is kept for ninety days, and a guest’s for forty-five.', 'requirement')).toEqual(['90', '45']);
    expect(numbersOf('保存90天，三十五天后删除', 'requirement')).toEqual(['90', '35']);
    expect(numbersOf('no less than one basket', 'requirement')).toEqual([]);
  });
  test('of code: separators, hexadecimal numbers, minus; not those of names and comments', () => {
    expect(numbersOf('const MAX_2 = 60_000 // was 30', 'code')).toEqual(['60000']);
    expect(numbersOf('limit: 0x1F, min = -5, v2, a[3]', 'code')).toEqual(['31', '-5', '3']);
    expect(numbersOf('timeout = "90s" # 5', 'code')).toEqual(['90']);
  });
});

describe('values', () => {
  test('are the same by number and unit', () => {
    for (const [a, b] of [['90 days', '90'], ['90 days', 'ninety days'], ['90 days', '2160 hours'], ['5 %', '5%'], ['€ 5', '5'], ['3 items', '3 item'], ['`archived`', 'Archived'], ['1,000', '1000']] as const) expect([a, b, sameValue(a, b)]).toEqual([a, b, true]);
  });
  test('are not the same by another number, another unit or other words', () => {
    for (const [a, b] of [['90 days', '60 days'], ['90 days', '90 hours'], ['90 days', 'for ever'], ['archived', 'deleted'], ['', ''], ['5 %', '5 days']] as const) expect([a, b, sameValue(a, b)]).toEqual([a, b, false]);
  });
  test('that begin somewhere are the same by the first one they mean', () => {
    const same = [['more than 21 days late', '22nd day late'], ['More than 60 days late', 'Lapse starts on the 61st day late'], ['after 21 days', '22nd day'], ['> 60', '61st day'], ['at least 61 days', 'more than 60 days'], ['60 days or more', 'at least 60 days'],
      ['15th day', 'more than 2 weeks'], ['13th month', 'more than 12 months'], ['more than 45 days late', 'More than 45 days late (lapse starts on the 46th day late)'], ['by the 22nd day', 'within 22 days'], ['not more than 5', 'at most 5'],
      // the number alone says neither
      ['more than 90 days', '90 days'], ['after 90 days', 'at least 90 days'], ['at least 24 hours', '1 day'], ['3rd reminder', '3 reminders'], ['2027-01-01', '2027-01-01']] as const
    for (const [a, b] of same) expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, true, true])
    const other = [['more than 22 days', '22nd day'], ['21 days', '22nd day'], ['more than 60 days', 'at least 60 days'], ['60 days or more', 'more than 60 days'], ['less than 30 EUR', 'at most 30 EUR'], ['more than 24 hours', 'at least 1 day'],
      ['at least 24 hours', 'more than 23 hours'], ['more than 50 EUR', '51st day'], ['12:30', '12:31'], ['more than 21 days late', '15th day late']] as const
    for (const [a, b] of other) expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, false, false])
    // a value with several numbers is one of words still
    expect(sameValue('14 and 28 days', '14 days')).toBe(false)
  })
  test('that count something beside their time are compared by the time, with one that says a time only', () => {
    for (const [a, b] of [['two letters from more than 28 days late', 'more than 28 days late'], ['2nd reminder on the 29th day', 'more than 28 days'], ['5.00 after 28 days', '28 days'], ['3 letters in 2 weeks', '14 days']] as const) expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, true, true])
    for (const [a, b] of [
      ['two letters from more than 28 days late', 'more than 35 days late'],
      // two times, no time, or the other is no time
      ['a letter after 14 days and one after 28 days', '28 days'],
      ['two letters of 3 pages', '3 days'],
      ['5.00 after 28 days', '5.00'],
      ['5.00 after 28 days', '7.50 after 28 days'],
      ['two letters from more than 28 days late', 'three letters from more than 28 days late'],
      ['2 letters after 3 days', '2'],
    ] as const) expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, false, false])
  })
  test('that begin somewhere follow the words of now', () => {
    const lapse = (days: string, first: string) => `A contract exactly ${days} days late is not lapsed; lapse starts on the ${first} day late.`
    // the same sentence with other numbers: each took the place of the one before
    expect(followValue(lapse('60', '61st'), lapse('45', '46th'), 'Lapse starts on the 61st day late', 'requirement')).toBe('Lapse starts on the 46th day late')
    expect(followValue(lapse('60', '61st'), lapse('45', '46th'), 'exactly 60 days', 'requirement')).toBe('exactly 45 days')
    expect(followValue(lapse('10', '11th'), lapse('111', '112th'), '11th day', 'requirement')).toBe('112th day')
    // "21nd day late" is no day, and "more than 22 days" would be one day off
    expect(followValue('No reminder at 14 days; the first one on the 15th day late.', 'No reminder at 21 days; the first one when it is more than 21 days late.', '15th day late', 'requirement')).toBe('more than 21 days')
    expect(followValue('The first one when it is more than 14 days late.', 'The first one on the 22nd day late.', 'more than 14 days late', 'requirement')).toBe('22nd day')
    expect(followValue('The first one on the 15th day late.', 'The first one 21 days late.', '15th day late', 'requirement')).toBeNull()
    // what stood in brackets said the old one
    expect(followValue('IF DAYS-LATE > 60', 'IF DAYS-LATE > 45', 'More than 60 days late (from the 61st day)', 'code')).toBe('More than 45 days late')
  })
  test('follow their text', () => {
    expect(followValue(KEEP, 'const KEEP_DAYS = 90', '60 days', 'code')).toBe('90 days');
    expect(followValue(KEEP, '  const   KEEP_DAYS = 60;'.replace(';', ''), '60 days', 'code')).toBe('60 days');
    expect(followValue(KEEP, 'export const KEEP_DAYS: number = 60', '60 days', 'code')).toBe('60 days');
    expect(followValue('A basket is kept for 90 days.', 'A saved basket is kept for 60 days after the last visit.', '90 days', 'requirement')).toBe('60 days');
    expect(followValue('A basket is kept for ninety days.', 'A basket is kept for sixty days.', '90 days', 'requirement')).toBe('60 days');
    expect(followValue("const STATE = 'archived'", "const STATE = 'deleted'", 'archived', 'code')).toBe('deleted');
  });
  test('that are a share are the same in percent, as old code has them without a zero before the point', () => {
    const line = (share: string) => `           05  WS-SMOKER-SURCHARGE     PIC V99   VALUE ${share}.`;
    for (const [a, b] of [['0.35', '35%'], ['0.35 (35%)', '35 %'], ['.35', '35 percent'], ['0.075', '7.5%'], ['1.2', '120%']] as const) expect([a, b, sameValue(a, b), sameValue(b, a), sidesAgree([{ says: 'x', value: a }, { says: 'y', value: b }])]).toEqual([a, b, true, true, true]);
    for (const [a, b] of [['0.35', '45%'], ['35', '3500%'], ['0.35 EUR', '35%'], ['more than 0.35', 'at least 35%'], ['1.04', '4%']] as const) expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, false, false]);
    for (const [value, now] of [['35%', '45%'], ['0.35 (35%)', '0.45'], ['0.35', '0.45'], ['35 percent', '45 percent']] as const) {
      expect([value, followValue(line('.35'), line('.45'), value, 'code'), holdsValue(line('.35'), value), holdsValue(line('.45'), value)]).toEqual([value, now, true, false]);
      expect(followValue(line('.35'), line('.35').replace('SMOKER', 'SMOKING'), value, 'code')).toBe(value);
    }
    // the 05 that begins the line is no 5 %
    expect([followValue(line('.05'), line('.075'), '5%', 'code'), followValue(line('.05'), line('1.5'), '5%', 'code'), codeIdentity(line('.05'), { value: '5%' }).names]).toEqual(['7.5%', '150%', ['ws-smoker-surcharge']]);
    expect([followValue('Smokers pay 35% more.', 'Smokers pay 45% more.', '0.35', 'requirement'), holdsValue('Smokers pay 35% more.', '0.35'), holdsValue('Smokers pay 35 euros more.', '0.35')]).toEqual(['0.45', true, false]);
    expect([changedAgainst('Smokers pay 35% more.', line('.35'), line('.45')), changedAgainst('The rate is 0.0021.', line('.0021'), line('.0023'))]).toEqual([{ text: '35', code: '45' }, { text: '0.0021', code: '0.0023' }]);
    expect([numbersOf(line('.0021'), 'code'), numbersOf('x = a[.5] + 1..2', 'code'), numbersOf('Version 2.35, and .5 of it', 'requirement')]).toEqual([['5', '0.0021', '0.21'], ['0.5', '50', '1', '2'], ['2.35', '0.5']]);
    // what is kept of a line for its shape is as it was
    expect(codeIdentity(line('.35'), { value: '35%' }).shapes).toEqual(['#WS-SMOKER-SURCHARGEPICV99VALUE.#.']);
  });
  test('are not guessed: taken out, several new ones, or never said', () => {
    expect(followValue(KEEP, 'const KEEP_DAYS = settings.keepDays', '60 days', 'code')).toBeNull();
    expect(followValue(KEEP, 'const KEEP_DAYS = guest ? 30 : 90', '60 days', 'code')).toBeNull();
    expect(followValue('const KEEP_SECONDS = 5184000', 'const KEEP_SECONDS = 7776000', '60 days', 'code')).toBeNull();
    expect(followValue('Olivia decides.', 'Adam decides.', 'Olivia', 'requirement')).toBeNull();
  });

  test('follow a name that is another one now', () => {
    const row = (name: string) => `It inserts one row into \`${name}\` with the card as given and \`floor($sum_paid / 1000)\` points.`;
    expect(followValue(row('points'), row('card_points'), 'points', 'design')).toBe('card_points');
    expect(followValue(row('card_points'), row('points'), 'card_points', 'design')).toBe('points');
    expect(followValue(row('points'), row('points').replace('as given', 'as it was given'), 'points', 'design')).toBe('points');
    expect(followValue('when the session role is `head`', 'when the session role is `shift_lead`', 'session role `head`', 'requirement')).toBeNull();
    expect(followValue('for the session role `head` only', 'only for the session role `shift_lead`', 'session role `head`', 'requirement')).toBe('session role `shift_lead`');
    // the names on both sides of it stayed, whatever else changed
    expect(followValue('Each row of `closings` holds one day.', 'Every row of `drawer_counts` holds one evening of a till.', 'closings', 'design')).toBe('drawer_counts');
    // two came, or it was taken out
    expect(followValue('Kept in `closings`.', 'Kept in `drawer_counts` or in `day_ends`.', 'closings', 'design')).toBeNull();
    expect(followValue(row('points'), 'It writes nothing down.', 'points', 'design')).toBeNull();
    // a word of a sentence is no name
    expect(followValue('A basket is kept for ever.', 'A basket is kept for guests.', 'for ever', 'design')).toBeNull();
    const sql = (name: string) => `db_run('insert into ${name} (card, points, given_at) values (?, ?, now())', array($card));`;
    expect(followValue(sql('entries'), sql('card_points'), 'entries', 'code')).toBe('card_points');
    expect(followValue(sql('card_points'), sql('card_points').replace('$card', '$card_no'), 'card_points', 'code')).toBe('card_points');
    expect(followValue('mail: true, letter: false', 'mail: false, letter: true', 'true', 'code')).toBeNull();
    expect(followValue('create table points (card varchar(12))', 'create table card_points (card varchar(20)) -- was points', 'points', 'code')).toBe('card_points');
  });
  test('the sides agree only when each one that says something comes to one value', () => {
    const side = (value: string | null, says: string | null = 'words') => ({ says, value });
    expect(sidesAgree([side('90 days'), side('90 days'), side('60 days')])).toBe(false);
    expect(sidesAgree([side('90 days'), side('90'), side('90 days')])).toBe(true);
    expect(sidesAgree([side('90 days'), side(null, null), side('90')])).toBe(true);
    expect(sidesAgree([side('90 days'), side(null)])).toBeNull();
    expect(sidesAgree([side('90 days'), side(null, null)])).toBeNull();
  });
});

describe('values of several numbers (QAL-2)', () => {
  const side = (value: string | null): SideValue => ({ says: `It says ${value}.`, value });
  const [DAYS, LETTERS, CODE] = ['more than 28 days', 'two letters from more than 28 days late', '35 days'];

  test('are the same when each number is, whatever stands between them', () => {
    for (const [a, b] of [[LETTERS, '2 letters after the 29th day'], ['5 euros after 90 days', '€ 5 after ninety days'], ['28 full days', '28 calendar days'], ['four weeks', '28 whole days']] as const)
      expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, true, true]);
    for (const [a, b] of [['5 euros', '€5'], ['EUR 5', '5 euros'], ['10 percent', '10 %']] as const) expect([a, b, sameValue(a, b), holdsValue(`It costs ${a} more.`, b)]).toEqual([a, b, true, true]);
    for (const [a, b] of [[LETTERS, 'two letters from more than 35 days late'], [LETTERS, 'three letters from more than 28 days late'], ['28 days', '28 working days'], ['€5 million', '€5'], ['28 to 35 days', '28 or 35 days']] as const)
      expect([a, b, sameValue(a, b), sameValue(b, a)]).toEqual([a, b, false, false]);
  });
  test('two sides of which one says more agree in what the question is about, and only in that', () => {
    const three = [side(DAYS), side(LETTERS), side(CODE)];
    expect([...differIn(three)]).toEqual(['time']);
    expect(sidesAgree(three)).toBe(false);
    expect(sidesAgree([three[0]!, three[1]!], differIn(three))).toBe(true);
    expect(sidesAgree([three[1]!, three[2]!], differIn(three))).toBe(false);
    // nothing says what they are asked about: nobody can tell
    expect(sidesAgree([three[0]!, three[1]!])).toBeNull();
    expect(sidesAgree([three[0]!, three[1]!], new Set())).toBeNull();
    // how many letters is asked as well, and one of them says nothing about it
    const four = [...three, side('three letters from more than 28 days late')];
    expect([...differIn(four)].sort()).toEqual(['letter', 'time']);
    expect(sidesAgree([four[0]!, four[1]!], differIn(four))).toBeNull();
    expect(sidesAgree([four[1]!, four[3]!], differIn(four))).toBe(false);
  });
  test('the number alone, as code has it, is the one with the same number', () => {
    const about = differIn([side(DAYS), side('35')]);
    expect([...about]).toEqual(['time']);
    expect(sidesAgree([side(LETTERS), side('28')], about)).toBe(true);
    expect(sidesAgree([side(LETTERS), side('35')], about)).toBe(false);
    expect(sidesAgree([side('2 letters after 2 days'), side('2')], about)).toBe(false);
  });
  test('are not guessed: the other side speaks of the same thing without a number, or has two of a kind', () => {
    const about = new Set(['time']);
    expect(sidesAgree([side(LETTERS), side('one letter after 28 days')], about)).toBe(false);
    expect(sidesAgree([side(LETTERS), side('28 days after the first letter')], about)).toBeNull();
    expect(sidesAgree([side('28 to 35 days'), side('28 or 35 days')], about)).toBeNull();
    expect(sidesAgree([side('14 and 28 days'), side('28 days')], about)).toBe(false);
    expect(sidesAgree([side('10 euros'), side('two letters from 28 days')], about)).toBe(false);
    expect(sidesAgree([side(LETTERS), side(null)], about)).toBeNull();
  });
  test('of "28 days" beside "the 29th day" nobody can tell, and they do not say what the others differ in', () => {
    const about = differIn([side('28 days'), side('from the 29th day'), side('35 days')]);
    expect([...about]).toEqual(['time']);
    expect([sidesAgree([side('28 days'), side('from the 29th day')], about), sidesAgree([side(DAYS), side('from the 29th day')], about), sidesAgree([side('35 days'), side('from the 29th day')], about)]).toEqual([null, true, false]);
    expect([...differIn([side('28 days'), side('from the 29th day')])]).toEqual([]);
    // unless a third side is both
    expect(sidesAgree([side('28 days'), side('from the 29th day'), side(DAYS)])).toBe(true);
    expect(sidesAgree([side('from the 29th day'), side(DAYS), side(LETTERS), side('28 days')], about)).toBe(true);
    expect(sidesAgree([side('28 days'), side('from the 29th day'), side(DAYS), side('30 days')], about)).toBe(false);
    expect(sidesAgree([side('28 days'), side(DAYS), side(LETTERS)])).toBeNull();
    expect([sameValue('28 days', 'the 29th day'), sidesAgree([side(LETTERS), side('2 letters after 28 days')]), sidesAgree([side('2 letters on the 29th day'), side('2 letters after 4 weeks')])]).toEqual([false, true, true]);
    expect(sidesAgree([side('2 letters on the 29th day'), side('2 letters, 28 days late')])).toBeNull();
  });
  test('follow their text number by number', () => {
    const text = (days: string, letters = 'two') => `The member gets ${letters} letters when a premium is more than ${days} days late.`;
    expect(followValue(text('28'), text('35'), LETTERS, 'requirement')).toBe('2 letters from more than 35 days late');
    expect(followValue(text('28'), text('28', 'three'), LETTERS, 'requirement')).toBe('3 letters from more than 28 days late');
    expect(followValue(text('28'), text('35', 'three'), LETTERS, 'requirement')).toBe('3 letters from more than 35 days late');
    expect(followValue(text('28'), `${text('28')} It is sent by post.`, LETTERS, 'requirement')).toBe(LETTERS);
    // one number for two, one that is said in another way, or none
    expect(followValue(text('28'), 'The member gets a letter for each of 5 reminders.', LETTERS, 'requirement')).toBeNull();
    expect(followValue(text('28'), 'The member gets two letters from the 36th day on.', LETTERS, 'requirement')).toBeNull();
    expect(followValue(text('28'), 'The member gets letters.', LETTERS, 'requirement')).toBeNull();
    expect(followValue('It ends 14 and 28 days later.', 'It ends 14 and 35 days later.', '14 and 28 days', 'requirement')).toBe('14 and 35 days');
    expect(followValue('Two letters by the 28th day.', 'Two letters by the 31st day.', 'two letters by the 28th day', 'requirement')).toBe('2 letters by the 31st day');
  });
  test('stand in a text that has each of their numbers; the largest is what a search looks for', () => {
    expect(holdsValue('From 29 days on, or more than 28 days late, there are two letters.', LETTERS)).toBe(true);
    expect(holdsValue('More than 28 days late, there is a letter.', LETTERS)).toBe(false);
    expect(writtenAs(LETTERS)).toEqual(['28', 'twenty-eight', 'twenty eight']);
    expect([partsOfValue(LETTERS), partsOfValue(LETTERS, new Set(['time'])), partsOfValue(DAYS)]).toEqual([['2 letters', '28 days'], ['28 days'], []]);
  });
});

describe('the name of a piece of code', () => {
  const names = (text: string, value: string | null = null) => codeIdentity(text, { value }).names;
  test('in the ways languages write it', () => {
    expect(names('export const KEEP_DAYS: number = 60;')).toEqual(['keep_days']);
    expect(names('  "keep-days": 60,')).toEqual(['keep-days']);
    expect(names('KEEP_DAYS=60')).toEqual(['keep_days']);
    expect(names('keep_days := 60')).toEqual(['keep_days']);
    expect(names('#define KEEP_DAYS 60')).toEqual(['keep_days']);
    expect(names('<add key="KeepDays" value="60"/>')).toEqual(['keepdays']);
    expect(names('<KeepDays>60</KeepDays>')).toEqual(['keepdays']);
    expect(names('05 KEEP-DAYS PIC 9(3) VALUE 60.')).toEqual(['keep-days']);
    expect(names('public int KeepDays { get; private set; } = 60;', '60')).toEqual(['keepdays']);
    expect(names('this.keepDays = 60;')).toEqual(['keepdays']);
    expect(names("define('KEEP_DAYS', 60);   // days")).toEqual(['keep_days']);
    expect(names('define("KEEP_MINUTES", 60 * 24);', '1440 minutes')).toEqual(['keep_minutes']);
    expect(names('const keep = Number(env("KEEP_DAYS", 60))', '60 days')).toEqual(['keep_days']);
    expect(names('settings.getInt("jobs.keep-days", 60)')).toEqual(['keep-days']);
    // a text is no name
    expect(names("add('kept for days', 60)")).toEqual([]);
  });
  test('only of what differs, when the piece has more lines or values', () => {
    const settings = '// for the job\nconst KEEP_DAYS = 60\nconst MAX_ITEMS = 20 // 60 is too many';
    expect(names(settings)).toEqual(['keep_days', 'max_items']);
    expect(names(settings, '60 days')).toEqual(['keep_days']);
    expect(codeIdentity(settings, { texts: ['Kept for 90 days, with at most 20 items.'] }).names).toEqual(['keep_days']);
    expect(names('{ keepDays: 60, maxItems: 20 }', '20 items')).toEqual(['maxitems']);
  });
  test('of the routine around it, when nothing is given a name', () => {
    const file = ['export function keepDays() {', '  // days', '  return 60', '}', 'export function maxItems() {', '  return 60', '}'];
    const at = (from: number) => codeIdentity(file[from - 1]!, { value: '60', file: { lines: file, from } });
    expect(at(3).names).toEqual(['keepdays()']);
    expect(at(6).names).toEqual(['maxitems()']);
    expect(sameCode(at(3), at(6))).toBe(false);
  });
  test('a condition is known by its shape, whatever its number', () => {
    expect(sameCode(codeIdentity('if (days > 60) remove(basket)'), codeIdentity('if (days  >  45) remove(basket) // later'))).toBe(true);
    expect(sameCode(codeIdentity('if (days > 60) remove(basket)'), codeIdentity('if (days > 60) warn(basket)'))).toBe(false);
  });
  test('comments are no code, an address in a string is', () => {
    expect(withoutComments('const a = "https://x.test/1" // 2')).toBe('const a = "https://x.test/1" ');
    expect(withoutComments('/* 3\n4 */ let b = 5').trim()).toBe('let b = 5');
  });
  test('is found again in a file on other lines', () => {
    const lines = ['', '// new', 'const MAX_ITEMS = 60', '', 'const KEEP_DAYS = 45', 'const KEEP_DAYS_OF_GUESTS = 60'];
    expect(locateCode(lines, codeIdentity(KEEP), 1)).toBe(5);
    expect(locateCode(lines, codeIdentity('const OTHER = 60'), 1)).toBeNull();
    expect(locateCode(['a()', 'if (days > 30) remove(basket)'], codeIdentity('if (days > 60) remove(basket)'), 1)).toBe(2);
  });
});

describe('the same difference', () => {
  const known = [requirement(), design(), code(KEEP)];
  const is = (found: DifferencePlaceKey[], of = known) => likeness(of, found).is;

  test('its fingerprint has no lines, no commit and no words of the question', () => {
    expect(differenceFingerprint(known)).toBe(differenceFingerprint([code('\n\n  const KEEP_DAYS = 45'), design(), requirement()]));
    expect(differenceFingerprint(known)).toBe(`code|${SHOP}|jobs/clear-baskets.ts|keep_days\ntext|${REQUIREMENTS}|AC-002.2\ntext|${DESIGN}|#saved-basket`);
  });

  test.each([
    ['the same places', [requirement(), design(), code(KEEP)]],
    ['only the requirement and the code', [requirement(), code(KEEP)]],
    ['a wider piece of the code', [requirement(), code('// jobs\nexport const KEEP_DAYS: number = 60\nconst MAX_ITEMS = 20')]],
    ['another number in the code', [requirement(), code('const KEEP_DAYS = 45', { value: '45 days' })]],
    ['another number in the requirement', [requirement('AC-002.2', '30 days'), code(KEEP)]],
    ['a second criterion beside the first', [requirement(), requirement('AC-007.1'), code(KEEP)]],
    ['no value', [requirement('AC-002.2', null), code(KEEP, { value: null })]],
  ])('is found again: %s', (_name, found) => expect(is(found)).toBe('same'));

  test('two constants beside each other are two, also where a passage says both and the language has no "="', () => {
    const [from, percent] = [code("define('POT_DISCOUNT_FROM', 12);", { value: '12 pieces' }), code("define('POT_DISCOUNT', 10);", { value: '10 percent' })];
    expect(is([requirement('AC-002.2', '8 percent'), percent], [requirement('AC-002.2', '10 pieces'), from])).toBe('other');
    expect(is([requirement('AC-002.2', '10 pieces'), code("define('POT_DISCOUNT_FROM', 15);", { value: '15 pieces' })], [requirement('AC-002.2', '10 pieces'), from])).toBe('same');
  });

  test('the requirement of one check and the design of another make one with three sides', () => {
    expect(is([design(), code(KEEP)], [requirement(), code(KEEP)])).toBe('same');
    expect(is([{ ...design(), specId: 'another' }, code(KEEP)], [requirement(), code(KEEP)])).toBe('beside');
    expect(is([design('#saved-basket', '30 days'), code(KEEP)], [requirement(), code(KEEP)])).toBe('other');
  });

  test('two documents that differ, and the code that says a third thing: one question', () => {
    const texts = [requirement('AC-002.2', '14 days'), design('#saved-basket', '30 days')];
    const all = [...texts, code(KEEP)];
    expect(likeness(texts, all)).toEqual({ is: 'more', shared: 2 });
    expect(likeness(all, texts)).toEqual({ is: 'fewer', shared: 2 });
    // the code agrees with one of them, or nobody said its value
    expect(is([...texts, code('const KEEP_DAYS = 30', { value: '30 days' })], texts)).toBe('more');
    expect(is([...texts, code(KEEP, { value: null })], texts)).toBe('more');
    // a third passage beside them
    expect(is([...texts, requirement('AC-007.1', '14 days'), code(KEEP)], texts)).toBe('more');
    // one of the two is not there, says something else by now, or nobody knows what they say
    expect(is([texts[0]!, code(KEEP)], texts)).toBe('other');
    expect(is([texts[0]!, design('#saved-basket', '14 days'), code(KEEP)], texts)).toBe('other');
    expect(is([requirement('AC-002.2', null), design('#saved-basket', null), code(KEEP)], [requirement('AC-002.2', null), design('#saved-basket', null)])).toBe('other');
    expect(is([texts[0]!], all)).toBe('other');
  });

  test('another file or another name may be the same, when the old one is gone', () => {
    const renamed = likeness(known, [requirement(), code(KEEP, { path: 'jobs/remove-baskets.ts' })]);
    expect(renamed).toMatchObject({ is: 'moved', was: { path: 'jobs/clear-baskets.ts' } });
    expect(is([requirement(), code('const BASKET_DAYS = 60')])).toBe('moved');
  });

  test.each([
    ['another criterion for one constant, with another value', [requirement('AC-007.1', '30 days'), code(KEEP)]],
    ['another criterion for one constant, of which nobody said the value', [requirement('AC-007.1', null), code(KEEP)]],
    ['another criterion for one constant that says something else now', [requirement('AC-007.1'), code('const KEEP_DAYS = 45', { value: '45 days' })]],
    ['another criterion for one constant, and what the code says is not known', [requirement('AC-007.1'), code(KEEP, { value: null })]],
    ['another criterion and another file with this name', [requirement('AC-007.1'), code(KEEP, { path: 'jobs/remove-baskets.ts' })]],
    ['another criterion and another name in this file', [requirement('AC-007.1'), code('const BASKET_DAYS = 60')]],
    ['another criterion alone, without code', [requirement('AC-007.1')]],
    ['one constant alone, without a text', [code(KEEP)]],
    ['another constant under one criterion', [requirement(), code('const MAX_ITEMS = 20', { value: '20 items' })]],
    ['the same file and name in another repository', [requirement(), code(KEEP, { repositoryId: BACK_OFFICE })]],
    ['only the documents', [requirement(), design()]],
    ['another document with the same anchor', [{ ...requirement('AC-002.2', '30 days'), documentId: DESIGN }, code(KEEP)]],
  ])('is another one: %s', (_name, found) => expect(is(found)).toBe('other'));

  test('another passage for the same lines, with the same two values, is one mistake that both show', () => {
    expect(likeness(known, [requirement('AC-007.1'), code(KEEP)])).toEqual({ is: 'beside', shared: 1 });
    expect(is([requirement('AC-007.1', '2160 hours'), requirement('AC-009.1', 'ninety days'), code('\n\n  const KEEP_DAYS = 60', { value: '60' })])).toBe('beside');
    expect(is([design('#emails'), code(KEEP)], [design(), code(KEEP)])).toBe('beside');
    // the texts of the known one do not agree among themselves: nobody can say which of them this one stands beside
    expect(is([requirement('AC-007.1'), code(KEEP)], [requirement(), design('#saved-basket', '30 days'), code(KEEP)])).toBe('other');
    expect(is([requirement('AC-007.1'), code(KEEP), code('const MAX_ITEMS = 20', { value: '20 items' })])).toBe('other');
  });

  test('a passage that says more than the question asks is the same side: the days are asked, and how many letters go with them is not', () => {
    const [letters, elsewhere] = ['two letters, then more than 90 days', { ...requirement('REQ-BSK-009'), documentId: DESIGN, specId: null }];
    expect(likeness([requirement(), code(KEEP)], [design('#saved-basket', letters), code(KEEP)])).toEqual({ is: 'same', shared: 1 });
    expect(likeness([requirement(), code(KEEP)], [{ ...elsewhere, value: letters }, code(KEEP)])).toEqual({ is: 'beside', shared: 1 });
    // the days are others, or how many letters is asked as well
    expect(likeness([requirement(), code(KEEP)], [{ ...elsewhere, value: 'two letters, then more than 30 days' }, code(KEEP)]).is).toBe('other');
    expect(likeness([requirement('AC-002.2', letters), code(KEEP)], [{ ...elsewhere, value: 'three letters, then more than 90 days' }, code(KEEP)]).is).toBe('other');
  });
  test('two documents without code: by both passages, and by the value where they say several', () => {
    const texts = [requirement(), design('#saved-basket', '60 days')];
    expect(is([design('#saved-basket', '60 days'), requirement()], texts)).toBe('same');
    expect(is([requirement(), design('#saved-basket', '45 days')], texts)).toBe('same');
    expect(is([requirement(), design('#emails', '60 days')], texts)).toBe('other');
    expect(is([requirement('AC-002.2', '20 items'), design('#saved-basket', '30 items')], texts)).toBe('other');
  });
});

describe('the words of a passage', () => {
  const MD = '# Design\n\n## Saved basket\n\nA saved basket is kept for 90 days. Then the job removes it.\n\n### Emails\n\nWe write after 60 days.\n\n## Payment\n\nCard only.\n';
  const at = (id: string, md = MD) => wordsUnder(md, sourceAnchorsOf(md, 'design').find((a) => a.id === id)!);
  test('are everything under a heading, down to the next one of its level', () => {
    expect(at('#saved-basket')).toContain('We write after 60 days.');
    expect(at('#saved-basket')).not.toContain('Card only');
    expect(at('#emails')).toBe('Emails\n\nWe write after 60 days.');
  });
  test('stay, change or go', () => {
    const says = 'A saved basket is kept for 90 days.';
    expect(passageNow(at('#saved-basket'), says)).toBe(says);
    expect(passageNow(at('#saved-basket', MD.replace('kept for 90 days', 'kept for 60 days')), says)).toBe('A saved basket is kept for 60 days.');
    expect(passageNow(at('#saved-basket', MD.replace('A saved basket is kept for 90 days. ', '')), says)).toBeNull();
    expect(passageNow('- WHEN a day passes THE system SHALL keep 60 baskets.', 'WHEN a day passes THE system SHALL keep 90 baskets.')).toBe('WHEN a day passes THE system SHALL keep 60 baskets.');
  });

  test('a longer name is another one, and a short passage of a long sentence is found by its other words', () => {
    const cell = (name: string) => `- \`${name}\`, one row per \`give_points\` call #[[file:shop/till//src/points.php#L6]]; rows older than 24 months are ignored, never deleted #[[file:shop/till//src/points.php#L10]].`;
    expect(passageNow(cell('points'), '`points`, one row per `give_points` call')).toBe('`points`, one row per `give_points` call');
    expect(passageNow(cell('card_points'), '`points`, one row per `give_points` call')).toBe('`card_points`, one row per `give_points` call');
    expect(passageNow(cell('card_points'), '`card_points`, one row per `give_points`')).toBe('`card_points`, one row per `give_points`');
    expect(passageNow('- `drawer_counts`, one row per till and day #[[file:a//b.php#L9]]; primary key (till, day), so a second closing of the same day fails at the database.', '`closings`, one row per till')).toBe('`drawer_counts`, one row per till');
    // too short to tell, and nothing like it
    expect(passageNow(cell('card_points'), 'one line per card')).toBeNull();
    expect(passageNow(cell('card_points'), 'the receipts of a day and of each till')).toBeNull();
    // a sign that is only a word once it is written plainly
    expect(passageNow('A room of 20 ㎡ is large.', 'a room of 20 ㎡')).toBe('a room of 20 ㎡');
  });

  test('a quote gets the capitals, the marks and the line breaks of the document', () => {
    const text = '- 2.2 The shop SHALL keep a **saved basket** for `90 days`, and no longer.\n  It says "so".\n> Straße über ﬁne';
    for (const [quote, written] of [
      ['the shop shall keep a saved  basket', 'The shop SHALL keep a **saved basket**'],
      ['90 days', '`90 days`'],
      ['and no longer it SAYS so', 'and no longer.\n  It says "so".'],
      ['straße, über fine', 'Straße über ﬁne'],
      ['The shop SHALL keep a **saved basket** for `90 days`, and no longer.', 'The shop SHALL keep a **saved basket** for `90 days`, and no longer.'],
    ] as const) expect(passageAsWritten(text, quote)).toBe(written);
    for (const quote of ['', '...', 'the shop shall keep 60', 'shop days']) expect(passageAsWritten(text, quote)).toBeNull();
  });
});

describe('where a quoted sentence stands', () => {
  const REQ = [
    '# Requirements Document',
    '',
    '## Introduction',
    '',
    'A shop with baskets that are kept for a while.',
    '',
    '## Requirements',
    '',
    '### Requirement 1: Saved basket',
    '',
    '**User Story:** As a buyer, I want my basket to wait for me.',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN a buyer leaves THEN the system SHALL keep the basket for **90 days**.',
    '2. WHEN the days are over THEN the system SHALL',
    '   remove the basket.',
    '',
    '### Requirement 2: Emails',
    '',
    '#### Acceptance Criteria',
    '',
    '1. WHEN a basket waits THEN the system SHALL write after 60 days.',
    '',
  ].join('\n');
  const DOC = '# Design\n\n## Saved basket\n\nA basket is kept for 90 days.\n\n| Name | Value |\n| --- | --- |\n| KEEP_DAYS | 90 |\n\n## Emails\n\nWe write after 60 days.\n\n### Again\n\nWe write after 60 days.\n';
  const ids = (md: string, kind: string, quote: string) => placesOfQuote(md, sourceAnchorsOf(md, kind), quote).map((a) => a.id);
  test('in the criterion, however its marks and its line breaks were copied', () => {
    expect(ids(REQ, 'requirements', 'keep the basket for 90 days')).toEqual(['1.1']);
    expect(ids(REQ, 'requirements', '1. WHEN a buyer leaves THEN the system SHALL keep the basket for **90 days**.')).toEqual(['1.1']);
    expect(ids(REQ, 'requirements', '- WHEN a buyer leaves THEN the system SHALL keep')).toEqual(['1.1']);
    expect(ids(REQ, 'requirements', 'the system SHALL remove the basket')).toEqual(['1.2']);
  });
  test('else under the nearest heading above it', () => {
    expect(ids(REQ, 'requirements', 'kept for a while')).toEqual(['#introduction']);
    expect(ids(DOC, 'design', 'A basket is kept for 90 days.')).toEqual(['#saved-basket']);
    expect(ids(DOC, 'design', '| KEEP_DAYS | 90 |')).toEqual(['#saved-basket']);
    expect(ids(DOC, 'design', '## Saved basket\n\nA basket is kept')).toEqual(['#saved-basket']);
  });
  test('twice is told as two, nowhere as none', () => {
    expect(ids(DOC, 'design', 'We write after 60 days.')).toEqual(['#emails', '#again']);
    expect(ids(DOC, 'design', 'We write after 45 days.')).toEqual([]);
    expect(ids(DOC, 'design', ' … ')).toEqual([]);
    expect(ids('Kept for 90 days.\n\n# Design\n', 'design', 'Kept for 90 days.')).toEqual([]);
  });
  test('two criteria are the part that has both', () => {
    expect(ids(REQ, 'requirements', 'keep the basket for 90 days. 2. WHEN the days are over')).toEqual(['#acceptance-criteria']);
  });
  test('several places: the one that is named, or the one under it', () => {
    const one = (quote: string, place?: string) => {
      const found = placeOfQuote(DOC, sourceAnchorsOf(DOC, 'design'), quote, place);
      return found.is === 'one' ? found.anchor.id : found.is === 'several' ? found.anchors.map((a) => a.id) : null;
    };
    const twice = 'We write after 60 days.';
    expect(one(twice)).toEqual(['#emails', '#again']);
    expect(one(twice, 'Again')).toBe('#again');
    expect(one(twice, 'Emails')).toBe('#emails');
    expect(one(twice, 'Design')).toEqual(['#emails', '#again']);
    expect(one(twice, 'Payment')).toEqual(['#emails', '#again']);
    expect(one(twice, 'Saved basket')).toEqual(['#emails', '#again']);
    expect(one('A basket is kept for 90 days.', 'Emails')).toBe('#saved-basket');
    expect(one('nobody wrote this', 'Emails')).toBeNull();
  });
});

describe('lines that changed against what a text says (QAL-2)', () => {
  const TEXT = 'A contract is lapsed when it is more than 60 days late and at least two reminders have been written.';
  const LINE = 'IF WS-DAYS-LATE > 60 AND POL-REMINDERS >= 2';
  const now = (line: string, text = TEXT) => changedAgainst(text, LINE, line);
  test('the number of the text that is no longer in them, and the one that took its place', () => {
    expect(now(LINE.replace('60', '45'))).toEqual({ text: '60', code: '45' });
    expect(now(LINE.replace('>= 2', '>= 3'))).toEqual({ text: '2', code: '3' });
    // a number of the text in words is one too, and a comment of the lines is none
    expect(changedAgainst('It is sent after sixty days.', '* 60 days\n IF D > 60', '* 60 days\n IF D > 45')).toEqual({ text: '60', code: '45' });
  });
  test('nothing while the lines say the same: other names, another way to write the limit, a number that no text says', () => {
    expect(now(LINE.replace('WS-DAYS-LATE', 'DAYS-LATE'))).toBeNull();
    expect(now(LINE.replace('> 60', '>= 61'))).toBeNull();
    expect(changedAgainst('Within 60 days.', 'IF D <= 60', 'IF D < 61')).toBeNull();
    expect(changedAgainst('A letter is sent.', LINE, LINE.replace('60', '45'))).toBeNull();
    // the other end of the limit is another limit
    expect(now(LINE.replace('> 60', '>= 60'))).toBeNull();
    expect(now(LINE.replace('> 60', '< 61'))).toEqual({ text: '60', code: '61' });
  });
  test('nothing when nobody can tell which one took its place', () => {
    expect(now('IF WS-DAYS-LATE > 45 AND POL-REMINDERS >= 3')).toBeNull();
    expect(now('IF WS-DAYS-LATE > WS-LIMIT AND POL-REMINDERS >= 2')).toBeNull();
  });
});
