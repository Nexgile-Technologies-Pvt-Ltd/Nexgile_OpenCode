/** What stands above the list of the changes of an area (SEE-6, #2199): the numbers of a time, what is worth a look, and whether the record is whole. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addAreaEvent, RecordLists, signersOf } from '@nexgile/agent-runtime/record'
import { endSettingProposal, listAreaEvents } from '@nexgile/agent-runtime/store'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import type { PartsBase, Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)

const FINANCE = '/api/v1/areas/finance'
const LIST = `${FINANCE}/settings/changes`
const OVER = `${FINANCE}/changes/overview`
const NOT_DONE = `${FINANCE}/changes/not-done`
const LOOKS = `${FINANCE}/changes/looks`
const SEAL = `${FINANCE}/changes/seal`
const ONLY_SETTINGS = ({ areaSettingsPart }: PartsBase) => [areaSettingsPart]
const HOUR = 3_600_000
const DAY = 24 * HOUR

const installed: TestInstallation[] = []
afterAll(async () => {
  for (const t of installed) await t.drop()
})
/** An area in Berlin with two administrators and an auditor, on a Friday at noon. */
async function world(features: Parameters<typeof withFeatures> = ['settings', 'changes_overview'], from = '2027-01-15T11:00:00Z') {
  const t = await createInstallation((text) => withFeatures(...features)(text).replace(/^( {4})timeZone: /m, '$1observationDays: 90\n$1timeZone: '), undefined, features.includes('changes_overview') ? {} : { off: ['changes_overview'] })
  installed.push(t)
  const clock = new ManualClock(new Date(from))
  const program = await t.start({ clock, parts: ONLY_SETTINGS })
  /** Sign-ins of a year, so that days can go by. */
  const person = (name: string, role: string) => addPerson(program, name, { finance: [role] }, { endsAt: new Date(clock.now().getTime() + 700 * DAY) })
  const [ada, max, lea, opa] = [await person('Ada Okoro', 'administrator'), await person('Max Bauer', 'administrator'), await person('Lea Sommer', 'auditor'), await person('Omar Pahl', 'operator')]
  const get = async (path: string, who = lea) => {
    const { status, body } = await call(program, who, 'GET', path)
    if (status !== 200) throw new Error(`${path}: ${status} ${JSON.stringify(body)}`)
    return body
  }
  const event = (type: string, details: Record<string, string | number | boolean>, by: { kind: 'person' | 'access_key'; id: string } | { kind: 'system' } = { kind: 'person', id: ada.id }) =>
    program.runtime.store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type, v: 1, actor: by, details }))
  /** Changes a setting. What needs a second administrator waits, and its id comes back. */
  async function set(name: string, value: unknown, who: TestCaller = ada, reason = 'For a test'): Promise<string | null> {
    const newest = (await get(`${FINANCE}/settings`, ada)).settings.find((one: { name: string }) => one.name === name)?.change?.number ?? null
    const { status, body } = await call(program, who, 'PUT', `${FINANCE}/settings/${name}`, { value, replaces: newest, reason })
    if (status !== 200) throw new Error(`${name}: ${status} ${JSON.stringify(body)}`)
    return body.proposal
  }
  const refuse = async (id: string | null, who: TestCaller = max) => expect((await call(program, who, 'POST', `${FINANCE}/settings/proposals/${id}/refuse`, { reason: 'Not now' })).status).toBe(200)
  const agree = async (id: string | null, who: TestCaller = max) => {
    const { proposals } = await get(`${FINANCE}/settings/proposals`, who)
    expect((await call(program, who, 'POST', `${FINANCE}/settings/proposals/${id}/approve`, { digest: proposals.find((one: { id: string }) => one.id === id).digest })).status).toBe(200)
  }
  const looks = async (query = '?days=30', who = lea): Promise<any[]> => (await get(`${LOOKS}${query}`, who)).looks
  return { t, clock, program, ada, max, lea, opa, get, event, set, refuse, agree, looks }
}
type World = Awaited<ReturnType<typeof world>>

