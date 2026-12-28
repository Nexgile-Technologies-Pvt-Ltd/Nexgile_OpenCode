/**
 * KNW-5 on PostgreSQL through platform-api's routes: clickable designs and slides, their versions, the agent's drafts that only the
 * person who asked sees, comments on a place, who may read and change them (roles, shares, guests, a part of the project, a locked
 * document, another organisation), what is refused as a page, two people at once, the kill switch `specs.drawings` and the sweep.
 * Run by `bun run test:platform drawings` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DRAWINGS_LIMITS, DrawingDetail, DrawingList, type Drawing } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../areas/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { addVersion, createDrawing } from '../service.ts'
import { sweepDrawings } from '../sweep.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
let keys = 0

const REQUIREMENTS = `# Requirements: Cart

## Requirement 1: Add to the cart

**User Story:** As a shopper, I want to add items, so that I can buy them.

### Acceptance Criteria

1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart
2. THE SYSTEM SHALL keep the cart for 30 days

## Requirement 2: Pay

**User Story:** As a shopper, I want to pay, so that I get my items.

### Acceptance Criteria

1. THE SYSTEM SHALL take cards
`
const page = (body = '<button data-criterion="1.1">Add</button><p data-criterion="1.2 2.1">30 days</p>') => `<!doctype html><html><head><title>Cart</title></head><body>${body}</body></html>`
const slides = (n: number) => page(Array.from({ length: n }, (_, i) => `<section data-slide><h1>Slide ${i + 1}</h1></section>`).join(''))

interface Project {
  id: string
  key: string
  specId: string
  slug: string
  requirements: string
  design: string
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]
const reasonOf = (res: Answer) => [res.status, res.body.error?.details?.reason]
function good<T extends Answer>(res: T): T {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text.slice(0, 600)}`)
  return res
}
const actor = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T,>(who: Person, run: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, run, { userId: who.userId }) as Promise<T>

async function project(): Promise<Project> {
  const key = `DR${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const made = await inOrg<Project>(P.owner, async (tx) => {
    const by = actor(P.owner)
    const p = await createProject(tx, sctx, by, { name: `Drawings ${key}`, key, description: 'KNW-5', visibility: 'private' })
    for (const k of ['editor', 'editor2'] as const) await putMember(tx, sctx, by, p.id, P[k].userId, 'editor')
    await putMember(tx, sctx, by, p.id, P.commenter.userId, 'commenter')
    await putMember(tx, sctx, by, p.id, P.viewer.userId, 'viewer')
    const { spec, documents } = await createSpec(tx, sctx, by, p.id, { name: `cart ${key.toLowerCase()}`, type: 'feature', description: 'The cart' })
    return { id: p.id, key, specId: spec.id, slug: spec.slug, requirements: documents.find((d) => d.kind === 'requirements')!.id, design: documents.find((d) => d.kind === 'design')!.id }
  })
  await setMarkdown(made.requirements, REQUIREMENTS)
  return made
}
async function setMarkdown(documentId: string, markdown: string): Promise<void> {
  const sha = createHash('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}

const listPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/drawings`
const onePath = (id: string, orgId = A) => `${org(orgId)}/drawings/${id}`
const ofDocument = (id: string, orgId = A) => `${org(orgId)}/documents/${id}/drawings`
const upload = (who: Person | null, p: Pick<Project, 'id'>, body: Record<string, unknown> = {}, headers?: Record<string, string>) => call(who, 'POST', listPath(p), { kind: 'clickable', title: 'The cart', html: page(), ...body }, headers)
const uploaded = async (who: Person, p: Project, body: Record<string, unknown> = {}): Promise<DrawingDetail> => DrawingDetail.parse(good(await upload(who, p, body)).body)
const read = async (who: Person, id: string): Promise<DrawingDetail> => DrawingDetail.parse(good(await call(who, 'GET', onePath(id))).body)
const htmlOf = async (who: Person, id: string, number: number): Promise<string> => good(await call(who, 'GET', `${onePath(id)}/versions/${number}`)).body.html
const titles = async (who: Person, p: Project): Promise<string[]> => DrawingList.parse(good(await call(who, 'GET', listPath(p))).body).items.map((d) => d.title)

/** What the agent of a chat does for this person. */
const drafted = (who: Person, p: Project, input: { html?: string; title?: string; documentId?: string | null; requirement?: string | null } = {}) =>
  inOrg<string>(who, (tx) => createDrawing(tx, sctx, actor(who), { projectId: p.id, documentId: input.documentId ?? null, requirement: input.requirement ?? null }, { kind: 'clickable', title: input.title ?? 'A draft', html: input.html ?? page() }, { agent: true, note: 'The first page' }))
