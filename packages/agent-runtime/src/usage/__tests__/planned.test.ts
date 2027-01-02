/** What the settings say about a report that goes out by itself, when it is due, and the words of its email (SEE-4, #2197). */
import { describe, expect, test } from 'bun:test'
import type { UseSums } from '../../store/index.ts'
import { daysOf, linesOf, mayGet, nextOfPlanned, plannedSchema, reasonOfReport, tellsOfPeople, whyNot, writePlanned } from '../index.ts'
import { letterOf, nameOfReport } from '../letter.ts'

const MAIL = { by: 'email', roles: ['administrator'] }
const WEEKLY = { what: { time: 'last_week', by: 'agent' }, each: 'monday', to: MAIL }
const reading = (change: object) => {
  const read = plannedSchema.safeParse({ ...WEEKLY, ...change })
  return read.success ? null : read.error.issues.map(({ path, message }) => [path.join('.'), message])
}

describe('the settings', () => {
  test('say little, and the rest goes without saying', () => {
    const planned = plannedSchema.parse(WEEKLY)
    expect(planned).toEqual({ what: { time: 'last_week', by: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['administrator'], as: 'xlsx', language: 'en' }, on: true })
    expect(writePlanned(planned)).toEqual({ what: { time: 'last_week', by: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['administrator'], as: 'xlsx', language: 'en' } })
    const whole = {
      title: 'Costs of the month', what: { time: 'last_month', beside: 'year_ago', by: 'cost_centre', then: 'agent', columns: ['runs', 'cost'] }, each: 'month', at: '06:30',
      to: { by: 'email', people: ['mia@acme.test'], as: 'csv', language: 'de' }, on: false,
    }
    expect(writePlanned(plannedSchema.parse(whole)) as unknown).toEqual(whole)
    const hook = { ...WEEKLY, at: '23:59', to: { by: 'webhook', address: 'https://bi.example.com/use', secret: { named: 'bi' } } }
    expect(writePlanned(plannedSchema.parse(hook)) as unknown).toEqual(hook)
    // what was written is read again as the same
    for (const one of [whole, hook]) expect(plannedSchema.parse(writePlanned(plannedSchema.parse(one)))).toEqual(plannedSchema.parse(one))
  })

  test('are refused where they cannot be right, each with its place', () => {
    for (const [change, place] of [
      [{ each: 'day' }, 'each'], [{ at: '7:00' }, 'at'], [{ at: '24:00' }, 'at'], [{ title: '' }, 'title'], [{ title: 'a\u202eb' }, 'title'], [{ title: 'x'.repeat(101) }, 'title'], [{ more: 1 }, ''],
      [{ what: { time: 'last_week', by: 'agent', then: 'agent' } }, 'what.then'], [{ what: { time: 'last_week' } }, 'what.by'], [{ what: { time: 'ever', by: 'agent' } }, 'what.time'],
      [{ what: { time: 'last_week', by: 'agent', columns: ['runs', 'runs'] } }, 'what.columns'], [{ what: { time: 'last_week', by: 'agent', columns: [] } }, 'what.columns'],
      [{ to: { by: 'email' } }, 'to'], [{ to: { by: 'email', roles: [], people: [] } }, 'to'], [{ to: { by: 'email', roles: ['employee'] } }, 'to.roles.0'], [{ to: { by: 'email', people: ['Mia <mia@acme.test>'] } }, 'to.people.0'],
      [{ to: { by: 'email', people: ['a@b.test\nBcc: c@d.test'] } }, 'to.people.0'], [{ to: { by: 'webhook', address: 'https://bi.example.com' } }, 'to.secret'], [{ to: { by: 'fax' } }, 'to.by'],
      [{ to: { by: 'webhook', address: 'https://bi.example.com', secret: 'whsec_in_the_open' } }, 'to.secret'],
    ] as const) expect([change, reading(change)?.map(([path]) => path)]).toEqual([change, [place]])
    expect(reading({ to: { by: 'email' } })).toEqual([['to', 'names nobody']])
  })

  test('send what single people have used to those roles alone that may see it', () => {
    const people = { time: 'last_month', by: 'agent', then: 'person' }
    expect(reading({ what: people, to: { by: 'email', roles: ['auditor', 'operator', 'builder'] } })).toEqual([['to.roles.1', 'may not see what each person has used, and this report says it: administrator and auditor may']])
    expect(reading({ what: people, to: { by: 'email', roles: ['auditor', 'administrator'] } })).toBeNull()
    expect([tellsOfPeople({ by: 'person' }), tellsOfPeople({ by: 'day', then: 'person' }), tellsOfPeople({ by: 'day', then: null })]).toEqual([true, true, false])
    const may = (roles: string[]) => [mayGet(roles, { by: 'agent' }), mayGet(roles, { by: 'person' })]
    expect(Object.fromEntries(['administrator', 'auditor', 'builder', 'operator', 'employee', 'finance-lead'].map((role) => [role, may([role])]))).toEqual({
      administrator: [true, true], auditor: [true, true], builder: [true, false], operator: [true, false], employee: [false, false], 'finance-lead': [false, false],
    })
    expect(may(['employee', 'operator'])).toEqual([true, false])
  })

  test('name somebody who gets nothing on this day', () => {
    const [agents, people] = [{ time: 'last_week', by: 'agent' }, { time: 'last_week', by: 'person' }] as const
    const person = { active: true, email: 'mia@acme.test', roles: ['operator'] }
    expect([whyNot(person, agents), whyNot(person, people), whyNot({ ...person, email: null }, agents), whyNot({ ...person, active: false }, agents), whyNot({ ...person, roles: [] }, agents), whyNot(null, agents)]).toEqual([
      null, 'may_not_see', 'no_address', 'not_here', 'not_here', 'not_here',
    ])
  })
})

