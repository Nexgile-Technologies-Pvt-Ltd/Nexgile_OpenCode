/**
 * QAL-1: what the inbox calls the things that its notices are about, on PostgreSQL through the routes: the name each has now, for
 * whoever sees the whole project; none of a deleted thing, for somebody with a part of the project, for a guest, and in another
 * organisation. Nothing of it is stored with the notice. Run by `bun run test:platform notifications/__tests__/names`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { NOTIFICATION_COMMENT_CHARS, NOTIFICATION_NAME_CHARS } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { areaWorld, type AreaWorld } from '../../specs/areas/__tests__/world.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
beforeAll(async () => {
  s = await areaWorld()
}, 120_000)
afterAll(async () => s?.w.close(), 60_000)

const ok = async (who: Person, method: string, path: string, body?: Record<string, unknown>) => {
  const res = await s.w.call(who, method as 'POST', path, body)
  if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status} ${res.text}`)
  return res.body
}

let sent = 0
/** A notice in somebody's inbox, as `notify()` writes it. */
async function tell(who: Person, type: string, payload: Record<string, unknown>, orgId = s.A): Promise<string> {
  const id = Bun.randomUUIDv7()
  await s.w.t.admin`insert into notifications (id, org_id, user_id, type, payload, created_at) values (${id}, ${orgId}, ${who.userId}, ${type}, ${payload}::jsonb, ${new Date(s.w.clock.now + sent++)})`
  return id
}
const inbox = async (who: Person): Promise<Map<string, { name?: string; comment?: string; payload: unknown }>> => new Map((await ok(who, 'GET', '/api/v1/me/notifications?limit=100')).items.map((i: { id: string }) => [i.id, i]))
const ofProject = (more: Record<string, unknown>) => ({ projectId: s.project.id, projectKey: s.project.key, ...more })

describe('what a notice is about, by the name it has now', () => {
  test('a work item, an open point, a bug, a test case, a change request, a theme and the spec of a document', async () => {
    const { whole } = s.P
    const [point, bug, theme] = [
      (await ok(whole, 'POST', s.of('/open-points'), { title: 'Who pays the way back?', sides: ['The shop', 'The customer'].map((statement) => ({ target: { kind: 'statement', statement } })) })).point,
      (await ok(whole, 'POST', s.of('/test-bugs'), { title: 'The label is empty', description: 'The label is empty' })).bug,
      (await ok(whole, 'POST', s.of('/themes'), { title: 'Parcels come late' })).theme,
    ]
    await s.w.t.admin`insert into change_requests (id, org_id, project_id, number, title, source, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${s.A}, ${s.project.id}, 7, 'Two addresses for one order', 'person', now(), now())`
    const [item] = (await s.w.t.admin`select title from work_items where id = ${s.shipping.itemId}`) as Array<{ title: string }>
    const [test] = (await s.w.t.admin`select title from test_cases where id = ${s.shipping.caseId}`) as Array<{ title: string }>
    const [spec] = (await s.w.t.admin`select title from specs where id = ${s.shipping.specId}`) as Array<{ title: string }>
    const wanted = new Map<string, string | undefined>([
      [await tell(whole, 'specs.work_item.assigned', ofProject({ itemKey: s.shipping.itemKey })), item!.title],
      // an item that feedback made urgent names both: the line says the item
      [await tell(whole, 'specs.work_item.raised', ofProject({ itemKey: s.shipping.itemKey, themeKey: theme.key, reason: null })), item!.title],
      [await tell(whole, 'specs.open_point.assigned', ofProject({ pointKey: point.key })), 'Who pays the way back?'],
      [await tell(whole, 'specs.test_bug.assigned', ofProject({ bugId: bug.id, bugKey: bug.key })), 'The label is empty'],
      [await tell(whole, 'specs.test_case.assigned', ofProject({ caseId: s.shipping.caseId, caseKey: s.shipping.caseKey })), test!.title],
      [await tell(whole, 'specs.change_request.waiting', ofProject({ requestKey: 'CR-7' })), 'Two addresses for one order'],
      [await tell(whole, 'specs.theme_live.back', ofProject({ themeKey: theme.key })), 'Parcels come late'],
      // the notices of a phase name the project by its key alone
      [await tell(whole, 'specs.review.requested', { projectKey: s.project.key, specSlug: s.shipping.slug, documentKind: 'design', documentId: s.shipping.docs.design }), spec!.title],
      // whose key names nothing, a request to another project, and what a security finding does not say
      [await tell(whole, 'specs.work_item.assigned', ofProject({ itemKey: `${s.project.key}-9999` })), undefined],
      [await tell(whole, 'specs.project_request.received', ofProject({ requestId: Bun.randomUUIDv7(), requestKey: `${s.project.key}-R1` })), undefined],
      [await tell(whole, 'specs.security_finding.shared', ofProject({ findingId: Bun.randomUUIDv7() })), undefined],
    ])
    const list = await inbox(whole)
    expect([...wanted.keys()].map((id) => list.get(id)?.name)).toEqual([...wanted.values()])
    expect([...wanted.keys()].every((id) => list.has(id))).toBe(true)
  })

  test('it follows a new title, is cut to its length, and goes with what was deleted', async () => {
    const { whole } = s.P
    const { item } = await ok(whole, 'POST', s.of('/work-items'), { title: 'Weigh the parcel' }).then((body) => ({ item: body.item ?? body }))
    const id = await tell(whole, 'specs.work_item.assigned', ofProject({ itemKey: item.key }))
    const name = async () => (await inbox(whole)).get(id)?.name
    expect(await name()).toBe('Weigh the parcel')
    await s.w.t.admin`update work_items set title = ${'y'.repeat(NOTIFICATION_NAME_CHARS + 40)} where id = ${item.id}`
    expect(await name()).toBe('y'.repeat(NOTIFICATION_NAME_CHARS))
    const bug = (await ok(whole, 'POST', s.of('/test-bugs'), { title: 'Gone soon', description: 'x' })).bug
    const about = await tell(whole, 'specs.test_bug.assigned', ofProject({ bugId: bug.id, bugKey: bug.key }))
    await s.w.t.admin`update test_bugs set deleted_at = now() where id = ${bug.id}`
    expect((await inbox(whole)).get(about)).toMatchObject({ payload: { bugKey: bug.key } })
    expect((await inbox(whole)).get(about)!.name).toBeUndefined()
    // the title is never kept beside the notice
    const [{ n }] = (await s.w.t.admin`select count(*)::int as n from notifications where payload::text like '%Weigh the parcel%'`) as [{ n: number }]
    expect(n).toBe(0)
  })
})

