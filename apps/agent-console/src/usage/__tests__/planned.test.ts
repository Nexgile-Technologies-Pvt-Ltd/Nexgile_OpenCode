import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/index.ts'
import { askedOf } from '../asked.ts'
import { beginsThen, draftOf, fieldOf, firstOf, isReadable, isSame, lastIn, newDraft, newName, type Planned, type PlannedRule, rolesFor, type ReportDraft, ruleOfDraft, titleIn, toIn, whatIn, whenIn, whoIn, whyIn } from '../planned.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const asked = (query = '') => askedOf(new URLSearchParams(query))
const draft = (more: Partial<ReportDraft> = {}): ReportDraft => ({ ...newDraft(asked(), null, { sendsMail: true, language: 'en' }), ...more })
const WEEK: PlannedRule = { title: 'Cost centres of the week', what: { time: 'last_week', beside: 'before', by: 'cost_centre', then: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['auditor'], people: ['mia@acme.test'], as: 'xlsx', language: 'en' } }
const FIGURES: PlannedRule = { what: { time: 'last_month', by: 'cost_centre' }, each: 'month', at: '06:30', to: { by: 'webhook', address: 'https://finance.acme.test/use', secret: { named: 'finance-reports' } } }

test('a new one begins with what the page shows, of days that are over', () => {
  expect(draft()).toMatchObject({ time: 'last_month', beside: 'before', by: 'agent', then: null, columns: null, each: 'month', at: '07:00', to: 'email', roles: ['administrator'], as: 'xlsx', on: true })
  const of = (query: string, sendsMail = true) => newDraft(asked(query), ['cost'], { sendsMail, language: 'de' })
  expect(of('time=this_week&by=cost_centre&then=agent&beside=none')).toMatchObject({ time: 'last_week', each: 'monday', by: 'cost_centre', then: 'agent', beside: 'none', columns: ['cost'], language: 'de' })
  expect(['today', '7_days', 'this_quarter', '30_days', 'last_quarter'].map((time) => { const one = of(`time=${time}`); return [one.time, one.each] })).toEqual([['yesterday', 'monday'], ['7_days', 'monday'], ['last_quarter', 'month'], ['30_days', 'month'], ['last_quarter', 'month']])
  // a month of the calendar and two days would be the same each time
  expect([of('month=2026-11').time, of('time=days&from=2026-12-01&to=2026-12-05').time]).toEqual(['last_month', 'last_month'])
  // without a mail server only a program can get one
  expect(of('', false).to).toBe('webhook')
  // nothing that it begins with is about days that only begin then
  for (const time of ['today', 'this_week', 'this_month', 'this_quarter', 'yesterday', 'last_week']) expect(beginsThen(of(`time=${time}`))).toBe(false)
})

test('says when a time has only begun', () => {
  expect((['monday', 'month'] as const).map((each) => (['today', 'this_week', 'this_month', 'this_quarter', '7_days', 'last_month'] as const).filter((time) => beginsThen({ time, each })))).toEqual([['today', 'this_week'], ['today', 'this_month', 'this_quarter']])
})

test('the form holds a rule as the settings have it, and gives the same back', () => {
  for (const rule of [WEEK, { ...WEEK, on: false as const }, { ...WEEK, what: { ...WEEK.what, columns: ['runs', 'cost'] as const } }, FIGURES]) expect(ruleOfDraft(draftOf(rule, 'de'))).toEqual({ rule })
  expect(draftOf(FIGURES, 'de')).toMatchObject({ to: 'webhook', address: 'https://finance.acme.test/use', secret: 'finance-reports', beside: 'none', title: '', language: 'de' })
  expect([isSame(draftOf(WEEK, 'en'), draftOf(WEEK, 'en')), isSame(draftOf(WEEK, 'en'), { ...draftOf(WEEK, 'en'), at: '08:00' })]).toEqual([true, false])
  // a program gets every column, and nothing beside them
  expect(ruleOfDraft(draft({ to: 'webhook', address: ' https://a.acme.test ', secret: 'reports', columns: ['cost'], beside: 'before' }))).toEqual({ rule: { what: { time: 'last_month', by: 'agent' }, each: 'month', at: '07:00', to: { by: 'webhook', address: 'https://a.acme.test', secret: { named: 'reports' } } } })
})