describe('the next time', () => {
  const next = (each: 'monday' | 'month', after: string, timeZone = 'Europe/Berlin', at = '07:00') => nextOfPlanned({ each, at }, timeZone, new Date(after)).toISOString()

  test('is a Monday or the first of a month, at this time of the area', () => {
    expect([linesOf({ each: 'monday', at: '07:05' }), linesOf({ each: 'month', at: '23:00' })]).toEqual(['5 7 * * 1', '0 23 1 * *'])
    // 30 December 2026 is a Wednesday
    expect(next('monday', '2026-12-30T10:00:00Z')).toBe('2027-01-04T06:00:00.000Z')
    expect(next('month', '2026-12-30T10:00:00Z')).toBe('2027-01-01T06:00:00.000Z')
    // right at that moment it is the one after it
    expect(next('monday', '2027-01-04T06:00:00Z')).toBe('2027-01-11T06:00:00.000Z')
    expect(next('monday', '2027-01-04T05:59:59Z')).toBe('2027-01-04T06:00:00.000Z')
    // it is Monday in Auckland while it is Sunday in Berlin
    expect(next('monday', '2027-01-02T00:00:00Z', 'Pacific/Auckland')).toBe('2027-01-03T18:00:00.000Z')
    expect(next('month', '2027-02-15T00:00:00Z', 'America/Los_Angeles')).toBe('2027-03-01T15:00:00.000Z')
  })

  test('stays at the same time of the day when the clocks change, and comes once where an hour is left out or there twice', () => {
    expect([next('monday', '2027-03-23T00:00:00Z'), next('monday', '2027-03-29T05:00:00Z')]).toEqual(['2027-03-29T05:00:00.000Z', '2027-04-05T05:00:00.000Z'])
    // the first of November 2026 is a Sunday on which New York has the hour from one to two twice
    const first = next('month', '2026-10-02T12:00:00Z', 'America/New_York', '01:30')
    expect(first).toBe('2026-11-01T05:30:00.000Z')
    expect(next('month', first, 'America/New_York', '01:30')).toBe('2026-12-01T06:30:00.000Z')
    // on the first of October 2017 Paraguay left out the hour after midnight
    const left = next('month', '2017-09-10T00:00:00Z', 'America/Asuncion', '00:30')
    expect(new Date(left).getTime()).toBeGreaterThanOrEqual(new Date('2017-10-01T04:00:00Z').getTime())
    expect(new Date(left).getTime()).toBeLessThanOrEqual(new Date('2017-10-01T05:00:00Z').getTime())
  })

  test('of a report about the last week or month shows the days that have just ended', () => {
    const [monday, first] = [new Date(next('monday', '2026-12-30T10:00:00Z')), new Date(next('month', '2026-12-30T10:00:00Z'))]
    const dayIn = (at: Date): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(at)
    expect(daysOf('last_week', dayIn(monday))).toMatchObject({ from: '2026-12-28', to: '2027-01-03' })
    expect(daysOf('last_month', dayIn(first))).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
  })
})

