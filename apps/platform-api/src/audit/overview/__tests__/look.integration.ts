/**
 * "Worth a look" (SEE-6) against PostgreSQL: a month of an ordinary organisation is played, seven unusual things are planted in it, and all seven are found with no
 * more than two others. Then each of the things that move: what is counted ahead and what is not, what somebody has seen, and a token that rests.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AuditLook } from '@nexgile/platform-client'
import { platformTestDb, type PlatformTestDb } from '../../../../test/helpers/platform-db.ts'
import { touchToken } from '../../../modules/api-tokens/store.ts'
import { countAll } from '../counting.ts'
import { oneLook, readLooks } from '../look.ts'
import { noteReader } from '../readers.ts'
import { DAY, dice, type Event, HOUR, madeOrg, person, write } from './log.ts'

const NOW = new Date('2026-12-31T15:00:00Z')
const MONTH = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2027-01-01T00:00:00Z') }
/** Made-up places: addresses of large networks in the public list of the registries. */
const [GERMANY, FRANCE, PORTUGAL] = ['193.99.144.80', '193.51.0.10', '193.136.0.10']

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
}, 60_000)
afterAll(async () => t?.drop())

const looks = (org: string, span = MONTH, now = NOW) => t.db.withOrg(org, (tx) => readLooks(tx, span, now))
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00+01:00`)
const said = (items: readonly AuditLook[]) => items.map((one) => `${one.kind} ${'who' in one ? (one.who.name ?? one.who.id) : one.right}`).sort()

async function token(org: string, name: string, facts: { made: Date; used: Date | null }): Promise<string> {
  const id = Bun.randomUUIDv7()
  const owner = await person(t.admin, `Owner of ${name}`, org, 'admin')
  await t.admin`
    insert into api_tokens (id, org_id, kind, user_id, name, display_prefix, token_hash, scopes, created_by, created_at, expires_at, last_used_at)
    values (${id}, ${org}, 'personal', ${owner}, ${name}, ${`ngp_${id.slice(-4)}`}, ${crypto.getRandomValues(new Uint8Array(32))}, ${`{audit:read}`}::text[], ${owner}, ${facts.made}, ${new Date(NOW.getTime() + 300 * DAY)}, ${facts.used})`
  return id
}

/** Two months of work of thirty people: changes by day, a refusal now and then, two who work at night, one who takes a report out each week, one who travels. */
async function ordinary(org: string, seed: number): Promise<{ people: string[]; events: Event[] }> {
  const d = dice(seed)
  const people = await Promise.all(Array.from({ length: 30 }, (_, n) => person(t.admin, `Person ${n + 1}`, org, n === 0 ? 'owner' : 'editor')))
  const events: Event[] = []
  for (let day = Date.UTC(2026, 9, 25); day < NOW.getTime(); day += DAY) {
    const date = new Date(day).toISOString().slice(0, 10)
    const isWeekend = [0, 6].includes(new Date(day).getUTCDay())
    people.forEach((actor, n) => {
      if (isWeekend && !d.maybe(0.05)) return
      const works = (action: string, from: number, hours: number, more: Partial<Event> = {}) => {
        const when = new Date(at(date, '00:00').getTime() + (from + d.next() * hours) * HOUR)
        if (when < NOW) events.push({ at: when, actor, action, ip: n % 3 === 0 ? FRANCE : GERMANY, targetId: actor, ...more })
      }
      for (let count = d.below(7); count > 0; count--) works(d.one(['studio.project.described', 'org.updated', 'secret.updated', 'specs.document.updated']), 7.5, 11)
      if (d.maybe(0.25)) for (let count = 1 + d.below(3); count > 0; count--) works('authz.denied', 8, 9, { outcome: 'denied' })
      if (n >= 28 && d.maybe(0.8)) for (let count = 3; count > 0; count--) works('studio.project.described', 23.2, 4)
      if (n === 5 && new Date(day).getUTCDay() === 1) works('audit.exported', 9, 3)
      // somebody with an office in each of two countries
      if (n === 7 && d.maybe(0.4)) works('org.updated', 9, 8, { ip: FRANCE === GERMANY ? null : d.one([FRANCE, GERMANY]) })
    })
  }
  return { people, events: events.sort((a, b) => a.at.getTime() - b.at.getTime()) }
}

describe('a played month', () => {
  test('all seven kinds are found, each with why, and at most two that nobody planted', async () => {
    const org = await madeOrg(t.db, t.admin, { timeZone: 'Europe/Berlin' })
    const { people, events } = await ordinary(org, 5)
    const [olivia, , , , , , , , , mia, eddie, vera, tom] = people as [string, ...string[]]
    const nightly = await token(org, 'nightly report', { made: new Date('2026-02-01T00:00:00Z'), used: new Date('2026-05-04T08:00:00Z') })
    const splunk = await token(org, 'log system', { made: new Date('2026-11-01T00:00:00Z'), used: null })
    events.push(
      ...Array.from({ length: 34 }, (_, n): Event => ({ at: new Date(at('2026-12-17', '10:00').getTime() + n * 90_000), actor: mia!, action: 'authz.denied', outcome: 'denied', ip: GERMANY })),
      { at: at('2026-12-10', '09:10'), actor: eddie!, action: 'studio.project.described', ip: PORTUGAL },
      { at: at('2026-12-11', '11:00'), actor: olivia, action: 'member.role_changed', target: 'user', targetId: vera!, details: { from: 'editor', to: 'admin' }, ip: FRANCE },
      { at: at('2026-12-15', '16:20'), actor: tom!, action: 'studio.version.downloaded', target: 'studio_project', ip: FRANCE },
      ...[1, 2, 3].map((n): Event => ({ at: new Date(at('2026-12-22', '02:10').getTime() + n * 60_000), actor: vera!, action: 'secret.updated', ip: GERMANY })),
      // and what is none of them: a role made smaller, and a member who joins
      { at: at('2026-12-12', '11:00'), actor: olivia, action: 'member.role_changed', target: 'user', targetId: tom!, details: { from: 'admin', to: 'editor' }, ip: FRANCE },
    )
    await write(t.db, t.admin, org, events.sort((a, b) => a.at.getTime() - b.at.getTime()))
    await touchToken(t.db, org, nightly, new Date('2026-12-09T06:00:00Z'), '203.0.113.7')
    for (let when = at('2026-12-20', '00:00').getTime(); when < at('2026-12-28', '14:05').getTime(); when += 5 * 60_000) await t.db.withOrg(org, (tx) => noteReader(tx, splunk, new Date(when)))

    const planted = ['country Person 11', 'export Person 13', 'night Person 12', 'refusals Person 10', 'rights admin', 'sending log system', 'token nightly report']
    const found = await looks(org)
    expect(found.timeZone).toBe('Europe/Berlin')
    const all = said(found.items)
    for (const one of planted) expect(all).toContain(one)
    expect(all.length - planted.length).toBeLessThanOrEqual(2)
    const of = <Kind extends AuditLook['kind']>(kind: Kind) => found.items.filter((one) => one.kind === kind) as Array<Extract<AuditLook, { kind: Kind }>>
    expect(of('refusals')[0]).toMatchObject({ day: '2026-12-17', seen: null })
    expect(of('refusals')[0]!.usual).toBeLessThan(6)
    expect(of('refusals')[0]!.count).toBeGreaterThanOrEqual(34)
    expect(of('country').find(({ who }) => who.id === eddie)).toMatchObject({ country: 'PT', others: ['DE'] })
    expect(of('token')[0]).toMatchObject({ days: 218, last: '2026-05-04T08:00:00.000Z', at: '2026-12-09T06:00:00.000Z' })
    expect(of('rights')[0]).toMatchObject({ right: 'admin', to: { id: vera, name: 'Person 12' }, by: { id: olivia, name: 'Person 1' }, action: 'member.role_changed', count: 1 })
    expect(of('night').find(({ who }) => who.id === vera)).toMatchObject({ day: '2026-12-21', count: 3 })
    expect(of('sending')[0]).toMatchObject({ until: null, at: at('2026-12-28', '14:00').toISOString(), usualSeconds: 300 })

    // the same when the days are counted ahead: nothing is there twice, nothing is gone
    await countAll(t.db, NOW)
    expect((await t.admin`select count(*)::int as n from audit_person_countries where org_id = ${org}`)[0].n).toBeGreaterThan(29)
    expect(await looks(org)).toEqual(found)
    // three other months with other dice, with nothing planted: two lines at most
    for (const seed of [6, 7, 8]) {
      const quiet = await madeOrg(t.db, t.admin, { timeZone: 'Europe/Berlin' })
      await write(t.db, t.admin, quiet, (await ordinary(quiet, seed)).events)
      expect(said((await looks(quiet)).items).length).toBeLessThanOrEqual(2)
    }
  }, 110_000)
})

describe('one of them', () => {
  test('keeps its id while more comes, is found by it, and nothing else is', async () => {
    const org = await madeOrg(t.db, t.admin)
    const mia = await person(t.admin, 'Mia', org)
    const refused = (n: number, from: string): Event[] => Array.from({ length: n }, (_, i) => ({ at: new Date(Date.parse(from) + i * 1000), actor: mia, action: 'authz.denied', outcome: 'denied' }))
    await write(t.db, t.admin, org, refused(9, '2026-12-30T08:01:00Z'))
    expect((await looks(org)).items).toEqual([])
    await write(t.db, t.admin, org, refused(2, '2026-12-30T09:00:00Z'))
    const [first] = (await looks(org)).items
    expect(first).toMatchObject({ kind: 'refusals', count: 11, usual: 0, who: { id: mia, name: 'Mia' } })
    await write(t.db, t.admin, org, refused(6, '2026-12-30T12:00:00Z'), { sealed: false })
    expect((await looks(org)).items.map(({ id }) => id)).toEqual([first!.id])
    const one = (id: string) => t.db.withOrg(org, (tx) => oneLook(tx, id, NOW))
    expect(await one(first!.id)).toMatchObject({ count: 17, look: { id: first!.id, count: 17 } })
    for (const id of ['refusals', `refusals:${mia}:`, `refusals:${mia}:1`, `night:${mia}:${Date.parse(first!.at)}`, `refusals:${Bun.randomUUIDv7()}:${Date.parse(first!.at)}`, `${first!.id}9999`, 'x:y:9999999999999999']) expect(await one(id)).toBeNull()
  })

  test('that somebody has seen stays in its place with the note, and shows again when there is far more of it', async () => {
    const org = await madeOrg(t.db, t.admin)
    const [mia, eddie, olivia] = [await person(t.admin, 'Mia', org), await person(t.admin, 'Eddie', org), await person(t.admin, 'Olivia', org, 'owner')]
    const refused = (actor: string, n: number, from: string): Event[] => Array.from({ length: n }, (_, i) => ({ at: new Date(Date.parse(from) + i * 1000), actor, action: 'authz.denied', outcome: 'denied' }))
    await write(t.db, t.admin, org, [...refused(eddie, 12, '2026-12-29T08:00:00Z'), ...refused(mia, 12, '2026-12-30T08:00:00Z')])
    const [newest, older] = (await looks(org)).items
    expect([newest, older].map((one) => (one as { who: { name: string } }).who.name)).toEqual(['Mia', 'Eddie'])
    await t.admin`insert into audit_looks_seen (org_id, look, note, seen_by, seen_at, at, count) values (${org}, ${newest!.id}, 'She tried a new page', ${olivia}, ${NOW}, ${new Date(newest!.at)}, 12)`
    const after = await looks(org)
    expect(after.items.map(({ id }) => id)).toEqual([newest!.id, older!.id])
    expect(after.items[0]!.seen).toEqual({ by: { id: olivia, name: 'Olivia' }, at: NOW.toISOString(), note: 'She tried a new page' })
    await write(t.db, t.admin, org, refused(mia, 13, '2026-12-30T10:00:00Z'))
    expect((await looks(org)).items.map(({ id, seen }) => [id, seen])).toEqual([[newest!.id, null], [older!.id, null]])
  })

  test('a night belongs to the day on which it began, by the clock of the organisation, also when the clocks change', async () => {
    const org = await madeOrg(t.db, t.admin, { timeZone: 'Europe/Berlin' })
    const vera = await person(t.admin, 'Vera', org)
    const changes = (...times: string[]) => times.map((time): Event => ({ at: new Date(time), actor: vera, action: 'secret.updated' }))
    // 25 October 2026: at 3:00 it is 2:00 again
    await write(t.db, t.admin, org, changes('2026-10-24T20:59:00Z', '2026-10-24T21:00:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T03:59:00Z', '2026-10-25T04:00:00Z'))
    const { items } = await looks(org, { from: new Date('2026-10-01T00:00:00Z'), to: new Date('2026-11-01T00:00:00Z') })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'night', day: '2026-10-24', count: 4, at: '2026-10-24T21:00:00.000Z' })
  })

  test('refusals: ten or more, and more than three times the worst of the four weeks before', async () => {
    const org = await madeOrg(t.db, t.admin)
    const cases: Array<[name: string, today: number, before: Array<[day: string, count: number]>, usual: number | null]> = [
      ['nine', 9, [], null], ['ten', 10, [], 0], ['three times four', 12, [['2026-12-10', 4]], null], ['more than that', 13, [['2026-12-05', 2], ['2026-12-10', 4]], 4],
      ['too long ago', 13, [['2026-11-21', 9]], 0], ['four weeks ago', 13, [['2026-11-22', 9]], null],
    ]
    const events: Event[] = []
    for (const [name, today, before] of cases) {
      const actor = await person(t.admin, name, org)
      for (const [day, count] of [...before, ['2026-12-20', today] as const]) for (let n = 0; n < count; n++) events.push({ at: new Date(`${day}T09:${String(n).padStart(2, '0')}:00Z`), actor, action: 'authz.denied', outcome: 'denied' })
    }
    await write(t.db, t.admin, org, events)
    const found = async () => (await looks(org)).items.flatMap((one) => (one.kind === 'refusals' ? [[one.who.name, one.day, one.count, one.usual]] : [])).sort()
    const wanted = cases.flatMap(([name, today, , usual]) => (usual === null ? [] : [[name, '2026-12-20', today, usual]])).sort()
    expect(await found()).toEqual(wanted)
    await countAll(t.db, NOW)
    expect(await found()).toEqual(wanted)
  })

  test('nights: not of somebody who worked in three of the nights before, and not in the first week of an organisation', async () => {
    const nightsOf = async (made: string) => {
      const org = await madeOrg(t.db, t.admin, { made: new Date(made) })
      const vera = await person(t.admin, 'Vera', org)
      const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
      await write(t.db, t.admin, org, days.flatMap((day) => [1, 2].map((n): Event => ({ at: new Date(`${day}T23:1${n}:00Z`), actor: vera, action: 'secret.updated' }))))
      return (await looks(org)).items.flatMap((one) => (one.kind === 'night' ? [one.day] : [])).sort()
    }
    expect(await nightsOf('2025-01-01T00:00:00Z')).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
    expect(await nightsOf('2026-11-25T00:00:00Z')).toEqual(['2026-12-02', '2026-12-03'])
    expect(await nightsOf('2026-11-30T00:00:00Z')).toEqual([])
  })

  test('files: the first in four weeks, one line a day, whoever took it out', async () => {
    const org = await madeOrg(t.db, t.admin)
    const mia = await person(t.admin, 'Mia', org)
    const taken = (action: string, type: Event['type'], ...times: string[]) => times.map((time): Event => ({ at: new Date(time), actor: mia, action, type }))
    await write(t.db, t.admin, org, [
      ...taken('audit.exported', 'user', '2026-12-01T01:00:00Z', '2026-12-29T01:00:00Z'), ...taken('audit.exported', 'user', '2026-11-02T01:00:00Z'), ...taken('audit.exported', 'api_token', '2026-12-29T02:00:00Z', '2026-12-29T03:00:00Z'),
    ].sort((a, b) => a.at.getTime() - b.at.getTime()))
    const files = (await looks(org)).items.flatMap((one) => (one.kind === 'export' ? [[one.who.type, one.day, one.count]] : [])).sort()
    // 29 days after the one before it, and not 28
    expect(files).toEqual([['api_token', '2026-12-29', 2], ['user', '2026-12-01', 1]])
  })

  test('of a year, only the last 92 days are looked through, and it says so', async () => {
    const org = await madeOrg(t.db, t.admin)
    const got = await looks(org, { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2027-01-01T00:00:00Z') })
    expect(got).toMatchObject({ from: new Date(NOW.getTime() - 92 * DAY).toISOString(), items: [], more: 0, timeZone: 'UTC' })
  })
})

describe('a program that follows the log', () => {
  test('is missed after three times its usual pause, not before, and it says until when it was away', async () => {
    const org = await madeOrg(t.db, t.admin)
    const id = await token(org, 'log system', { made: new Date('2026-12-01T00:00:00Z'), used: null })
    const asks = (when: string) => t.db.withOrg(org, (tx) => noteReader(tx, id, new Date(when)))
    const now = (when: string) => looks(org, MONTH, new Date(when)).then(({ items }) => items.filter(({ kind }) => kind === 'sending'))
    await asks('2026-12-20T10:00:00Z')
    expect(await now('2026-12-21T10:00:00Z')).toEqual([]) // it was tried once
    for (const hour of ['11', '12', '13']) await asks(`2026-12-20T${hour}:00:00Z`)
    await asks('2026-12-20T13:00:02Z') // more at once: no pause
    expect(await now('2026-12-20T15:59:00Z')).toEqual([])
    expect(await now('2026-12-20T16:01:00Z')).toMatchObject([{ until: null, at: '2026-12-20T13:00:00.000Z', usualSeconds: 3600, who: { name: 'log system', type: 'api_token' } }])
    const [away] = await now('2026-12-21T09:00:00Z')
    await asks('2026-12-21T09:30:00Z')
    expect(await now('2026-12-21T09:40:00Z')).toMatchObject([{ id: away!.id, until: '2026-12-21T09:30:00.000Z', usualSeconds: 3600 }])
  })
})