describe('the numbers', () => {
  let w: World
  beforeAll(async () => {
    w = await world()
    const { clock, set, refuse, agree, ada, max } = w
    await set('observationDays', 60)
    await clock.advance(9 * DAY)
    await set('observationDays', 50, max, 'Stricter')
    await refuse(await set('observationDays', 80), max)
    await clock.advance(3 * DAY)
    await agree(await set('observationDays', 70), max)
    // the setting changed before anybody had decided
    const late = (await set('observationDays', 85, ada, 'Longer again'))!
    await w.program.runtime.store.inArea('finance', (tx) => endSettingProposal(tx, late, { state: 'outdated', by: null, at: clock.now(), reason: null, number: null }))
    await set('observationDays', 40, max)
    await call(w.program, ada, 'POST', `${FINANCE}/settings/observationDays/back`, { to: 1, replaces: 4, reason: 'As before' }).then(({ body }) => agree(body.proposal))
    await call(w.program, ada, 'POST', `${FINANCE}/settings/observationDays/back`, { to: 0, replaces: 5, reason: 'As in the file' }).then(({ body }) => body.proposal && agree(body.proposal))
  })

  test('are those of the lists with the same filters, whatever is asked for', async () => {
    const { get, ada, max } = w
    const every = ['', `person=${ada.id}`, `person=${max.id}`, 'name=observationDays', 'name=content', 'search=stricter', 'search=OKORO', 'result=new', 'result=back', 'result=file', 'result=refused', 'result=outdated', 'days=1', 'days=4&result=new', 'from=2027-01-24&to=2027-01-24']
    for (const query of every) {
      const [over, done, not] = [await get(`${OVER}?${query}`), await get(`${LIST}?${query}`), await get(`${NOT_DONE}?${query}`)]
      const { sums } = over
      expect([query, sums.all - sums.refused - sums.outdated, sums.refused + sums.outdated]).toEqual([query, done.changes.length, not.proposals.length])
      const lines = [...done.changes, ...not.proposals]
      expect([query, sums.settings, sums.people]).toEqual([query, new Set(lines.map(({ name }) => name)).size, new Set(lines.flatMap((one) => [one.by.id, one.approvedBy?.id ?? one.by.id])).size])
      const total = (list: Array<{ count?: number; all?: number }>) => list.reduce((sum, { count, all }) => sum + (count ?? all ?? 0), 0)
      expect([query, total(over.times), total(over.results), total(over.names) + over.otherNames.count]).toEqual([query, sums.all, sums.all, sums.all])
      for (const { result, count } of over.results) expect([query, result, (await get(`${OVER}?${query.includes('result') ? query : `${query}&result=${result}`}`)).sums.all]).toEqual([query, result, count])
    }
    const { sums, results, times, step, person } = await get(OVER)
    expect(sums).toEqual({ all: 8, refused: 1, outdated: 1, people: 2, settings: 1 })
    expect(results).toEqual([{ result: 'new', count: 4 }, { result: 'back', count: 1 }, { result: 'file', count: 1 }, { result: 'outdated', count: 1 }, { result: 'refused', count: 1 }])
    expect([step, times.length, person]).toEqual(['day', 13, null])
    expect(times.filter(({ all }: { all: number }) => all > 0)).toEqual([{ from: '2027-01-15', to: '2027-01-15', all: 1, notDone: 0 }, { from: '2027-01-24', to: '2027-01-24', all: 2, notDone: 1 }, { from: '2027-01-27', to: '2027-01-27', all: 5, notDone: 1 }])
    expect((await get(`${OVER}?person=${ada.id}`)).person).toEqual({ id: ada.id, name: 'Ada Okoro' })
    for (const id of ['nobody', 'constructor', '__proto__']) expect((await get(`${OVER}?person=${id}`))).toMatchObject({ person: { id, name: null }, sums: { all: 0, people: 0 }, results: [], names: [] })
  })

  test('stand beside those of as long a time before, up to the same hour of its last day', async () => {
    const { get } = w
    const { from, to, before, sums } = await get(`${OVER}?days=3`)
    expect([from, to, sums.all]).toEqual(['2027-01-25', '2027-01-27', 5])
    // it is noon, and the two of the 24th were made at noon of their day
    expect(before).toEqual({ from: '2027-01-22', to: '2027-01-24', sums: { all: 0, refused: 0, outdated: 0, people: 0, settings: 0 } })
    await w.clock.advance(HOUR)
    expect((await get(`${OVER}?days=3`)).before.sums).toEqual({ all: 2, refused: 1, outdated: 0, people: 2, settings: 1 })
    // the area is younger than that
    expect((await get(`${OVER}?days=30`)).before).toBeNull()
    // a time that is over is held against the whole of the days before
    expect((await get(`${OVER}?from=2027-01-25&to=2027-01-26`)).before).toMatchObject({ from: '2027-01-23', to: '2027-01-24', sums: { all: 2 } })
  })

  test('a long time has steps of a week or of a month, cut at its ends, and no change twice', async () => {
    const { get } = w
    const weeks = await get(`${OVER}?days=90`)
    expect([weeks.step, weeks.times.at(0), weeks.times.at(-1)]).toMatchObject(['week', { from: '2026-10-30', to: '2026-11-01' }, { from: '2027-01-25', to: '2027-01-27', all: 5 }])
    const months = await get(`${OVER}?days=365`)
    expect([months.step, months.times.length, months.times.at(0), months.times.at(-1)]).toMatchObject(['month', 13, { from: '2026-01-28', to: '2026-01-31' }, { from: '2027-01-01', to: '2027-01-27', all: 8 }])
  })

  test('the page of those that were not done says who decided and why, page by page', async () => {
    const { get, ada, max } = w
    const all = await get(NOT_DONE)
    expect(all.proposals).toMatchObject([
      { name: 'observationDays', result: 'outdated', by: { id: ada.id, name: 'Ada Okoro' }, reason: 'Longer again', decidedReason: null },
      { name: 'observationDays', result: 'refused', by: { id: ada.id }, decidedBy: { id: max.id, name: 'Max Bauer' }, decidedReason: 'Not now' },
    ])
    const first = await get(`${NOT_DONE}?limit=1`)
    const second = await get(`${NOT_DONE}?limit=1&before=${encodeURIComponent(first.next)}`)
    expect([first.proposals.length, [...first.proposals, ...second.proposals], second.next]).toEqual([1, all.proposals, null])
  })

  test('what nobody can ask for is said at its field, on every route', async () => {
    const wrong = async (path: string) => {
      const { status, body } = await call(w.program, w.lea, 'GET', path)
      return [status, body.error?.fields?.[0]?.field]
    }
    for (const path of [OVER, NOT_DONE, LOOKS, LIST]) {
      expect(await wrong(`${path}?from=2027-01-20&to=2027-01-19`), path).toEqual([400, 'from'])
      expect(await wrong(`${path}?from=2027-01-20&days=3`), path).toEqual([400, 'days'])
      expect(await wrong(`${path}?days=0`), path).toEqual([400, 'days'])
      expect(await wrong(`${path}?from=2001-01-01`), path).toEqual([400, 'from'])
      expect(await wrong(`${path}?from=2027-02-30`), path).toEqual([400, 'from'])
    }
    expect(await wrong(`${OVER}?result=won`)).toEqual([400, 'result'])
    expect(await wrong(`${OVER}?name=a%27b`)).toEqual([400, 'name'])
    expect((await call(w.program, w.lea, 'GET', `${NOT_DONE}?before=x`)).status).toBe(400)
  })

  test('nobody of another area sees one of them', async () => {
    const sam = await addPerson(w.program, 'Sam Sales', { sales: ['administrator'] }, { endsAt: new Date(w.clock.now().getTime() + DAY) })
    for (const path of [OVER, NOT_DONE, LOOKS, SEAL]) expect((await call(w.program, sam, 'GET', path)).status, path).toBe(404)
  })
})