describe('the email', () => {
  const total = (change: Partial<UseSums> = {}): UseSums => ({
    costUsd: '1234.5', runs: 1240, people: 37, before: { costUsd: '1000', runs: 1550 }, firstWord: null, score: null,
    ofRuns: { all: 1240, talks: 311, failed: 31, waited: 4, savedMinutes: 7500 } as UseSums['ofRuns'], ...change,
  }) as UseSums
  const about = { language: 'en' as const, area: 'Finance', title: null, what: { by: 'agent' as const }, each: 'monday' as const, at: '07:00', days: { from: '2026-12-21', to: '2026-12-27' }, beside: { from: '2026-12-14', to: '2026-12-20' }, total: total(), file: 'xlsx' as const, link: 'https://agents.example.com/areas/finance/cost?time=days', isTest: false, replyTo: null }

  test('says the numbers of the whole, against what, and where the rest is', () => {
    expect(letterOf(about)).toEqual({
      subject: 'Use by agent: 21 December 2026 to 27 December 2026',
      text: `This is the report of the use of the area Finance, 21 December 2026 to 27 December 2026.

Runs: 1,240 (-20%)
Conversations: 311
People: 37
Cost: USD\u00a01,234.50 (+23%)
Failed: 2.5%
Time saved: 125 hours
In brackets: against 14 December 2026 to 20 December 2026.

Every line of it is in the file for Excel.

The same report on the page:
https://agents.example.com/areas/finance/cost?time=days

It comes by itself, each Monday at 07:00. You get it because an administrator of the area has chosen you, and because you may see its use. An administrator changes that on the same page.

This email was sent by a program. Nobody reads a reply to it.
`,
    })
  })

  test('is in German too, with its own numbers and days', () => {
    const { subject, text } = letterOf({ ...about, language: 'de', title: 'Kosten der Kostenstellen', what: { by: 'cost_centre', then: 'person' }, each: 'month', days: { from: '2026-12-01', to: '2026-12-31' }, beside: null, file: 'csv' })
    expect(subject).toBe('Kosten der Kostenstellen: 1. Dezember 2026 bis 31. Dezember 2026')
    expect(text).toContain('Läufe: 1.240\nGespräche: 311\nPersonen: 37\nKosten: 1.234,50\u00a0USD\nFehlgeschlagen: 2,5\u00a0%\nGesparte Zeit: 125 Stunden\n\nJede Zeile davon steht in der CSV-Datei.')
    expect(text).toContain('Er kommt von selbst, am Ersten jedes Monats um 07:00 Uhr.')
    expect([nameOfReport({ by: 'cost_centre', then: 'person' }, 'de'), nameOfReport({ by: 'week', then: 'model' }, 'en')]).toEqual(['Nutzung nach Kostenstelle und Person', 'Use by week and model'])
  })

  test('leaves out what nobody knows, and says when its file is too large or somebody only tries it', () => {
    const { subject, text } = letterOf({ ...about, days: { from: '2026-12-27', to: '2026-12-27' }, total: total({ runs: null, people: null, ofRuns: null, before: null }), file: 'too_large', isTest: true })
    expect(subject).toBe('Use by agent: 27 December 2026')
    expect(text).toContain('27 December 2026.\n\nCost: USD\u00a01,234.50\nIn brackets')
    expect(text).toContain('Its file is too large for an email. Save it on the page.')
    expect(text).toEndWith('You have asked for this one yourself, to see how it looks. Nobody else has got it.\n\nThis email was sent by a program. Nobody reads a reply to it.\n')
  })

  test('has no line that a name makes', () => {
    const { subject, text } = letterOf({ ...about, area: 'Finance\r\nBcc: x@evil.test', title: 'Costs\nX-Spam: no' })
    expect(subject).toStartWith('Costs X-Spam: no: 21 December')
    expect(text).toStartWith('This is the report of the use of the area Finance Bcc: x@evil.test, 21')
  })
})

test('why one did not arrive is a sentence, also for a code that nobody knows', () => {
  for (const code of ['answer', 'redirect', 'timeout', 'connection', 'certificate', 'handshake', 'no_such_host', 'host_inside', 'host_never', 'secret', 'no_mail', 'no_address', 'not_here', 'may_not_see', 'refused', 'not_made', 'counting', 'no_encryption'])
    expect(reasonOfReport({ status: code === 'answer' ? 503 : null, code })).not.toContain(code === 'answer' ? '(' : 'could not be sent (')
  expect(reasonOfReport({ status: 503, code: 'answer' })).toBe('the other side answered 503')
  expect(reasonOfReport({ status: null, code: 'ECONNREFUSED' })).toBe('the mail server does not answer (ECONNREFUSED)')
  expect(reasonOfReport({ status: null, code: '535_5_7_8' })).toBe('the mail server answered 535 5 7 8')
  expect(reasonOfReport({ status: null, code: 'moon' })).toBe('it could not be sent (moon)')
})