const changed = (who: Person, id: string, after: number, html = page('<p>changed</p>'), note = 'The heading') => inOrg<number>(who, (tx) => addVersion(tx, sctx, actor(who), id, { after, html }, { agent: true, note }))

async function mint(who: Person, scopes: string[]): Promise<Record<string, string>> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(A, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `drawings ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }),
  )
  return { authorization: `Bearer ${token}` }
}

async function setDrawings(on: boolean): Promise<void> {
  await changeFlag(w.t.db, 'specs.drawings', (before) => ({ ...before, enabled: true, denyOrgs: on ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `KNW-5 test: ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'drw')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`drw-${k}`))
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

describe('an uploaded page', () => {
  test('is there for everybody of the project, with its criteria, its marks, its document and what it would load', async () => {
    const p = await project()
    const html = page('<button data-criterion="1.1">Add</button><img src="https://pictures.example.test/a.png">')
    const made = await uploaded(P.editor, p, { html, documentId: p.requirements, requirement: '1' })
    expect(made).toMatchObject({ kind: 'clickable', title: 'The cart', requirement: '1', requirementTitle: 'Add to the cart', version: 1, isDraft: false, openComments: 0, may: { comment: true, edit: true } })
    expect(made.document).toMatchObject({ id: p.requirements, kind: 'requirements', specSlug: p.slug })
    expect(made.criteria).toEqual([
      { id: '1.1', text: 'WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart' },
      { id: '1.2', text: 'THE SYSTEM SHALL keep the cart for 30 days' },
    ])
    expect(made.versions).toEqual([
      { number: 1, isByAgent: false, note: '', madeBy: { id: P.editor.userId, name: 'Eddie Editor' }, madeAt: expect.any(String), keptAt: expect.any(String), marks: ['1.1'], reaches: ['pictures.example.test'], slides: null },
    ])
    expect(await htmlOf(P.viewer, made.id, 1)).toBe(html)
    const seen = await read(P.viewer, made.id)
    expect(seen.may).toEqual({ comment: false, edit: false })
    expect((await read(P.commenter, made.id)).may).toEqual({ comment: true, edit: false })

    // the list of the project and the one of its document; another document has none
    const list = DrawingList.parse(good(await call(P.viewer, 'GET', listPath(p))).body)
    expect([list.enabled, list.mayEdit, list.items.map((d) => d.id)]).toEqual([true, false, [made.id]])
    expect(good(await call(P.editor, 'GET', ofDocument(p.requirements))).body).toMatchObject({ mayEdit: true, items: [{ id: made.id }] })
    expect(good(await call(P.editor, 'GET', ofDocument(p.design))).body.items).toEqual([])

    // the activity and the audit log name it, and never a word of it
    const [row] = await auditRows(w.t.admin, A, 'specs.drawing.created')
    expect(row!.details).toMatchObject({ kind: 'clickable', version: 1, byAgent: false })
    expect(JSON.stringify(row)).not.toContain('The cart')
    const shown = good(await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/activity`)).body.items as Array<{ verb: string; objectId: string }>
    expect(shown.filter((e) => e.verb === 'specs.drawing.created').map((e) => e.objectId)).toEqual([made.id])
  })

  test('the criteria are those of the text now; of the whole document without a requirement; none when the requirement is gone', async () => {
    const p = await project()
    const [one, all, project_] = [await uploaded(P.editor, p, { documentId: p.requirements, requirement: '2' }), await uploaded(P.editor, p, { documentId: p.requirements }), await uploaded(P.editor, p)]
    expect([one.criteria.map((x) => x.id), all.criteria.map((x) => x.id), project_.criteria, project_.document]).toEqual([['2.1'], ['1.1', '1.2', '2.1'], [], null])
    await setMarkdown(p.requirements, REQUIREMENTS.replace('take cards', 'take cards and vouchers'))
    expect((await read(P.viewer, one.id)).criteria[0]!.text).toBe('THE SYSTEM SHALL take cards and vouchers')
    await setMarkdown(p.requirements, REQUIREMENTS.slice(0, REQUIREMENTS.indexOf('## Requirement 2')))
    expect(await read(P.viewer, one.id)).toMatchObject({ requirement: '2', requirementTitle: null, criteria: [] })
    await setMarkdown(p.requirements, '')
    expect((await read(P.viewer, all.id)).criteria).toEqual([])
  })

  test('is refused with its reason: empty, too large, no HTML, no text, a key in it, no slide, 21 slides', async () => {
    const p = await project()
    const refused = async (body: Record<string, unknown>) => reasonOf(await upload(P.editor, p, body))
    expect(await refused({ html: '  \n ' })).toEqual([400, 'empty'])
    expect(await refused({ html: 'Just words' })).toEqual([400, 'not_html'])
    expect(await refused({ html: '{"a": 1}' })).toEqual([400, 'not_html'])
    expect(await refused({ html: page(`<p>${'ü'.repeat(1024 * 1024)}</p>`) })).toEqual([400, 'too_large'])
    expect(await refused({ html: page('<p>a\u0000b</p>') })).toEqual([400, 'not_text'])
    const key = `${'AKIA'}${'QX7ZJ3M5RT2WL9PB'}`
    const withKey = await upload(P.editor, p, { html: page(`<script>const aws_access_key_id = "${key}"</script>`) })
    expect(reasonOf(withKey)).toEqual([400, 'secret'])
    expect(withKey.text).not.toContain(key)
    expect(await refused({ kind: 'slides' })).toEqual([400, 'no_slides'])
    expect(await refused({ kind: 'slides', html: slides(21) })).toEqual([400, 'too_many_slides'])
    expect(errorOf(await upload(P.editor, p, { title: ' ' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await upload(P.editor, p, { title: 'x'.repeat(201) }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await upload(P.editor, p, { title: 'Two\nlines' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await upload(P.editor, p, { requirement: '1' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await upload(P.editor, p, { html: undefined }))).toEqual([400, 'validation_failed'])
    expect(await titles(P.editor, p)).toEqual([])
  })

  test('2 MB to the byte are taken with every character, quotes and a mark at its start too; 20 slides are counted', async () => {
    const p = await project()
    const shell = page('<p></p>')
    const html = shell.replace('<p>', `<p>${'"\\\u2028ü<'.repeat(1000)}`)
    const full = html.replace('</p>', `${' '.repeat(DRAWINGS_LIMITS.htmlBytes - Buffer.byteLength(html))}</p>`)
    expect(Buffer.byteLength(full)).toBe(DRAWINGS_LIMITS.htmlBytes)
    const made = await uploaded(P.editor, p, { html: full })
    expect((await htmlOf(P.viewer, made.id, 1)) === full).toBe(true)
    expect(reasonOf(await upload(P.editor, p, { html: `${full} ` }))[0]).toBe(400)
    const marked = await uploaded(P.editor, p, { html: `\ufeff${shell}` })
    expect(await htmlOf(P.viewer, marked.id, 1)).toBe(shell)
    const deck = await uploaded(P.editor, p, { kind: 'slides', html: slides(20), title: 'مرحبا 👋' })
    expect([deck.title, deck.kind, deck.versions[0]!.slides]).toEqual(['مرحبا 👋', 'slides', 20])
  })

  test('its document is one of the project that people write; another project’s, a deleted one and a note are refused', async () => {
    const [p, other] = [await project(), await project()]
    expect(errorOf(await upload(P.editor, p, { documentId: other.requirements }))).toEqual([404, 'not_found'])
    expect(errorOf(await upload(P.editor, p, { documentId: Bun.randomUUIDv7() }))).toEqual([404, 'not_found'])
    await uploaded(P.editor, p, { documentId: p.design })
    const [tasks] = (await w.t.admin`select id from spec_documents where spec_id = ${p.specId} and kind = 'tasks'`) as Array<{ id: string }>
    if (tasks) expect(reasonOf(await upload(P.editor, p, { documentId: tasks.id }))).toEqual([400, 'document_kind'])
    const bad = await uploaded(P.editor, p, { documentId: p.requirements, title: 'Of a deleted spec' })
    await w.t.admin`update specs set deleted_at = now() where id = ${p.specId}`
    expect(errorOf(await call(P.editor, 'GET', onePath(bad.id)))).toEqual([404, 'not_found'])
    expect(await titles(P.editor, p)).toEqual([])
    expect(errorOf(await upload(P.editor, p, { documentId: p.requirements }))).toEqual([404, 'not_found'])
    await w.t.admin`update specs set deleted_at = null where id = ${p.specId}`
    expect((await titles(P.editor, p)).length).toBe(2)
  })

  test('sent twice with one key it is there once; 200 are the most of a project', async () => {
    const p = await project()
    const key = { 'idempotency-key': Bun.randomUUIDv7() }
    const [first, second] = [good(await upload(P.editor, p, {}, key)).body, good(await upload(P.editor, p, {}, key)).body]
    expect(second.id).toBe(first.id)
    expect(await titles(P.editor, p)).toHaveLength(1)
    await w.t.admin`
      insert into spec_drawings (id, org_id, project_id, kind, title, created_at, updated_at) select gen_random_uuid(), org_id, project_id, kind, 'Filled ' || n, created_at, updated_at from spec_drawings, generate_series(1, 198) n where id = ${first.id}`
    await w.t.admin`
      insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, made_at, kept_at) select org_id, id, 1, '<p>x</p>', false, created_at, created_at from spec_drawings where project_id = ${p.id} and id <> ${first.id}`
    const both = await Promise.all([upload(P.editor, p), upload(P.editor2, p)])
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(both.find((r) => r.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'drawings_per_project', max: 200 } })
    expect(await titles(P.editor, p)).toHaveLength(200)
  })
})

describe('versions', () => {
  test('a new page, an old one brought back, a new name: everything stays readable, and the list says who and what changed', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p, { documentId: p.requirements })
    const second = good(await call(P.editor2, 'POST', `${onePath(made.id)}/versions`, { after: 1, html: page('<p data-criterion="2.1">Two</p>'), note: 'Only the payment' })).body as DrawingDetail
    expect(second).toMatchObject({ version: 2, versions: [{ number: 2, note: 'Only the payment', marks: ['2.1'] }, { number: 1 }] })
    const third = good(await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 2, from: 1 })).body as DrawingDetail
    expect(third.versions.map((v) => [v.number, v.marks])).toEqual([[3, ['1.1', '1.2', '2.1']], [2, ['2.1']], [1, ['1.1', '1.2', '2.1']]])
    expect(await htmlOf(P.viewer, made.id, 3)).toBe(await htmlOf(P.viewer, made.id, 1))
    expect(good(await call(P.editor, 'PATCH', onePath(made.id), { title: 'The basket' })).body.title).toBe('The basket')
    expect(errorOf(await call(P.editor, 'GET', `${onePath(made.id)}/versions/4`))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.editor, 'GET', `${onePath(made.id)}/versions/x`))).toEqual([400, 'validation_failed'])
    expect(errorOf(await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 3, from: 9 }))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 3, from: 1, html: page() }))).toEqual([400, 'validation_failed'])
    expect(reasonOf(await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 3, html: 'words' }))).toEqual([400, 'not_html'])
  })

  test('two people at once: the second is told that there is a newer version, and nothing is lost', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    const both = await Promise.all([P.editor, P.editor2].map((who, i) => call(who, 'POST', `${onePath(made.id)}/versions`, { after: 1, html: page(`<p>${i}</p>`) })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(both.find((r) => r.status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'newer_version' } })
    expect((await read(P.viewer, made.id)).versions).toHaveLength(2)
  })

  test('50 versions are the most of one drawing', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await w.t.admin`
      insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, made_at, kept_at) select org_id, drawing_id, n, html, false, made_at, kept_at from spec_drawing_versions, generate_series(2, 50) n where drawing_id = ${made.id}`
    expect((await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 50, html: page() })).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'drawing_versions', max: 50 } })
    expect((await read(P.viewer, made.id)).versions).toHaveLength(50)
  })

  test('deleting takes it with everything; whoever may only comment cannot; a second time it is gone', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    good(await call(P.commenter, 'POST', `${onePath(made.id)}/comments`, { version: 1, body: 'Hm' }))
    expect(errorOf(await call(P.commenter, 'DELETE', onePath(made.id)))).toEqual([403, 'forbidden'])
    good(await call(P.editor2, 'DELETE', onePath(made.id)))
    expect(errorOf(await call(P.editor, 'GET', onePath(made.id)))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.editor, 'DELETE', onePath(made.id)))).toEqual([404, 'not_found'])
    expect(await w.t.admin`select 1 from spec_drawing_versions where drawing_id = ${made.id} union all select 1 from spec_drawing_comments where drawing_id = ${made.id}`).toHaveLength(0)
    expect((await auditRows(w.t.admin, A, 'specs.drawing.deleted')).at(-1)!.details).toMatchObject({ kind: 'clickable', versions: 1 })
  })
})

describe('what the agent makes', () => {
  test('only the person who asked sees it, until they keep it: then everybody does, and the activity says it', async () => {
    const p = await project()
    const id = await drafted(P.editor, p, { documentId: p.requirements, requirement: '1', title: 'The cart, drawn' })
    expect(await read(P.editor, id)).toMatchObject({ isDraft: true, version: 1, versions: [{ isByAgent: true, note: 'The first page', keptAt: null }] })
    for (const who of [P.editor2, P.viewer, P.owner]) {
      expect(errorOf(await call(who, 'GET', onePath(id)))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', `${onePath(id)}/versions/1`))).toEqual([404, 'not_found'])
      expect(await titles(who, p)).toEqual([])
    }
    expect(good(await call(P.editor2, 'GET', ofDocument(p.requirements))).body.items).toEqual([])
    for (const [method, path, body] of [['POST', '/versions/1/keep', {}], ['DELETE', '/versions/1', undefined], ['POST', '/versions', { after: 1, html: page() }], ['PATCH', '', { title: 'Mine' }], ['DELETE', '', undefined], ['POST', '/comments', { version: 1, body: 'x' }]] as const) {
      expect([method, path, ...errorOf(await call(P.editor2, method, `${onePath(id)}${path}`, body))]).toEqual([method, path, 404, 'not_found'])
    }
    expect((await titles(P.editor, p))).toEqual(['The cart, drawn'])
    const before = (await auditRows(w.t.admin, A, 'specs.drawing.created')).length
    const kept = good(await call(P.editor, 'POST', `${onePath(id)}/versions/1/keep`, {})).body as DrawingDetail
    expect([kept.isDraft, kept.version, kept.versions[0]!.isByAgent]).toEqual([false, 1, true])
    expect(await titles(P.viewer, p)).toEqual(['The cart, drawn'])
    good(await call(P.editor, 'POST', `${onePath(id)}/versions/1/keep`, {}))
    const rows = await auditRows(w.t.admin, A, 'specs.drawing.created')
    expect([rows.length - before, rows.at(-1)!.details.byAgent]).toEqual([1, true])
  })

  test('its next draft stands on the one before; others go on seeing the version of before; keeping the last keeps both', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    expect(await changed(P.editor, made.id, 1)).toBe(2)
    expect(await changed(P.editor, made.id, 2, page('<p>again</p>'), 'The button is green')).toBe(3)
    expect(await read(P.viewer, made.id)).toMatchObject({ version: 1, isDraft: false, versions: [{ number: 1 }] })
    const seen = (await call(P.viewer, 'GET', listPath(p))).body.items as Drawing[]
    expect([seen[0]!.version, seen[0]!.isDraft]).toEqual([1, false])
    expect((await read(P.editor, made.id)).versions.map((v) => [v.number, v.keptAt === null])).toEqual([[3, true], [2, true], [1, false]])
    good(await call(P.editor, 'POST', `${onePath(made.id)}/versions/3/keep`, {}))
    expect((await read(P.viewer, made.id)).versions.map((v) => [v.number, v.note])).toEqual([[3, 'The button is green'], [2, 'The heading'], [1, '']])
  })

  test('dropped, it is gone: the drawing with it when it had nothing else, and otherwise the version of before is back', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await changed(P.editor, made.id, 1)
    const back = good(await call(P.editor, 'DELETE', `${onePath(made.id)}/versions/2`)).body.drawing as DrawingDetail
    expect([back.version, back.isDraft]).toEqual([1, false])
    expect(reasonOf(await call(P.editor, 'DELETE', `${onePath(made.id)}/versions/1`))).toEqual([409, 'kept'])
    expect(errorOf(await call(P.editor, 'DELETE', `${onePath(made.id)}/versions/2`))).toEqual([404, 'not_found'])
    const only = await drafted(P.editor, p, { title: 'Alone' })
    expect(good(await call(P.editor, 'DELETE', `${onePath(only)}/versions/1`)).body).toEqual({ drawing: null })
    expect(await titles(P.editor, p)).toEqual(['The cart'])
  })

  test('somebody else made a version since: the draft that is kept becomes the newest, and theirs stays', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await changed(P.editor, made.id, 1, page('<p>the agent’s</p>'))
    good(await call(P.editor2, 'POST', `${onePath(made.id)}/versions`, { after: 1, html: page('<p>theirs</p>') }))
    good(await call(P.editor, 'POST', `${onePath(made.id)}/versions/2/keep`, {}))
    const now = await read(P.viewer, made.id)
    expect(now.versions.map((v) => [v.number, v.isByAgent])).toEqual([[4, true], [3, false], [1, false]])
    expect(await htmlOf(P.viewer, made.id, 4)).toContain('the agent’s')
    // two drafts of two people are two drafts
    await changed(P.editor, made.id, 4, page('<p>one</p>'))
    await changed(P.editor2, made.id, 4, page('<p>two</p>'))
    expect([await htmlOf(P.editor, made.id, 5), await htmlOf(P.editor2, made.id, 6)].map((h) => /<p>(\w+)</.exec(h)![1])).toEqual(['one', 'two'])
    expect(errorOf(await call(P.editor, 'GET', `${onePath(made.id)}/versions/6`))).toEqual([404, 'not_found'])
    expect((await read(P.viewer, made.id)).version).toBe(4)
  })

  test('what nobody kept goes after seven days, with its comments; what is kept stays', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p, { title: 'Stays' })
    await changed(P.editor, made.id, 1)
    good(await call(P.editor, 'POST', `${onePath(made.id)}/comments`, { version: 2, body: 'On the draft' }))
    const only = await drafted(P.editor, p, { title: 'Goes' })
    const log = { info: () => undefined }
    w.clock.now += 6 * 86_400_000
    await sweepDrawings(w.t.db, w.clock.now, log)
    expect((await titles(P.editor, p)).sort()).toEqual(['Goes', 'Stays'])
    w.clock.now += 2 * 86_400_000
    const again = await w.signIn(P.editor.email)
    await sweepDrawings(w.t.db, w.clock.now, log)
    await sweepDrawings(w.t.db, w.clock.now, log)
    P.editor = again
    expect(await titles(P.editor, p)).toEqual(['Stays'])
    expect(await read(P.editor, made.id)).toMatchObject({ version: 1, comments: [], versions: [{ number: 1 }] })
    expect(await w.t.admin`select 1 from spec_drawings where id = ${only}`).toHaveLength(0)
    for (const k of ['owner', 'admin', 'editor2', 'commenter', 'viewer', 'stranger', 'outsider'] as const) P[k] = await w.signIn(P[k].email)
  })
})

describe('comments', () => {
  const place = { x: 0.25, y: 0.5, words: 'Add', criterion: '1.1', slide: null }

  test('on a place: with who and when, done and open again, deleted by whoever wrote it or an editor', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p, { documentId: p.requirements, requirement: '1' })
    const path = `${onePath(made.id)}/comments`
    const first = good(await call(P.commenter, 'POST', path, { version: 1, body: ' Too small for a thumb ', place })).body as DrawingDetail
    expect(first.comments).toMatchObject([{ body: 'Too small for a thumb', place, version: 1, author: { id: P.commenter.userId }, doneAt: null, mayDelete: true }])
    const id = first.comments[0]!.id
    good(await call(P.editor, 'POST', path, { version: 1, body: 'All of it: <b>good</b>' }))
    const seen = await read(P.viewer, made.id)
    expect([seen.openComments, seen.comments.map((x) => [x.body, x.mayDelete])]).toEqual([2, [['Too small for a thumb', false], ['All of it: <b>good</b>', false]]])
    good(await call(P.editor, 'PATCH', `${path}/${id}`, { done: true }))
    const twice = good(await call(P.editor2, 'PATCH', `${path}/${id}`, { done: true })).body as DrawingDetail
    expect([twice.openComments, twice.comments[0]!.doneBy?.id]).toEqual([1, P.editor.userId])
    expect((good(await call(P.commenter, 'PATCH', `${path}/${id}`, { done: false })).body as DrawingDetail).comments[0]).toMatchObject({ doneAt: null, doneBy: null })
    // whoever may only comment does not delete the words of another
    expect(errorOf(await call(P.commenter, 'DELETE', `${path}/${seen.comments[1]!.id}`))).toEqual([403, 'forbidden'])
    good(await call(P.commenter, 'DELETE', `${path}/${id}`))
    expect(errorOf(await call(P.commenter, 'DELETE', `${path}/${id}`))).toEqual([404, 'not_found'])
    expect((await read(P.viewer, made.id)).comments).toHaveLength(1)
    // the words of a comment are in no log
    expect(JSON.stringify(await auditRows(w.t.admin, A, 'specs.drawing.commented'))).not.toContain('thumb')
  })

  test('a Viewer writes none (403); nonsense, a place outside and a version that is not there are refused', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    const say = (who: Person, body: Record<string, unknown>) => call(who, 'POST', `${onePath(made.id)}/comments`, { version: 1, body: 'x', ...body })
    expect(errorOf(await say(P.viewer, {}))).toEqual([403, 'forbidden'])
    expect(errorOf(await say(P.editor, { body: '  ' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await say(P.editor, { body: 'x'.repeat(4001) }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await say(P.editor, { place: { ...place, x: 1.2 } }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await say(P.editor, { place: { ...place, criterion: '<img>' } }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await say(P.editor, { version: 7 }))).toEqual([404, 'not_found'])
    good(await say(P.editor, { body: 'x'.repeat(4000) }))
    good(await say(P.editor, { body: 'שלום\nzwei Zeilen 👋' }))
    expect((await read(P.viewer, made.id)).comments.map((x) => x.body.length)).toEqual([4000, 19])
  })

  test('200 are the most, also when two are sent at once; one on a draft is seen by nobody else', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await w.t.admin`
      insert into spec_drawing_comments (id, org_id, drawing_id, version, body, created_at) select gen_random_uuid(), org_id, id, 1, 'x', created_at from spec_drawings, generate_series(1, 199) where id = ${made.id}`
    const both = await Promise.all([P.editor, P.editor2].map((who) => call(who, 'POST', `${onePath(made.id)}/comments`, { version: 1, body: 'last' })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    const other = await uploaded(P.editor, p)
    await changed(P.editor, other.id, 1)
    good(await call(P.editor, 'POST', `${onePath(other.id)}/comments`, { version: 2, body: 'on my draft' }))
    expect([(await read(P.editor, other.id)).comments.length, (await read(P.viewer, other.id)).comments.length, (await read(P.viewer, other.id)).openComments]).toEqual([1, 0, 0])
    expect(errorOf(await call(P.editor2, 'POST', `${onePath(other.id)}/comments`, { version: 2, body: 'x' }))).toEqual([404, 'not_found'])
  })
})

describe('who may', () => {
  test('nobody signed in, no member of the project and another organisation: 401, 404, 404; a Viewer changes nothing', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p, { documentId: p.requirements })
    const reads = [listPath(p), onePath(made.id), `${onePath(made.id)}/versions/1`, ofDocument(p.requirements)]
    for (const path of reads) {
      expect(errorOf(await call(null, 'GET', path))).toEqual([401, 'unauthenticated'])
      expect(errorOf(await call(P.stranger, 'GET', path))).toEqual([404, 'not_found'])
      expect(errorOf(await call(P.outsider, 'GET', path))).toEqual([404, 'not_found'])
      expect(errorOf(await call(P.outsider, 'GET', path.replace(A, B)))).toEqual([404, 'not_found'])
    }
    for (const who of [P.viewer, P.commenter]) {
      expect(errorOf(await upload(who, p))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'POST', `${onePath(made.id)}/versions`, { after: 1, html: page() }))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'PATCH', onePath(made.id), { title: 'Mine' }))).toEqual([403, 'forbidden'])
    }
    expect(errorOf(await upload(P.stranger, p))).toEqual([404, 'not_found'])
    expect(await w.t.db.withOrg(B, (tx) => tx.named('test.drawings')`select id from spec_drawings union all select drawing_id from spec_drawing_versions`, { userId: P.outsider.userId })).toHaveLength(0)
  })

  test('a token reads with specs:read and changes nothing', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    const reader = await mint(P.editor, ['specs:read', 'specs:write'])
    expect(good(await call(null, 'GET', onePath(made.id), undefined, reader)).body.id).toBe(made.id)
    expect((await call(null, 'POST', listPath(p), { kind: 'clickable', title: 'T', html: page() }, reader)).status).toBeGreaterThanOrEqual(400)
    expect(errorOf(await call(null, 'GET', onePath(made.id), undefined, await mint(P.editor, ['workspaces:read'])))[0]).toBe(403)
  })

  test('a document that is shared, and one that a guest has: with its drawings, and nothing else of the project', async () => {
    const p = await project()
    const [mine, project_, hidden] = [await uploaded(P.editor, p, { documentId: p.requirements }), await uploaded(P.editor, p), await uploaded(P.editor, p, { documentId: p.design })]
    await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by) values (${A}, ${p.id}, ${p.requirements}, ${P.stranger.userId}, 'commenter', ${P.owner.userId})`
    expect((await read(P.stranger, mine.id)).may).toEqual({ comment: true, edit: false })
    expect(good(await call(P.stranger, 'GET', ofDocument(p.requirements))).body.items.map((d: Drawing) => d.id)).toEqual([mine.id])
    good(await call(P.stranger, 'POST', `${onePath(mine.id)}/comments`, { version: 1, body: 'From outside the project' }))
    for (const path of [onePath(project_.id), onePath(hidden.id), listPath(p), ofDocument(p.design)]) expect(errorOf(await call(P.stranger, 'GET', path))).toEqual([404, 'not_found'])

    const guest = await w.signIn(uniqueEmail('drw-guest', 'guests.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: p.id, documentId: p.requirements, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'commenter', now: w.clock.now })
    good(await call(P.editor, 'POST', `${onePath(mine.id)}/versions`, { after: 1, html: page('<p>30 days, again</p>') }))
    await changed(P.editor, mine.id, 2)
    // a guest presses through what is kept, and neither reads nor writes what members say about it
    expect(await read(guest, mine.id)).toMatchObject({ version: 2, isDraft: false, may: { comment: false, edit: false }, comments: [], openComments: 0, criteria: [{ id: '1.1' }, { id: '1.2' }, { id: '2.1' }], versions: [{ number: 2 }, { number: 1 }] })
    expect(await htmlOf(guest, mine.id, 2)).toContain('30 days, again')
    expect(errorOf(await call(guest, 'GET', `${onePath(mine.id)}/versions/3`))).toEqual([404, 'not_found'])
    expect(good(await call(guest, 'GET', ofDocument(p.requirements))).body).toMatchObject({ mayEdit: false, items: [{ id: mine.id }] })
    expect(errorOf(await call(guest, 'POST', `${onePath(mine.id)}/comments`, { version: 1, body: 'As a guest' }))).toEqual([404, 'not_found'])
    for (const path of [onePath(project_.id), onePath(hidden.id), listPath(p), ofDocument(p.design)]) expect(errorOf(await call(guest, 'GET', path))).toEqual([404, 'not_found'])
    expect(errorOf(await call(guest, 'POST', `${onePath(mine.id)}/versions`, { after: 1, html: page() }))).toEqual([404, 'not_found'])
  })

  test('a part of the project: its document’s drawing, and not the others', async () => {
    const p = await project()
    const feature = await inOrg<{ id: string }>(P.owner, (tx) => createProjectDoc(tx, sctx, actor(P.owner), p.id, { kind: 'feature', name: 'cart', title: 'Cart' }))
    const [theirs, project_, other] = [await uploaded(P.editor, p, { documentId: feature.id }), await uploaded(P.editor, p), await uploaded(P.editor, p, { documentId: p.requirements })]
    await inOrg(P.owner, (tx) => writeAreaMember(tx, { projectId: p.id, userId: P.stranger.userId, role: 'editor', documentIds: [feature.id], by: P.owner.userId, at: new Date(w.clock.now) }))
    expect((await read(P.stranger, theirs.id)).may).toEqual({ comment: true, edit: true })
    expect(await titles(P.stranger, p)).toEqual(['The cart'])
    for (const id of [project_.id, other.id]) expect(errorOf(await call(P.stranger, 'GET', onePath(id)))).toEqual([404, 'not_found'])
    good(await call(P.stranger, 'POST', `${onePath(theirs.id)}/versions`, { after: 1, html: page() }))
    good(await upload(P.stranger, p, { documentId: feature.id }))
    for (const documentId of [undefined, p.requirements]) expect((await upload(P.stranger, p, { ...(documentId ? { documentId } : {}) })).status).toBeGreaterThanOrEqual(403)
  })

  test('an approved document is closed for its text and not for its drawing', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p, { documentId: p.requirements })
    await w.t.admin`update specs set requirements_status = 'approved' where id = ${p.specId}`.catch(() => undefined)
    const now = await read(P.editor, made.id)
    expect(now.may).toEqual({ comment: true, edit: true })
    good(await call(P.editor, 'POST', `${onePath(made.id)}/versions`, { after: 1, html: page() }))
  })

  test('a project that is only read any more shows its drawings and takes none; an archived one shows nothing', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await changed(P.editor, made.id, 1)
    const turnOn = await switchOff(w.t.admin, A, p.id)
    expect((await read(P.editor, made.id)).may).toEqual({ comment: false, edit: false })
    expect(good(await call(P.editor, 'GET', listPath(p))).body).toMatchObject({ mayEdit: false, items: [{ id: made.id }] })
    for (const [method, path, body] of [['POST', listPath(p), { kind: 'clickable', title: 'T', html: page() }], ['POST', `${onePath(made.id)}/versions/2/keep`, {}], ['POST', `${onePath(made.id)}/comments`, { version: 1, body: 'x' }], ['DELETE', onePath(made.id), undefined]] as const)
      expect((await call(P.editor, method, path, body)).status).toBe(403)
    await turnOn()
    good(await call(P.editor, 'POST', `${onePath(made.id)}/versions/2/keep`, {}))
    good(await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}`))
    for (const path of [listPath(p), onePath(made.id), `${onePath(made.id)}/versions/1`]) expect(errorOf(await call(P.editor, 'GET', path))).toEqual([404, 'not_found'])
  })

  test('the kill switch: nothing is made, changed or said, and what is there can be read, pressed and deleted', async () => {
    const p = await project()
    const made = await uploaded(P.editor, p)
    await changed(P.editor, made.id, 1)
    await setDrawings(false)
    try {
      expect(good(await call(P.editor, 'GET', listPath(p))).body).toMatchObject({ enabled: false, mayEdit: false, items: [{ id: made.id }] })
      expect((await read(P.editor, made.id)).may).toEqual({ comment: false, edit: false })
      expect(await htmlOf(P.viewer, made.id, 1)).toContain('30 days')
      for (const [method, path, body] of [['POST', `${onePath(made.id)}/versions`, { after: 2, html: page() }], ['POST', `${onePath(made.id)}/versions/2/keep`, {}], ['PATCH', onePath(made.id), { title: 'T' }], ['POST', `${onePath(made.id)}/comments`, { version: 1, body: 'x' }]] as const)
        expect(errorOf(await call(P.editor, method, path, body))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await upload(P.editor, p))).toEqual([403, 'feature_disabled'])
      good(await call(P.editor, 'DELETE', `${onePath(made.id)}/versions/2`))
      good(await call(P.editor, 'DELETE', onePath(made.id)))
    } finally {
      await setDrawings(true)
    }
    expect((await upload(P.editor, p)).status).toBe(201)
  })
})
