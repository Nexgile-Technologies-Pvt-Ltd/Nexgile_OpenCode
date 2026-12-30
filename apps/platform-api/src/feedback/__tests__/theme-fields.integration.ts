/**
 * FB-2 on PostgreSQL through platform-api's routes: a theme's type, priority, feature, assignee, labels and brief.
 * Setting and clearing each, what the theme's answer and the themes list show, the list's filters and sorts by each,
 * the feature's Connected tab listing the themes set to it, and MCP's `list_feedback_themes`. Also: who may do what
 * (a Viewer reads, another organisation sees nothing), the checks on each field (another project's feature, a
 * document that is not a feature, one in the trash, an assignee who may not triage, 8 KB of brief in UTF-8 bytes,
 * label limits), a deleted label or feature, an assignee who leaves the project or the organisation, two changes at
 * once, a change that changes nothing, the audit row without the brief, and the organisation export. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FEEDBACK_LIMITS, FeatureConnected, ThemeAnswer, ThemeList } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import type { ExportPartContext } from '../../privacy/export-job.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { feedbackOrgPart } from '../privacy.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'second' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)

interface Project {
  id: string
  key: string
}

/** A private project of A with the editors, the viewer and the second editor in their roles (B: B's owner's). */
async function project(orgId = A): Promise<Project> {
  const owner = orgId === A ? P.owner : P.outsider
  const key = `TF${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Theme fields ${key}`, key, description: 'FB-2', visibility: 'private' })
      if (orgId === A) {
        await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, actor, p.id, P.second.userId, 'editor')
        await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      }
      return p.id
    },
    { userId: owner.userId },
  )
  return { id, key }
}

async function newTheme(p: Project, title: string, orgId = A): Promise<{ id: string; key: string; number: number }> {
  const answer = await call(orgId === A ? P.editor : P.outsider, 'POST', `${org(orgId)}/spec-projects/${p.id}/themes`, { title })
  expect(answer.status).toBe(201)
  return answer.body.theme
}

async function feature(p: Project, name: string, title: string, orgId = A): Promise<{ id: string; name: string }> {
  const res = await call(orgId === A ? P.editor : P.outsider, 'POST', `${org(orgId)}/spec-projects/${p.id}/documents`, { kind: 'feature', name, title })
  expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null })
  return res.body
}

const patch = (who: Person | null, themeId: string, body: Record<string, unknown>, orgId = A) => call(who, 'PATCH', `${org(orgId)}/themes/${themeId}`, body)
const themeOf = (who: Person | null, themeId: string) => call(who, 'GET', `${org()}/themes/${themeId}`)
const themesOf = (who: Person | null, p: Project, query = '') => call(who, 'GET', `${org()}/spec-projects/${p.id}/themes${query}`)
const keysOf = async (who: Person, p: Project, query = ''): Promise<string[]> => {
  const res = await themesOf(who, p, query)
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return ThemeList.parse(res.body).items.map((t) => t.key)
}
const refusal = (res: { status: number; body: unknown }) => {
  const e = (res.body as { error?: { code: string; details?: unknown } }).error
  const path = Array.isArray(e?.details) ? (e.details[0] as { path: string }).path : ((e?.details as { field?: string } | undefined)?.field ?? null)
  return [res.status, e?.code, path]
}
const utf8 = (s: string) => new TextEncoder().encode(s).length

