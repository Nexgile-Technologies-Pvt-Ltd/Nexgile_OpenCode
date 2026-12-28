/**
 * PGE-7 on PostgreSQL through platform-api's routes: which pages are one-page summaries and what they are of, whether one is a draft,
 * "This is right" for the text that was read, the sources that changed since, "Not now" until they change again, and who may see and say
 * what (roles, a part of the project, somebody without the feedback, another organisation, a token). Making one is
 * `test/mcp-summaries.integration.ts`. Run by `bun run test:platform summaries.integration` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_SUMMARY_ROUTES, type SummaryDetail } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../areas/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createSummary, summaryName } from '../service.ts'
import { idsByKind, renewSummary, sourcesNow, type StoredSource } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'part' | 'stranger' | 'outsider', Person>
let keys = 0

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]
function good<T extends Answer>(res: T): T {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text.slice(0, 600)}`)
  return res
}
const actor = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T,>(who: Person, run: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, run, { userId: who.userId }) as Promise<T>

interface Project {
  id: string
  key: string
  specId: string
  requirements: string
  overview: string
  item: string
  theme: string
  phase: string
  release: string
  point: string
}

async function setMarkdown(documentId: string, markdown: string): Promise<void> {
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha(markdown)}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}

/** A project with one source of each kind. */
async function project(): Promise<Project> {
  const key = `SU${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + Math.floor(keys / 26))}`
  keys++
  const made = await inOrg<Omit<Project, 'item' | 'theme' | 'phase' | 'release' | 'point'>>(P.owner, async (tx) => {
    const by = actor(P.owner)
    const p = await createProject(tx, sctx, by, { name: `Summaries ${key}`, key, description: 'PGE-7', visibility: 'private' })
    for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, by, p.id, P[role].userId, role)
    const { spec, documents } = await createSpec(tx, sctx, by, p.id, { name: `basket ${key.toLowerCase()}`, type: 'feature', description: 'The basket' })
    const overview = await createProjectDoc(tx, sctx, by, p.id, { kind: 'product', name: 'overview', title: 'Overview' })
    return { id: p.id, key, specId: spec.id, requirements: documents.find((d) => d.kind === 'requirements')!.id, overview: overview.id }
  })
  await setMarkdown(made.requirements, '# Requirements\n\nA basket is kept for 30 days.\n')
  await setMarkdown(made.overview, '# Overview\n\nA shop for books.\n')
  const at = new Date(w.clock.now)
  const [item, theme, phase, release, point] = Array.from({ length: 5 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string]
  await w.t.admin`insert into work_items (id, org_id, project_id, number, title, created_at, updated_at) values (${item}, ${A}, ${made.id}, 901, 'Keep the basket', ${at}, ${at})`
  await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title, description, created_at, updated_at) values (${theme}, ${A}, ${made.id}, 901, 'Remember my basket', 'Many ask', ${at}, ${at})`
  await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, created_at, updated_at) values (${phase}, ${A}, ${made.id}, 'Beta', 500, '2026-12-01', '2027-01-16', ${at}, ${at})`
  await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind, release_date, note, scope, created_at, updated_at) values (${release}, ${A}, ${made.id}, '1.0', 'release', '2027-02-01', '', '{"type":"project"}', ${at}, ${at})`
  await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, title, state, source, created_at, updated_at) values (${point}, ${A}, ${made.id}, 901, 'contradiction', 'Which limit holds?', 'open', 'person', ${at}, ${at})`
  return { ...made, item, theme, phase, release, point }
}

const refsOf = (p: Project) =>
  [
    { kind: 'document', id: p.overview }, { kind: 'document', id: p.requirements }, { kind: 'item', id: p.item }, { kind: 'theme', id: p.theme }, { kind: 'phase', id: p.phase }, { kind: 'release', id: p.release }, { kind: 'point', id: p.point },
  ] as const
const stampsNow = (p: Project) =>
  inOrg<StoredSource[]>(P.owner, async (tx) => {
    const now = await sourcesNow(tx, p.id, idsByKind(refsOf(p)))
    return refsOf(p).map(({ kind, id }) => ({ kind, id, stamp: now.get(id)!.stamp }))
  })
/** What the agent of a chat does when its statements are right. */
async function summary(p: Project, of: Parameters<typeof createSummary>[4]['of'] = { kind: 'product', id: null, slug: '' }, who = P.editor): Promise<string> {
  const sources = await stampsNow(p)
  return (await inOrg<{ id: string }>(who, (tx) => createSummary(tx, sctx, actor(who), p.id, { of, title: 'On one page', markdown: '---\ninclusion: manual\n---\n\n# On one page\n\nA shop for books.\n', sources }))).id
}

