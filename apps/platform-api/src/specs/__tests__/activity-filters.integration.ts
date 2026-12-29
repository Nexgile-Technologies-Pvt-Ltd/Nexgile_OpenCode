/**
 * The feed of a project on PostgreSQL, narrowed as the page **What happened** asks: to what one person did themselves, to what an agent or
 * an automation did, and to days. It names the document an entry is about. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecActivityPage } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let owner: Person
let editor: Person
let projectId = ''
let documentId = ''

/** An entry of the feed at `at`, about the document where one is given. */
async function did(verb: string, at: string, by: { userId: string | null; source: string }, about: string | null = null): Promise<string> {
  const [row] = await w.t.admin`
    insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, document_id, data, at)
    values (${c.orgA.id}, ${projectId}, ${by.userId}, ${by.source}, ${verb}, 'spec_comment', 'c', ${about}, '{}', ${at}) returning id::text as id`
  return row!.id
}
const ask = (who: Person, query: string) => w.call(who, 'GET', `/api/v1/orgs/${c.orgA.id}/spec-projects/${projectId}/activity${query}`)
async function feed(query: string, who = owner) {
  const res = await ask(who, query)
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
  return SpecActivityPage.parse(res.body)
}

const made: Record<string, string> = {}
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'activity')
  owner = c.members.A.owner
  editor = c.members.A.editor
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const by = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(c.orgA.id, async (tx) => {
    projectId = (await createProject(tx, sctx, by, { name: 'Shop', key: 'SHOP', visibility: 'private' })).id
    await putMember(tx, sctx, by, projectId, editor.userId, 'editor')
    documentId = (await createProjectDoc(tx, sctx, by, projectId, { kind: 'product', name: 'product', title: 'Who buys here' })).id
  }, { userId: owner.userId })
  await w.t.admin`delete from spec_activity where project_id = ${projectId}`
  made.monday = await did('specs.comment.thread_created', '2026-11-02T10:00:00Z', { userId: editor.userId, source: 'person' }, documentId)
  made.agent = await did('specs.suggestion.created', '2026-11-03T10:00:00Z', { userId: editor.userId, source: 'agent' }, documentId)
  made.automation = await did('specs.work_item.created', '2026-11-04T10:00:00Z', { userId: editor.userId, source: 'automation' })
  made.program = await did('specs.comment.replied', '2026-11-05T10:00:00Z', { userId: editor.userId, source: 'mcp' }, documentId)
  made.owner = await did('specs.comment.resolved', '2026-11-06T10:00:00Z', { userId: owner.userId, source: 'person' }, documentId)
  made.system = await did('specs.source.ended', '2026-11-07T10:00:00Z', { userId: null, source: 'system' })
}, 120_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

const ids = async (query: string, who = owner) => (await feed(query, who)).items.map((one) => Object.entries(made).find(([, id]) => id === one.id)?.[0] ?? one.id)

describe('the feed of a project', () => {
  test('without a filter it holds everything, newest first, with the document each entry is about', async () => {
    expect(await ids('')).toEqual(['system', 'owner', 'program', 'automation', 'agent', 'monday'])
    const about = Object.fromEntries((await feed('')).items.map((one) => [one.id, one.documentId]))
    expect([about[made.monday!], about[made.owner!], about[made.automation!]]).toEqual([documentId, documentId, undefined])
  })

  test('of one person: what they did, also through a program of theirs, and not what an agent or an automation did for them', async () => {
    expect(await ids(`?userId=${editor.userId}`)).toEqual(['program', 'monday'])
    expect(await ids(`?userId=${owner.userId}`, editor)).toEqual(['owner'])
    expect(await ids(`?userId=${Bun.randomUUIDv7()}`)).toEqual([])
  })

  test('of agents, and of automations', async () => {
    expect(await ids('?source=agent')).toEqual(['agent'])
    expect(await ids('?source=automation')).toEqual(['automation'])
    expect(await ids('?source=mcp')).toEqual(['program'])
    expect(await ids('?source=api')).toEqual([])
  })

  test('from a moment on, and before another', async () => {
    expect(await ids('?since=2026-11-05T10:00:00Z')).toEqual(['system', 'owner', 'program'])
    expect(await ids('?until=2026-11-03T10:00:00Z')).toEqual(['monday'])
    expect(await ids(`?since=2026-11-03T00:00:00Z&until=2026-11-06T10:00:00Z&userId=${editor.userId}`)).toEqual(['program'])
  })

  test('the pages of a narrowed feed hold every entry once', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: Awaited<ReturnType<typeof feed>> = await feed(`?limit=1&userId=${editor.userId}${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...page.items.map((one) => one.id))
      cursor = page.nextCursor
    } while (cursor !== null)
    expect(seen).toEqual([made.program!, made.monday!])
  })

  test('whom somebody added, gave another role and removed is named, who is no member any more too', async () => {
    const kim = await w.signIn(`activity-kim-${Date.now().toString(36)}@a.test`)
    await w.t.admin`update users set display_name = 'Kim Example' where id = ${kim.userId}`
    await addMember(w, c.orgA.id, kim, 'editor')
    const at = `/api/v1/orgs/${c.orgA.id}/spec-projects/${projectId}/members/${kim.userId}`
    for (const [method, body] of [['PUT', { role: 'viewer' }], ['PUT', { role: 'editor' }], ['DELETE', undefined]] as const) {
      w.clock.now += 1000
      expect((await w.call(owner, method, at, body)).status).toBeLessThan(300)
    }
    const people = async () => (await feed('?limit=50')).items.filter((one) => one.objectType === 'user').map((one) => [one.verb, one.objectId === kim.userId, one.personName])
    const three = ['specs.member.removed', 'specs.member.role_changed', 'specs.member.added'].map((verb) => [verb, true, 'Kim Example'])
    expect(await people()).toEqual(three)
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${c.orgA.id}/members/${kim.userId}`)).status).toBeLessThan(300)
    // the organisation names its people only while they are in it; what is about something else names nobody
    expect((await people()).map(([, , name]) => name)).toEqual([undefined, undefined, undefined])
    expect((await feed('?limit=50')).items.filter((one) => one.objectType !== 'user').some((one) => 'personName' in one)).toBe(false)
    await w.t.admin`delete from spec_activity where project_id = ${projectId} and object_type = 'user'`
  })

  test('another filter, or one that is none, is refused; a stranger learns nothing', async () => {
    for (const query of ['?source=person', '?userId=mia', '?since=yesterday', '?verb=specs.comment.replied']) expect([query, (await ask(owner, query)).status]).toEqual([query, 400])
    expect((await ask(c.members.A.viewer, `?userId=${editor.userId}`)).status).toBe(404)
    expect((await ask(c.members.B.owner, `?userId=${editor.userId}`)).status).toBe(404)
  })
})
