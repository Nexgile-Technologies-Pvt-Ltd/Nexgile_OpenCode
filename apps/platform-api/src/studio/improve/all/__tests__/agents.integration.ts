/** The page of the findings of all agents, giving a finding to somebody, and who sees what (EVA-8, all/agents.ts, findings.ts, all/audit-view.ts). Needs TEST_DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { StudioAgentFinding, StudioFindingPeople, StudioFindingsAgents, StudioFindingsAudit } from '@nexgile/platform-client'
import { addMember, type Person, uniqueEmail } from '../../../../../test/helpers/two-orgs.ts'
import { REAL_AREA, TEST_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import { DAY_MS, findingsWorld, type FindingsWorld, HOUR_MS, PACKAGE } from '../../__tests__/findings-world.ts'
import type { FlagService } from '../../../../flags/flags.ts'
import { registerFindingLeavers } from '../leavers.ts'

let w: FindingsWorld
let forget: () => void
beforeAll(async () => {
  w = await findingsWorld('findingsall')
  forget = registerFindingLeavers()
}, 180_000)
afterAll(async () => {
  forget?.()
  await w?.close()
})
beforeEach(async () => {
  await w.j.m.w.t.admin`delete from studio_findings`
  await w.anew()
  await w.released()
})

const db = () => w.j.m.w.t.admin
const page = async (query = '', who: Person = w.A.viewer): Promise<StudioFindingsAgents> => StudioFindingsAgents.parse(await w.j.ok(who, 'GET', `/findings/agents${query && `?${query}`}`))
const inPage = async (agent: string | null, query = `projectId=${w.project}`, who?: Person) => (await page(query, who)).agents.find((one) => one.agent === agent)
const give = async (id: string, body: object, who: Person = w.A.editor): Promise<StudioAgentFinding> =>
  StudioAgentFinding.parse(await w.j.ok(who, 'POST', `/projects/${w.project}/improve/findings/${id}/give`, { timeZone: 'UTC', version: (await w.get(id, w.A.owner)).finding.version, ...body }))
const day = (after: number): string => new Date(w.j.m.w.clock.now + after * DAY_MS).toISOString().slice(0, 10)
const refunds = { agent: 'refunds' }
const letters = { agent: 'letters' }

describe('the page', () => {
  test('each agent with its findings, the one with the worst first, and one without any', async () => {
    expect(await page(`projectId=${w.project}`)).toMatchObject({ total: 2, counts: { open: 0, critical: 0 }, agents: [{ agent: 'letters' }, { agent: 'refunds', open: { critical: 0, high: 0, medium: 0, low: 0 }, runs: null, marks: null }] })
    await w.look([w.group('The sum is wrong', [1, 3], refunds, { kind: 'tone' }), w.group('A tool that it may not use', [1], refunds, { kind: 'tool', worst: 'critical' }), w.group('It is rude', [2], letters)])
    const { agents, counts, total, all } = await page(`projectId=${w.project}`)
    expect(agents.map(({ agent }) => agent)).toEqual(['refunds', 'letters'])
    expect(agents[0]).toMatchObject({
      project: { id: w.project }, title: 'Refunds', owner: null, isThere: true, back: 0, proposals: 0, needs: 0, late: 0, mine: 0,
      places: [{ runtime: { id: w.runtime.id, name: 'Finance machine' }, area: REAL_AREA.id, version: '1.0.0', silentSince: null, canLook: true, look: null }], morePlaces: 0,
    })
    expect(Object.values(agents[0]!.open).reduce((a, b) => a + b)).toBe(2)
    expect(agents[0]!.open.critical).toBe(1)
    expect(agents[0]!.places[0]!.lookedAt).not.toBeNull()
    expect([counts.open, counts.critical, total]).toEqual([3, 1, 2])
    expect(all).toBeGreaterThanOrEqual(2)
  })

  test('filters leave the agents that have such a finding, and the numbers go with them', async () => {
    await w.look([w.group('A tool that it may not use', [1], refunds, { kind: 'tool', worst: 'critical' }), w.group('It is rude', [2], letters, { kind: 'tone', worst: 'low' })])
    const of = async (query: string) => (await page(`projectId=${w.project}&${query}`)).agents.map(({ agent }) => agent)
    expect(await of('severity=critical')).toEqual(['refunds'])
    expect(await of('severity=critical,low')).toEqual(['refunds', 'letters'])
    expect(await of('kind=tone')).toEqual(['letters'])
    expect(await of('kind=tone&severity=critical')).toEqual([])
    expect(await of('q=LETT')).toEqual(['letters'])
    expect(await of('only=critical')).toEqual(['refunds'])
    expect(await of('only=open')).toEqual(['refunds', 'letters'])
    expect(await of('only=mine')).toEqual([])
    expect((await page(`projectId=${w.project}&only=critical`)).counts).toMatchObject({ open: 2, critical: 1 })
    expect((await page(`projectId=${crypto.randomUUID()}`)).agents).toEqual([])
    for (const query of ['severity=worst', 'kind=x', 'only=all', 'after=-1', 'owner=somebody', 'timeZone=Mars/Base', 'unitId=1', 'more=1']) await w.j.refused(w.A.viewer, 'GET', `/findings/agents?${query}`, undefined, 400, 'validation_failed')
  })

  test('a unit and whoever answers for an agent are filters too, and a unit without agents is empty', async () => {
    const unit = async (name: string): Promise<string> => (await w.j.ok(w.A.owner, 'POST', '/units', { name, parentId: null }, 201)).unit.id
    const [finance, empty] = [await unit('Finance of all'), await unit('Nobody works here')]
    await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/unit`, { unitId: finance, was: null })
    await w.j.ok(w.A.owner, 'POST', '/registry/notes', { agents: [{ projectId: w.project, agent: 'refunds', revision: 0 }], owner: { kind: 'person', id: w.A.editor.userId } })
    const { agents, units, owners, hasNobody } = await page(`unitId=${finance}`, w.A.owner)
    expect(agents.map(({ agent, unit: one }) => [agent, one?.name])).toEqual([['letters', 'Finance of all'], ['refunds', 'Finance of all']])
    expect(units.map(({ name }) => name)).toContain('Finance of all')
    expect(owners).toMatchObject([{ kind: 'person', id: w.A.editor.userId }])
    expect(hasNobody).toBe(true)
    expect((await page(`unitId=${empty}`, w.A.owner)).agents).toEqual([])
    expect((await page(`projectId=${w.project}&owner=person:${w.A.editor.userId}`, w.A.owner)).agents.map(({ agent }) => agent)).toEqual(['refunds'])
    // the list of the findings themselves takes the same two
    await w.look([w.group('The sum is wrong', [1], refunds), w.group('It is rude', [2], letters)])
    const listed = async (query: string): Promise<string[]> => [...new Set((await w.list(query, w.A.owner)).findings.map(({ agent }) => agent ?? '-'))].sort()
    expect(await listed(`unitId=${finance}`)).toEqual(['letters', 'refunds'])
    expect(await listed(`unitId=${empty}`)).toEqual([])
    expect(await listed(`projectId=${w.project}&owner=person:${w.A.editor.userId}`)).toEqual(['refunds'])
    expect(await listed(`projectId=${w.project}&owner=nobody`)).toEqual(['letters'])
    expect(await listed(`projectId=${w.project}&owner=person:${w.A.viewer.userId}`)).toEqual([])
    // Victor is in no person of the unit, so its project is shut to them, and so is every number of it
    const others = await page('')
    expect(others.agents.filter(({ project }) => project.id === w.project)).toEqual([])
    expect(JSON.stringify(others)).not.toContain('Finance of all')
  })

  test('an agent in two Runtimes with two versions, one of them silent, is one line that says both', async () => {
    const other = await w.j.runtime('Second machine', { link: 14, areas: [{ ...REAL_AREA, id: 'finance-2', active: [{ package: PACKAGE, version: '1.1.0', digest: 'b'.repeat(64) }] }, { ...TEST_AREA }] })
    await w.released('1.1.0', { digest: 'b'.repeat(64) })
    try {
      w.j.m.w.clock.now += 2 * HOUR_MS
      await w.runtime.news()
      const { places } = (await inPage('refunds'))!
      expect(places.map(({ runtime, area, version, canLook }) => [runtime.name, area, version, canLook])).toEqual([['Finance machine', 'finance', '1.0.0', true], ['Second machine', 'finance-2', '1.1.0', false]])
      expect(places[0]!.silentSince).toBeNull()
      expect(Date.parse(places[1]!.silentSince!)).toBeLessThan(w.j.m.w.clock.now - HOUR_MS)
    } finally {
      await w.j.ok(w.A.owner, 'DELETE', `/runtimes/${other.id}`, undefined, 204)
    }
  })

  test('an agent that was deleted stays as long as one of its findings, and says that it is gone', async () => {
    await w.look([w.group('It is rude', [2], letters)])
    const { version } = await w.j.files(w.project)
    await w.j.ok(w.A.editor, 'POST', `/projects/${w.project}/versions`, { base: version, message: '', files: [], deleted: ['agents/letters.yaml'] })
    expect(await inPage('letters')).toMatchObject({ isThere: false, places: [{ canLook: false }] })
    expect((await inPage('refunds'))!.isThere).toBe(true)
    // the whole project goes, which it cannot while a Runtime may work with its release: none of it is on the page
    await db()`update studio_releases set state = 'taken_back', taken_back_at = now(), taken_back_words = 'x' where project_id = ${w.project}`
    await w.j.ok(w.A.owner, 'DELETE', `/projects/${w.project}`, undefined, 204)
    expect((await page(`projectId=${w.project}`)).agents).toEqual([])
  })

  test('the look of an agent, whoever set it, and one that somebody began', async () => {
    await w.set({ every: 'day', afterLow: 5 })
    expect((await inPage('refunds'))!.places[0]).toMatchObject({ look: { isOn: true, every: 'day', isLooking: false, problem: null, limitId: null }, lookedAt: null })
    await w.round()
    expect((await inPage('refunds'))!.places[0]!.look).toMatchObject({ isLooking: true })
    expect((await inPage('letters'))!.places[0]!.look).toBeNull()
  })
})

describe('somebody looks after a finding', () => {
  const one = async () => {
    await w.look([w.group('The sum is wrong', [1, 3], refunds)])
    return (await w.finding('The sum is wrong')).finding
  }

  test('with a day and a note, and the history says all of it', async () => {
    const { id } = await one()
    const given = await give(id, { to: w.A.viewer.userId, until: day(7), note: 'Look at the form of January first.' })
    expect(given).toMatchObject({ givenTo: { id: w.A.viewer.userId }, until: day(7) })
    const { events } = await w.get(id)
    expect(events[0]).toMatchObject({ what: 'given', to: { id: w.A.viewer.userId }, until: day(7), why: 'Look at the form of January first.', by: { id: w.A.editor.userId } })
    expect(await inPage('refunds')).toMatchObject({ mine: 1, late: 0 })
    expect((await inPage('refunds', `projectId=${w.project}`, w.A.editor))!.mine).toBe(0)
    expect((await w.list(`projectId=${w.project}&mine=yes`)).findings.map((f) => f.id)).toEqual([id])
    // the day is over
    w.j.m.w.clock.now += 8 * DAY_MS
    await db()`update user_sessions set idle_expires_at = ${new Date(w.j.m.w.clock.now + DAY_MS)}, absolute_expires_at = ${new Date(w.j.m.w.clock.now + DAY_MS)}`
    expect(await inPage('refunds')).toMatchObject({ late: 1 })
    expect((await w.list(`projectId=${w.project}&late=yes`)).findings.map((f) => f.id)).toEqual([id])
    // nobody any more
    expect(await give(id, { to: null, until: null })).toMatchObject({ givenTo: null, until: null })
    expect((await w.get(id)).events[0]).toMatchObject({ what: 'given', to: null, until: null })
    // the record has both, and no word of the note
    expect([...await db()`select actor_id::text as by, details from audit_events where org_id = ${w.org} and action = 'studio.finding.given' and details->>'findingId' = ${id} order by id`]).toEqual([
      { by: w.A.editor.userId, details: { findingId: id, to: w.A.viewer.userId, until: day(-1), hasNote: true } }, { by: w.A.editor.userId, details: { findingId: id, to: null, until: null, hasNote: false } },
    ])
  })

  test('a note alone, and the same twice changes nothing more', async () => {
    const { id } = await one()
    await give(id, { note: 'I ask the shop.' })
    expect((await w.get(id)).events[0]).toMatchObject({ what: 'note', why: 'I ask the shop.' })
    const { version } = await give(id, { to: w.A.editor.userId })
    const before = (await w.get(id)).events.length
    expect((await give(id, { to: w.A.editor.userId, version: 1 })).version).toBe(version)
    expect((await w.get(id)).events).toHaveLength(before)
  })

  test('not to somebody who does not see it, not for a day that is over, and not by somebody who only looks', async () => {
    const { id } = await one()
    const { version } = await give(id, { note: 'I ask the shop.' })
    const at = `/projects/${w.project}/improve/findings/${id}/give`
    const over = { timeZone: 'UTC', version }
    const wrong = (body: object, who = w.A.editor, status = 400, code = 'validation_failed') => w.j.refused(who, 'POST', at, { ...over, ...body }, status, code)
    await wrong({ to: w.j.m.c.members.B.owner.userId })
    await wrong({ to: crypto.randomUUID() })
    await wrong({ until: day(-1) })
    await wrong({ until: 'tomorrow' })
    await wrong({ note: 'x'.repeat(5_000) })
    await wrong({ to: w.A.viewer.userId, timeZone: 'Mars/Base', until: day(1) })
    await wrong({})
    await wrong({ more: 1, note: 'x' })
    await wrong({ note: 'x' }, w.A.viewer, 403, 'forbidden')
    await wrong({ note: 'x', version: version - 1 }, w.A.editor, 409, 'conflict')
    expect((await w.get(id)).events.map(({ what }) => what)).toEqual(['note', 'severity', 'opened'])
    // where the person is, it is still that day
    w.j.m.w.clock.now = Date.parse(`${day(0)}T23:30:00Z`)
    await db()`update user_sessions set idle_expires_at = ${new Date(w.j.m.w.clock.now + DAY_MS)}, absolute_expires_at = ${new Date(w.j.m.w.clock.now + DAY_MS)}`
    expect(await give(id, { until: day(0), timeZone: 'America/Los_Angeles' })).toMatchObject({ until: day(0) })
    await wrong({ until: day(0), timeZone: 'Asia/Tokyo', version: version + 1 })
    // a member who may see all others, but not this project
    await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
    const refused = await w.j.refused(w.A.owner, 'POST', at, { ...over, version: version + 1, to: w.A.viewer.userId }, 400, 'validation_failed')
    expect(refused.details).toEqual([{ path: 'body.to', message: 'is nobody who sees this project' }])
  })

  test('the people who can get it are those who see the project', async () => {
    const people = async (q: string) => StudioFindingPeople.parse(await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve/people?q=${encodeURIComponent(q)}`)).people.map(({ id }) => id)
    expect(await people('')).toEqual(expect.arrayContaining([w.A.editor.userId, w.A.viewer.userId, w.A.owner.userId]))
    await w.j.ok(w.A.owner, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
    const inside = await w.j.ok(w.A.owner, 'GET', `/projects/${w.project}/improve/people?q=`)
    expect(StudioFindingPeople.parse(inside).people.map(({ id }) => id)).not.toContain(w.A.viewer.userId)
  })

  test('whoever leaves the organisation looks after nothing any more', async () => {
    const { id } = await one()
    const gone = await w.j.m.w.signIn(uniqueEmail('gone'))
    await addMember(w.j.m.w, w.org, gone, 'editor')
    await give(id, { to: gone.userId, until: day(3) })
    const left = await w.j.m.w.call(w.A.owner, 'DELETE', `/api/v1/orgs/${w.org}/members/${gone.userId}`)
    expect([left.status, left.text]).toEqual([204, expect.any(String)])
    const { finding, events } = await w.get(id)
    expect(finding).toMatchObject({ givenTo: null, until: day(3) })
    expect(events[0]).toMatchObject({ what: 'given', to: null, by: null })
  })
})

describe('who sees what', () => {
  test('no word and no number of a project that is shut, and all of it for an auditor without a word', async () => {
    await w.look([w.group('The sum of the secret form is wrong', [1, 3], refunds, { worst: 'critical' })])
    const { id } = (await w.finding('The sum of the secret form is wrong')).finding
    await give(id, { note: 'A secret note' })
    const before = await page()
    await w.j.ok(w.A.editor, 'PUT', `/projects/${w.project}/access`, { access: 'people', was: 'everyone' })
    const after = await page()
    expect(after.all).toBe(before.all - 2)
    expect(after.counts).toMatchObject({ open: 0, critical: 0 })
    expect(JSON.stringify(after)).not.toContain(w.project)
    await w.j.refused(w.A.viewer, 'GET', `/projects/${w.project}/improve/people?q=`, undefined, 404, 'not_found')
    await w.j.refused(w.A.viewer, 'POST', `/projects/${w.project}/improve/findings/${id}/give`, { note: 'x', timeZone: 'UTC', version: 1 }, 403, 'forbidden')
    // an Admin who is no person of the project
    expect((await page('', w.A.admin)).agents.filter(({ project }) => project.id === w.project)).toEqual([])
    const audit = StudioFindingsAudit.parse(await w.j.ok(w.A.admin, 'GET', `/findings/audit?projectId=${w.project}`))
    expect(audit).toMatchObject({ total: 1, isMore: false, findings: [{ id, project: { id: w.project }, agent: 'refunds', kind: 'value', severity: 'critical', state: 'new', cases: 4 }] })
    const file = await w.j.call(w.A.admin, 'GET', '/findings/audit/csv')
    const { text } = file
    expect([file.status, file.headers.get('content-type')]).toEqual([200, 'text/csv; charset=utf-8'])
    expect(text).toContain(id)
    const { text: here } = await w.j.call(w.A.admin, 'GET', '/findings/audit/csv?timeZone=Asia/Kolkata')
    const times = (one: string, like: RegExp): string[] => one.match(like) ?? []
    const inUtc = times(text, /\d{4}-\d\d-\d\dT[\d:.]+Z/g)
    expect(inUtc).toHaveLength(3)
    expect(times(here, /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g)).toEqual(inUtc.map((at) => new Date(Date.parse(at) + 5.5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')))
    expect(here.split('\r\n')[0]!.match(/\(Asia\/Kolkata\)/g)).toHaveLength(4)
    for (const told of [JSON.stringify(audit), text]) expect(told).not.toMatch(/secret/i)
    expect([...await db()`select details from audit_events where org_id = ${w.org} and action = 'studio.findings.exported'`]).toEqual([{ details: { what: 'audit', lines: 1 } }, { details: { what: 'audit', lines: 1 } }])
    for (const who of [w.A.viewer, w.A.editor]) await w.j.refused(who, 'GET', '/findings/audit', undefined, 403, 'forbidden')
  })

  test('an auditor turns the pages, and each finding is there once', async () => {
    await w.look(Array.from({ length: 7 }, (_, nth) => w.group(`Mistake ${nth}`, [nth + 1], refunds)))
    const seen: string[] = []
    for (let after = ''; ; ) {
      const { findings, isMore, total } = StudioFindingsAudit.parse(await w.j.ok(w.A.owner, 'GET', `/findings/audit?limit=3${after}`))
      expect(total).toBe(7)
      seen.push(...findings.map(({ id }) => id))
      if (!isMore) break
      after = `&after=${findings.at(-1)!.id}`
    }
    expect([seen.length, new Set(seen).size]).toEqual([7, 7])
    // somebody closes the last one of a page while it is read: the next page goes on behind it and does not begin again
    const open = async (after: string) => StudioFindingsAudit.parse(await w.j.ok(w.A.owner, 'GET', `/findings/audit?state=new&limit=3${after}`))
    await w.say(seen[2]!, { state: 'dismissed', why: 'We do it like that.' })
    const next = await open(`&after=${seen[2]}`)
    expect([next.findings.map(({ id }) => id), next.total, next.isMore]).toEqual([seen.slice(3, 6), 6, true])
    // behind the last one there is nothing, and there are still six
    expect(await open(`&after=${seen[6]}`)).toMatchObject({ findings: [], total: 6, isMore: false })
  })

  test('of another organisation nothing, not even that it is there', async () => {
    const { B } = w.j.m.c.members
    await w.look([w.group('The sum is wrong', [1], refunds)])
    const { id } = (await w.finding('The sum is wrong')).finding
    for (const rest of ['/findings/agents', '/findings/audit', '/findings/report', '/findings/told', `/projects/${w.project}/improve/people?q=`]) {
      const answer = await w.j.call(B.owner, 'GET', rest)
      expect([rest, answer.status]).toEqual([rest, 404])
    }
    const own = await w.j.call(B.owner, 'GET', '/findings/agents', undefined, w.j.m.c.orgB.id)
    expect([own.status, own.body.all, own.body.counts.open]).toEqual([200, 0, 0])
    const given = await w.j.call(B.owner, 'POST', `/projects/${w.project}/improve/findings/${id}/give`, { note: 'x', timeZone: 'UTC', version: 1 }, w.j.m.c.orgB.id)
    expect(given.status).toBe(404)
  })
})

test('with the switch off there is no such page', async () => {
  const { flags } = w.j.m.w.deps
  const firstDisabled = flags.firstDisabled.bind(flags)
  flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
  try {
    for (const rest of ['/findings/agents', '/findings/report', '/findings/told', '/findings/audit']) expect((await w.j.call(w.A.owner, 'GET', rest)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.gaps.qua' } })
  } finally {
    flags.firstDisabled = firstDisabled
  }
})
