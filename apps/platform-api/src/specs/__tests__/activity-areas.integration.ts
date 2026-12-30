/**
 * The history of a project narrowed to one place of its menu (#1865), through the route and on PostgreSQL:
 *
 * - each area has what was done there, and no line stands in two areas or in none;
 * - what is about a text stands where its document does: a comment on a design under Designs, one on a skill under Agents;
 * - it goes together with a person, with days and with page after page; an area that is none is refused.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPEC_ACTIVITY_AREAS, type SpecActivityEntry, SpecActivityPage } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { VERBS_OF_A_PROJECT } from '../activity-areas.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let owner: Person
let editor: Person
let projectId = ''
let everyVerbId = ''
const org = () => `/api/v1/orgs/${c.orgA.id}`
const project = () => `${org()}/spec-projects/${projectId}`

async function call(who: Person, method: string, path: string, body?: unknown): Promise<any> {
  w.clock.now += 1000
  const res = await w.call(who, method, path, body, method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {})
  expect([method, path, res.status < 300 ? 'ok' : res.status, res.body?.error]).toEqual([method, path, 'ok', undefined])
  return res.body
}
/** The whole feed with these filters, `limit` lines at a time. */
async function feed(query: Record<string, string>, id = projectId, limit = 100): Promise<SpecActivityEntry[]> {
  const items: SpecActivityEntry[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const page: ReturnType<typeof SpecActivityPage.parse> = SpecActivityPage.parse(await call(owner, 'GET', `${org()}/spec-projects/${id}/activity?${new URLSearchParams({ ...query, limit: String(limit), ...(cursor ? { cursor } : {}) })}`))
    items.push(...page.items)
    cursor = page.nextCursor
  }
  return items
}
const verbs = async (query: Record<string, string>) => (await feed(query)).map((one) => one.verb.replace('specs.', ''))

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  c = await twoOrgs(w, 'areas')
  owner = c.members.A.owner
  editor = c.members.A.editor
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const by = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(c.orgA.id, async (tx) => {
    for (const key of ['SHOP', 'ALL']) {
      const { id } = await createProject(tx, sctx, by, { name: `Project ${key}`, key, visibility: 'private' })
      await putMember(tx, sctx, by, id, editor.userId, 'editor')
      if (key === 'SHOP') projectId = id
      else everyVerbId = id
    }
  }, { userId: owner.userId })
}, 120_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