async function mcp(who: Person): Promise<Client> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'fb-2-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  return client
}

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tfd')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.second = await w.signIn(uniqueEmail('tfd-second'))
  await addMember(w, A, P.second, 'editor')
  await w.t.admin`update users set display_name = 'Ana Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Bo Second' where id = ${P.second.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

describe("a theme's fields", () => {
  test('an Editor sets type, priority, feature, assignee, labels and brief; the theme and the list show them; a new label joins the project; the audit row names the fields, never the brief', async () => {
    const p = await project()
    const checkout = await feature(p, 'checkout', 'Checkout')
    const theme = await newTheme(p, 'Slow checkout')
    const fresh = ThemeAnswer.parse((await themeOf(P.viewer, theme.id)).body).theme
    expect(fresh).toMatchObject({ type: null, priority: 'none', feature: null, assignee: null, labels: [], hasBrief: false, brief: null })

    const brief = '**12 people** say checkout is slow on mobile 🛒.\n\n- FB-1, FB-4\n- "It spins for a minute"'
    const res = await patch(P.editor, theme.id, { type: 'bug', priority: 'high', featureId: checkout.id, assigneeId: P.second.userId, labels: ['Mobile', 'payments'], brief })
    expect(res.status).toBe(200)
    const set = ThemeAnswer.parse(res.body).theme
    expect(set).toMatchObject({
      type: 'bug',
      priority: 'high',
      feature: { id: checkout.id, name: 'checkout', title: 'Checkout' },
      assignee: { userId: P.second.userId, name: 'Bo Second', former: false },
      hasBrief: true,
      brief,
    })
    expect(set.labels.map((l) => l.name)).toEqual(['Mobile', 'payments'])
    expect(Date.parse(set.updatedAt)).toBeGreaterThan(Date.parse(fresh.updatedAt))
    // the labels are the project's work item labels now
    const labels = (await w.t.admin`select name from work_item_labels where project_id = ${p.id} order by lower(name)`) as Array<{ name: string }>
    expect(labels.map((l) => l.name)).toEqual(['Mobile', 'payments'])
    // a Viewer reads them all, on the theme and on the list (the brief only on the theme); `next.fix` is what the reader may do (FDB-2)
    expect(set.next.fix).toBe('may')
    expect(ThemeAnswer.parse((await themeOf(P.viewer, theme.id)).body).theme).toEqual({ ...set, next: { ...set.next, fix: 'ask' } })
    const list = ThemeList.parse((await themesOf(P.viewer, p)).body)
    expect(list.items[0]).toMatchObject({ key: theme.key, type: 'bug', priority: 'high', feature: { name: 'checkout' }, assignee: { userId: P.second.userId }, hasBrief: true })
    expect('brief' in list.items[0]!).toBe(false)
    expect(list.labels.map((l) => l.name)).toEqual(['Mobile', 'payments'])

    const audit = await auditRows(w.t.admin, A, 'feedback.theme_updated')
    const row = audit.find((r) => r.target_id === theme.id)
    expect(row?.details).toMatchObject({ project_id: p.id, number: theme.number, fields: ['type', 'priority', 'feature', 'assignee', 'labels', 'brief'], status: 'open' })
    expect(JSON.stringify(audit)).not.toContain('12 people')
  })

  test('each field clears: null for type, feature, assignee and brief (a blank brief too), none for priority, an empty list for labels; the same values again change nothing and write no audit row', async () => {
    const p = await project()
    const f = await feature(p, 'search', 'Search')
    const theme = await newTheme(p, 'Search is weak')
    expect((await patch(P.editor, theme.id, { type: 'enhancement', priority: 'low', featureId: f.id, assigneeId: P.editor.userId, labels: ['search'], brief: 'Weak.' })).status).toBe(200)
    const before = ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme
    const rowsBefore = (await auditRows(w.t.admin, A, 'feedback.theme_updated')).filter((r) => r.target_id === theme.id).length
    // the same values, labels in another case: nothing changes
    const same = await patch(P.editor, theme.id, { type: 'enhancement', priority: 'low', featureId: f.id, assigneeId: P.editor.userId, labels: ['SEARCH'], brief: '  Weak.  ' })
    expect(ThemeAnswer.parse(same.body).theme.updatedAt).toBe(before.updatedAt)
    expect((await auditRows(w.t.admin, A, 'feedback.theme_updated')).filter((r) => r.target_id === theme.id).length).toBe(rowsBefore)

    const cleared = await patch(P.editor, theme.id, { type: null, priority: 'none', featureId: null, assigneeId: null, labels: [], brief: '   \n ' })
    expect(cleared.status).toBe(200)
    expect(ThemeAnswer.parse(cleared.body).theme).toMatchObject({ type: null, priority: 'none', feature: null, assignee: null, labels: [], hasBrief: false, brief: null })
    // the project keeps its label for other themes and work items
    expect(((await w.t.admin`select count(*)::int as n from work_item_labels where project_id = ${p.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('who may: a Viewer and a stranger to the project are refused, another organisation answers 404; nothing changed', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Rights')
    expect((await patch(P.viewer, theme.id, { priority: 'urgent' })).status).toBe(403)
    expect((await patch(P.outsider, theme.id, { priority: 'urgent' })).status).toBe(404)
    expect((await call(P.outsider, 'GET', `${org()}/themes/${theme.id}`)).status).toBe(404)
    expect((await call(P.outsider, 'GET', `${org()}/spec-projects/${p.id}/themes?priority=urgent`)).status).toBe(404)
    expect((await call(null, 'PATCH', `${org()}/themes/${theme.id}`, { priority: 'urgent' })).status).toBe(401)
    expect(ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme.priority).toBe('none')
  })

  test("the checks: another project's or organisation's feature, a document that is not a feature, a feature in the trash; an assignee who is a Viewer, not in the project or in another organisation; an unknown type or priority", async () => {
    const p = await project()
    const other = await project()
    const theme = await newTheme(p, 'Checks')
    const elsewhere = await feature(other, 'elsewhere', 'Elsewhere')
    const bProject = await project(B)
    const bFeature = await feature(bProject, 'b', 'B', B)
    const design = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/documents`, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    expect(design.status).toBe(201)
    const trashed = await feature(p, 'old', 'Old')
    expect((await call(P.owner, 'DELETE', `${org()}/documents/${trashed.id}`)).status).toBe(204)

    for (const featureId of [elsewhere.id, bFeature.id, design.body.id, trashed.id, Bun.randomUUIDv7()]) {
      expect([featureId, ...refusal(await patch(P.editor, theme.id, { featureId }))]).toEqual([featureId, 400, 'validation_failed', 'body.featureId'])
    }
    const stranger = await w.signIn(uniqueEmail('tfd-stranger'))
    await addMember(w, A, stranger, 'editor')
    for (const assigneeId of [P.viewer.userId, stranger.userId, P.outsider.userId, Bun.randomUUIDv7()]) {
      expect(refusal(await patch(P.editor, theme.id, { assigneeId }))).toEqual([400, 'validation_failed', 'body.assigneeId'])
    }
    // the organisation's Admin acts as the project's Admin: they may own a theme
    expect((await patch(P.editor, theme.id, { assigneeId: P.admin.userId })).status).toBe(200)
    expect((await patch(P.editor, theme.id, { type: 'wish' })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { priority: 'top' })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { featureId: 'checkout' })).status).toBe(400)
    // a refused change leaves the rest of the call unsaved too
    expect(refusal(await patch(P.editor, theme.id, { priority: 'urgent', featureId: elsewhere.id }))).toEqual([400, 'validation_failed', 'body.featureId'])
    expect(ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme).toMatchObject({ priority: 'none', feature: null, assignee: { userId: P.admin.userId } })
  })

  test('the brief: 8 KB of UTF-8 at most, counted in bytes (emoji are 4), no control characters, kept with its line breaks; labels: 20 at most, 50 characters each, no name twice in any case', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Limits')
    const max = FEEDBACK_LIMITS.themeBriefBytes
    const full = `${'🛒'.repeat(max / 4 - 1)}abcd`
    expect(utf8(full)).toBe(max)
    const ok = await patch(P.editor, theme.id, { brief: full })
    expect(ok.status).toBe(200)
    expect(ThemeAnswer.parse(ok.body).theme.brief).toBe(full)
    expect(refusal(await patch(P.editor, theme.id, { brief: `${full}e` }))).toEqual([422, 'invalid_feedback', 'body.brief'])
    expect((await patch(P.editor, theme.id, { brief: `${full}e` })).body.error.details).toMatchObject({ rule: 'max_bytes', max })
    expect(refusal(await patch(P.editor, theme.id, { brief: 'a\u0007b' }))).toEqual([422, 'invalid_feedback', 'body.brief'])
    expect((await patch(P.editor, theme.id, { brief: 'x'.repeat(max * 2 + 1) })).status).toBe(400)
    const lines = 'First line\n\n\tIndented, and <b>not HTML</b>'
    expect(ThemeAnswer.parse((await patch(P.editor, theme.id, { brief: lines })).body).theme.brief).toBe(lines)

    const twenty = Array.from({ length: 20 }, (_, i) => `l${i}`)
    expect((await patch(P.editor, theme.id, { labels: twenty })).status).toBe(200)
    expect((await patch(P.editor, theme.id, { labels: [...twenty, 'l20'] })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { labels: ['x'.repeat(51)] })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { labels: ['Mobile', 'mobile'] })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { labels: ['  '] })).status).toBe(400)
    const emoji = await patch(P.editor, theme.id, { labels: ['📱 mobile', ' trimmed '] })
    // Labels come by name in the database's collation, and where an emoji sorts is the collation's choice (C puts it
    // after letters, the English ICU and glibc ones before them: #818), so only the names are checked here
    expect(ThemeAnswer.parse(emoji.body).theme.labels.map((l) => l.name).sort()).toEqual(['trimmed', '📱 mobile'])
  })

  test('people who add and remove labels at once keep each other\'s; a brief written on an older one answers 409 stale and changes nothing', async () => {
    const p = await project()
    const theme = await newTheme(p, 'Search is slow')
    const now = async () => ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme
    expect((await patch(P.editor, theme.id, { labels: ['web', 'slow'] })).status).toBe(200)
    // both pages were opened before the other's change
    const both = await Promise.all([patch(P.editor, theme.id, { labelsAdd: ['mobile', 'WEB'] }), patch(P.second, theme.id, { labelsAdd: ['urgent'], labelsRemove: ['SLOW'] })])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect((await now()).labels.map((l) => l.name)).toEqual(['mobile', 'urgent', 'web'])
    // a label that is gone already changes nothing; more than 20 are refused, counted with a colleague's
    expect((await patch(P.editor, theme.id, { labelsRemove: ['slow'] })).status).toBe(200)
    const full = await patch(P.editor, theme.id, { labelsAdd: Array.from({ length: FEEDBACK_LIMITS.themeLabels - 2 }, (_, i) => `l${i}`) })
    expect([full.status, full.body.error.code, full.body.error.details[0].path]).toEqual([400, 'validation_failed', 'body.labelsAdd'])
    expect((await patch(P.editor, theme.id, { labels: ['one'], labelsAdd: ['two'] })).status).toBe(400)
    expect((await patch(P.editor, theme.id, { briefWas: null })).status).toBe(400)
    expect((await now()).labels).toHaveLength(3)

    expect((await patch(P.second, theme.id, { brief: 'Twelve people wait.', briefWas: null })).status).toBe(200)
    const late = await patch(P.editor, theme.id, { brief: 'Three people wait.', briefWas: null })
    expect([late.status, late.body.error.code, late.body.error.details]).toEqual([409, 'stale', { field: 'brief' }])
    expect((await now()).brief).toBe('Twelve people wait.')
    // the same text as the one saved meanwhile is no conflict; on the brief as it is now, mine goes in its place
    expect((await patch(P.editor, theme.id, { brief: 'Twelve people wait.', briefWas: null })).status).toBe(200)
    expect((await patch(P.editor, theme.id, { brief: 'Three people wait.', briefWas: 'Twelve people wait.' })).status).toBe(200)
    expect((await now()).brief).toBe('Three people wait.')
  })

  test('two changes at once to different fields both stay; a deleted label leaves its themes; a feature in the trash shows as none; a feature removed for good leaves the theme', async () => {
    const p = await project()
    const f = await feature(p, 'export', 'Export')
    const theme = await newTheme(p, 'Export times out')
    const [a, b] = await Promise.all([patch(P.editor, theme.id, { labels: ['export'] }), patch(P.second, theme.id, { priority: 'urgent', featureId: f.id })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme).toMatchObject({ priority: 'urgent', feature: { id: f.id }, labels: [{ name: 'export' }] })

    await w.t.admin`delete from work_item_labels where project_id = ${p.id} and name = 'export'`
    expect(ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme.labels).toEqual([])

    expect((await call(P.owner, 'DELETE', `${org()}/documents/${f.id}`)).status).toBe(204)
    expect(ThemeAnswer.parse((await themeOf(P.editor, theme.id)).body).theme.feature).toBeNull()
    expect(await keysOf(P.editor, p, '?feature=none')).toEqual([theme.key])
    await w.t.admin`delete from spec_documents where id = ${f.id}`
    const [row] = (await w.t.admin`select feature_id from feedback_themes where id = ${theme.id}`) as Array<{ feature_id: string | null }>
    expect(row!.feature_id).toBeNull()
  })

  test('an assignee who leaves the project, or becomes a Viewer, stops owning its themes; one who leaves the organisation shows as a former member; a deleted person leaves it unassigned', async () => {
    const p = await project()
    const [t1, t2, t3] = [await newTheme(p, 'One'), await newTheme(p, 'Two'), await newTheme(p, 'Three')]
    expect((await patch(P.editor, t1.id, { assigneeId: P.second.userId })).status).toBe(200)
    expect((await patch(P.editor, t2.id, { assigneeId: P.editor.userId })).status).toBe(200)
    // the second editor leaves the project
    expect((await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.second.userId}`)).status).toBe(204)
    expect(ThemeAnswer.parse((await themeOf(P.editor, t1.id)).body).theme.assignee).toBeNull()
    // the editor becomes a Viewer
    expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/members/${P.editor.userId}`, { role: 'viewer' })).status).toBe(200)
    expect(ThemeAnswer.parse((await themeOf(P.viewer, t2.id)).body).theme.assignee).toBeNull()
    expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/members/${P.editor.userId}`, { role: 'editor' })).status).toBe(200)

    const leaver = await w.signIn(uniqueEmail('tfd-leaver'))
    await addMember(w, A, leaver, 'admin')
    await w.t.admin`update users set display_name = 'Lee Leaver' where id = ${leaver.userId}`
    expect((await patch(P.editor, t3.id, { assigneeId: leaver.userId })).status).toBe(200)
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
    // PLT-04's users policy shows only members: a former member keeps the id without a name, as FB-1's submitter does
    expect(ThemeAnswer.parse((await themeOf(P.editor, t3.id)).body).theme.assignee).toEqual({ userId: leaver.userId, name: null, former: true })
    await w.t.admin`delete from users where id = ${leaver.userId}`
    expect(ThemeAnswer.parse((await themeOf(P.editor, t3.id)).body).theme.assignee).toBeNull()
  })
})