describe('worth a look', () => {
  test('requests that somebody may not make: counted by day and caller, never what was asked for', async () => {
    const { t, program, clock, opa, lea, looks } = await world()
    const ask = (who: TestCaller, times: number) => Promise.all(Array.from({ length: times }, () => call(program, who, 'GET', LIST).then(({ status }) => expect(status).toBe(403))))
    const key = await addKey(program, 'finance', 'operator', { endsAt: new Date(clock.now().getTime() + 300 * DAY), name: 'Nightly import' })
    await ask(opa, 9)
    await ask(key, 12)
    expect(await looks()).toMatchObject([{ kind: 'requests', who: { kind: 'access_key', id: key.id, name: 'Nightly import' }, day: '2027-01-15', count: 12, usual: 0, seen: null }])
    await ask(opa, 1)
    expect((await looks()).map(({ who, count }) => [who.name, count]).sort()).toEqual([['Nightly import', 12], ['Omar Pahl', 10]])
    // on the next day it is only so many more than on the worst day before
    await clock.advance(DAY)
    await ask(opa, 30)
    expect((await looks('?days=1')).length).toBe(0)
    await ask(opa, 1)
    expect(await looks('?days=1')).toMatchObject([{ who: { id: opa.id }, count: 31, usual: 10 }])
    // somebody without a sign-in, somebody of another area, and whoever may do it are not counted
    expect((await call(program, lea, 'GET', LIST)).status).toBe(200)
    const rows = await t.owner`select * from refused_requests order by day, caller_kind`
    expect(rows.map(({ caller_id, requests }: { caller_id: string; requests: number }) => [caller_id, requests])).toEqual([[key.id, 12], [opa.id, 10], [opa.id, 31]])
    expect(JSON.stringify(rows)).not.toContain('settings')
    // after 400 days nothing of it is left, with the next one that somebody makes
    await clock.advance(402 * DAY)
    await ask(await addPerson(program, 'Nia', { finance: ['operator'] }), 1)
    expect((await t.owner`select count(*)::int as n from refused_requests`)[0].n).toBe(1)
  })

  test('an access key that rested for 60 days, told once', async () => {
    const { t, program, clock, looks } = await world()
    const ends = { endsAt: new Date(clock.now().getTime() + 300 * DAY) }
    const [often, seldom] = [await addKey(program, 'finance', 'auditor', { ...ends, name: 'Often' }), await addKey(program, 'finance', 'auditor', { ...ends, name: 'Seldom' })]
    const use = async (key: TestCaller) => expect((await call(program, key, 'GET', LIST)).status).toBe(200)
    await use(often)
    await use(seldom)
    await clock.advance(59 * DAY)
    await use(often)
    await clock.advance(2 * DAY)
    await use(often)
    expect(await looks('?days=1')).toEqual([])
    // two programs with the same key at the same moment
    await Promise.all([use(seldom), use(seldom), use(seldom)])
    expect(await looks('?days=1')).toMatchObject([{ kind: 'key', who: { kind: 'access_key', id: seldom.id, name: 'Seldom' }, last: '2027-01-15T11:00:00.000Z', days: 61 }])
    expect((await t.owner`select count(*)::int as n from area_events where type = 'key.used_again'`)[0].n).toBe(1)
  })

  test('three changes of a person that another administrator refused on a day, and not two', async () => {
    const { set, refuse, looks, ada, clock } = await world()
    await set('observationDays', 10)
    for (const days of [20, 30]) await refuse(await set('observationDays', days))
    expect(await looks()).toEqual([])
    await clock.advance(HOUR)
    await refuse(await set('observationDays', 40))
    expect(await looks()).toMatchObject([{ kind: 'refused', who: { id: ada.id, name: 'Ada Okoro' }, day: '2027-01-15', count: 3, at: '2027-01-15T11:00:00.000Z' }])
  })

  test('rights that nobody had before: a role, a key, a setting that allows more; and never one that takes something away', async () => {
    const { program, event, set, agree, looks, ada, max, opa } = await world()
    const key = await addKey(program, 'finance', 'auditor', { name: 'Reports' })
    await event('role.given', { person: opa.id, role: 'approver', source: 'hand', reason: 'Stands in' })
    // what the sign-in service gives comes and goes with every colleague, but for the role that may do everything
    await event('role.given', { person: opa.id, role: 'operator', source: 'group' }, { kind: 'system' })
    await event('role.given', { person: opa.id, role: 'administrator', source: 'group' }, { kind: 'system' })
    await event('role.taken', { person: opa.id, role: 'approver', source: 'hand' })
    await event('key.created', { id: key.id, name: 'Reports', role: 'auditor' })
    await set('observationDays', 30)
    await agree(await set('observationDays', 40))
    const found = (await looks()).map(({ kind, right, what, to, by, count }) => [kind, right, what, to?.name ?? null, by?.name ?? null, count])
    expect(found.toSorted()).toEqual([
      ['right', 'key', 'auditor', 'Reports', 'Ada Okoro', 1], ['right', 'role', 'administrator', 'Omar Pahl', null, 1], ['right', 'role', 'approver', 'Omar Pahl', 'Ada Okoro', 1],
      ['right', 'setting', 'observationDays', null, 'Max Bauer', 1],
    ].toSorted())
    // six of the same role from one person on a day are one line
    for (let n = 0; n < 6; n++) await event('role.given', { person: opa.id, role: 'operator', source: 'hand', reason: 'x' }, { kind: 'person', id: max.id })
    expect((await looks()).filter(({ what }) => what === 'operator')).toMatchObject([{ to: null, by: { id: max.id }, count: 6 }])
    expect(ada.id).not.toBe(max.id)
  })

  test('changes in the night of somebody who does not work then, by the clock of the area, and not in its first week', async () => {
    const { set, looks, clock, ada, max } = await world()
    // 23:30 in Berlin
    await clock.advance(11.5 * HOUR)
    await set('observationDays', 80)
    expect(await looks()).toEqual([])
    await clock.advance(9 * DAY)
    await set('observationDays', 70)
    // past midnight it is the same night
    await clock.advance(2 * HOUR)
    await set('observationDays', 60)
    // 23:00 begins the night, and 22:59 does not
    await clock.advance(21.5 * HOUR - 60_000)
    await set('observationDays', 55, max)
    expect((await looks()).map(({ kind, who, day, count }) => [kind, who.id, day, count])).toEqual([['night', ada.id, '2027-01-24', 2]])
    await clock.advance(60_000)
    await set('observationDays', 50, max)
    expect((await looks())[0]).toMatchObject({ kind: 'night', who: { id: max.id }, day: '2027-01-25', count: 1, at: '2027-01-25T22:00:00.000Z' })
    // somebody with three nights before works at night
    for (let n = 0; n < 3; n++) {
      await clock.advance(DAY)
      await set('observationDays', 49 - n, max)
    }
    expect((await looks()).filter(({ who }) => who.id === max.id).map(({ day }) => day)).toEqual(['2027-01-27', '2027-01-26', '2027-01-25'])
  })

  test('runs that somebody took out as files for the first time in four weeks, and what goes out by itself and stands still', async () => {
    const { t, event, looks, clock, lea, ada } = await world()
    await event('runs.saved', { runs: 40 }, { kind: 'person', id: lea.id })
    await event('runs.saved', { runs: 2 }, { kind: 'person', id: lea.id })
    await event('webhook.switched_off', { webhook: 7, address: 'https://hooks.example.com/in?key=secret-of-the-hook', why: 'failures' }, { kind: 'system' })
    await event('report.not_sent', { report: 'Monthly numbers', why: 'no_mail' }, { kind: 'system' })
    // it takes nothing for an hour
    await t.owner`insert into receivers (name, since, salt) values ('record', ${clock.now()}, ${Buffer.alloc(32, 7)})`
    await event('stop.set', { reason: 'x' })
    expect((await looks()).some(({ of }) => of === 'receiver')).toBe(false)
    await clock.advance(HOUR)
    await event('report.sent', { report: 'Monthly numbers' }, { kind: 'system' })
    const found = await looks()
    expect(found.filter(({ kind }) => kind === 'saved')).toMatchObject([{ who: { id: lea.id, name: 'Lea Sommer' }, count: 2 }])
    expect(found.filter(({ kind }) => kind === 'sending').map(({ of, name, until }) => [of, name, until]).toSorted()).toEqual([['receiver', 'record', null], ['report', 'Monthly numbers', '2027-01-15T12:00:00.000Z'], ['webhook', 'hooks.example.com', null]])
    expect(JSON.stringify(found)).not.toContain('secret-of-the-hook')
    await clock.advance(27 * DAY)
    await event('runs.saved', { runs: 2 }, { kind: 'person', id: lea.id })
    await event('runs.saved', { runs: 2 })
    // what still stands is of every time, also of today alone
    expect((await looks('?days=1')).map(({ kind, who, of }) => [kind, who?.id ?? of]).toSorted()).toEqual([['saved', ada.id], ['sending', 'receiver'], ['sending', 'webhook']])
  })

  test('of a long time only the last 92 days are looked through, and the answer says which', async () => {
    const { get, clock } = await world()
    await clock.advance(200 * DAY)
    expect(await get(LOOKS)).toMatchObject({ from: '2027-05-04', to: '2027-08-03', looks: [], more: 0 })
    expect(await get(`${LOOKS}?days=10`)).toMatchObject({ from: '2027-07-25', to: '2027-08-03' })
  })
})

