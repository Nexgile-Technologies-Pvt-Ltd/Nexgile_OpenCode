/** What is said when a budget in money is at its end (CTL-1). */
import { describe, expect, it } from 'bun:test'
import type { BudgetEndNotice } from '@nexgile/core/types'
import en from '../i18n/locales/en.json'
import { BUDGET_END_ENGLISH, budgetAmount, budgetEndLine, budgetEndWords, budgetGoesOn, sayBudgetEnglish as say } from '../budgets.ts'

const END: BudgetEndNotice = { scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-04T23:00:00.000Z', timeZone: 'Europe/Berlin', person: 'mia' }
const NOW = new Date('2027-01-04T12:00:00.000Z')
const words = (end: Partial<BudgetEndNotice>, more: Partial<Parameters<typeof budgetEndWords>[1]> = {}) => {
  const { title, text } = budgetEndWords({ ...END, ...end }, { say, language: 'en-GB', isOwn: true, now: NOW, ...more })
  return `${title} | ${text}`
}

describe('the end of a budget in words', () => {
  it('has the same English as the locale file', () => {
    for (const [key, text] of Object.entries(BUDGET_END_ENGLISH)) expect([key, (en as Record<string, string>)[key]]).toEqual([key, text])
  })

  it('says to the person whose it is how much it was, in their time zone, and that nothing is lost', () => {
    expect(words({ isCut: true })).toBe('Your 25 US dollars for today are used. | The step was finished, and nothing is lost. It goes on tomorrow at 0:00.')
    expect(words({ period: 'week', amountUsd: 12.5, resetsAt: '2027-01-10T23:00:00.000Z' })).toBe('Your 12.50 US dollars for this week are used. | Nothing is lost. It goes on again on Monday 11 January at 0:00.')
    expect(words({ period: 'month', amountUsd: 1400, resetsAt: '2027-01-31T23:00:00.000Z' })).toStartWith('Your 1,400 US dollars for this month are used.')
  })

  it('tells nobody else the amount, neither a person\'s nor the organisation\'s', () => {
    for (const end of [{}, { period: 'week' as const }, { period: 'month' as const }, { scope: 'organization' as const, amountUsd: 2000 }]) {
      for (const isOwn of [false, ...('scope' in end ? [true] : [])]) expect(words({ amountUsd: 25, ...end }, { isOwn })).not.toMatch(/25|2,000/)
    }
    expect(words({ scope: 'organization', period: 'month', amountUsd: null })).toStartWith("The organisation's budget for this month is used.")
    expect(words({ amountUsd: null })).toStartWith('Your budget for today is used.')
  })

  it('names the work when the budget is only for a part of it, and leaves out a kind that it does not know', () => {
    expect(words({ work: 'automation' })).toBe('Your 25 US dollars for today are used. | It is the budget for automations; other work goes on. Nothing is lost. It goes on tomorrow at 0:00.')
    expect(words({ work: 'something_new' })).toBe(words({}))
  })

  it('in one line, for a recording that is not kept, does not say that nothing is lost', () => {
    const line = (more: object) => budgetEndLine({ scope: 'person', period: 'day', work: 'all', amountUsd: 25, resetsAt: '2027-01-04T23:00:00.000Z', timeZone: 'Europe/Berlin', ...more }, { say, language: 'en-GB', isOwn: true, now: new Date('2027-01-04T10:00:00.000Z') })
    expect(line({})).toBe('Your 25 US dollars for today are used. It goes on tomorrow at 0:00.')
    expect(line({ work: 'transcription' })).toBe('Your 25 US dollars for today are used. It is the budget for transcriptions; other work goes on. It goes on tomorrow at 0:00.')
  })

  it('says nothing of the time to come once the work went on', () => {
    expect(words({}, { goesOn: false })).toBe('Your 25 US dollars for today are used. | Nothing is lost.')
  })

  it('finds today, tomorrow and a later day by the days of the organisation, also when a day has 23 or 25 hours', () => {
    const goesOn = (resetsAt: string, now: string, timeZone = 'Europe/Berlin') => budgetGoesOn({ resetsAt, timeZone }, say, 'en-GB', new Date(now))
    expect(goesOn('2027-01-04T23:00:00.000Z', '2027-01-04T23:30:00.000Z')).toBe('It goes on today at 0:00.') // the clock of this machine is ahead
    expect(goesOn('2027-03-28T22:00:00.000Z', '2027-03-28T00:10:00.000Z')).toBe('It goes on tomorrow at 0:00.') // summer time begins
    expect(goesOn('2027-10-31T23:00:00.000Z', '2027-10-31T00:10:00.000Z')).toBe('It goes on tomorrow at 0:00.') // and ends
    // Half an hour before the day with 23 hours, and ten minutes into the one with 25
    expect(goesOn('2027-03-27T23:00:00.000Z', '2027-03-27T22:30:00.000Z')).toBe('It goes on tomorrow at 0:00.')
    expect(goesOn('2027-10-31T23:00:00.000Z', '2027-10-30T22:10:00.000Z')).toBe('It goes on tomorrow at 0:00.')
    expect(goesOn('2027-01-04T18:30:00.000Z', '2027-01-04T12:00:00.000Z', 'Asia/Kolkata')).toBe('It goes on tomorrow at 0:00.')
    expect(goesOn('2027-01-05T00:00:00.000Z', '2027-01-04T12:00:00.000Z', 'Not/AZone')).toBe('It goes on tomorrow at 0:00.') // UTC then
  })

  it('writes amounts without needless cents, in the reader\'s way', () => {
    expect([25, 25.5, 1400, 0.25].map(usd => budgetAmount(usd, 'en'))).toEqual(['25', '25.50', '1,400', '0.25'])
    expect(budgetAmount(1400.5, 'de')).toBe('1.400,50')
    // "1 US dollars" is no English, and "1,00 US-Dollar" reads well too
    expect([budgetAmount(1, 'en'), budgetAmount(1, 'de')]).toEqual(['1.00', '1,00'])
  })
})