describe('which comment a notice is about', () => {
  const documentOf = () => ({ projectKey: s.project.key, specSlug: s.shipping.slug, documentKind: 'requirements', documentId: s.shipping.docs.requirements!, actorName: 'Mia' })
  const ask = async (who: Person, body: string, more: Record<string, unknown> = {}) =>
    (await ok(who, 'POST', `/api/v1/orgs/${s.A}/documents/${s.shipping.docs.requirements!}/comment-threads`, { anchor: { type: 'document' }, body, ...more })) as { id: string; comments: Array<{ id: string }> }

  test('two questions in one document are told apart by their first line, as it reads now, without its Markdown', async () => {
    const { whole, lead } = s.P
    const minutes = await ask(lead, `> they had 15\n\nWhy **15** minutes, @[Kim Roe](user:${whole.userId})?\n\nPeople read their mail in the evening.`)
    const phone = await ask(lead, 'Also those on the phone?')
    await ok(whole, 'POST', `/api/v1/orgs/${s.A}/comment-threads/${minutes.id}/comments`, { body: 'The auditor wants it.' })
    const [first, second, other] = [
      await tell(whole, 'specs.comment.replied', { ...documentOf(), threadId: minutes.id }),
      await tell(whole, 'specs.comment.resolved', { ...documentOf(), threadId: phone.id }),
      // a thread that is not there (any more)
      await tell(whole, 'specs.comment.mentioned', { ...documentOf(), threadId: Bun.randomUUIDv7() }),
    ]
    const list = await inbox(whole)
    expect([list.get(first)?.comment, list.get(second)?.comment, list.get(other)?.comment]).toEqual(['Why 15 minutes, @Kim Roe?', 'Also those on the phone?', undefined])
    expect(new Set([first, second, other].map((id) => list.get(id)!.name)).size).toBe(1)
    expect(list.get(first)!.name).toBeString()

    const comment = async () => (await inbox(whole)).get(second)?.comment
    const its = `/api/v1/orgs/${s.A}/comments/${phone.comments[0]!.id}`
    await ok(lead, 'PATCH', its, { body: `Also ${'word '.repeat(80)}` })
    expect((await comment())!.length).toBeLessThanOrEqual(NOTIFICATION_COMMENT_CHARS)
    expect(await comment()).toEndWith('word…')
    await ok(lead, 'PATCH', its, { body: '![](https://example.test/a.png)' })
    expect(await comment()).toBeUndefined()
    await ok(lead, 'PATCH', its, { body: 'Also those on the phone?' })
    // answered, so the thread stays when its question goes
    await ok(whole, 'POST', `/api/v1/orgs/${s.A}/comment-threads/${phone.id}/comments`, { body: 'Yes.' })
    await ok(lead, 'DELETE', its)
    expect(await comment()).toBeUndefined()
    expect((await inbox(whole)).get(second)!.name).toBeString()
    // the words are never kept beside the notice
    const [{ n }] = (await s.w.t.admin`select count(*)::int as n from notifications where payload::text like '%on the phone%'`) as [{ n: number }]
    expect(n).toBe(0)
  })

  test('nobody reads it who does not see the whole project, nor under a notice of another organisation', async () => {
    const thread = await ask(s.P.lead, 'What does the shop pay for it?')
    const guest = await s.w.signIn(uniqueEmail('names-comment', 'client.test'))
    await guestRows(s.w.t.admin, { orgId: s.A, projectId: s.project.id, by: s.P.lead.userId, userId: guest.userId, email: guest.email, role: 'editor', now: s.w.clock.now })
    for (const who of [s.P.sue, s.P.vic, guest]) {
      const id = await tell(who, 'specs.comment.replied', { ...documentOf(), threadId: thread.id })
      const list = await inbox(who)
      expect([...list.values()].filter((i) => i.comment !== undefined)).toEqual([])
      if (list.has(id)) expect(list.get(id)!.payload).toMatchObject({ threadId: thread.id })
    }
    const wrong = await tell(s.P.outsider, 'specs.comment.replied', { ...documentOf(), threadId: thread.id }, s.c.orgB.id)
    expect((await inbox(s.P.outsider)).get(wrong)?.comment).toBeUndefined()
  })
})