describe('what was done in one place', () => {
  test('each place of the menu has its own lines', async () => {
    const comment = (documentId: string) => call(editor, 'POST', `${org()}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body: 'Which words?' })
    const spec = await call(owner, 'POST', `${project()}/specs`, { name: 'Checkout', type: 'feature' })
    const ofSpec = (kind: string): string => spec.documents.find((one: { kind: string }) => one.kind === kind).id
    await comment(ofSpec('requirements'))
    await comment(ofSpec('design'))
    const map = await call(owner, 'POST', `${project()}/documents`, { kind: 'system_design', name: 'payments', title: 'Payments', scope: 'overview' })
    await comment(map.id)
    const skill = await call(owner, 'POST', `${project()}/documents`, { kind: 'skill', name: 'review-prices', title: 'Review prices' })
    await comment(skill.id)
    await call(owner, 'POST', `${project()}/work-items`, { title: 'Print the gift cards' })
    await call(owner, 'POST', `${project()}/phases`, { name: 'Autumn' })
    await call(owner, 'POST', `${project()}/test-cases`, { title: 'Pay with a gift card', steps: [{ action: 'Pay', expected: 'Paid' }] })
    await call(owner, 'POST', `${project()}/feedback`, { title: 'Too slow', body: 'It takes long.' })
    await call(owner, 'POST', `${project()}/knowledge-folders`, { name: 'Prices' })
    await call(owner, 'POST', `${project()}/open-points`, { title: 'Who refunds a card?', sides: ['The shop', 'The bank'].map((statement) => ({ target: { kind: 'statement', statement } })) })
    await call(owner, 'POST', `${project()}/releases`, { name: '1.0', kind: 'baseline', freeze: false })
    await call(owner, 'PATCH', project(), { name: 'Shop and cards' })

    expect(await verbs({ area: 'requirements' })).toEqual(['comment.thread_created', 'spec.created'])
    expect(await verbs({ area: 'designs' })).toEqual(['comment.thread_created', 'design_document.created', 'comment.thread_created'])
    expect(await verbs({ area: 'work' })).toEqual(['phase.created', 'work_item.created'])
    expect(await verbs({ area: 'tests' })).toEqual(['test_case.created'])
    expect(await verbs({ area: 'feedback' })).toEqual(['feedback.created'])
    expect(await verbs({ area: 'knowledge' })).toEqual(['knowledge.folder_created'])
    expect(await verbs({ area: 'agents' })).toEqual(['comment.thread_created', 'project_document.created'])
    expect(await verbs({ area: 'quality' })).toEqual(['open_point.created'])
    expect(await verbs({ area: 'planning' })).toEqual(['release.created'])
    expect(await verbs({ area: 'old_systems' })).toEqual([])
    expect(await verbs({ area: 'settings' })).toEqual(['project.updated', 'member.added', 'project.created'])
  })

  test('with a person and with days, page after page, and no area that is none', async () => {
    expect(await verbs({ area: 'designs', userId: editor.userId })).toEqual(['comment.thread_created', 'comment.thread_created'])
    expect(await verbs({ area: 'designs', source: 'agent' })).toEqual([])
    const all = await feed({ area: 'settings' })
    expect((await feed({ area: 'settings' }, projectId, 1)).map((one) => one.id)).toEqual(all.map((one) => one.id))
    expect((await feed({ area: 'settings', since: all[0]!.at })).map((one) => one.id)).toEqual([all[0]!.id])
    const refused = await w.call(owner, 'GET', `${project()}/activity?area=everything`)
    expect([refused.status, refused.body.error.code]).toEqual([400, 'validation_failed'])
  })
})

test('every verb there is, about every kind of document or none, stands in exactly one area', async () => {
  const spec = await call(owner, 'POST', `${org()}/spec-projects/${everyVerbId}/specs`, { name: 'Checkout', type: 'feature' })
  const documents: string[] = spec.documents.map((one: { id: string }) => one.id)
  for (const kind of ['product', 'steering', 'system_design', 'skill', 'feature', 'knowledge']) {
    const id = crypto.randomUUID()
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope) values (${id}, ${c.orgA.id}, ${everyVerbId}, ${kind}, ${`one-${kind.replace('_', '-')}`}, ${kind}, '', ${'0'.repeat(64)}, 0, ${kind === 'system_design' ? 'overview' : null})`
    documents.push(id)
  }
  expect(documents).toHaveLength(9)
  for (const documentId of [...documents, null, crypto.randomUUID()])
    await w.t.admin`
      insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, document_id, data)
      select ${c.orgA.id}, ${everyVerbId}, ${owner.userId}, 'person', v, 'thing', 'none', ${documentId}::uuid, d
      from unnest(${`{${VERBS_OF_A_PROJECT.join(',')}}`}::text[]) v, (values ('{}'::jsonb), ('{"target_type":"work_item"}'::jsonb), ('{"target_type":"document"}'::jsonb)) as x(d)`
  const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${everyVerbId}`) as [{ n: number }]
  expect(n).toBeGreaterThan(VERBS_OF_A_PROJECT.length * 30)

  const counts = await w.t.db.withOrg(c.orgA.id, async (tx) => {
    const { isInArea } = await import('../activity-areas.ts')
    const conditions = SPEC_ACTIVITY_AREAS.map((area) => tx.fragment`(case when ${isInArea(tx, area)} then 1 else 0 end)`)
    const sum = conditions.reduce((so, one) => tx.fragment`${so} + ${one}`)
    return tx.named('test.areas.count')<{ verb: string; areas: number }>`select distinct a.verb, (${sum})::int as areas from spec_activity a where a.org_id = ${tx.orgId} and a.project_id = ${everyVerbId} and (${sum}) <> 1`
  }, { userId: owner.userId })
  expect(counts).toEqual([])
})
