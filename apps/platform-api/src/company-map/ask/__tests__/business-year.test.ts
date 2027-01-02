/** A question of a business year (#2215): when what was counted is of another time, what the model hears of it, and what stands beside the number. */
import { describe, expect, test } from 'bun:test'
import { aboutYear, periodOf, type SaidYear, yearOf } from '@nexgile/agent-spec/asked'
import { isKnownNote } from '@nexgile/shared/databases/answer-notes'
import { byCalendar, COUNTED_BY_CALENDAR, isOfOtherKind, OTHER_THAN_YEAR } from '../business-year.ts'

const TODAY = '2026-12-30'
const OCTOBER: SaidYear[] = [{ id: 'year', title: 'Fiscal year', begins: 10, calledAfter: 'end' }]
const during = (words: string) => `select turnover from invoice where during('${words}')`
/** As an answer names its days. */
const counted = (words: string, years: readonly SaidYear[] = OCTOBER) => { const days = periodOf(words, TODAY, yearOf(years)); return { query: during(words), days: days ? `${days.from} to ${days.to}` : '', isOfYear: words.includes('business') } }
const other = (question: string, words: string, years: readonly SaidYear[] = OCTOBER) => isOfOtherKind(question, counted(words, years), years)

describe('whether another time was counted', () => {
  test('a question that speaks of no business year is left alone', () => {
    for (const words of ['2026', 'this year', 'last quarter']) for (const years of [OCTOBER, []]) expect([words, other('What did we sell in 2026?', words, years)]).toEqual([words, false])
  })
  test('the calendar is another one, unless the year of the company is that of the calendar', () => {
    for (const question of ['Turnover in fiscal year 2026', 'Umsatz im Geschäftsjahr 2026', "Chiffre d'affaires de l'exercice 2026", '2026年度の売上', 'Turnover FY26']) {
      expect([question, other(question, '2026'), other(question, '2026', []), other(question, 'business year 2026')]).toEqual([question, true, true, false])
      expect([question, other(question, '2026', [{ ...OCTOBER[0]!, begins: 1 }])]).toEqual([question, false])
    }
  })
  test('the right days that somebody wrote by themselves are those of it', () => {
    expect(other('Turnover in fiscal year 2026', '2025-10 to 2026-09')).toBe(false)
    expect(other('Turnover in fiscal year 2026', '2025-07 to 2026-06')).toBe(true)
    // where nobody has said when it begins, the person may have
    expect(other('Turnover in fiscal year 2026, which began in July 2025', '2025-07 to 2026-06', [])).toBe(false)
  })
  test('a table whose rows say their own year needs no days', () => {
    for (const query of ['SELECT closing_balance FROM ledger WHERE fiscal_year = 2026', 'select gjahr, sum(saldo) from salden group by gjahr', 'SELECT "GJAHR", sum("HSL") FROM "ACDOCA" GROUP BY 1', 'SELECT l.fiscalYear, l.worth FROM ledger l']) {
      for (const years of [OCTOBER, []]) expect([query, isOfOtherKind('Closing balance by fiscal year', { query, days: '', isOfYear: false }, years)]).toEqual([query, false])
    }
    // the year of the calendar, and a text that only speaks of it, are none
    for (const query of ["select sum(saldo) from salden where during(day, '2026')", "select sum(saldo) from salden where note = 'fiscal_year'"]) expect([query, isOfOtherKind('Closing balance by fiscal year', { query, days: '', isOfYear: false }, [])]).toEqual([query, true])
  })
  test('a number without any days is not one of a year', () => {
    for (const years of [OCTOBER, []]) expect(isOfOtherKind('Turnover in fiscal year 2026', { query: 'select turnover', days: '', isOfYear: false }, years)).toBe(true)
  })
})

describe('what the model hears', () => {
  test('from when to when the year goes, and in which one today is', () => {
    const heard = byCalendar('Turnover in fiscal year 2026', counted('2026'), OCTOBER, TODAY)!
    for (const part of ['"Fiscal year": the business year of the company goes from the first of October to the end of September.', "'Business year 2026' is the one that ends in 2026.", 'Today is in the business year 2026/27 (2026-10-01 to 2027-09-30).', 'Only when the person means the year of the calendar, count again as it is.']) expect(heard).toContain(part)
    expect(byCalendar('Turnover in fiscal year 2026', counted('business year 2026'), OCTOBER, TODAY)).toBeNull()
  })
  test('that it has to ask, where the map does not say it or says two things', () => {
    for (const years of [[], [...OCTOBER, { id: 'tax', title: 'Tax year', begins: 4, calledAfter: null }]]) {
      const heard = byCalendar('Turnover in fiscal year 2026', counted('2026', years), years, TODAY)!
      expect(heard).toContain(years.length === 0 ? 'The map does not say when the business year of the company begins.' : 'The words of the map say different things about the business year')
      expect(heard).toContain('use ask_back and ask for it')
    }
  })
})

test('whatever stands beside a number of it has a text in the language of whoever reads', () => {
  const february: SaidYear[] = [{ id: 'year', title: 'Fiscal year', begins: 2, calledAfter: 'end' }]
  const of = (words: string, years: readonly SaidYear[]) => ({ ...periodOf(words, TODAY, yearOf(years))!, words })
  const notes = [
    COUNTED_BY_CALENDAR, OTHER_THAN_YEAR, ...aboutYear([of('last quarter', february)], [], TODAY, february), ...aboutYear([of('last business year', february)], ['quarter'], TODAY, february),
    ...aboutYear([of('last business year', OCTOBER)], ['year'], TODAY, OCTOBER), ...aboutYear([of('last 2 business years', OCTOBER)], ['quarter'], TODAY, OCTOBER),
  ]
  expect(notes).toHaveLength(7)
  expect(notes.filter((note) => !isKnownNote(note))).toEqual([])
})
