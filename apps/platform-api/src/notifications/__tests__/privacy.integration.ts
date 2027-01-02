/**
 * QAL-1, OPS-07: a person who deleted their account leaves the notices that others got, on PostgreSQL: whoever did it, was given it or
 * stands in for somebody is "somebody" then; what is not a person's name stays, and so does somebody else who is called the same.
 * Run by `bun run test:platform notifications/__tests__/privacy`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { forgetNameInNotices } from '../privacy.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let o: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  o = await twoOrgs(w, 'notices')
}, 120_000)
afterAll(() => w?.close(), 60_000)

async function tell(to: Person, orgId: string, payload: Record<string, unknown>, actor: Person | null = null, type = 'specs.work_item.assigned'): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into notifications (id, org_id, user_id, type, payload, actor_id, created_at)
    values (${id}, ${orgId}, ${to.userId}, ${type}, ${payload}::jsonb, ${actor?.userId ?? null}, now())`
  return id
}
const payloadOf = async (id: string) => ((await w.t.admin`select payload from notifications where id = ${id}`) as Array<{ payload: Record<string, unknown> }>)[0]!.payload
const call = (who: Person, name: string) => w.t.admin`update users set display_name = ${name} where id = ${who.userId}`

test('the name of the person goes out of every field that holds one, in each organisation, and nothing else does', async () => {
  const { owner, editor, viewer } = o.members.A
  await call(editor, 'Kim Example')
  const did = await tell(owner, o.orgA.id, { itemKey: 'SHOP-1', actorName: 'Kim Example', toName: 'Vera Viewer' }, editor)
  // nobody's notice in particular says that it is about Kim: only the name does
  const given = await tell(owner, o.orgA.id, { itemKey: 'SHOP-2', actorName: 'Vera Viewer', toName: 'Kim Example', standsInFor: 'Kim Example' }, viewer)
  // a project that is called like the person keeps its name
  const thing = await tell(owner, o.orgA.id, { projectName: 'Kim Example', count: 3, nested: { a: [1] } })
  // they were in the other organisation once and caused a notice there; somebody there who is called the same is not theirs to change
  const once = await tell(o.members.B.owner, o.orgB.id, { itemKey: 'BAG-1', actorName: 'Kim Example' }, editor)

  expect(await forgetNameInNotices(w.t.db, editor.userId)).toBe(3)
  expect(await payloadOf(did)).toEqual({ itemKey: 'SHOP-1', actorName: null, toName: 'Vera Viewer' })
  expect(await payloadOf(given)).toEqual({ itemKey: 'SHOP-2', actorName: 'Vera Viewer', toName: null, standsInFor: null })
  expect(await payloadOf(thing)).toEqual({ projectName: 'Kim Example', count: 3, nested: { a: [1] } })
  expect(await payloadOf(once)).toEqual({ itemKey: 'BAG-1', actorName: null })
  // again changes nothing
  expect(await forgetNameInNotices(w.t.db, editor.userId)).toBe(0)
})

test('whoever watches a number of the company map is named in `by`: that name goes too, and a word of ours that stands in `by` stays', async () => {
  const { owner, admin } = o.members.A
  const watcher = await w.signIn(uniqueEmail('watcher'))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${o.orgA.id}, ${watcher.userId}, 'editor')`
  await call(watcher, 'day')
  const number = { watchId: Bun.randomUUIDv7(), numberId: 'on-time', title: 'Deliveries on time', is: 'under', value: '93.1' }
  const told = await tell(owner, o.orgA.id, { ...number, by: 'day' }, null, 'company_map.number_told')
  const other = await tell(owner, o.orgA.id, { ...number, title: 'day', by: 'Adam Admin' }, null, 'company_map.number_told')
  const full = await tell(admin, o.orgA.id, { by: 'day', count: 3, until: null }, null, 'workspace.task_full')

  expect(await forgetNameInNotices(w.t.db, watcher.userId)).toBe(1)
  expect(await payloadOf(told)).toEqual({ ...number, by: null })
  expect(await payloadOf(other)).toEqual({ ...number, title: 'day', by: 'Adam Admin' })
  expect(await payloadOf(full)).toEqual({ by: 'day', count: 3, until: null })
})

test('somebody else in the organisation who is called the same keeps their name', async () => {
  const { owner, admin } = o.members.B
  const twin = await w.signIn(uniqueEmail('twin'))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${o.orgB.id}, ${twin.userId}, 'editor')`
  await call(admin, 'Sam Same')
  await call(twin, 'Sam Same')
  const his = await tell(owner, o.orgB.id, { actorName: 'Sam Same' }, admin)
  const theirs = await tell(owner, o.orgB.id, { actorName: 'Sam Same' }, twin)
  const whose = await tell(owner, o.orgB.id, { toName: 'Sam Same' })

  expect(await forgetNameInNotices(w.t.db, admin.userId)).toBe(1)
  expect(await payloadOf(his)).toEqual({ actorName: null })
  expect(await payloadOf(theirs)).toEqual({ actorName: 'Sam Same' })
  expect(await payloadOf(whose)).toEqual({ toName: 'Sam Same' })

  // once the other one is gone too, nobody is left whose name it could be
  expect(await forgetNameInNotices(w.t.db, twin.userId)).toBe(1)
  await w.t.admin`delete from memberships where user_id = ${admin.userId}`
  expect(await forgetNameInNotices(w.t.db, twin.userId)).toBe(1)
  expect(await payloadOf(whose)).toEqual({ toName: null })
})

test('a person without a name, and one that is not there, change nothing', async () => {
  const { viewer } = o.members.B
  await w.t.admin`update users set display_name = null where id = ${viewer.userId}`
  const id = await tell(o.members.B.owner, o.orgB.id, { actorName: null, toName: 'Vera Viewer' }, viewer)
  expect(await forgetNameInNotices(w.t.db, viewer.userId)).toBe(0)
  expect(await forgetNameInNotices(w.t.db, Bun.randomUUIDv7())).toBe(0)
  expect(await payloadOf(id)).toEqual({ actorName: null, toName: 'Vera Viewer' })
})

test('somebody who was taken off the organisation, or left it, before they deleted the account is found there too', async () => {
  const { owner, admin } = o.members.A
  const other = o.members.B.owner
  const removed = await w.signIn(uniqueEmail('removed'))
  const left = await w.signIn(uniqueEmail('left'))
  const never = await w.signIn(uniqueEmail('never'))
  for (const p of [removed, left]) await w.t.admin`insert into memberships (org_id, user_id, role) values (${o.orgA.id}, ${p.userId}, 'viewer')`
  await call(removed, 'Rita Removed')
  await call(left, 'Leo Left')
  await call(never, 'Nora Never')
  const members = (who: Person, whom: Person) => w.call(who, 'DELETE', `/api/v1/orgs/${o.orgA.id}/members/${whom.userId}`)
  expect((await members(owner, removed)).status).toBe(204)
  expect((await members(left, left)).status).toBe(204)
  // the notices that others got when they went, or before: only the name says whom they are about
  const needs = await tell(admin, o.orgA.id, { personName: 'Rita Removed', count: 3 }, owner)
  const joined = await tell(admin, o.orgA.id, { memberName: 'Leo Left' })
  // in an organisation they never were in, it is somebody else of that name
  const elsewhere = await tell(other, o.orgB.id, { personName: 'Rita Removed' })
  const unknown = await tell(admin, o.orgA.id, { personName: 'Nora Never' })

  expect(await forgetNameInNotices(w.t.db, removed.userId)).toBe(1)
  expect(await payloadOf(needs)).toEqual({ personName: null, count: 3 })
  expect(await forgetNameInNotices(w.t.db, left.userId)).toBe(1)
  expect(await payloadOf(joined)).toEqual({ memberName: null })
  expect(await forgetNameInNotices(w.t.db, never.userId)).toBe(0)
  expect(await payloadOf(elsewhere)).toEqual({ personName: 'Rita Removed' })
  expect(await payloadOf(unknown)).toEqual({ personName: 'Nora Never' })
})

test('what somebody who left had looked after says where they were, also when the record of the organisation is not kept any more', async () => {
  const { owner } = o.members.A
  const gone = await w.signIn(uniqueEmail('looked-after'))
  await call(gone, 'Hana Handover')
  await w.t.admin`
    insert into handover_things (id, org_id, kind, object_id, state, from_user_id, from_name)
    values (${Bun.randomUUIDv7()}, ${o.orgA.id}, 'work_item', ${Bun.randomUUIDv7()}, 'left', ${gone.userId}, 'Hana Handover')`
  const id = await tell(owner, o.orgA.id, { personName: 'Hana Handover', count: 1 })
  expect(await forgetNameInNotices(w.t.db, gone.userId)).toBe(1)
  expect(await payloadOf(id)).toEqual({ personName: null, count: 1 })
})

test('the name somebody had before goes too, but not where it is the name of somebody else now', async () => {
  const { owner, admin } = o.members.A
  const other = o.members.B.owner
  const renamed = await w.signIn(uniqueEmail('renamed'))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${o.orgA.id}, ${renamed.userId}, 'editor'), (${o.orgB.id}, ${renamed.userId}, 'editor')`
  const namesake = await w.signIn(uniqueEmail('namesake'))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${o.orgB.id}, ${namesake.userId}, 'editor')`
  await call(namesake, 'Nadia Before')
  // they were called Nadia Before when they did something, and Nadia After since their last sign-in
  const caused = await tell(owner, o.orgA.id, { actorName: 'Nadia Before' }, renamed)
  await w.t.admin`update notifications set actor_name = 'Nadia Before' where id = ${caused}`
  await call(renamed, 'Nadia After')
  const before = await tell(admin, o.orgA.id, { toName: 'Nadia Before' })
  const after = await tell(admin, o.orgA.id, { toName: 'Nadia After' })
  const theirs = await tell(other, o.orgB.id, { toName: 'Nadia Before' })
  const late = await tell(other, o.orgB.id, { toName: 'Nadia After' })

  expect(await forgetNameInNotices(w.t.db, renamed.userId)).toBe(4)
  expect(await payloadOf(caused)).toEqual({ actorName: null })
  expect(await payloadOf(before)).toEqual({ toName: null })
  expect(await payloadOf(after)).toEqual({ toName: null })
  expect(await payloadOf(theirs)).toEqual({ toName: 'Nadia Before' })
  expect(await payloadOf(late)).toEqual({ toName: null })
})