describe('seen', () => {
  test('by one person, with a note, and it stands in the record; whoever wrote it takes it back, or an administrator', async () => {
    const { program, event, looks, lea, ada, max, opa } = await world()
    const pia = await addPerson(program, 'Pia Paul', { finance: ['auditor'] }, { endsAt: new Date('2027-02-15T00:00:00Z') })
    await event('role.given', { person: opa.id, role: 'approver', source: 'hand', reason: 'Stands in' })
    const [{ id }] = await looks()
    const see = (who: TestCaller, note: string, of = id) => call(program, who, 'POST', `${LOOKS}/seen`, { id: of, note })
    const unsee = (who: TestCaller) => call(program, who, 'POST', `${LOOKS}/unseen`, { id })
    // who may not see them, may not say so
    expect((await see(opa, 'Mine')).status).toBe(403)
    expect((await unsee(lea)).body.error).toMatchObject({ code: 'conflict', reason: 'not_seen' })
    for (const note of ['', '   ', 'x'.repeat(2001)]) expect((await see(lea, note)).status, note.slice(0, 5)).toBe(400)
    // both press at once: one is written, and the other one learns who was first
    const both = await Promise.all([see(lea, 'Asked Ada: for the holidays'), see(pia, 'Fine')])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error).toMatchObject({ reason: 'seen_already' })
    const [{ seen }] = await looks()
    const first = seen.by.id === lea.id ? lea : pia
    const other = first === lea ? pia : lea
    expect(seen).toMatchObject({ by: { kind: 'person', id: first.id }, at: expect.any(String), note: expect.any(String) })
    expect((await unsee(other)).status).toBe(403)
    expect((await unsee(first)).body).toMatchObject({ id, seen: null })
    expect((await looks())[0].seen).toBeNull()
    expect((await see(ada, 'Agreed with Max')).body).toMatchObject({ seen: { by: { name: 'Ada Okoro' }, note: 'Agreed with Max' } })
    expect((await unsee(max)).status).toBe(200)
    const words = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))).toReversed().filter(({ type }) => type.startsWith('look.')).map(({ type, actor }) => [type, 'id' in actor && actor.id])
    expect(words).toEqual([['look.seen', first.id], ['look.unseen', first.id], ['look.seen', ada.id], ['look.unseen', max.id]])
    for (const none of ['right:1:5', 'right:99:99999999999999999999', 'x', `${id}1`]) expect((await see(lea, 'Fine', none)).status, none).toBe(404)
  })

  test('is over when there is far more of it than there was', async () => {
    const { program, looks, opa, lea } = await world()
    const ask = async (times: number) => { for (let n = 0; n < times; n++) await call(program, opa, 'GET', LIST) }
    await ask(10)
    const [{ id }] = await looks()
    await call(program, lea, 'POST', `${LOOKS}/seen`, { id, note: 'An old page' })
    await ask(10)
    expect(await looks()).toMatchObject([{ id, count: 20, seen: { note: 'An old page' } }])
    await ask(1)
    expect(await looks()).toMatchObject([{ id, count: 21, seen: null }])
  })
})

