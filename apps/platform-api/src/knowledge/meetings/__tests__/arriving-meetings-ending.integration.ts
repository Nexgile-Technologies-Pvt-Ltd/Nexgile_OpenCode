/**
 * When something stands in the way of a meeting, or is over (KNW-6, #1945): a paused connection, one that is deleted, the switch, what a
 * company or a project does not allow, the limits, a person who loses their right or leaves, and what stands about it afterwards: at the file
 * and in the audit log.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ARRIVING_MEETING_LIMITS, type KnowledgeConnection, MeetingsDisconnected, type MeetingConnectionKind } from '@nexgile/platform-client'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { A, P, project, w } from '../../__tests__/sync-world.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { arrivingMeetingsPart } from '../export.ts'
import { lookForDue } from '../look.ts'
import {
  app, at, call, came, CARLA, choose, closeMeetingsWorld, connect, DAY, expectNoWord, fakes, held, HOUR, inbox, later, look, mia, mine, MINUTE, namesCame, nothingThere, off, ok, openMeetingsWorld, pass, PLACES, readings, refusal, server, shop, signedIn,
} from './meetings-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openMeetingsWorld('km-ending'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(nothingThere)
afterEach(() => {
  look.knowledge.config = DEFAULT_KNOWLEDGE_CONFIG
  expectNoWord(['Weekly', 'Carla', 'customer.test', 'refund', 'made-up-meetings-secret'])
})

let connection: KnowledgeConnection
const words = (over: object = {}) => ({ kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false, ...over }) as Parameters<typeof choose>[1]
async function ready(kind: MeetingConnectionKind = 'teams_meetings', over: object = {}) {
  connection = await connect(kind)
  expect(await signedIn(P.editor, connection)).toBe('ok')
  const choice = ok(await choose(P.editor, words(over)), 201)
  await pass(1)
  return { place: fakes[PLACES[kind]], choice }
}
const arrivals = async () =>
  ((await w.t.admin`select user_id, name, url, file_id, state from meeting_arrivals where org_id = ${A} order by user_id = ${mia.userId}, id`) as Array<Record<string, string | null>>).map((r) => [r.user_id, r.name, r.url && 'url', r.file_id, r.state])
const recent = async () => (await mine(P.editor)).recent.map((m) => [m.name, m.state, m.reason])
const audits = async (action: string) => (await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string | null; details: Record<string, unknown> }>
const role = (userId: string, as: 'viewer' | 'editor') =>
  w.t.db.withOrg(A, (tx) => putMember(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, userId, as), { userId: P.owner.userId })

describe('the connection', () => {
  test('paused: nothing is asked and nothing chosen; it can still be stopped; resumed, everything of the time between comes', async () => {
    const { place } = await ready()
    held(place, 'Weekly one')
    await pass(12)
    ok(await call(P.admin, 'POST', `/knowledge-connections/${connection.id}/pause`))
    server.forget()
    held(place, 'Weekly two')
    await pass(75)
    expect(server.requests).toBe(0)
    expect(await came()).toHaveLength(1)
    expect((await mine(P.editor)).places).toMatchObject([{ state: 'paused' }])
    expect(refusal(await choose(P.editor, words({ words: 'shop' })))).toEqual([409, 'conflict', 'connection_paused'])
    expect(refusal(await call(P.editor, 'GET', `${at()}/series/${connection.id}`))).toEqual([409, 'conflict', 'connection_paused'])
    ok(await call(P.admin, 'POST', `/knowledge-connections/${connection.id}/resume`))
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly one', 'Meetings/Weekly two'])
  })

  test('deleted: the choices and the sign-ins go with it, the files stay', async () => {
    const { place } = await ready()
    held(place, 'Weekly')
    await pass(12)
    ok(await call(P.admin, 'DELETE', `/knowledge-connections/${connection.id}?copies=keep`), 204)
    server.forget()
    held(place, 'Weekly again')
    await pass(75)
    expect(server.requests).toBe(0)
    expect(await mine(P.editor)).toMatchObject({ places: [], choices: [], waiting: [] })
    expect(await namesCame()).toEqual(['Meetings/Weekly'])
    for (const table of ['meeting_choices', 'connected_system_people']) expect([table, (await w.t.admin`select 1 from ${w.t.admin(table)} where org_id = ${A}`).length]).toEqual([table, 0])
  })

  test('the switch is off: the page says so, nothing is asked, and everything can be stopped', async () => {
    const { place, choice } = await ready()
    held(place, 'Weekly')
    await pass(12)
    const { meetings } = look.connections
    look.connections.meetings = () => false
    try {
      server.forget()
      held(place, 'Weekly two')
      for (let i = 0; i < 12; i++) {
        w.clock.now += MINUTE
        expect(await lookForDue(look)).toBe(0)
      }
      expect(server.requests).toBe(0)
      const seen = ok(await call(P.editor, 'GET', at(), undefined, { on: off }))
      expect(seen).toMatchObject({ enabled: false, choices: [{ id: choice.id, meetings: 1 }], places: [{ signIn: 'done' }] })
      for (const [method, path, body] of [['POST', `${at()}/choices`, words({ words: 'shop' })], ['GET', `${at()}/series/${connection.id}`], ['PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: true }], ['POST', `/meeting-accounts/${connection.id}/sign-in`]] as const) {
        const refused = await call(P.editor, method, path, body, { on: off })
        expect([path, refused.status, refused.body.error.code]).toEqual([path, 403, 'feature_disabled'])
      }
      ok(await call(P.editor, 'DELETE', `${at()}/choices/${choice.id}`, undefined, { on: off }), 204)
      expect(MeetingsDisconnected.parse(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=keep`, undefined, { on: off })))).toEqual({ deleted: 0, kept: 1 })
      expect(await came()).toHaveLength(1)
    } finally {
      look.connections.meetings = meetings
    }
  })
})

describe('what stands in the way', () => {
  // SWI-3 (#2273): once the company allows it, the one from before comes too; without the names of who spoke: arriving-meetings-failing.integration.ts
  test('Teams: programs get no transcripts there', async () => {
    const { place } = await ready()
    place.rule = 'GraphAccessToTranscriptsDisabled'
    held(place, 'Weekly')
    await pass(12)
    expect(await recent()).toEqual([['Weekly', 'refused', 'not_allowed_there']])
    expect(await came()).toEqual([])
    place.rule = null
    held(place, 'Weekly two')
    await pass(12)
    expect((await namesCame()).sort()).toEqual(['Meetings/Weekly', 'Meetings/Weekly two'])
  })

  test('deleted for good here: the same meeting is not copied again', async () => {
    const { place } = await ready()
    held(place, 'Weekly')
    await pass(12)
    const [file] = await came()
    ok(await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge/${file!.id}/legal-deletion`, undefined, { 'idempotency-key': crypto.randomUUID() }), 201)
    expect(await signedIn(mia, connection)).toBe('ok')
    await w.t.admin`delete from meeting_arrivals where org_id = ${A}`
    await w.t.admin`update connected_system_people set looked_to = null, next_look_at = ${new Date(w.clock.now)} where org_id = ${A}`
    await w.t.admin`delete from knowledge_meetings where org_id = ${A}`
    await pass(12)
    expect(await recent()).toEqual([['Weekly', 'refused', 'deleted_for_good']])
    expect(await came()).toEqual([])
  })

  test('deleted for good here: it does not come for one person alone either, and no list keeps its name', async () => {
    const { place } = await ready()
    expect(await signedIn(mia, connection)).toBe('ok')
    ok(await choose(mia, words({ isPrivate: true })), 201)
    await pass(1)
    held(place, 'Weekly')
    await pass(12)
    const [file] = await came()
    // the copy that somebody keeps for themselves is theirs, and stays (docs/specs/removed-files.md)
    const kept = (await mine(mia)).recent[0]!
    ok(await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge/${file!.id}/legal-deletion`, undefined, { 'idempotency-key': crypto.randomUUID() }), 201)
    expect(await arrivals()).toEqual([[P.editor.userId, '-', null, null, 'taken'], [mia.userId, 'Weekly', 'url', kept.fileId, 'taken']])
    expect(await mine(P.editor)).toMatchObject({ choices: [{ meetings: 0 }], recent: [] })
    expect(await mine(mia)).toMatchObject({ choices: [{ meetings: 1 }], recent: [{ id: kept.id }] })
    // it is found again there, and by the same choice
    await w.t.admin`delete from meeting_arrivals where org_id = ${A} and user_id = ${mia.userId}`
    await w.t.admin`update connected_system_people set looked_to = null, next_look_at = ${new Date(w.clock.now)} where org_id = ${A}`
    await pass(12)
    expect((await mine(mia)).recent.map((m) => [m.name, m.state, m.reason, m.fileId])).toEqual([['Weekly', 'refused', 'deleted_for_good', null]])
    expect(await came()).toEqual([])
  })

  test('deleted by hand: the list of its person forgets the name, also of what they had for themselves, and it does not come again', async () => {
    const { place } = await ready('zoom_meetings', { isPrivate: true })
    held(place, 'Weekly')
    await pass(12)
    const { fileId } = (await mine(P.editor)).recent[0]!
    const area = ((await w.t.admin`select project_id as id from knowledge_files where id = ${fileId}`) as Array<{ id: string }>)[0]!.id
    const { deletion } = ok(await call(P.editor, 'POST', `/knowledge-places/${area}/tree/deletions`, { item: { fileId }, counts: { pages: 0, files: 1, folders: 0 } }), 201)
    // it can be brought back: until then it is not here, and its name waits with it
    expect(await mine(P.editor)).toMatchObject({ choices: [{ meetings: 0 }], recent: [] })
    ok(await call(P.editor, 'POST', `/knowledge-places/${area}/tree/deletions/${deletion.id}/restore`, {}))
    expect(await mine(P.editor)).toMatchObject({ choices: [{ meetings: 1 }], recent: [{ name: 'Weekly', fileId }] })
    const again = ok(await call(P.editor, 'POST', `/knowledge-places/${area}/tree/deletions`, { item: { fileId }, counts: { pages: 0, files: 1, folders: 0 } }), 201)
    ok(await call(P.editor, 'DELETE', `/knowledge-places/${area}/tree/deletions/${again.deletion.id}`), 204)
    expect((await arrivals()).map(([, name, series, , state]) => [name, series, state])).toEqual([['-', null, 'taken']])
    await w.t.admin`update connected_system_people set looked_to = null, next_look_at = ${new Date(w.clock.now)} where org_id = ${A}`
    await pass(12)
    expect(await mine(P.editor)).toMatchObject({ choices: [{ meetings: 0 }], recent: [] })
  })

  test('the project has as many files as it may have', async () => {
    const { place } = await ready()
    held(place, 'Weekly one')
    await pass(12)
    look.knowledge.config = { ...DEFAULT_KNOWLEDGE_CONFIG, projectMaxFiles: 0 }
    held(place, 'Weekly two')
    await pass(12)
    expect(await recent()).toContainEqual(['Weekly two', 'refused', 'project_full'])
    expect(await namesCame()).toEqual(['Meetings/Weekly one'])
  })

  test(`more than ${ARRIVING_MEETING_LIMITS.perPersonDay} meetings of one person in a day`, async () => {
    const { place } = await ready()
    await w.t.admin`insert into meeting_arrivals ${w.t.admin(
      Array.from({ length: ARRIVING_MEETING_LIMITS.perPersonDay }, (_, i) => ({ id: Bun.randomUUIDv7(), org_id: A, user_id: P.editor.userId, project_id: shop, connection_id: connection.id, external_id: `made-up-${i}`, ref: '{}', name: 'Before', started_at: new Date(w.clock.now - 2 * HOUR), ended_at: new Date(w.clock.now - HOUR), state: 'taken', is_private: false, agreed_at: new Date(w.clock.now - 2 * HOUR), found_at: new Date(w.clock.now - HOUR), changed_at: new Date(w.clock.now - HOUR) })),
    )}`
    held(place, 'Weekly')
    await pass(12)
    expect(await recent()).toEqual([['Weekly', 'refused', 'too_many']])
    // the day after there is room again
    await later(DAY)
    held(place, 'Weekly two')
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly two'])
  })
})

describe('the person', () => {
  test('may add no more files: nothing comes, they still find and stop their choice, and with the right again it goes on', async () => {
    const { place, choice } = await ready()
    await role(P.editor.userId, 'viewer')
    try {
      held(place, 'Weekly')
      await pass(12)
      expect(await came()).toEqual([])
      expect(await recent()).toEqual([['Weekly', 'refused', 'may_not_add']])
      expect((await mine(P.editor)).choices).toMatchObject([{ id: choice.id }])
    } finally {
      await role(P.editor.userId, 'editor')
    }
    held(place, 'Weekly two')
    await pass(12)
    expect(await namesCame()).toEqual(['Meetings/Weekly two'])
    await role(P.editor.userId, 'viewer')
    try {
      ok(await call(P.editor, 'DELETE', `${at()}/choices/${choice.id}`), 204)
    } finally {
      await role(P.editor.userId, 'editor')
    }
  })

  test('is taken out of the project: nothing comes, and no address says that it is there', async () => {
    connection = await connect('teams_meetings')
    const place = fakes.teams
    expect(await signedIn(mia, connection)).toBe('ok')
    const choice = ok(await choose(mia, words()), 201)
    await pass(1)
    await w.t.admin`delete from spec_project_members where org_id = ${A} and project_id = ${project} and user_id = ${mia.userId}`
    try {
      held(place, 'Weekly')
      await pass(12)
      expect(await came()).toEqual([])
      expect((await call(mia, 'GET', at())).status).toBe(404)
      // stopping works also then
      ok(await call(mia, 'DELETE', `${at()}/choices/${choice.id}`), 204)
    } finally {
      await role(mia.userId, 'editor')
    }
  })

  test('leaves the organisation: their sign-in and choices go, what they brought stays with the name of who agreed', async () => {
    connection = await connect('teams_meetings')
    const place = fakes.teams
    expect(await signedIn(mia, connection)).toBe('ok')
    ok(await choose(mia, words({ outsideKnow: true })), 201)
    await pass(1)
    held(place, 'Weekly', { with: [CARLA], by: { name: 'Mia Member', address: mia.email } })
    await pass(12)
    const [file] = await came()
    const seen = ok(await call(P.owner, 'GET', `/knowledge/${file!.id}`)).file
    expect(seen.meeting).toMatchObject({ kind: 'teams_meetings', agreedBy: mia.userId, outsideKnew: true })
    expect(Date.parse(seen.meeting.agreedAt)).toBeLessThan(Date.parse(seen.meeting.endedAt))
    ok(await call(P.owner, 'DELETE', `/members/${mia.userId}`), 204)
    held(place, 'Weekly two', { by: { name: 'Mia Member', address: mia.email } })
    await pass(12)
    for (const table of ['meeting_choices', 'meeting_arrivals', 'connected_system_people']) expect([table, (await w.t.admin`select 1 from ${w.t.admin(table)} where org_id = ${A} and user_id = ${mia.userId}`).length]).toEqual([table, 0])
    expect(await came()).toHaveLength(1)
    expect(ok(await call(P.owner, 'GET', `/knowledge/${file!.id}`)).file.meeting).toMatchObject({ kind: 'teams_meetings', outsideKnew: true })
  })
})

test('the audit log says who agreed and when, and names no meeting and nobody in it', async () => {
  const before = { chosen: (await audits('specs.knowledge.meetings_chosen')).length, arrived: (await audits('specs.knowledge.meeting_arrived')).length }
  const { place, choice } = await ready('teams_meetings', { outsideKnow: true })
  held(place, 'Weekly', { with: [CARLA] })
  await pass(12)
  ok(await call(P.editor, 'PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: false }))
  ok(await call(P.editor, 'PATCH', `${at()}/choices/${choice.id}`, { outsideKnow: false }))
  ok(await call(P.editor, 'DELETE', `${at()}/choices/${choice.id}`), 204)
  const chosen = (await audits('specs.knowledge.meetings_chosen')).slice(before.chosen)
  expect(chosen.map((r) => [r.actor_id, r.details.what, r.details.outside_know])).toEqual([[P.editor.userId, 'chosen', true], [P.editor.userId, 'changed', false], [P.editor.userId, 'stopped', false]])
  const arrived = (await audits('specs.knowledge.meeting_arrived')).slice(before.arrived)
  expect(arrived.map((r) => r.details)).toEqual([{ project_id: project, kind: 'teams_meetings', agreed_at: choice.everyoneKnowsAt, outside: 1, private: false }])
  expect(JSON.stringify([chosen, arrived])).not.toMatch(/weekly|Carla|customer/i)
  expect(readings).toHaveLength(1)
  expect(await inbox(P.editor)).toEqual([])
})

test("a person's own export has what they chose and what became of each meeting, and nobody from outside by name", async () => {
  const { place } = await ready('google_meet', { isPrivate: true })
  const start = w.clock.now
  held(place, 'Weekly', { series: 'weekly' })
  held(place, 'Weekly with a customer', { with: [CARLA] })
  await pass(12)
  const exportOf = async (who: { userId: string }) => {
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const ctx = { db: w.t.db, userId: who.userId, archive: { addRedactedJson: (name: string, body: unknown) => void (files[name] = body) }, count: (what: string, n: number) => void (counts[what] = n) }
    await arrivingMeetingsPart(ctx as unknown as ExportPartContext)
    return { files, counts }
  }
  const own = await exportOf(P.editor)
  expect(own.counts).toEqual({ meeting_choices: 1, meeting_arrivals: 2 })
  const [org, ...others] = JSON.parse(JSON.stringify(own.files['arriving-meetings.json'])) as Array<{ orgId: string; choices: unknown[]; meetings: Array<Record<string, unknown>> }>
  expect(others).toEqual([])
  expect(org!.orgId).toBe(A)
  expect(org!.choices).toEqual([expect.objectContaining({ projectId: project, kind: 'words', name: 'weekly', isPrivate: true, outsideKnowAt: null })])
  expect(org!.meetings.map((m) => [m.name, m.state, m.isPrivate, m.outsideKnowAt])).toEqual([
    ['Weekly', 'taken', true, null],
    ['Weekly with a customer', 'outside', true, null],
  ])
  expect(Date.parse(org!.meetings[0]!.endedAt as string)).toBeGreaterThan(start - HOUR)
  expect(JSON.stringify(own.files)).not.toContain('Carla')
  // nobody else's, and nothing where there is nothing
  expect(await exportOf(P.owner)).toEqual({ files: { 'arriving-meetings.json': [] }, counts: { meeting_choices: 0, meeting_arrivals: 0 } })
})
