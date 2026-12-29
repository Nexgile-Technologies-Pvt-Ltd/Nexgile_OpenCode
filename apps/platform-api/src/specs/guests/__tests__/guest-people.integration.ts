/**
 * The people around a guest with a role on a project (SGN-10): the database shows such a guest only the people who work in their
 * project, and shows a member of the organisation no membership of the guest. What is said and sent must hold in both directions.
 *
 * - somebody with something to look after is never called a former member, be it a guest or a member who has done nothing yet;
 * - a notice that a guest causes reaches the same people as one that a member causes, in the way each of them chose.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, uniqueEmail, type Answer, type Person } from '../../../../test/helpers/two-orgs.ts'
import { areaWorld, type AreaWorld } from '../../areas/__tests__/world.ts'
import { createProject } from '../../store.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
/** A project that the whole organisation sees. */
let open: string
let guest: Person
beforeAll(async () => {
  s = await areaWorld()
  open = (
    await s.w.t.db.withOrg(s.A, (tx) => createProject(tx, s.sctx, { userId: s.P.lead.userId, source: 'person' }, { name: 'Open house', key: 'OPEN', visibility: 'organisation' }), { userId: s.P.lead.userId })
  ).id
  for (const who of [s.P.whole, s.P.nora, s.P.vic]) await s.w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${s.A}, ${open}, ${who.userId}, 'editor')`
  guest = await s.w.signIn(uniqueEmail('guest', 'client.test'))
  await s.w.t.admin`update users set display_name = 'Gina Guest' where id = ${guest.userId}`
  await guestRows(s.w.t.admin, { orgId: s.A, projectId: open, by: s.P.lead.userId, userId: guest.userId, email: guest.email, role: 'editor', now: s.w.clock.now })
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

const of = (path: string) => s.org(`/spec-projects/${open}${path}`)
async function ok(who: Person, method: string, path: string, body?: unknown): Promise<Answer['body']> {
  const answer = await s.w.call(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.text.slice(0, 400)}`)
  return answer.body
}
const inbox = async (who: Person, type: string) =>
  ((await s.w.t.admin`select payload from notifications where org_id = ${s.A} and type = ${type} and user_id = ${who.userId} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((n) => n.payload)
const mails = async (who: Person, type: string) => ((await s.w.t.admin`select id from email_outbox where org_id = ${s.A} and template = ${type} and user_id = ${who.userId}`) as unknown[]).length

describe('nobody who looks after something is a former member', () => {
  const read = async (who: Person, key: string) => {
    const { assigneeName, assigneeFormer } = await ok(who, 'GET', s.org(`/work-items/${key}`))
    return { assigneeName, assigneeFormer }
  }

  test('a guest who took a work item, for the members, for themselves and in the list, until their access ends', async () => {
    const item = await ok(guest, 'POST', of('/work-items'), { title: 'The label of a parcel', assigneeId: guest.userId })
    for (const who of [s.P.lead, guest]) expect(await read(who, item.key)).toEqual({ assigneeName: 'Gina Guest', assigneeFormer: false })
    const listed = (await ok(s.P.lead, 'GET', of('/work-items'))).items.find((i: { id: string }) => i.id === item.id)
    expect(listed).toMatchObject({ assigneeName: 'Gina Guest', assigneeFormer: false })
    await s.w.t.admin`update org_guests set ended_at = now(), end_reason = 'ended' where org_id = ${s.A} and user_id = ${guest.userId}`
    expect(await read(s.P.lead, item.key)).toMatchObject({ assigneeFormer: true })
    await s.w.t.admin`update org_guests set ended_at = null, end_reason = null where org_id = ${s.A} and user_id = ${guest.userId}`
  })

  test('a guest’s own view of the work items is theirs', async () => {
    const made = await ok(guest, 'POST', of('/views'), { name: 'Mine', kind: 'table', query: {} })
    expect(made).toMatchObject({ ownerId: guest.userId, ownerName: 'Gina Guest', ownerFormer: false })
  })

  test('a member who was given something and has done nothing yet has a name for the guest', async () => {
    // an Admin of the organisation works in every project of it, is on no list of this one, and nothing here is by them
    await s.w.t.admin`update users set display_name = 'Ada Admin' where id = ${s.P.admin.userId}`
    const item = await ok(s.P.lead, 'POST', of('/work-items'), { title: 'The colour of a parcel', assigneeId: s.P.admin.userId })
    expect(await read(guest, item.key)).toEqual({ assigneeName: 'Ada Admin', assigneeFormer: false })
  })

  /** What somebody can be given that a guest of the project sees, as rows of `project` for `person`. */
  const GIVEN: Record<string, (project: string, person: string, id: string) => Promise<unknown>> = {
    'a work item': (project, person, id) => s.w.t.admin`insert into work_items (id, org_id, project_id, number, title, assignee_user_id, order_key) values (${id}, ${s.A}, ${project}, ${next()}, 'Weigh it', ${person}, 'zz')`,
    'an open point': (project, person, id) => s.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, owner_user_id) values (${id}, ${s.A}, ${project}, ${next()}, 'oddity', 'open', 'How heavy?', 'person', ${person})`,
    'a test': (project, person, id) => s.w.t.admin`insert into test_cases (id, org_id, project_id, number, title, steps, default_assignee_id) values (${id}, ${s.A}, ${project}, ${next()}, 'Weigh', '[{"action":"Weigh it","expected":"1 kg"}]', ${person})`,
    'a test of a run': async (project, person, id) => {
      const [run, of] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await s.w.t.admin`insert into test_runs (id, org_id, project_id, name) values (${run}, ${s.A}, ${project}, ${`Scales ${id}`})`
      await s.w.t.admin`insert into test_cases (id, org_id, project_id, number, title, steps) values (${of}, ${s.A}, ${project}, ${next()}, 'Weigh', '[{"action":"Weigh it","expected":"1 kg"}]')`
      await s.w.t.admin`
        insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, tester_id)
        values (${id}, ${s.A}, ${project}, ${run}, ${of}, ${number}, 1, 'Weigh', '[{"action":"Weigh it","expected":"1 kg"}]', ${person})`
    },
    'a test run': (project, person, id) => s.w.t.admin`insert into test_runs (id, org_id, project_id, name, owner_id) values (${id}, ${s.A}, ${project}, 'Scales', ${person})`,
    'a bug': (project, person, id) => s.w.t.admin`insert into test_bugs (id, org_id, project_id, number, description, assignee_id) values (${id}, ${s.A}, ${project}, ${next()}, 'Too light', ${person})`,
    'a difference to look after': (project, person, id) => difference(project, id, { responsible: person }),
    'a difference they were asked about': (project, person, id) => difference(project, id, { asked: person }),
    'a term': (project, person, id) => s.w.t.admin`insert into spec_terms (id, org_id, project_id, term, term_key, language, state, source, owner_user_id) values (${id}, ${s.A}, ${project}, 'Parcel', ${id}, 'en', 'agreed', 'person', ${person})`,
  }
  let number = 90_000
  const next = () => (number += 1)
  const difference = (project: string, id: string, who: { responsible?: string; asked?: string }) => s.w.t.admin`
    insert into drift_differences (id, org_id, project_id, number, question, sides, since, created_at, updated_at, responsible_user_id, asked_user_id)
    values (${id}, ${s.A}, ${project}, ${next()}, 'How heavy may a parcel be?', '{code,design}', now(), now(), now(), ${who.responsible ?? null}, ${who.asked ?? null})`
  const TABLE = { 'a work item': 'work_items', 'an open point': 'open_points', 'a test': 'test_cases', 'a test of a run': 'test_executions', 'a test run': 'test_runs', 'a bug': 'test_bugs', 'a term': 'spec_terms' } as Record<string, string>

  test('and so has whoever was given anything else in the guest’s project, but nobody who has nothing there', async () => {
    const [other, idle] = [await s.w.signIn(uniqueEmail('ola')), await s.w.signIn(uniqueEmail('ida'))]
    for (const p of [other, idle]) await addMember(s.w, s.A, p, 'admin')
    const seen = () =>
      s.w.t.db.withOrg(s.A, async (tx) => (await tx.named('test.seen')<{ id: string }>`select id::text as id from users where id = any(array[${other.userId}, ${idle.userId}]::uuid[])`).map((r) => r.id), { userId: guest.userId })
    expect(await seen()).toEqual([])
    for (const [what, give] of Object.entries(GIVEN)) {
      const [here, elsewhere] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await give(s.project.id, other.userId, elsewhere)
      expect([what, 'in another project', await seen()]).toEqual([what, 'in another project', []])
      await give(open, other.userId, here)
      expect([what, await seen()]).toEqual([what, [other.userId]])
      await s.w.t.admin.unsafe(`delete from ${TABLE[what] ?? 'drift_differences'} where id in ('${here}', '${elsewhere}')`)
    }
    expect(await seen()).toEqual([])
  })
})