describe('the themes list: filters and sorts by each field', () => {
  test('filters by type (and none), priority, feature (and none), assignee (a person, me, none) and label (any case), alone and together; the labels answer stays whole', async () => {
    const p = await project()
    const checkout = await feature(p, 'checkout', 'Checkout')
    const search = await feature(p, 'search', 'Search')
    const t = [await newTheme(p, 'A'), await newTheme(p, 'B'), await newTheme(p, 'C'), await newTheme(p, 'D')]
    await patch(P.editor, t[0]!.id, { type: 'bug', priority: 'urgent', featureId: checkout.id, assigneeId: P.editor.userId, labels: ['Mobile'] })
    await patch(P.editor, t[1]!.id, { type: 'feature_request', priority: 'high', featureId: search.id, assigneeId: P.second.userId, labels: ['mobile', 'web'] })
    await patch(P.editor, t[2]!.id, { type: 'bug', priority: 'low', labels: ['web'] })
    const k = t.map((x) => x.key)

    expect(await keysOf(P.viewer, p, '?type=bug')).toEqual([k[0], k[2]])
    expect(await keysOf(P.viewer, p, '?type=none')).toEqual([k[3]])
    expect(await keysOf(P.viewer, p, '?priority=high')).toEqual([k[1]])
    expect(await keysOf(P.viewer, p, '?priority=none')).toEqual([k[3]])
    expect(await keysOf(P.viewer, p, `?feature=${checkout.id}`)).toEqual([k[0]])
    expect(await keysOf(P.viewer, p, '?feature=none')).toEqual([k[2], k[3]])
    expect(await keysOf(P.viewer, p, `?assignee=${P.second.userId}`)).toEqual([k[1]])
    expect(await keysOf(P.editor, p, '?assignee=me')).toEqual([k[0]])
    expect(await keysOf(P.viewer, p, '?assignee=me')).toEqual([])
    expect(await keysOf(P.viewer, p, '?assignee=none')).toEqual([k[2], k[3]])
    expect(await keysOf(P.viewer, p, '?label=MOBILE')).toEqual([k[0], k[1]])
    expect(await keysOf(P.viewer, p, '?label=web&type=bug')).toEqual([k[2]])
    expect(await keysOf(P.viewer, p, '?label=nothing')).toEqual([])
    expect(await keysOf(P.viewer, p, '?type=bug&priority=urgent&assignee=me')).toEqual([])
    const filtered = ThemeList.parse((await themesOf(P.viewer, p, '?label=web')).body)
    expect(filtered.labels.map((l) => l.name)).toEqual(['Mobile', 'web'])
    // a filter the API does not know answers 400
    for (const q of ['?type=wish', '?priority=top', '?feature=checkout', '?assignee=bob', `?label=${'x'.repeat(51)}`]) expect((await themesOf(P.viewer, p, q)).status).toBe(400)
  })

  test('sorts by priority (Urgent first), type, feature, assignee and first label (A first), those without last, ties by number', async () => {
    const p = await project()
    const zed = await feature(p, 'zed', 'Zed payments')
    const alpha = await feature(p, 'alpha', 'Alpha search')
    const t = [await newTheme(p, 'One'), await newTheme(p, 'Two'), await newTheme(p, 'Three'), await newTheme(p, 'Four')]
    const k = t.map((x) => x.key)
    await patch(P.editor, t[0]!.id, { priority: 'low', type: 'other', featureId: zed.id, assigneeId: P.second.userId, labels: ['zebra'] })
    await patch(P.editor, t[1]!.id, { priority: 'urgent', type: 'enhancement', assigneeId: P.editor.userId, labels: ['apple', 'zoo'] })
    await patch(P.editor, t[2]!.id, { priority: 'urgent', type: 'bug', featureId: alpha.id })
    expect(await keysOf(P.viewer, p, '?sort=priority')).toEqual([k[1], k[2], k[0], k[3]])
    expect(await keysOf(P.viewer, p, '?sort=type')).toEqual([k[2], k[1], k[0], k[3]])
    expect(await keysOf(P.viewer, p, '?sort=feature')).toEqual([k[2], k[0], k[1], k[3]])
    expect(await keysOf(P.viewer, p, '?sort=assignee')).toEqual([k[1], k[0], k[2], k[3]])
    expect(await keysOf(P.viewer, p, '?sort=labels')).toEqual([k[1], k[0], k[2], k[3]])
    expect(await keysOf(P.viewer, p, '?sort=priority&priority=urgent')).toEqual([k[1], k[2]])
    expect(await keysOf(P.viewer, p)).toEqual(k)
  })
})

