/**
 * SGN-7: people who have a role on a part of a project, as the others meet them (docs/specs/areas.md): in the project's list of
 * people, in a comment that mentions them, on an item they are given to do, and what they are told about. Always for what is in
 * their part, and never for the rest.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecProjectPartPerson, WorkItemDetail } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { areaWorld, traces, type AreaWorld, type Part } from './world.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
beforeAll(async () => {
  s = await areaWorld()
}, 120_000)
afterAll(() => s?.w.close(), 60_000)

const call = (who: Person, method: string, path: string, body?: unknown) => s.w.call(who, method, s.org(path), body)
const mention = (who: Person) => `@[Somebody](user:${who.userId})`
/** The types of what `who` was told since the last look, oldest first, with the texts of all of it. */
async function told(who: Person): Promise<{ types: string[]; text: string }> {
  const rows = (await s.w.t.admin`delete from notifications where org_id = ${s.A} and user_id = ${who.userId} returning type, payload::text as payload, created_at`) as Array<{ type: string; payload: string; created_at: Date }>
  return { types: rows.sort((a, b) => a.created_at.getTime() - b.created_at.getTime()).map((r) => r.type), text: rows.map((r) => r.payload).join('\n') }
}
const code = (res: { status: number; body: unknown }) => [res.status, (res.body as { error?: { code: string } }).error?.code]
/** Changes an item as `who` reads it now. */
async function patch(who: Person, key: string, body: Record<string, unknown>) {
  const { version } = (await call(who, 'GET', `/work-items/${key}`)).body as WorkItemDetail
  return call(who, 'PATCH', `/work-items/${key}`, { version, ...body })
}

describe('the list of people', () => {
  const parts = async (who: Person) => ((await s.w.call(who, 'GET', s.of('/members'))).body as { parts?: SpecProjectPartPerson[] }).parts?.map((p) => [p.displayName, p.role])

  test('has those with a part beside the members; they themselves see no other', async () => {
    expect(await parts(s.P.whole)).toEqual([
      ['Cory Comment', 'commenter'],
      ['Lou Look', 'editor'],
      ['Pia Price', 'editor'],
      ['Sue Supplier', 'editor'],
      ['Tia Two', 'editor'],
      ['Vic View', 'viewer'],
    ])
    expect(await parts(s.P.sue)).toEqual([['Sue Supplier', 'editor']])
  })

  test('is what it was where nobody has a part', async () => {
    const made = await call(s.P.owner, 'POST', '/spec-projects', { name: 'Plain', key: 'PLAIN', visibility: 'private' })
    expect(made.status).toBe(201)
    const list = await call(s.P.owner, 'GET', `/spec-projects/${(made.body as { id: string }).id}/members`)
    expect([list.status, Object.keys(list.body as object)]).toEqual([200, ['items', 'nextCursor']])
  })
})

describe('a mention', () => {
  const comment = (who: Person, part: Part, body: string) => call(who, 'POST', `/documents/${part.docs.requirements!}/comment-threads`, { anchor: { type: 'document' }, body })

  test('in a document of their part reaches them; in another it is refused, whoever writes', async () => {
    expect((await comment(s.P.whole, s.shipping, `${mention(s.P.sue)} please look`)).status).toBe(201)
    expect(await told(s.P.sue)).toMatchObject({ types: ['specs.comment.mentioned'] })
    expect(code(await comment(s.P.whole, s.pricing, `${mention(s.P.sue)} please look`))).toEqual([422, 'mention_not_member'])
    // one supplier mentions another only where both read
    expect((await comment(s.P.sue, s.both, `${mention(s.P.pia)} yours too`)).status).toBe(201)
    expect((await told(s.P.pia)).types).toEqual(['specs.comment.mentioned'])
    expect(code(await comment(s.P.sue, s.shipping, `${mention(s.P.pia)} not yours`))).toEqual([422, 'mention_not_member'])
  })

  test('an answer in a thread they wrote in reaches them while the document is in their part', async () => {
    const thread = (await comment(s.P.sue, s.both, 'Who pays for the parcel?')).body as { id: string }
    const reply = () => call(s.P.whole, 'POST', `/comment-threads/${thread.id}/comments`, { body: 'We do.' })
    expect((await reply()).status).toBe(201)
    expect((await told(s.P.sue)).types).toEqual(['specs.comment.replied'])
    // the spec no longer changes a feature of theirs
    const change = (documentIds: string[]) => call(s.P.whole, 'PUT', `/specs/${s.both.specId}/features`, { documentIds })
    expect((await change([s.features.discounts])).status).toBe(200)
    s.w.clock.now += 10 * 60_000
    expect((await reply()).status).toBe(201)
    expect((await told(s.P.sue)).types).toEqual([])
    await change([s.features.shipping, s.features.discounts])
  })

  test('on a test of their part, and not on another', async () => {
    const on = (part: Part) => call(s.P.whole, 'POST', `/test-cases/${part.caseId}/comments`, { body: `${mention(s.P.sue)} see` })
    expect((await on(s.shipping)).status).toBe(201)
    expect((await told(s.P.sue)).types).toEqual(['specs.test_case.mentioned'])
    expect(code(await on(s.pricing))).toEqual([422, 'mention_not_member'])
  })
})

