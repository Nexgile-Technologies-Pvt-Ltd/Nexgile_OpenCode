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

async function tell(to: Person, orgId: string, payload: Record<string, unknown>, actor: Person | null = null): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into notifications (id, org_id, user_id, type, payload, actor_id, created_at)
    values (${id}, ${orgId}, ${to.userId}, 'specs.work_item.assigned', ${payload}::jsonb, ${actor?.userId ?? null}, now())`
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