const listPath = (p: Pick<Project, 'id'>, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${p.id}/summaries`
const onePath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${id}/summary`
const list = async (who: Person, p: Project) => SPECS_SUMMARY_ROUTES['specs.summaries.list'].response.parse(good(await call(who, 'GET', listPath(p))).body)
const read = async (who: Person, id: string): Promise<SummaryDetail | null> => SPECS_SUMMARY_ROUTES['specs.summaries.get'].response.parse(good(await call(who, 'GET', onePath(id))).body).summary
const shaOf = async (id: string) => (await w.t.admin`select markdown_sha256 as sha from spec_documents where id = ${id}`)[0]!.sha as string
const sayRight = (who: Person | null, id: string, sha256: string, headers?: Record<string, string>) => call(who, 'POST', `${onePath(id)}/right`, { sha256 }, headers)
const later = (who: Person | null, id: string, sources: string[]) => call(who, 'POST', `${onePath(id)}/later`, { sources })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'sum')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['commenter', 'part', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`sum-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})
beforeEach(() => {
  w.clock.now += 61_000
})
afterAll(async () => {
  await w?.close()
})

describe('which pages are summaries', () => {
  test('the list names them with what they are of; an ordinary page is none', async () => {
    const p = await project()
    expect(await list(P.viewer, p)).toEqual({ items: [], mayMake: false })
    expect((await list(P.editor, p)).mayMake).toBe(true)
    const [product, spec] = [await summary(p), await summary(p, { kind: 'spec', id: p.specId, slug: 'basket' })]
    const { items } = await list(P.viewer, p)
    expect(items.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      { documentId: product, name: 'summary', title: 'On one page', of: { kind: 'product', id: null }, isDraft: true },
      { documentId: spec, name: 'summary-basket', title: 'On one page', of: { kind: 'spec', id: p.specId }, isDraft: true },
    ])
    expect(await read(P.viewer, p.overview)).toBeNull()
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${product}`
    expect((await list(P.viewer, p)).items.map((i) => i.documentId)).toEqual([spec])
  })

  test('its name is that of its folder or spec, and the first one that is free', async () => {
    const p = await project()
    await inOrg(P.owner, (tx) => createProjectDoc(tx, sctx, actor(P.owner), p.id, { kind: 'product', name: 'summary', title: 'Somebody wrote this' }))
    await summary(p)
    expect((await list(P.owner, p)).items.map((i) => i.name)).toEqual(['summary-2'])
    expect(summaryName({ kind: 'folder', slug: `${'Zahlung & Kasse '.repeat(9)}` }).length).toBeLessThanOrEqual(64)
    expect(summaryName({ kind: 'folder', slug: '支払い' })).toMatch(/^summary[a-z0-9-]*$/)
  })
})