describe('the seal', () => {
  /** An area with a few changes, some of them on a signed list. */
  async function sealed() {
    const w = await world()
    for (const days of [80, 70, 60]) await w.set('observationDays', days)
    const { store, clock, settings } = w.program.runtime
    return { ...w, sign: () => new RecordLists({ store, clock, signer: signersOf(settings.encryptionKeys)[0] }).sign('finance') }
  }
  const now = async (w: World) => {
    const { status, body } = await call(w.program, w.lea, 'POST', SEAL, {})
    expect(status).toBe(200)
    return body
  }

  test('says how much was read and that it is right; an answer holds for ten minutes, and a person can ask anew', async () => {
    const w = await sealed()
    const { clock, get, set, t } = w
    expect(await get(SEAL)).toEqual({ checkedAt: '2027-01-15T11:00:00.000Z', events: 3, notListed: 3, signed: null, changes: 3, broken: null, isNewer: false })
    await set('observationDays', 50)
    await clock.advance(9 * 60_000)
    expect(await get(SEAL)).toMatchObject({ checkedAt: '2027-01-15T11:00:00.000Z', changes: 3 })
    expect(await now(w)).toMatchObject({ checkedAt: '2027-01-15T11:09:00.000Z', events: 4, changes: 4 })
    await t.owner`update area_events set details = details || '{"reason":"another one"}' where area_id = 'finance' and number = 2`
    expect((await get(SEAL)).broken).toBeNull()
    await clock.advance(11 * 60_000)
    expect(await get(SEAL)).toMatchObject({ checkedAt: '2027-01-15T11:20:00.000Z', broken: { what: 'event', number: 2, why: 'changed', at: '2027-01-15T11:00:00.000Z' } })
  })

  test('says the first thing that is not as it was written', async () => {
    const w = await sealed()
    const { t } = w
    const broken = async (): Promise<unknown> => (await now(w)).broken && (({ what, number, why }) => [what, number, why])((await now(w)).broken)
    /** Each is one act of somebody with every right on the database, and is put back. */
    const acts: Array<[string, unknown]> = [
      [`update area_settings set reason = 'Another one' where area_id = 'finance' and number = 2`, ['change', 2, 'changed']],
      [`update area_settings set by_id = approved_by, approved_by = by_id where area_id = 'finance' and number = 99`, null],
      [`delete from area_settings where area_id = 'finance' and number = 1`, ['change', 1, 'changed']],
      [`update area_events set at = at - interval '1 day' where area_id = 'finance' and number = 1`, ['event', 1, 'changed']],
      [`delete from area_events where area_id = 'finance' and number = 3`, ['event', 3, 'missing']],
    ]
    for (const [act, expected] of acts) {
      await t.owner`create table kept_settings as select * from area_settings`
      await t.owner`create table kept_events as select * from area_events`
      await t.owner.unsafe(`set session_replication_role = replica; ${act}`)
      expect([act, await broken()]).toEqual([act, expected])
      await t.owner.unsafe(`delete from area_settings; delete from area_events; insert into area_settings select * from kept_settings; insert into area_events select * from kept_events; drop table kept_settings; drop table kept_events`)
      expect([act, await broken()]).toEqual([act, null])
    }
  })
})

