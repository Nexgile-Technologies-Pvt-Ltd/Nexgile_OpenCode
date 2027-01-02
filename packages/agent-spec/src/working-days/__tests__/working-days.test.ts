/** The days on which a company works: the number of each day against somebody who goes through the calendar, what the words of a map say together, and how it is put into words. */
import { describe, expect, test } from 'bun:test'
import { holidayOn } from '../../holidays/index.ts'
import { MapWordSchema } from '../../schema/words.ts'
import { WEEKDAYS } from '../../work-times/index.ts'
import { countedDays, daysCounted, notesOfWorkingDays, numberOfWorkingDay, type SaidDays, sayWorkingDays, speaksOfWorkingDays, tellWorkingDays, USUAL_DAYS, whyNoWorkingDays, type WorkingDays, workingDaysIn, workingDaysSaid, writeWorkingDays } from '../index.ts'

const BERLIN: WorkingDays = { ...USUAL_DAYS, holidays: 'de-be', closed: ['2026-12-24', '2026-12-31'] }
const SHOP: WorkingDays = { week: ['tue', 'wed', 'thu', 'fri', 'sat'], holidays: null, closed: ['2026-08-03', '2026-08-04', '2026-08-05'] }
const said = (id: string, title: string, days: WorkingDays, more: object = {}): SaidDays => ({ id, title, ...days, ...more })
const between = (days: WorkingDays, first: string, last: string): number => numberOfWorkingDay(writeWorkingDays(days), last) - numberOfWorkingDay(writeWorkingDays(days), first)

const DAY = 86_400_000
const iso = (at: number): string => new Date(at).toISOString().slice(0, 10)
/** Somebody with a calendar: one day after the other. */
const isWorked = ({ week, holidays, closed }: WorkingDays, day: string): boolean =>
  week.includes(WEEKDAYS[(new Date(day).getUTCDay() + 6) % 7]!) && !closed.includes(day) && !(holidays !== null && day >= '2000-01-01' && day <= '2040-12-31' && holidayOn(holidays, Date.parse(day)) !== null)

describe('how many there are between two days', () => {
  test('the first day does not count, the last one does, and a day before the first is below zero', () => {
    for (const [first, last, wanted] of [
      // Friday to Monday, Monday to Friday, Friday to Sunday, the same day, and back
      ['2026-10-09', '2026-10-12', 1], ['2026-10-12', '2026-10-16', 4], ['2026-10-09', '2026-10-11', 0], ['2026-10-09', '2026-10-09', 0], ['2026-10-12', '2026-10-09', -1], ['2026-10-10', '2026-10-12', 1],
      ['2026-10-01', '2026-10-31', 21],
    ] as const) expect([first, last, between(USUAL_DAYS, first, last)]).toEqual([first, last, wanted])
  })

  test('public holidays and the days on which the company is closed are left out, one that is a Sunday only once', () => {
    // 24 December is closed, 25 is a holiday, 26 is a Saturday, 31 is closed and 1 January a holiday
    expect(between(BERLIN, '2026-12-23', '2027-01-04')).toBe(4)
    expect(between(USUAL_DAYS, '2026-12-23', '2027-01-04')).toBe(8)
    // 8 March is a holiday in Berlin and was a Sunday in 2026
    expect(between(BERLIN, '2026-03-06', '2026-03-09')).toBe(1)
    expect(between({ ...BERLIN, closed: ['2026-12-25', '2026-12-25', '2026-12-26'] }, '2026-12-23', '2026-12-28')).toBe(2)
  })

  test('each day of sixty years has the number that somebody counts who goes through the calendar', () => {
    for (const days of [USUAL_DAYS, BERLIN, SHOP, { week: [...WEEKDAYS], holidays: 'at', closed: [] }, { week: ['sun'], holidays: null, closed: [] }] as WorkingDays[]) {
      const text = writeWorkingDays(days)
      let count = numberOfWorkingDay(text, '1989-12-31')
      const wrong: string[] = []
      for (let at = Date.UTC(1990, 0, 1); at < Date.UTC(2050, 0, 1); at += DAY) {
        const day = iso(at)
        if (isWorked(days, day)) count++
        if (numberOfWorkingDay(text, day) !== count) { wrong.push(day); break }
      }
      expect([text, wrong]).toEqual([text, []])
    }
  })

  test('far away from today too', () => {
    expect(between(USUAL_DAYS, '1899-12-29', '1900-01-01')).toBe(1)
    expect(between(USUAL_DAYS, '0001-01-01', '0001-01-08')).toBe(5)
    expect(between(BERLIN, '9999-12-24', '9999-12-31')).toBe(5)
  })
})