describe('a draft until somebody says that it is right', () => {
  test('of the text that the person read; another text makes it a draft again', async () => {
    const p = await project()
    const id = await summary(p)
    const before = await read(P.viewer, id)
    expect(before).toMatchObject({ of: { kind: 'product', id: null }, isDraft: true, rightAt: null, rightBy: null, changed: [], mayChange: false, madeBy: { name: 'Eddie Editor' } })
    expect(before!.sources.map((s) => [s.kind, s.key, s.name, s.state])).toEqual([
      ['document', null, 'Overview', 'same'], ['document', null, expect.stringContaining('asket'), 'same'], ['item', `${p.key}-901`, 'Keep the basket', 'same'], ['theme', 'THM-901', 'Remember my basket', 'same'],
      ['phase', null, 'Beta', 'same'], ['release', null, '1.0', 'same'], ['point', 'OP-901', 'Which limit holds?', 'same'],
    ])
    const text = await shaOf(id)
    expect(errorOf(await sayRight(P.editor, id, sha('a text of before')))).toEqual([409, 'conflict'])
    const said = good(await sayRight(P.editor, id, text)).body.summary as SummaryDetail
    expect(said).toMatchObject({ isDraft: false, rightBy: { id: P.editor.userId, name: 'Eddie Editor' }, rightAt: new Date(w.clock.now).toISOString() })
    // said twice, the first one stays
    w.clock.now += 5000
    expect((good(await sayRight(P.owner, id, text)).body.summary as SummaryDetail).rightBy?.id).toBe(P.editor.userId)
    const entries = await auditRows(w.t.admin, A, 'specs.summary.right')
    expect(entries.filter((e) => JSON.stringify(e).includes(id))).toHaveLength(1)
    await setMarkdown(id, '# On one page\n\nA shop for old books.\n')
    expect(await read(P.viewer, id)).toMatchObject({ isDraft: true, rightBy: { id: P.editor.userId } })
    expect((await list(P.viewer, p)).items[0]!.isDraft).toBe(true)
  })

  test('two people at once: both answers are good, and one entry is written', async () => {
    const p = await project()
    const id = await summary(p)
    const text = await shaOf(id)
    const both = await Promise.all([sayRight(P.editor, id, text), sayRight(P.owner, id, text)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect((await auditRows(w.t.admin, A, 'specs.summary.right')).filter((e) => JSON.stringify(e).includes(id))).toHaveLength(1)
  })
})

describe('what changed since', () => {
  test('each kind of source by what a summary says of it; what it does not say changes nothing', async () => {
    const p = await project()
    const id = await summary(p)
    const changed = async () => (await read(P.viewer, id))!.changed
    // a new note at a theme, and an item's order on a board
    await w.t.admin`update feedback_themes set updated_at = now() where id = ${p.theme}`
    await w.t.admin`update work_items set updated_at = now(), priority = 'high' where id = ${p.item}`
    expect(await changed()).toEqual([])
    await setMarkdown(p.requirements, '# Requirements\n\nA basket is kept for 45 days.\n')
    await w.t.admin`update work_items set title = 'Keep the basket longer' where id = ${p.item}`
    await w.t.admin`update feedback_themes set title = 'Remember it' where id = ${p.theme}`
    await w.t.admin`update spec_project_phases set target_date = '2027-01-30' where id = ${p.phase}`
    await w.t.admin`update spec_releases set release_date = '2027-03-01' where id = ${p.release}`
    await w.t.admin`update open_points set due_on = '2027-01-05' where id = ${p.point}`
    expect((await changed()).toSorted()).toEqual([p.requirements, p.item, p.theme, p.phase, p.release, p.point].toSorted())
    const { sources } = (await read(P.viewer, id))!
    expect(sources.find((s) => s.id === p.item)).toMatchObject({ name: 'Keep the basket longer', state: 'changed' })
    // brought up to date
    const now = await stampsNow(p)
    await inOrg(P.editor, (tx) => renewSummary(tx, id, now, { userId: P.editor.userId, at: new Date(w.clock.now) }))
    expect(await changed()).toEqual([])
  })

  test('"Not now" is about the change that somebody saw: the next one is told again, and a source that was deleted too', async () => {
    const p = await project()
    const id = await summary(p)
    await setMarkdown(p.requirements, '# Requirements\n\nA basket is kept for 45 days.\n')
    await setMarkdown(p.overview, '# Overview\n\nA shop for old books.\n')
    const put = good(await later(P.editor, id, [p.requirements])).body.summary as SummaryDetail
    expect(put.changed).toEqual([p.overview])
    // it goes on saying that it is another one
    expect(put.sources.find((s) => s.id === p.requirements)?.state).toBe('changed')
    expect((await auditRows(w.t.admin, A, 'specs.summary.put_off')).filter((e) => JSON.stringify(e).includes(id))).toHaveLength(1)
    await setMarkdown(p.requirements, '# Requirements\n\nA basket is kept for 60 days.\n')
    expect((await read(P.editor, id))!.changed.toSorted()).toEqual([p.overview, p.requirements].toSorted())
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${p.overview}`
    const gone = (await read(P.editor, id))!
    expect([gone.changed.includes(p.overview), gone.sources[0]]).toEqual([true, { kind: 'document', id: p.overview, name: null, key: null, document: null, state: 'gone' }])
    expect((good(await later(P.editor, id, [p.overview, p.requirements])).body.summary as SummaryDetail).changed).toEqual([])
    // nothing of it is written for something that is no source
    expect((good(await later(P.editor, id, [Bun.randomUUIDv7()])).body.summary as SummaryDetail).changed).toEqual([])
    expect((await auditRows(w.t.admin, A, 'specs.summary.put_off')).filter((e) => JSON.stringify(e).includes(id))).toHaveLength(2)
  })

  test('who was given the page alone is told neither the names of its sources nor that one changed; somebody with a part of the project has no summary', async () => {
    const p = await project()
    const id = await summary(p, { kind: 'spec', id: p.specId, slug: 'basket' })
    await setMarkdown(p.overview, '# Overview\n\nA shop for old books.\n')
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${p.id}, ${id}, ${P.stranger.userId}, 'viewer', ${P.owner.userId})`
    const theirs = (await read(P.stranger, id))!
    expect([theirs.changed, theirs.mayChange, theirs.isDraft]).toEqual([[], false, true])
    expect(theirs.sources).toHaveLength(7)
    expect(theirs.sources.every((s) => s.state === 'closed' && s.name === null && s.key === null && s.document === null)).toBe(true)
    expect(errorOf(await call(P.stranger, 'GET', listPath(p)))).toEqual([404, 'not_found'])
    const guest = await w.signIn(uniqueEmail('sum-guest', 'guests.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: p.id, documentId: id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'commenter', now: w.clock.now })
    expect((await read(guest, id))!).toMatchObject({ isDraft: true, mayChange: false, changed: [], sources: Array.from({ length: 7 }, () => ({ state: 'closed', name: null })) })
    for (const res of [await sayRight(guest, id, await shaOf(id)), await later(guest, id, [p.overview])]) expect(errorOf(res)).toEqual([404, 'not_found'])

    const feature = await inOrg<{ id: string }>(P.owner, (tx) => createProjectDoc(tx, sctx, actor(P.owner), p.id, { kind: 'feature', name: 'cart', title: 'Cart' }))
    await inOrg(P.owner, (tx) => writeAreaMember(tx, { projectId: p.id, userId: P.part.userId, role: 'editor', documentIds: [feature.id], by: P.owner.userId, at: new Date(w.clock.now) }))
    expect(errorOf(await call(P.part, 'GET', onePath(id)))).toEqual([404, 'not_found'])
    expect(await list(P.part, p)).toEqual({ items: [], mayMake: false })
  })
})

describe('who may do what', () => {
  test('nobody signed in, no member of the project, another organisation; a Viewer and a Commenter read and say nothing', async () => {
    const p = await project()
    const id = await summary(p)
    const text = await shaOf(id)
    expect(errorOf(await call(null, 'GET', onePath(id)))).toEqual([401, 'unauthenticated'])
    expect(errorOf(await call(P.stranger, 'GET', onePath(id)))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.stranger, 'GET', listPath(p)))).toEqual([404, 'not_found'])
    expect((await call(P.outsider, 'GET', onePath(id))).status).toBeGreaterThanOrEqual(403)
    expect(errorOf(await call(P.outsider, 'GET', onePath(id, c.orgB.id)))).toEqual([404, 'not_found'])
    for (const who of [P.viewer, P.commenter]) {
      expect((await read(who, id))?.mayChange).toBe(false)
      expect(errorOf(await sayRight(who, id, text))).toEqual([403, 'forbidden'])
      expect(errorOf(await later(who, id, [p.overview]))).toEqual([403, 'forbidden'])
    }
    // of a page that is no summary there is nothing to say
    expect(errorOf(await sayRight(P.editor, p.overview, await shaOf(p.overview)))).toEqual([404, 'not_found'])
    expect((await read(P.editor, id))!.isDraft).toBe(true)
  })

  test('a token reads, and says nothing for a person', async () => {
    const p = await project()
    const id = await summary(p)
    const at = new Date(w.clock.now)
    const { token } = await w.t.db.withOrg(A, (tx) =>
      insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: 'summaries', scopes: ['specs:read'], serviceRole: null, createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }),
    )
    const headers = { authorization: `Bearer ${token}` }
    expect((await call(null, 'GET', onePath(id), undefined, headers)).status).toBe(200)
    expect((await sayRight(null, id, await shaOf(id), headers)).status).toBeGreaterThanOrEqual(401)
    expect((await read(P.editor, id))!.isDraft).toBe(true)
  })

  test('the kill switch: nothing is said, and what is there can be read', async () => {
    const p = await project()
    const id = await summary(p)
    const set = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.summaries', (before) => ({ ...before, enabled: true, denyOrgs: on ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `PGE-7 test: ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await set(false)
    try {
      expect(errorOf(await sayRight(P.editor, id, await shaOf(id)))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await later(P.editor, id, [p.overview]))).toEqual([403, 'feature_disabled'])
      expect([(await read(P.editor, id))?.mayChange, (await list(P.editor, p)).mayMake]).toEqual([false, false])
    } finally {
      await set(true)
    }
    expect((await list(P.editor, p)).mayMake).toBe(true)
  })
})
