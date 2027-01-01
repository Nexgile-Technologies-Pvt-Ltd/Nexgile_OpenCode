/** SEE-6: what the overview of the audit log says: numbers with the change, the parts of the charts as buttons, the lines worth a look with why, and the seal. */
import { describe, expect, test } from 'bun:test'
import { AUDIT_KINDS, AUDIT_LOOK_KINDS, AUDIT_SEAL_WHY, type AuditLook, type AuditOverview, type AuditSeal, auditTargetName, lookWords, sealWords } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { formatNumber } from '../../format'
import { defaultAuditFilters } from '../audit-filters'
import { Charts } from '../pages/audit-overview/Charts'
import { Numbers } from '../pages/audit-overview/Numbers'
import { auditText, auditTextIfAny, barLabels, changeWords, differenceWords, lookFilters, momentWords, pointsOf, shareWords, wordsOfLooks } from '../pages/audit-overview/words'

const words = en as Record<string, string>
const t = ((key: string, values: Record<string, unknown> = {}) => {
  const text = words[typeof values.count === 'number' ? `${key}_${values.count === 1 ? 'one' : 'other'}` : key] ?? words[key] ?? (values.defaultValue as string | undefined)
  if (text === undefined) throw new Error(`no text ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (values[name] === undefined) throw new Error(`${key} without ${name}`)
    return String(values[name])
  })
}) as never

const sums = { events: 4212, denied: 38, failed: 3, people: 31, programs: 4 }
const overview = (over: Partial<AuditOverview> = {}): AuditOverview => ({
  from: new Date(2027, 0, 5).toISOString(), to: new Date(2027, 0, 12).toISOString(), timeZone: 'UTC', sums,
  before: { from: new Date(2026, 11, 29).toISOString(), to: new Date(2027, 0, 5).toISOString(), sums: { events: 3973, denied: 10, failed: 2, people: 29, programs: 3 } },
  step: 'day', times: Array.from({ length: 7 }, (_, n) => ({ from: new Date(2027, 0, 5 + n).toISOString(), to: new Date(2027, 0, 6 + n).toISOString(), events: n * 100, notWell: n })),
  kinds: [{ kind: 'changed', events: 1853 }, { kind: 'read', events: 1306 }], targets: [{ type: 'studio_project', events: 2000 }, { type: 'some_new_thing', events: 3 }, { type: null, events: 9 }], otherTargets: { types: 2, events: 12 }, ...over,
})
const values = defaultAuditFilters(new Date(2027, 0, 11))
const none = () => undefined

describe('the numbers', () => {
  test('each stands with its change, and what it was before is said in words', () => {
    const text = textOf(render(<Numbers overview={overview()} values={values} onFilter={none} />))
    for (const part of ['4,212', '+6%', '99.0%', '-0.7 points', '41', '+29', '31', '+2', '38 refused', '3 failed', 'Compared with Dec 29, 2026 – Jan 4, 2027.', ': 3,973']) expect(text).toContain(part)
  })
  test('without a time before it says why, and no change is made up', () => {
    const text = textOf(render(<Numbers overview={overview({ before: null })} values={values} onFilter={none} />))
    expect(text).toContain('There is nothing to compare with')
    expect(text).not.toContain('points')
  })
  test('what is not quite everything is not 100 %, and nothing shares nothing', () => {
    expect([shareWords(99_999, 100_000), shareWords(1, 100_000), shareWords(5, 5), shareWords(0, 5), shareWords(0, 0)]).toEqual(['99.9%', '0.1%', '100.0%', '0.0%', '–'])
    expect([changeWords(106, 100), changeWords(5, 0), changeWords(0, 0), changeWords(5, 5), differenceWords(1, 4)]).toEqual(['+6%', '+5', '0', '0%', '-3'])
    expect(pointsOf(sums, { ...sums, events: 0, denied: 0, failed: 0 })).toBeNull()
  })
})

describe('the charts', () => {
  test('each part is a button with its number in words, one bar is in the way of the Tab key, and what no filter finds is no button', () => {
    const html = render(<Charts overview={overview()} values={{ ...values, kind: 'changed' }} onFilter={none} />)
    expect(html.match(/<button/g)).toHaveLength(7 + 2 + 2)
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1)
    expect(html).toContain('aria-label="Wed, Jan 6, 2027: 100 events, 1 refused or failed"')
    expect(textOf(html).replaceAll(/\s+/g, ' ')).toMatch(/Changed ?: 1,853 events, ?44\.0%/)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    const text = textOf(html)
    for (const part of ['Studio project', 'Some new thing', 'Nothing in particular', '2 other kinds', 'By day', 'By kind', 'By what it was done to']) expect(text).toContain(part)
  })
  test('a week names its days, a longer time some dates, a year its months', () => {
    expect(barLabels(overview())).toEqual(['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon'])
    const days = Array.from({ length: 30 }, (_, n) => ({ from: new Date(2027, 0, 1 + n).toISOString(), to: '', events: 0, notWell: 0 }))
    expect(barLabels({ times: days, step: 'day' }).filter(Boolean)).toEqual(['Jan 1', 'Jan 6', 'Jan 11', 'Jan 16', 'Jan 21', 'Jan 26'])
    expect(barLabels({ times: [days[0]!], step: 'month' })).toEqual(['Jan'])
  })
})

const who = { type: 'user' as const, id: 'u1', name: 'Mia Member' }
const token = { type: 'api_token' as const, id: 't1', name: 'old-export' }
const base = { at: new Date(2027, 0, 10, 9).toISOString(), seen: null }
const looks: AuditLook[] = [
  { ...base, id: 'refusals:u1:1', kind: 'refusals', who, day: '2027-01-10', count: 34, usual: 2 }, { ...base, id: 'country:u1:1', kind: 'country', who, country: 'PT', others: ['DE', 'FR'] },
  { ...base, id: 'token:t1:1', kind: 'token', who: token, last: base.at, days: 218 }, { ...base, id: 'rights:e:1', kind: 'rights', right: 'project_release', to: { id: 'u1', name: 'Mia Member' }, by: { ...who, id: 'u2', name: 'Olivia Owner' }, action: 'studio.access.given', count: 1 },
  { ...base, id: 'export:u1:1', kind: 'export', who, day: '2027-01-10', action: 'audit.exported', count: 2 }, { ...base, id: 'night:u1:1', kind: 'night', who, day: '2027-01-10', until: new Date(2027, 0, 11, 2).toISOString(), count: 1 },
  { ...base, id: 'sending:t1:1', kind: 'sending', who: token, until: null, usualSeconds: 300 },
]

describe('worth a look', () => {
  const said = (look: AuditLook) => lookWords(look, { ...wordsOfLooks(t), moment: () => 'then' })
  test('each kind says what and why in words, with the names of the people', () => {
    expect(looks.map(({ kind }) => kind)).toEqual([...AUDIT_LOOK_KINDS])
    expect(looks.map((look) => Object.values(said(look)))).toEqual([
      ['34 refusals of Mia Member on Jan 10, 2027', 'usually 0 to 2 a day', 'unusual'], ['Mia Member was here from Portugal', 'for the first time, before from Germany, France', 'unusual'],
      ['Token “old-export” was used', 'first time after 7 months', 'unusual'], ['Mia Member may now release in a project', 'a right was widened by Olivia Owner', 'told'],
      ['Mia Member took data out as a file 2 times on Jan 10, 2027', 'none in the 4 weeks before', 'told'], ['1 change by Mia Member in the night of Jan 10, 2027', 'seldom or never before', 'unusual'],
      ['The sending to your log system has stopped: Token “old-export”', 'since then', 'stopped'],
    ])
  })
  test('somebody who is gone, a token without a name, many rights at once and a sending that is back have words too', () => {
    const [refusals, , used, rights, , , sending] = looks as never as Array<Record<string, unknown>>
    expect(said({ ...refusals, who: { ...who, name: null }, count: 1, usual: 0 } as never)).toMatchObject({ what: '1 refusal of Somebody who is gone on Jan 10, 2027', why: 'usually none' })
    expect(said({ ...used, who: { ...token, name: null }, days: 800 } as never)).toMatchObject({ what: 'Token “a token that is gone” was used', why: 'first time after 2 years' })
    expect(said({ ...rights, count: 12, to: null, by: null } as never)).toMatchObject({ what: '12 rights were given: release in a project', why: 'a right was widened' })
    expect(said({ ...sending, until: base.at } as never)).toMatchObject({ why: 'from then until then', tone: 'unusual' })
  })
  test('a line leads to its events in the list: who, on which days, and which kind', () => {
    expect(looks.map((look) => lookFilters(look))).toEqual([
      { from: '2027-01-10', to: '2027-01-10', actor: 'user:u1', outcome: 'denied' }, { from: '2027-01-10', to: '2027-01-10', actor: 'user:u1' }, { from: '2027-01-10', to: '2027-01-10', actor: 'api_token:t1' },
      { from: '2027-01-10', to: '2027-01-10', kind: 'rights', actor: 'user:u2' }, { from: '2027-01-10', to: '2027-01-10', actor: 'user:u1', kind: 'taken_out' }, { from: '2027-01-10', to: '2027-01-11', actor: 'user:u1' }, null,
    ])
  })
})

describe('the seal', () => {
  const seal = (proof: Partial<NonNullable<AuditSeal['proof']>> | null, since = { sealed: 0, unsealed: 0 }): AuditSeal => ({ proof: proof && { isWhole: true, at: base.at, by: null, isWeekly: true, events: 9, until: base.at, broken: null, ...proof }, waits: null, isStopped: false, since })
  const said = (one: AuditSeal) => sealWords(one, { t: auditText(t), number: formatNumber, moment: () => 'then' })
  test('whole until, broken at, never checked, nothing to check', () => {
    expect(said(seal({}, { sealed: 1, unsealed: 1 }))).toEqual({ headline: 'Whole until then', lines: ['Last proof: then.', 'Nobody has changed or taken out a line.', '2 events since then wait for the next check.'], tone: 'whole' })
    expect(said(seal({ by: { id: 'u', name: 'Adam Admin' } })).lines[0]).toBe('Last proof: then, asked for by Adam Admin.')
    expect(said(seal(null)).tone).toBe('unknown')
    expect(said(seal({ until: null })).headline).toBe('Nothing to check yet')
    for (const why of AUDIT_SEAL_WHY) {
      const broken = said(seal({ isWhole: false, broken: { number: 12_345, at: why === 'missing' ? null : base.at, why } }))
      expect([broken.headline, broken.tone, broken.lines.length]).toEqual(['Broken at event 12,345', 'broken', why === 'missing' ? 3 : 4])
      expect(broken.lines.join(' ')).not.toContain('Nobody has changed')
    }
  })
  test('today and yesterday are said in words, any other day with its date', () => {
    const now = new Date(2027, 0, 12, 10).getTime()
    expect([new Date(2027, 0, 12, 9, 40), new Date(2027, 0, 11, 2), new Date(2027, 0, 10, 2)].map((at) => momentWords(at.toISOString(), now).replace(/\s/g, ' '))).toEqual(['today, 9:40 AM', 'yesterday, 2:00 AM', 'Jan 10, 2027, 2:00 AM'])
  })
})

test('every kind of action has a word, and a target without one reads as the log has it', () => {
  for (const kind of AUDIT_KINDS) expect(words[`web.settings.audit.kind.${kind}`]).toBeString()
  const nameOf = auditTextIfAny(t, { exists: (key: string) => Object.hasOwn(words, key) } as never)
  expect([auditTargetName('user', nameOf), auditTargetName('brand_new_thing', nameOf), auditTargetName(null, nameOf)]).toEqual(['Member', 'Brand new thing', 'Nothing in particular'])
})
