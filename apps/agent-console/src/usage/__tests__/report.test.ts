import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { asksForDays, askedOf, BY, costs, type Line, maySeePeople, monthIn, monthNow, monthsFor, nameOf, queryOf, shareOf, shortMonthIn, tokensIn, usdIn } from '../report.ts'

const en = textsOf('en')
const de = textsOf('de')
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ')
const line = (more: Partial<Line> = {}): Line => ({
  calls: 1, callsWithoutPrice: 0, tokensIn: 0, tokensCached: 0, tokensOut: 0, tools: 0, costUsd: '1', runs: 1, day: null, payer: null, package: null, workflow: null, release: null, agent: null, model: null, costCentres: [], before: null, ...more,
}) as Line

test('what the address asks for is read, and what nobody can mean is the month that runs, by agent', () => {
  expect(askedOf(new URLSearchParams('month=2026-11&by=person'))).toEqual({ month: '2026-11', by: 'person' })
  for (const wrong of ['', 'month=2026-13&by=people', 'month=november&by=', 'month=2026-1', 'by=release&month=20261']) expect(askedOf(new URLSearchParams(wrong))).toEqual({ month: null, by: 'agent' })
  for (const by of BY) expect(askedOf(new URLSearchParams(queryOf({ month: '2025-02', by })))).toEqual({ month: '2025-02', by })
  expect(queryOf({ month: null, by: 'model' })).toBe('by=model')
  // a link from before leads to the days that it names
  expect(['days=30', 'from=2026-12-01&to=2026-12-24', 'by=person', 'month=2026-12', ''].map((query) => asksForDays(new URLSearchParams(query)))).toEqual([true, true, false, false, false])
})

test('only administrators and auditors are offered the people', () => {
  expect(['administrator', 'auditor', 'operator', 'builder', 'approver', 'finance-lead'].filter((role) => maySeePeople({ roles: [role] }))).toEqual(['administrator', 'auditor'])
})

test('a month, an amount and a number of tokens are written as in the language', () => {
  expect([monthIn('en', '2026-12'), monthIn('de', '2026-03'), shortMonthIn('en', '2026-11'), shortMonthIn('de', '2026-11')]).toEqual(['December 2026', 'März 2026', 'Nov 2026', 'Nov. 2026'])
  expect(['212.4', '1234.5', '0', '0.0301', '0.00001234', '0.12345'].map((usd) => plain(usdIn('en', usd)))).toEqual(['212.40', '1,234.50', '0.00', '0.0301', '0.000012', '0.1235'])
  expect(plain(usdIn('de', '1234.5'))).toBe('1.234,50')
  expect([0, 4_512, 99_999, 100_000, 31_200_000, 2_000_000_000].map((tokens) => plain(tokensIn('en', tokens)))).toEqual(['0', '4,512', '99,999', '100K', '31.2M', '2B'])
  expect(plain(tokensIn('de', 31_200_000))).toBe('31,2 Mio.')
})

test('a line has the name of what it is about, and what that belongs to', () => {
  const names = (texts: typeof en, by: (typeof BY)[number], more: Partial<Line>) => { const { name, of } = nameOf(texts, by, line(more)); return [name, of] }
  const centres = [{ id: '4711', title: 'Service' }, { id: '99', title: null }, { id: '', title: null }]
  const payer = (kind: string, name: string | null = null) => ({ payer: { kind, id: '41', name, email: null }, costCentres: centres }) as unknown as Partial<Line>
  expect(names(en, 'person', payer('person', 'Mia'))).toEqual(['Mia', 'Service, 99'])
  expect(names(en, 'person', payer('person'))[0]).toBe('41')
  expect(['key', 'gone', 'people', 'nobody'].map((kind) => names(en, 'person', payer(kind, kind === 'key' ? 'Mailbox' : null))[0])).toEqual(['Mailbox (program)', 'Gone: person 41', 'All people', 'Times, events and tests'])
  expect(names(de, 'person', payer('gone'))[0]).toBe('Nicht mehr da: Person 41')
  // a name with letters that nobody sees shows them
  expect(names(en, 'person', payer('person', 'Mia\u202eevE'))[0]).not.toContain('\u202e')

  const agent = (title: string | null, id = 'refund-clerk') => ({ package: 'refund', agent: { id, title } }) as Partial<Line>
  expect(nameOf(en, 'agent', line(agent('Refund clerk')))).toEqual({ key: 'refund/refund-clerk', name: 'Refund clerk', of: 'refund', agent: { package: 'refund', id: 'refund-clerk' } })
  // one that no release has any more has no page
  expect(nameOf(en, 'agent', line(agent(null)))).toMatchObject({ name: 'refund-clerk', agent: null })
  expect(names(en, 'agent', agent(null, ''))).toEqual(['Steps without an agent', 'refund'])
  expect(names(en, 'workflow', { package: 'refund', workflow: { id: 'mail', title: 'Letters' } } as Partial<Line>)).toEqual(['Letters', 'refund'])
  expect(names(en, 'model', { model: { connection: 'main', model: 'large-1' } } as Partial<Line>)).toEqual(['large-1', 'main'])
  expect(centres.map((centre) => names(en, 'cost_centre', { costCentres: [centre] } as Partial<Line>))).toEqual([['Service', '4711'], ['99', ''], ['No cost centre', '']])
})

test('a line of a package has its title, and stands there when only packages that it called cost something', () => {
  const pkg = (id: string, title: string | null, others: object[] = []) => ({ package: id, across: { title, others } }) as unknown as Partial<Line>
  expect(nameOf(en, 'package', line(pkg('new-offer', 'New offer')))).toEqual({ key: 'new-offer', name: 'New offer', of: 'new-offer', agent: null })
  // no release of it is here any more
  expect(nameOf(en, 'package', line(pkg('new-offer', null)))).toMatchObject({ name: 'new-offer', of: '' })
  expect(nameOf(en, 'package', line(pkg('new-offer', 'New\u202eoffer')))['name']).not.toContain('\u202e')
  expect(nameOf(en, 'package', line({ package: 'refund' }))).toMatchObject({ name: 'refund', of: '' })

  const nothing = { calls: 0, costUsd: '0' }
  expect([costs(line({ ...nothing, ...pkg('new-offer', 'New offer') })), costs(line({ ...nothing, ...pkg('new-offer', 'New offer', [{}]) }))]).toEqual([false, true])
})

test('a line that only used tools is left out, and a share of nothing is nothing', () => {
  expect([costs(line()), costs(line({ calls: 0 })), costs(line({ costUsd: '0' })), costs(line({ calls: 0, costUsd: '0' }))]).toEqual([true, true, true, false])
  expect([shareOf({ costUsd: '1' }, { costUsd: '4' }), shareOf({ costUsd: '0' }, { costUsd: '0' })]).toEqual([25, 0])
})

test('the months to choose from: those with any use, this one and the one that is shown, the newest first', () => {
  expect(monthsFor({ months: ['2026-10', '2026-12'], month: '2025-01' }, '2027-01')).toEqual(['2027-01', '2026-12', '2026-10', '2025-01'])
  expect(monthsFor({ months: [], month: '2026-12' }, '2026-12')).toEqual(['2026-12'])
  // it is another month in Tokyo already
  const eve = Date.parse('2026-12-31T16:00:00Z')
  expect([monthNow(eve, 'Asia/Tokyo'), monthNow(eve, 'Europe/Berlin')]).toEqual(['2027-01', '2026-12'])
})