describe('who does not see the whole project reads the key only', () => {
  test('somebody with a part of it, and a guest', async () => {
    const guest = await s.w.signIn(uniqueEmail('names-guest', 'client.test'))
    await guestRows(s.w.t.admin, { orgId: s.A, projectId: s.project.id, by: s.P.lead.userId, userId: guest.userId, email: guest.email, role: 'editor', now: s.w.clock.now })
    for (const who of [s.P.sue, s.P.vic, guest]) {
      const id = await tell(who, 'specs.work_item.assigned', ofProject({ itemKey: s.pricing.itemKey }))
      const list = await inbox(who)
      expect([...list.values()].filter((i) => i.name !== undefined)).toEqual([])
      if (list.has(id)) expect(list.get(id)!.payload).toEqual(ofProject({ itemKey: s.pricing.itemKey }))
    }
  })

  test('somebody of another organisation, whose own project has the same key', async () => {
    const other = await ok(s.P.outsider, 'POST', `/api/v1/orgs/${s.c.orgB.id}/spec-projects`, { name: 'Theirs', key: s.project.key, visibility: 'private' })
    const itsId = (other.project ?? other).id
    const id = await tell(s.P.outsider, 'specs.work_item.assigned', { projectId: itsId, projectKey: s.project.key, itemKey: s.shipping.itemKey }, s.c.orgB.id)
    // and one that names the project of the first organisation
    const wrong = await tell(s.P.outsider, 'specs.work_item.assigned', ofProject({ itemKey: s.shipping.itemKey }), s.c.orgB.id)
    const list = await inbox(s.P.outsider)
    expect([list.get(id)?.name, list.get(wrong)?.name]).toEqual([undefined, undefined])
  })
})

test('a message of the stream has it too', async () => {
  const { Inbox } = await import('../inbox.ts')
  const id = await tell(s.P.whole, 'specs.work_item.assigned', ofProject({ itemKey: s.shipping.itemKey }))
  const [title] = (await s.w.t.admin`select title from work_items where id = ${s.shipping.itemId}`) as Array<{ title: string }>
  expect((await new Inbox(s.w.t.db).newer(s.P.whole.userId, { ids: [id], limit: 1 })).map((i) => i.name)).toEqual([title!.title])
})