describe('the days as one text', () => {
  test('it says all of them, and the same days are the same text', () => {
    expect([USUAL_DAYS, BERLIN, SHOP].map(writeWorkingDays)).toEqual(['mon tue wed thu fri; -; -', 'mon tue wed thu fri; de-be; 2026-12-24 2026-12-31', 'tue wed thu fri sat; -; 2026-08-03 2026-08-04 2026-08-05'])
    expect(writeWorkingDays({ week: ['fri', 'thu', 'wed', 'tue', 'mon'], holidays: 'de-be', closed: ['2026-12-31', '2026-12-24', '2026-12-31'] })).toBe(writeWorkingDays(BERLIN))
  })

  test('a program reads the week and the days without work out of it, and nothing that is no such text', () => {
    const { upTo, free } = countedDays(writeWorkingDays(SHOP))
    // the company is closed on a Monday, which is no working day anyway
    expect([upTo, free]).toEqual([[0, 1, 2, 3, 4, 5, 5], ['2026-08-04', '2026-08-05']])
    expect(countedDays(writeWorkingDays(BERLIN)).free.filter((day) => day.startsWith('2026'))).toEqual(['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-12-24', '2026-12-25', '2026-12-31'])
    for (const text of ['', 'mon', 'mon tue; moon; -', 'monday; -; -', '; -; -']) expect(() => countedDays(text)).toThrow('These are no working days.')
  })
})

describe('what the words of a map say', () => {
  const word = (title: string, working_days?: object, state = 'approved') => ({ title, state, ...(working_days && { working_days }) }) as never
  test('a word says them, and it stands for nothing else', () => {
    const entry = { id: 'working-day', title: 'Arbeitstag', description: 'A day on which we send goods out.', valid: { from: '2020-01-01', until: null }, owner: 'role:finance-head', source: { kind: 'document', ref: 'The rules of the company, page 2' }, state: 'draft' }
    for (const days of [{}, { week: ['mon'] }, { holidays: 'de-be' }, { days_off: ['2026-12-24'] }, { week: [...WEEKDAYS], holidays: 'at', days_off: ['2026-12-24', '2026-12-31'] }]) expect([days, MapWordSchema.safeParse({ ...entry, working_days: days }).error?.issues ?? []]).toEqual([days, []])
    const wrong = (days: object, more: object = {}) => MapWordSchema.safeParse({ ...entry, working_days: days, ...more }).error?.issues.map(({ path }) => path.join('.'))
    expect([
      wrong({ week: [] }), wrong({ week: ['mon', 'mon'] }), wrong({ week: ['monday'] }), wrong({ holidays: 'de' }), wrong({ days_off: [] }), wrong({ days_off: ['2026-02-30'] }), wrong({ days_off: ['2026-12-24', '2026-12-24'] }), wrong({ closed: ['2026-12-24'] }),
      wrong({}, { stands_for: { number: 'turnover' } }), wrong({}, { business_year: { begins_in: 4 } }),
    ]).toEqual([['working_days.week'], ['working_days.week'], ['working_days.week.0'], ['working_days.holidays'], ['working_days.days_off'], ['working_days.days_off.0'], ['working_days.days_off'], ['working_days'], ['stands_for'], ['working_days']])
    // whoever writes it reads this, and not the name of a norm
    expect(MapWordSchema.safeParse({ ...entry, working_days: { days_off: ['2026-02-30'] } }).error?.issues[0]?.message).toBe('This is no day of the calendar. Write each day like 2026-12-24.')
  })

  test('only what is in use counts, and in a map that is still written a draft too', () => {
    const words = { a: word('Arbeitstag', { holidays: 'de-be' }), b: word('Kunde'), c: word('Werktag', { week: [...WEEKDAYS] }, 'draft'), d: word('Banktag', {}, 'outdated') }
    expect(workingDaysSaid(words, (id) => id !== 'c').map(({ id }) => id)).toEqual(['a', 'd'])
    expect(workingDaysIn(words)).toEqual([said('a', 'Arbeitstag', { ...USUAL_DAYS, holidays: 'de-be' }), said('c', 'Werktag', { week: [...WEEKDAYS], holidays: null, closed: [] }, { isDraft: true })])
  })

  test('one is chosen by its name, or because all of them say the same', () => {
    const [berlin, again, shop] = [said('a', 'Arbeitstag', BERLIN), said('b', 'Business day', { ...BERLIN, closed: ['2026-12-31', '2026-12-24'] }), said('c', 'Tag im Laden', SHOP)]
    expect(daysCounted([], null)).toEqual({ days: USUAL_DAYS, of: null })
    expect(daysCounted([], 'Arbeitstag')).toBeNull()
    expect(daysCounted([berlin, again], null)?.of).toEqual(berlin)
    expect(daysCounted([berlin, shop], null)).toBeNull()
    expect(daysCounted([berlin, shop], '  tag im  LADEN')?.of).toEqual(shop)
    expect(daysCounted([berlin, shop], 'Werktag')).toBeNull()
    // a draft counts where nothing else is said, and for whoever names it
    const draft = { ...shop, isDraft: true as const }
    expect([daysCounted([draft], null)?.of, daysCounted([berlin, draft], null)?.of, daysCounted([berlin, draft], 'Tag im Laden')?.of]).toEqual([draft, berlin, draft])
  })
})