describe('an item to do', () => {
  test('is given to an Editor of its part, who is told; not to a Viewer, and not one of another part', async () => {
    expect((await patch(s.P.whole, s.shipping.itemKey, { assigneeId: s.P.sue.userId })).status).toBe(200)
    const heard = await told(s.P.sue)
    expect([heard.types, traces(s, heard.text)]).toEqual([['specs.work_item.assigned'], []])
    for (const [key, who] of [[s.shipping.itemKey, s.P.vic], [s.shipping.itemKey, s.P.com], [s.shipping.itemKey, s.P.pia], [s.pricing.itemKey, s.P.sue], [s.loose.itemKey, s.P.two]] as Array<[string, Person]>) {
      expect({ key, said: code(await patch(s.P.whole, key, { assigneeId: who.userId })) }).toEqual({ key, said: [400, 'validation_failed'] })
    }
    const mine = await call(s.P.sue, 'GET', '/work-items?assignee=me')
    expect([mine.status, mine.text.includes(s.shipping.itemKey), traces(s, mine.text)]).toEqual([200, true, []])
    // a new one of a spec of theirs, and one of none
    const make = (specId?: string) => s.w.call(s.P.whole, 'POST', s.of('/work-items'), { title: 'Another', assigneeId: s.P.sue.userId, ...(specId ? { specId } : {}) })
    expect((await make(s.shipping.specId)).status).toBe(201)
    expect([code(await make(s.pricing.specId)), code(await make())]).toEqual([[400, 'validation_failed'], [400, 'validation_failed']])
    await told(s.P.sue)
  })

  test('they take one themselves, and hear what the others do with it', async () => {
    const res = await patch(s.P.sue, s.both.itemKey, { status: 'in_progress', assigneeId: s.P.sue.userId })
    expect(code(await patch(s.P.sue, s.both.itemKey, { assigneeId: s.P.vic.userId }))).toEqual([400, 'validation_failed'])
    expect([res.status, (res.body as WorkItemDetail).assigneeId]).toEqual([200, s.P.sue.userId])
    expect((await patch(s.P.whole, s.both.itemKey, { status: 'blocked', blockedReason: 'No label printer' })).status).toBe(200)
    expect((await told(s.P.sue)).types).toEqual(['specs.work_item.blocked'])
  })

  test('is nobody\'s again when it leaves their part, when they only read, and when the role is taken', async () => {
    const assignee = async (key: string) => ((await call(s.P.whole, 'GET', `/work-items/${key}`)).body as WorkItemDetail).assigneeId
    const give = async () => {
      await s.give(s.P.sue, 'editor', [s.features.shipping])
      for (const key of [s.shipping.itemKey, s.both.itemKey]) expect((await patch(s.P.whole, key, { assigneeId: s.P.sue.userId })).status).toBe(200)
    }
    const now = async () => [await assignee(s.shipping.itemKey), await assignee(s.both.itemKey)]
    await give()
    expect(await now()).toEqual([s.P.sue.userId, s.P.sue.userId])
    // `both` changes a feature of Pricing too
    await s.give(s.P.sue, 'editor', [s.features.pricing])
    expect(await now()).toEqual([null, s.P.sue.userId])
    await give()
    await s.give(s.P.sue, 'viewer', [s.features.shipping])
    expect(await now()).toEqual([null, null])
    await give()
    // a finished one keeps the name of who did it (the dialog and docs/specs/areas.md say so)
    const finished = await s.w.call(s.P.whole, 'POST', s.of('/work-items'), { title: 'Finished before', assigneeId: s.P.sue.userId, specId: s.shipping.specId })
    const { key } = finished.body as WorkItemDetail
    expect([finished.status, (await patch(s.P.whole, key, { status: 'done' })).status]).toEqual([201, 200])
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/area-members/${s.P.sue.userId}`))).status).toBe(204)
    expect(await now()).toEqual([null, null])
    expect(await assignee(key)).toBe(s.P.sue.userId)
    // SGN-9: the two open ones wait for somebody, and are named as Sue's
    const left = (await s.w.call(s.P.lead, 'GET', s.of(`/handover/${s.P.sue.userId}`))).body as { person: { member: boolean }; groups: Array<{ kind: string; count: number }> }
    expect([left.person.member, left.groups.find((g) => g.kind === 'work_item')?.count]).toEqual([false, 2])
    await s.give(s.P.sue, 'editor', [s.features.shipping])
  })
})

describe('the switch', () => {
  test('off: they are in no list, are given nothing and hear nothing; on again, all is as it was', async () => {
    const set = (enabled: boolean) => changeFlag(s.w.t.db, 'specs.areas', () => ({ enabled }), { audit: s.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SGN-7 test' }).then(() => s.w.deps.flags.refresh())
    expect((await patch(s.P.whole, s.shipping.itemKey, { assigneeId: null })).status).toBe(200)
    await told(s.P.sue)
    await set(false)
    s.w.clock.now += 60_000
    expect(((await s.w.call(s.P.whole, 'GET', s.of('/members'))).body as { parts?: unknown }).parts).toBeUndefined()
    expect(code(await patch(s.P.whole, s.shipping.itemKey, { assigneeId: s.P.sue.userId }))).toEqual([400, 'validation_failed'])
    expect(code(await call(s.P.whole, 'POST', `/documents/${s.shipping.docs.requirements!}/comment-threads`, { anchor: { type: 'document' }, body: mention(s.P.sue) }))).toEqual([422, 'mention_not_member'])
    expect((await told(s.P.sue)).types).toEqual([])
    await set(true)
    s.w.clock.now += 60_000
    expect((await patch(s.P.whole, s.shipping.itemKey, { assigneeId: s.P.sue.userId })).status).toBe(200)
  })
})