describe('a notice that a guest causes', () => {
  test('reaches somebody who was given the work and has done nothing in the project yet', async () => {
    const item = await ok(s.P.lead, 'POST', of('/work-items'), { title: 'The weight of a parcel', assigneeId: s.P.admin.userId })
    await ok(guest, 'PATCH', s.org(`/work-items/${item.key}`), { version: item.version, status: 'blocked', blockedReason: 'The scale is broken.' })
    expect(await inbox(s.P.admin, 'specs.work_item.blocked')).toEqual([expect.objectContaining({ itemKey: item.key, actorName: 'Gina Guest' })])
  })

  test('follows what each person chose: no email to who wants none, nothing in the inbox to who wants nothing there', async () => {
    const of3 = [s.P.whole, s.P.nora, s.P.vic]
    const items: Array<{ key: string; version: number }> = []
    for (const who of of3) items.push(await ok(s.P.lead, 'POST', of('/work-items'), { title: `For ${who.email}`, assigneeId: who.userId }))
    const type = 'specs.work_item.blocked'
    await s.w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values (${s.P.whole.userId}, null, ${type}, 'email', false), (${s.P.nora.userId}, ${s.A}, ${type}, 'in_app', false)`
    for (const item of items) await ok(guest, 'PATCH', s.org(`/work-items/${item.key}`), { version: item.version, status: 'blocked', blockedReason: 'The scale is broken.' })
    expect(await Promise.all(of3.map(async (who) => [(await inbox(who, type)).length, await mails(who, type)]))).toEqual([[1, 0], [0, 1], [1, 1]])
  })

  test('goes to who stands in for somebody too, though a guest sees neither that they are away nor for whom', async () => {
    const at = s.w.clock.now
    const day = (n: number) => new Date(at + n * 86_400_000)
    await s.w.t.admin`
      insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at)
      values (${Bun.randomUUIDv7()}, ${s.A}, ${s.P.nora.userId}, ${s.P.vic.userId}, ${day(-1).toISOString().slice(0, 10)}, ${day(3).toISOString().slice(0, 10)}, 'UTC', ${day(-1)}, ${day(3)})`
    await ok(guest, 'POST', of('/open-points'), { title: 'Is a parcel weighed twice?', sides: ['Once.', 'Twice.'].map((statement) => ({ target: { kind: 'statement', statement } })), ownerId: s.P.nora.userId })
    expect(await inbox(s.P.nora, 'specs.open_point.assigned')).toEqual([expect.not.objectContaining({ standsInFor: expect.anything() })])
    expect(await inbox(s.P.vic, 'specs.open_point.assigned')).toEqual([expect.objectContaining({ actorName: 'Gina Guest', standsInFor: expect.any(String) })])
  })
})