describe('the seal beside the signed lists', () => {
  test('counts what no list covers yet, and finds what was taken away or written anew behind a list', async () => {
    const w = await world()
    const { t, set, program: { runtime: { store, clock, settings } } } = w
    const sign = () => new RecordLists({ store, clock, signer: signersOf(settings.encryptionKeys)[0] }).sign('finance')
    const seal = async () => (await call(w.program, w.lea, 'POST', SEAL, {})).body
    for (const days of [80, 70]) await set('observationDays', days)
    expect(await sign()).toMatchObject({ lists: [1], problems: [] })
    expect(await seal()).toMatchObject({ events: 2, notListed: 0, signed: { number: 1, at: '2027-01-15T11:00:00.000Z' }, broken: null })
    await set('observationDays', 60)
    expect(await seal()).toMatchObject({ events: 3, notListed: 1, broken: null })
    // somebody takes the newest events away and sets the end of the record back
    await t.owner.unsafe(`set session_replication_role = replica; create table kept as select * from area_events; delete from area_events where area_id = 'finance' and number >= 2`)
    expect((await seal()).broken).toMatchObject({ number: 2, what: 'event' })
    await t.owner.unsafe(`delete from area_events; insert into area_events select * from kept`)
    expect((await seal()).broken).toBeNull()
    await t.owner.unsafe(`update record_lists set at = at + interval '1 hour' where area_id = 'finance'`)
    expect((await seal()).broken).toMatchObject({ what: 'list', number: 1, at: null })
  })
})