test('says all that is missing at once', () => {
  const problems = (more: Partial<ReportDraft>) => { const read = ruleOfDraft(draft(more)); return 'problems' in read ? Object.fromEntries(read.problems) : null }
  expect(problems({})).toBeNull()
  expect(problems({ roles: [], at: '' })).toEqual({ roles: 'alerts.form.who.missing', at: 'usage.plan.at.missing' })
  expect(problems({ roles: [], people: 'mia@acme.test' })).toBeNull()
  expect(problems({ people: 'mia@acme.test\nMia Member' })).toEqual({ people: 'alerts.form.people.wrong' })
  expect(problems({ to: 'webhook' })).toEqual({ address: 'alerts.form.address.missing', secret: 'usage.plan.secret.missing' })
  expect(problems({ to: 'webhook', address: 'finance.acme.test', secret: 'reports' })).toEqual({ address: 'alerts.form.address.wrong' })
  expect(problems({ to: 'webhook', address: 'javascript:alert(1)', secret: 'reports' })).toEqual({ address: 'alerts.form.address.wrong' })
})

test('what each person has used goes to no role that may not see it', () => {
  expect(rolesFor({ by: 'agent', then: null })).toEqual(['administrator', 'auditor', 'builder', 'operator'])
  expect([rolesFor({ by: 'person', then: null }), rolesFor({ by: 'agent', then: 'person' })]).toEqual([['administrator', 'auditor'], ['administrator', 'auditor']])
  // a role that was chosen before stands in no rule, also where it was the only one
  expect(ruleOfDraft(draft({ by: 'person', roles: ['administrator', 'operator'] }))).toMatchObject({ rule: { to: { roles: ['administrator'] } } })
  expect(ruleOfDraft(draft({ by: 'person', roles: ['operator'] }))).toHaveProperty('problems')
})

test('finds the field that the Runtime means', () => {
  expect(['value.to.people.1', 'value.to.roles', 'rule.to.address', 'value.to.secret', 'value.what.columns.2', 'value.what.then', 'value.at', 'value.title', 'value.each', 'value.to', 'reason'].map(fieldOf)).toEqual(
    ['people', 'roles', 'address', 'secret', 'columns', 'then', 'at', 'title', null, null, null])
})

test('a new one gets a short name that no other has or had', () => {
  const name = (title: string | undefined, ...taken: string[]) => newName({ ...FIGURES, ...(title !== undefined && { title }) }, new Set(taken))
  expect([name('Kosten für Müller & Söhne!'), name(undefined), name('請求書'), name('Use'), name('Use', 'use', 'use-2')]).toEqual(['kosten-fur-muller-sohne', 'use-by-cost-centre', 'use-by-cost-centre', 'use', 'use-3'])
  const long = name('a'.repeat(100), 'a'.repeat(64))
  expect(long).toBe(`${'a'.repeat(62)}-2`)
  for (const one of ['--a--', '1', 'ß', 'a'.repeat(63) + '!b']) expect(name(one)).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
})