describe('in words', () => {
  test('which days they are', () => {
    expect([USUAL_DAYS, BERLIN, { ...SHOP, closed: ['2026-08-04'] }, { week: ['mon', 'tue', 'thu'], holidays: null, closed: [] }, { week: ['sun'], holidays: null, closed: [] }].map((one) => sayWorkingDays(one as WorkingDays))).toEqual([
      'Monday to Friday', 'Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without 2 days on which the company is closed', 'Tuesday to Saturday, without one day on which the company is closed', 'Monday, Tuesday, and Thursday', 'Sunday',
    ])
  })

  test('beside an answer: which were counted, or that nobody has said it', () => {
    expect(notesOfWorkingDays([])).toEqual([])
    expect(notesOfWorkingDays([null, null])).toEqual(['Working days are Monday to Friday here, and public holidays are counted like them: the company map does not say on which days nobody works.'])
    expect(notesOfWorkingDays([said('c', 'Tag im Laden', { ...SHOP, closed: [] })])).toEqual(['Working days are counted as "Tag im Laden" says: Tuesday to Saturday.'])
  })

  test('what a model is told before it asks, and where its question is not clear', () => {
    const [berlin, shop] = [said('a', 'Arbeitstag', BERLIN), said('c', "Dealer's day", { ...SHOP, closed: [] })]
    expect(tellWorkingDays()).toEndWith('The map does not say which days of the company are working days: Monday to Friday count, and no public holiday is left out.')
    // what happened on them is no number for each of them (#2564)
    expect(tellWorkingDays()).toContain('the average order on working days is avg(net) with weekday(that_day) BETWEEN 1 AND 5 in WHERE, and without working_days().')
    expect(tellWorkingDays([shop])).toContain('is avg(net) with weekday(that_day) and its days of the week in WHERE, and without working_days().')
    expect(tellWorkingDays([berlin])).toEndWith('"Arbeitstag": Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without 2 days on which the company is closed.')
    expect(tellWorkingDays([berlin, shop])).toContain("There is more than one kind, so name one as the third value, and as the only one of working_days: 'Arbeitstag' (Monday to Friday, ")
    expect(tellWorkingDays([berlin, shop])).toContain("'Dealer''s day' (Tuesday to Saturday)")
    expect(whyNoWorkingDays(null, [berlin, shop])).toContain("Name the one that is meant: working_days_between(first_day, last_day, 'Arbeitstag').")
    expect(whyNoWorkingDays('Werktag', [shop])).toBe('"Werktag" is none of the working days of the map. There is "Dealer\'s day" (Tuesday to Saturday). Write working_days_between(first_day, last_day, \'Dealer\'\'s day\').')
    expect(whyNoWorkingDays('Werktag', [])).toContain('so there is none to name')
  })

  test('the words for them in many languages, and words that only look like them', () => {
    for (const text of [
      'wie viele Arbeitstage', 'Umsatz arbeitstäglich', '營業日', 'in Werktagen', 'an wie vielen Geschäftstagen', 'how many working days', 'within 3 business days', 'weekdays only', 'workdays', 'en jours ouvrés', 'sous 5 jours ouvrables', 'en días hábiles', 'dias úteis', 'días laborables', 'giorni lavorativi',
      'giorni feriali', 'w dniach roboczych', 'in werkdagen', 'pracovních dnů', 'arbetsdagar', 'hverdage', 'arkipäivää', 'munkanapok', 'рабочих дней', '何営業日', '平日', '영업일 기준', '工作日', 'कितने कार्य दिवस', 'कार्यदिवसों में', 'कामकाजी दिनों में', 'كم يوم عمل', 'خلال أيام العمل', 'خمسة ايام عمل',
    ]) expect([text, speaksOfWorkingDays(text)]).toEqual([text, true])
    for (const text of ['wie viele Tage', 'how many days', 'the day of the week', 'Umsatz je Wochentag', 'by weekday', 'business in May', 'working on it for days', 'jours', 'días', 'Arbeitszeit', 'Werkstatt', '今日', 'कितने दिन', 'كم يوما', 'أيام العملاء', '']) expect([text, speaksOfWorkingDays(text)]).toEqual([text, false])
  })
})
