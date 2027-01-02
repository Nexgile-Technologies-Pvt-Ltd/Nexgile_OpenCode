/**
 * END-5: somebody has another name from today. Whoever looked at what they did before reads the new name, in the organisations that they are in, and
 * nobody else loses theirs. The texts that the steps write are in the tests of their folders (`…/rule-checks`, `…/question-sets`, `…/page-alerts`,
 * `…/specs/comments`); here are the sign-in, the settings, the job, the notices and the emails that wait.
 * Run by `bun run test:platform privacy/__tests__/renamed`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { commentMention } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { registerHandoverRenameStep } from '../../handover/renamed.ts'
import { JobRegistry } from '../../jobs/registry.ts'
import { registerNotificationsDeletionStep } from '../../notifications/privacy.ts'
import { registerCommentsDeletionStep, withMentionsAs } from '../../specs/comments-privacy.ts'
import { RENAMED_JOB, registerRenamedJob, writeNewName } from '../renamed.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let o: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  o = await twoOrgs(w, 'renamed')
  registerNotificationsDeletionStep()
  registerCommentsDeletionStep()
  registerHandoverRenameStep()
}, 120_000)
afterAll(() => w?.close(), 60_000)

interface Queued {
  payload: { user_id: string; was: string }
  run_at: Date
}
const queued = async (who: Person) => [...((await w.t.admin`select payload, run_at from jobs where kind = ${RENAMED_JOB} and payload ->> 'user_id' = ${who.userId} order by created_at, run_at`) as Queued[])]
const call = (who: Person, name: string | null) => w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
const nameOf = async (who: Person) => ((await w.t.admin`select display_name as name from users where id = ${who.userId}`) as Array<{ name: string | null }>)[0]!.name
const join = (who: Person, orgId: string) => w.t.admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${who.userId}, 'editor')`
async function somebody(tag: string, name: string): Promise<Person> {
  const person = await w.signIn(uniqueEmail(tag))
  await join(person, o.orgA.id)
  await call(person, name)
  return person
}

interface Told { payload: Record<string, unknown>; actorName?: string | null; actor?: Person }
async function tell(to: Person, orgId: string, { payload, actorName = null, actor }: Told): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into notifications (id, org_id, user_id, type, payload, actor_id, actor_name, created_at)
    values (${id}, ${orgId}, ${to.userId}, 'specs.work_item.assigned', ${payload}::jsonb, ${actor?.userId ?? null}, ${actorName}, now())`
  return id
}
const notice = async (id: string) => ({ ...((await w.t.admin`select payload, actor_name as "actorName" from notifications where id = ${id}`) as Array<{ payload: Record<string, unknown>; actorName: string | null }>)[0]! })

async function email(data: Record<string, unknown>, { status = 'pending', of = [] as string[] } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into email_outbox (id, org_id, to_address, template, data, notification_ids, status, send_after)
    values (${id}, ${o.orgA.id}, 'somebody@acme.test', 'specs.work_item.assigned', ${data}::jsonb, ${`{${of.join(',')}}`}::uuid[], ${status}, now() + interval '1 day')`
  return id
}
const dataOf = async (id: string) => ((await w.t.admin`select data from email_outbox where id = ${id}`) as Array<{ data: Record<string, unknown> }>)[0]!.data

test('a sign-in that brings another name, and a new one in the settings, are followed by the job, at once and a minute later; the same name by nothing', async () => {
  const address = uniqueEmail('signs-in')
  const person = await w.signIn(address)
  const first = await nameOf(person)
  expect(first).toBe(address.split('@')[0]!)
  expect(await queued(person)).toEqual([])
  await w.signIn(address)
  expect(await queued(person)).toEqual([])

  // the sign-in service knows them by another name than we do
  await call(person, 'Anna Before')
  await w.signIn(address)
  expect(await nameOf(person)).toBe(first)
  const jobs = await queued(person)
  expect(jobs.map((j) => j.payload)).toEqual([{ user_id: person.userId, was: 'Anna Before' }, { user_id: person.userId, was: 'Anna Before' }])
  expect(jobs[1]!.run_at.getTime() - jobs[0]!.run_at.getTime()).toBe(60_000)

  const me = (body: object) => w.call(person, 'PATCH', '/api/v1/me', body)
  expect((await me({ displayName: 'Anna Byron' })).status).toBe(200)
  expect((await me({ displayName: 'Anna Byron' })).status).toBe(200)
  expect((await me({ workArea: null })).status).toBe(200)
  expect((await queued(person)).slice(2).map((j) => j.payload.was)).toEqual([first!, first!])
})

test('the job writes the new name into the notices of others and the emails that wait, and not where it is not theirs', async () => {
  const { owner, viewer } = o.members.A
  const other = o.members.B.owner
  const kim = await somebody('kim', 'Kim Before')
  // they were in the other organisation until last week
  const did = await tell(owner, o.orgA.id, { payload: { itemKey: 'SHOP-1', actorName: 'Kim Before' }, actorName: 'Kim Before', actor: kim })
  const earlier = await tell(owner, o.orgA.id, { payload: { itemKey: 'SHOP-3', actorName: 'Kim Long Ago' }, actorName: 'Kim Long Ago', actor: kim })
  const given = await tell(viewer, o.orgA.id, { payload: { itemKey: 'SHOP-2', actorName: 'Vera Viewer', toName: 'Kim Before', projectName: 'Kim Before' }, actorName: 'Vera Viewer', actor: viewer })
  const away = await tell(other, o.orgB.id, { payload: { itemKey: 'BAG-1', actorName: 'Kim Before' }, actorName: 'Kim Before', actor: kim })
  const waits = await email({ itemKey: 'SHOP-1', actorName: 'Kim Before', by: 'Kim Before' })
  const went = await email({ itemKey: 'SHOP-1', actorName: 'Kim Before' }, { status: 'sent' })

  await call(kim, 'Kim $& After')
  const registry = new JobRegistry()
  registerRenamedJob(registry, () => w.t.db)
  const lines: object[] = []
  await registry.get(RENAMED_JOB)!.handler({ user_id: kim.userId, was: 'Kim Before' }, { log: { info: (_text: string, fields: object) => lines.push(fields) } } as never)
  // what it says to the operator has no name
  expect(lines).toEqual([expect.objectContaining({ event: 'person_renamed', user_id: kim.userId })])
  expect(JSON.stringify(lines)).not.toContain('Kim')

  expect(await notice(did)).toEqual({ payload: { itemKey: 'SHOP-1', actorName: 'Kim $& After' }, actorName: 'Kim $& After' })
  expect(await notice(earlier)).toEqual({ payload: { itemKey: 'SHOP-3', actorName: 'Kim $& After' }, actorName: 'Kim $& After' })
  // a project that is called like the person keeps its name
  expect(await notice(given)).toEqual({ payload: { itemKey: 'SHOP-2', actorName: 'Vera Viewer', toName: 'Kim $& After', projectName: 'Kim Before' }, actorName: 'Vera Viewer' })
  // an organisation that they are not in does not get to know the new name
  expect(await notice(away)).toEqual({ payload: { itemKey: 'BAG-1', actorName: 'Kim Before' }, actorName: 'Kim Before' })
  expect(await dataOf(waits)).toEqual({ itemKey: 'SHOP-1', actorName: 'Kim $& After', by: 'Kim Before' })
  expect(await dataOf(went)).toEqual({ itemKey: 'SHOP-1', actorName: 'Kim Before' })
  // the second time there is nothing left to do
  expect(Object.values((await writeNewName(w.t.db, kim.userId, 'Kim Before'))!).every((n) => n === 0)).toBe(true)
})

test('where somebody else is called as they were, only what they did themselves changes', async () => {
  const { owner } = o.members.A
  const [sam, twin] = [await somebody('sam', 'Sam Same'), await somebody('twin', 'Sam Same')]
  const his = await tell(owner, o.orgA.id, { payload: { actorName: 'Sam Same' }, actorName: 'Sam Same', actor: sam })
  const theirs = await tell(owner, o.orgA.id, { payload: { actorName: 'Sam Same' }, actorName: 'Sam Same', actor: twin })
  const whose = await tell(owner, o.orgA.id, { payload: { toName: 'Sam Same' } })
  const [hisMail, anyMail] = [await email({ actorName: 'Sam Same' }, { of: [his] }), await email({ actorName: 'Sam Same' })]

  await call(sam, 'Samira Same')
  await writeNewName(w.t.db, sam.userId, 'Sam Same')
  expect(await notice(his)).toEqual({ payload: { actorName: 'Samira Same' }, actorName: 'Samira Same' })
  expect(await notice(theirs)).toEqual({ payload: { actorName: 'Sam Same' }, actorName: 'Sam Same' })
  expect((await notice(whose)).payload).toEqual({ toName: 'Sam Same' })
  expect([await dataOf(hisMail), await dataOf(anyMail)]).toEqual([{ actorName: 'Samira Same' }, { actorName: 'Sam Same' }])
})

test('the job writes the name of today, whatever it was when the job was queued; without one, or without an account, it writes nothing', async () => {
  const { owner } = o.members.A
  const lee = await somebody('lee', 'Lee One')
  const one = await tell(owner, o.orgA.id, { payload: { toName: 'Lee One' } })
  const two = await tell(owner, o.orgA.id, { payload: { toName: 'Lee Two' } })
  await call(lee, 'Lee Three')
  await writeNewName(w.t.db, lee.userId, 'Lee Two')
  await writeNewName(w.t.db, lee.userId, 'Lee One')
  expect([(await notice(one)).payload, (await notice(two)).payload]).toEqual([{ toName: 'Lee Three' }, { toName: 'Lee Three' }])
  // back to the name that they had: nothing of today is taken for the old one
  await writeNewName(w.t.db, lee.userId, 'Lee Three')
  expect((await notice(one)).payload).toEqual({ toName: 'Lee Three' })

  await call(lee, null)
  expect(await writeNewName(w.t.db, lee.userId, 'Lee Three')).toBeNull()
  await w.t.admin`update users set display_name = 'Lee Four', deleted_at = now() where id = ${lee.userId}`
  expect(await writeNewName(w.t.db, lee.userId, 'Lee Three')).toBeNull()
  expect(await writeNewName(w.t.db, Bun.randomUUIDv7(), 'Lee Three')).toBeNull()
  expect((await notice(one)).payload).toEqual({ toName: 'Lee Three' })
  // somebody who had no name before
  const nobody = await somebody('no-name', 'Nell New')
  expect(await writeNewName(w.t.db, nobody.userId, '')).not.toBeNull()
})

test('who looked after something keeps the name of that day where they are gone, and has the new one where they came back', async () => {
  const back = await somebody('back', 'Bo Before')
  const entry = (orgId: string) => w.t.admin`
    insert into handover_things (id, org_id, kind, object_id, state, from_user_id, from_name)
    values (${Bun.randomUUIDv7()}, ${orgId}, 'work_item', ${Bun.randomUUIDv7()}, 'left', ${back.userId}, 'Bo Before')`
  await entry(o.orgA.id)
  await entry(o.orgB.id)
  await call(back, 'Bo After')
  await writeNewName(w.t.db, back.userId, 'Bo Before')
  const names = (await w.t.admin`select org_id as org, from_name as name from handover_things where from_user_id = ${back.userId}`) as Array<{ org: string; name: string }>
  expect(Object.fromEntries(names.map(({ org, name }) => [org, name]))).toEqual({ [o.orgA.id]: 'Bo After', [o.orgB.id]: 'Bo Before' })
})

test('a mention has the new name; where a comment has no room for a longer one, as much of it as there was before', () => {
  const [kim, sam] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const body = `${commentMention(kim, 'Kim Before')} and ${commentMention(sam, 'Kim Before')}: ask @Kim Before.`
  expect(withMentionsAs(body, kim, 'Kim $& After')).toEqual({ body: `${commentMention(kim, 'Kim $& After')} and ${commentMention(sam, 'Kim Before')}: ask @Kim Before.`, names: ['Kim Before'] })
  expect(withMentionsAs(body, kim, 'Kim Before')).toEqual({ body, names: [] })
  // a bracket in a name would end the mention
  expect(withMentionsAs(commentMention(kim, 'Kim'), kim, 'Kim [K] Roe').body).toBe(commentMention(kim, 'Kim [K Roe'))
  const full = `${commentMention(kim, 'Kim')}${'x'.repeat(4_000 - commentMention(kim, 'Kim').length)}`
  const after = withMentionsAs(full, kim, 'Kimberley').body
  expect(after.length).toBe(4_000)
  expect(after.startsWith(commentMention(kim, 'Kim'))).toBe(true)
})