describe('without the part', () => {
  test('nothing of it is there, nothing is counted, and the list of the changes is as it was', async () => {
    const { t, program, set, get, opa, clock } = await world(['settings'])
    await set('observationDays', 60)
    for (const [method, path, body] of [['GET', OVER], ['GET', NOT_DONE], ['GET', LOOKS], ['GET', SEAL], ['POST', SEAL, {}], ['POST', `${LOOKS}/seen`, { id: 'x', note: 'x' }], ['POST', `${LOOKS}/unseen`, { id: 'x' }]] as const) {
      expect([path, (await call(program, await addPerson(program, 'Ida', { finance: ['administrator'] }), method, path, body)).status]).toEqual([path, 404])
    }
    for (let n = 0; n < 12; n++) await call(program, opa, 'GET', LIST)
    const key = await addKey(program, 'finance', 'auditor', { endsAt: new Date(clock.now().getTime() + 300 * DAY) })
    await clock.advance(100 * DAY)
    expect((await call(program, key, 'GET', LIST)).status).toBe(200)
    expect((await t.owner`select (select count(*) from refused_requests)::int as refused, (select count(*) from area_events where type = 'key.used_again')::int as again`)[0]).toEqual({ refused: 0, again: 0 })
    expect((await get(LIST)).changes).toHaveLength(1)
  })
})