test('says what, when and to whom', () => {
  expect(titleIn(en, FIGURES)).toBe('Use by cost centre')
  expect(titleIn(de, FIGURES)).toBe('Nutzung nach Kostenstelle')
  expect(titleIn(en, WEEK)).toBe('Cost centres of the week')
  expect(whatIn(en, WEEK.what)).toBe('Last week, by cost centre, then agent, beside the week before')
  expect(whatIn(en, FIGURES.what)).toBe('Last month, by cost centre')
  expect([whenIn(en, WEEK), whenIn(en, FIGURES), whenIn(de, WEEK), whenIn(de, FIGURES)]).toEqual(['each Monday, 07:00', 'on the 1st, 06:30', 'jeden Montag, 07:00', 'am 1., 06:30'])
  expect([toIn(en, WEEK, 3), toIn(en, WEEK, 1), toIn(en, FIGURES, null)]).toEqual(['3 people, by email as Excel', '1 person, by email as Excel', 'a program at finance.acme.test'])
  // somebody who may not see the address
  expect(toIn(en, { to: { by: 'webhook' } }, null)).toBe('a program')
  expect([whoIn(en, WEEK), whoIn(en, FIGURES)]).toEqual(['Auditor and mia@acme.test', ''])
  expect([isReadable(WEEK), isReadable({ ...WEEK, what: { time: 'next_week' as 'today', by: 'agent' } })]).toEqual([true, false])
})

test('the next time is the next Monday or first of a month, by the clocks of the area', () => {
  const next = (each: 'monday' | 'month', at: string, now: string, zone = 'Europe/Berlin') => { const moment = firstOf({ each, at }, zone, Date.parse(now)); return moment === null ? null : new Date(moment).toISOString() }
  // the 4th of January 2027 is a Monday
  expect(next('monday', '07:00', '2027-01-04T05:59:00Z')).toBe('2027-01-04T06:00:00.000Z')
  expect(next('monday', '07:00', '2027-01-04T06:00:00Z')).toBe('2027-01-11T06:00:00.000Z')
  expect(next('month', '07:00', '2026-12-30T22:00:00Z')).toBe('2027-01-01T06:00:00.000Z')
  expect(next('month', '07:00', '2027-01-01T06:00:00Z')).toBe('2027-02-01T06:00:00.000Z')
  // summer time
  expect(next('month', '07:00', '2027-06-15T00:00:00Z')).toBe('2027-07-01T05:00:00.000Z')
  // it is Monday in Tokyo already
  expect(next('monday', '00:30', '2027-01-03T15:10:00Z', 'Asia/Tokyo')).toBe('2027-01-03T15:30:00.000Z')
  expect(next('monday', '', '2027-01-03T15:10:00Z')).toBeNull()
})

test('says what became of the last one', () => {
  const last = (more: object, people: number | null = 3) => lastIn(en, { people, last: { dueAt: '2027-01-04T06:00:00.000Z', days: null, sent: 0, waits: 0, failed: 0, leftOut: 0, others: [], ...more } } as unknown as Planned, 'Europe/Berlin')
  expect(lastIn(en, { people: 3, last: null } as unknown as Planned, 'Europe/Berlin')).toBeNull()
  expect(last({ sent: 3 })).toMatch(/^The one of .*4 Jan.* 07:00 went to 3 people\.$/)
  expect(last({ sent: 1, failed: 1, leftOut: 1 })).toMatch(/went to 1 person\. The one of .* did not reach 1 person\. 1 person could not see the one of .*, and did not get it\.$/)
  expect([last({ sent: 1 }, null), last({ waits: 1 }, null), last({ failed: 1 }, null)].map((words) => words?.replace(/of .*? (?=arrived|is|did)/, 'of … '))).toEqual(['The one of … arrived.', 'The one of … is still on its way.', 'The one of … did not arrive.'])
  expect(last({})).toBeNull()
})

test('has words for each reason, and never a word for a program', () => {
  for (const texts of [en, de]) {
    for (const code of ['not_here', 'may_not_see', 'no_address', 'not_made', 'counting', 'no_encryption', 'secret', 'no_mail', 'refused', 'timeout', 'connection', 'certificate', 'host_inside', '535_5_7_8', '550', 'ECONNREFUSED'])
      expect(whyIn(texts, { code })).not.toMatch(/_|ECONN|\(/)
  }
  expect(whyIn(en, { code: 'answer', status: 404 })).toBe('The other side answered 404.')
  expect(whyIn(en, { code: '535_5_7_8' })).toBe('The mail server answered 535 5 7 8.')
  expect(whyIn(en, { code: 'something_new' })).toBe('The call failed (something_new).')
})