describe('the feature and MCP', () => {
  test('a project with more than a thousand themes: the newest ones are in the list, by number', async () => {
    const p = await project()
    await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title, status) select gen_random_uuid(), ${A}, ${p.id}, g, 'Theme ' || g, 'open' from generate_series(1, 1003) g`
    const { items } = ThemeList.parse((await themesOf(P.editor, p)).body)
    expect(items.map((t) => t.number)).toEqual(Array.from({ length: 1000 }, (_, i) => i + 4))
  })

  test('the feature "Checkout" lists the themes set to it on its Connected tab (with how), for a Viewer too; a theme moved to another feature leaves it', async () => {
    const p = await project()
    const checkout = await feature(p, 'checkout', 'Checkout')
    const search = await feature(p, 'search', 'Search')
    const slow = await newTheme(p, 'Slow checkout')
    const coupons = await newTheme(p, 'Coupons')
    await newTheme(p, 'Unrelated')
    await patch(P.editor, slow.id, { featureId: checkout.id })
    await patch(P.editor, coupons.id, { featureId: checkout.id, type: 'feature_request' })
    const connected = await call(P.viewer, 'GET', `${org()}/documents/${checkout.id}/connected`)
    expect(connected.status).toBe(200)
    const out = FeatureConnected.parse(connected.body)
    expect(out.themes!.map((t) => [t.number, t.via])).toEqual([
      [slow.number, ['feature']],
      [coupons.number, ['feature']],
    ])
    expect(out.counts.themes).toBe(2)
    await patch(P.editor, coupons.id, { featureId: search.id })
    expect(FeatureConnected.parse((await call(P.viewer, 'GET', `${org()}/documents/${checkout.id}/connected`)).body).themes!.map((t) => t.number)).toEqual([slow.number])
    expect(FeatureConnected.parse((await call(P.viewer, 'GET', `${org()}/documents/${search.id}/connected`)).body).themes!.map((t) => t.number)).toEqual([coupons.number])
  })

  test("list_feedback_themes answers each theme's fields and the start of its brief, filters by type, priority, assignee and label, and sorts by priority", async () => {
    const p = await project()
    const checkout = await feature(p, 'checkout', 'Checkout')
    const a = await newTheme(p, 'Slow checkout')
    const b = await newTheme(p, 'Dark mode')
    const long = `${'Evidence. '.repeat(150)}`
    await patch(P.editor, a.id, { type: 'bug', priority: 'high', featureId: checkout.id, assigneeId: P.editor.userId, labels: ['mobile'], brief: long })
    await patch(P.editor, b.id, { type: 'feature_request', priority: 'urgent', brief: 'Short.' })
    const client = await mcp(P.editor)
    try {
      const all = (await client.callTool({ name: 'list_feedback_themes', arguments: { project: p.key, sort: 'priority' } })) as ToolResult
      expect(all.isError).toBeUndefined()
      expect(all.structuredContent.themes.map((t: { key: string }) => t.key)).toEqual([b.key, a.key])
      const slow = all.structuredContent.themes[1]
      expect(slow).toMatchObject({ type: 'bug', priority: 'high', feature: { name: 'checkout', title: 'Checkout' }, assignee: { name: 'Ana Editor', former: false }, labels: ['mobile'], briefTruncated: true })
      expect(slow.brief).toBe(long.slice(0, 1000))
      expect(all.structuredContent.themes[0]).toMatchObject({ brief: 'Short.', briefTruncated: false, feature: null, assignee: null, labels: [] })
      expect(all.content[0]!.text).toContain(`**${a.key}** Slow checkout (open, bug, high priority, feature Checkout, assigned to Ana Editor, labels mobile, 0 items, 0 quotes)`)
      const mine = (await client.callTool({ name: 'list_feedback_themes', arguments: { project: p.key, assignee: 'me', type: 'bug', label: 'MOBILE' } })) as ToolResult
      expect(mine.structuredContent.themes.map((t: { key: string }) => t.key)).toEqual([a.key])
      const none = (await client.callTool({ name: 'list_feedback_themes', arguments: { project: p.key, priority: 'low' } })) as ToolResult
      expect(none.structuredContent.themes).toEqual([])
    } finally {
      await client.close()
    }
  })

  test("the organisation export's themes.json carries the fields and the brief", async () => {
    const p = await project()
    const f = await feature(p, 'checkout', 'Checkout')
    const theme = await newTheme(p, 'Export me')
    await patch(P.editor, theme.id, { type: 'other', priority: 'medium', featureId: f.id, assigneeId: P.second.userId, brief: 'A brief.' })
    const files = new Map<string, unknown>()
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'org',
      orgId: A,
      userId: P.owner.userId,
      db: w.t.db,
      archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v), addText: (path: string, v: string) => files.set(path, v), addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: log.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await feedbackOrgPart(ctx)
    const themes = files.get(`specs/${p.key}/themes.json`) as Array<Record<string, unknown>>
    expect(themes.find((t) => t.id === theme.id)).toMatchObject({ type: 'other', priority: 'medium', featureId: f.id, assigneeId: P.second.userId, brief: 'A brief.' })
  })
})
