/**
 * SPC-14: what a person finds by the name or the key of a thing (`named.ts`), on PostgreSQL: each of the fifteen kinds, half typed
 * and with other accents, who sees it (every role, somebody with a part of a project, a closed file, another organisation), what
 * a filter, a second page, a token and a switched off place leave out, and the last word of a search half typed. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_SEARCH_LIMITS, SPECS_SEARCH_NAMED_KINDS, type SpecsSearchNamed, type SpecsSearchPage } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService } from '../../../flags/flags.ts'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { startSearchIndex } from '../index.ts'
import { indexDocument } from '../indexer.ts'
import { thingsOff } from '../named.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let collab: CollabService
let stopIndex: () => void
let A = ''
let owner: Person
let sctx: SpecsContext
const id = () => Bun.randomUUIDv7()
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'nam')
  A = c.orgA.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  app = w.app({ deps: { rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), 100) } })
  stopIndex = startSearchIndex({ db: w.t.db, logger: quiet })
  collab = await startCollab({ db: w.t.db, config: app.config.specsCollab, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
}, 120_000)

afterAll(async () => {
  stopIndex?.()
  await collab?.close()
  await w?.close()
})

let n = 0
async function aProject(name: string, options: { visibility?: 'private' | 'organisation'; orgId?: string; by?: Person } = {}) {
  const by = options.by ?? owner
  const key = `N${(++n).toString(36).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X').slice(0, 6)
  return w.t.db.withOrg(
    options.orgId ?? A,
    async (tx) => {
      const project = await createProject(tx, sctx, { userId: by.userId, source: 'person' }, { name, key, description: '', visibility: options.visibility ?? 'private' })
      const { spec, documents } = await createSpec(tx, sctx, { userId: by.userId, source: 'person' }, project.id, { name: 'Sign in', type: 'feature', flow: 'requirements-first' })
      return { projectId: project.id, key, specId: spec.id, requirements: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: by.userId },
  )
}

async function page(who: Person, q: string, extra: Record<string, string> = {}, options: { via?: WorldApp; orgId?: string } = {}): Promise<SpecsSearchPage> {
  const res = await (options.via ?? app).call(who, 'GET', `/api/v1/orgs/${options.orgId ?? A}/specs-search?${new URLSearchParams({ q, ...extra })}`)
  if (res.status !== 200) throw new Error(`search "${q}" answered ${res.status} ${res.text} ${(options.via ?? app).lines.filter((l) => l.includes('"err')).at(-1)?.slice(0, 900)}`)
  return res.body as SpecsSearchPage
}
const named = async (who: Person, q: string, extra: Record<string, string> = {}, options: { via?: WorldApp; orgId?: string } = {}): Promise<SpecsSearchNamed[]> => (await page(who, q, extra, options)).named ?? []
const kindsOf = (things: readonly SpecsSearchNamed[]) => things.map((t) => t.kind).sort()

/** One of each kind in the project, whose name begins with `word` (its number: 7). */
async function oneOfEach(projectId: string, toProjectId: string, word: string, specId: string) {
  const sql = w.t.admin
  const ids = { feedback: id(), theme: id(), release: id(), phase: id(), change_request: id(), question_set: id(), automation: id(), test_run: id(), test_bug: id(), drawing: id(), project_request: id(), urgent_fix: id(), difference: id() }
  await sql`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter) values (${ids.feedback}, ${A}, ${projectId}, 7, ${`${word} total is wrong`}, 'x', 'member', '{"kind":"member"}'::jsonb)`
  await sql`insert into feedback_themes (id, org_id, project_id, number, title) values (${ids.theme}, ${A}, ${projectId}, 7, ${`${word} totals`})`
  await sql`insert into spec_releases (id, org_id, project_id, name, kind) values (${ids.release}, ${A}, ${projectId}, ${`${word} release`}, 'release')`
  await sql`insert into spec_project_phases (id, org_id, project_id, name) values (${ids.phase}, ${A}, ${projectId}, ${`${word} phase`})`
  await sql`insert into change_requests (id, org_id, project_id, number, title, source, created_at, updated_at) values (${ids.change_request}, ${A}, ${projectId}, 7, ${`${word} change`}, 'person', now(), now())`
  await sql`insert into question_sets (id, org_id, project_id, state, title) values (${ids.question_set}, ${A}, ${projectId}, 'draft', ${`${word} questions`})`
  await sql`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions) values (${ids.automation}, ${A}, ${projectId}, ${`${word} report`}, ${owner.userId}, now(), '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb)`
  await sql`insert into test_runs (id, org_id, project_id, name) values (${ids.test_run}, ${A}, ${projectId}, ${`${word} run`})`
  // most bugs have no title of their own: the first line of what is wrong is it
  await sql`insert into test_bugs (id, org_id, project_id, number, description) values (${ids.test_bug}, ${A}, ${projectId}, 7, ${`${word} button does nothing\nOn a phone.`})`
  await sql`insert into spec_drawings (id, org_id, project_id, kind, title, created_at, updated_at) values (${ids.drawing}, ${A}, ${projectId}, 'clickable', ${`${word} screens`}, now(), now())`
  await sql`insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, made_at, made_by, kept_at) values (${A}, ${ids.drawing}, 1, '<p>x</p>', false, now(), ${owner.userId}, now())`
  await sql`insert into project_requests (id, org_id, project_id, number, spec_id, to_project_id, to_project_name, title, need, needed_by, sent_at, updated_at) values (${ids.project_request}, ${A}, ${projectId}, 7, ${specId}, ${toProjectId}, 'Other', ${`${word} rates`}, 'x', '2027-02-01', now(), now())`
  await sql`insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_at, due_on, updated_at) values (${ids.urgent_fix}, ${A}, ${projectId}, ${`${word} server was down`}, 'person', now(), current_date + 5, now())`
  await sql`insert into drift_differences (id, org_id, project_id, number, question, sides, since, created_at, updated_at) values (${ids.difference}, ${A}, ${projectId}, 7, ${`${word}: how long is it kept?`}, '{requirement,code}', now(), now(), now())`
  const knowledge = await addKnowledgeFile(sql, { orgId: A, projectId, name: `${word} handbook.pdf`, createdBy: owner.userId, chunks: [] })
  return { ...ids, knowledge }
}

describe('by the name', () => {
  test('one of each kind is found by a word of its name, also half typed, and leads to its own page', async () => {
    const other = await aProject('Payments')
    const p = await aProject('Osmium shop', { visibility: 'organisation' })
    const ids = await oneOfEach(p.projectId, other.projectId, 'Osmium', p.specId)
    const base = `/o/${c.orgA.slug}/specs/${p.key}`
    const things = await named(owner, 'osmium')
    expect(kindsOf(things)).toEqual([...SPECS_SEARCH_NAMED_KINDS].sort())
    expect(Object.fromEntries(things.map((t) => [t.kind, [t.objectId, t.key, t.title, t.url]]))).toEqual({
      project: [p.projectId, null, 'Osmium shop', base],
      knowledge: [ids.knowledge, null, 'Osmium handbook.pdf', `${base}/knowledge/${ids.knowledge}`],
      drawing: [ids.drawing, null, 'Osmium screens', `${base}/knowledge/drawings/${ids.drawing}`],
      feedback: [ids.feedback, 'FB-7', 'Osmium total is wrong', `${base}/feedback/FB-7`],
      theme: [ids.theme, 'THM-7', 'Osmium totals', `${base}/feedback/themes/THM-7`],
      release: [ids.release, null, 'Osmium release', `${base}/releases#release-${ids.release}`],
      phase: [ids.phase, null, 'Osmium phase', `${base}/items/roadmap#phase-${ids.phase}`],
      change_request: [ids.change_request, 'CR-7', 'Osmium change', `${base}/changes/CR-7`],
      question_set: [ids.question_set, null, 'Osmium questions', `${base}/question-sets/${ids.question_set}`],
      automation: [ids.automation, null, 'Osmium report', `${base}/automations/${ids.automation}`],
      test_run: [ids.test_run, null, 'Osmium run', `${base}/tests/runs/${ids.test_run}`],
      test_bug: [ids.test_bug, 'BUG-7', 'Osmium button does nothing', `${base}/tests/bugs/7`],
      project_request: [ids.project_request, null, 'Osmium rates', `${base}/requests/${ids.project_request}`],
      urgent_fix: [ids.urgent_fix, null, 'Osmium server was down', `${base}/urgent-fixes/${ids.urgent_fix}`],
      difference: [ids.difference, null, 'Osmium: how long is it kept?', `${base}/differences/7`],
    })
    expect(things.every((t) => t.projectKey === p.key && !t.exact)).toBe(true)
    // the words in any order, half typed, in quotes
    for (const q of ['total osmium wro', 'OSMIUM TOTAL IS', '"osmium total is wrong"']) expect((await named(owner, q)).map((t) => t.title)).toContain('Osmium total is wrong')
    // the whole name: it is the first, before a longer one
    const whole = await named(owner, 'osmium totals')
    expect(whole.map((t) => [t.kind, t.exact])).toEqual([['theme', true]])
    // not from the middle of a word, and not with fewer than three letters
    expect(await named(owner, 'smium')).toEqual([])
    expect(await named(owner, 'os')).toEqual([])
    // the project by its key
    expect((await named(owner, p.key.toLowerCase())).map((t) => [t.kind, t.objectId, t.exact])).toEqual([['project', p.projectId, true]])

    // asked for one project, the request that came to it is there under its own address
    expect((await named(owner, `osmium project:${other.key}`)).map((t) => [t.kind, t.url])).toEqual([['project_request', `/o/${c.orgA.slug}/specs/${other.key}/requests/${ids.project_request}`]])
    // in one project, the project itself is no answer
    expect(kindsOf(await named(owner, 'osmium', { projectId: p.projectId }))).toEqual(SPECS_SEARCH_NAMED_KINDS.filter((k) => k !== 'project').sort())

    // everybody who sees the project sees all of it, also with the role Viewer; nobody of another organisation
    for (const who of [c.members.A.admin, c.members.A.editor, c.members.A.viewer]) expect(kindsOf(await named(who, 'osmium'))).toEqual([...SPECS_SEARCH_NAMED_KINDS].sort())
    expect(await named(c.members.B.owner, 'osmium', {}, { orgId: c.orgB.id })).toEqual([])
  })

  test('a guest of the project finds what is open to them there, and no name of its feedback, releases, changes, questions and automations', async () => {
    const other = await aProject('Third')
    for (const visibility of ['organisation', 'private'] as const) {
      const word = visibility === 'private' ? 'Neodymium' : 'Lutetium'
      const p = await aProject(`${word} shop`, { visibility })
      const ids = await oneOfEach(p.projectId, other.projectId, word, p.specId)
      const guest = await w.signIn(uniqueEmail('guest', 'guests.test'))
      await guestRows(w.t.admin, { orgId: A, projectId: p.projectId, by: owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
      const open: SpecsSearchNamed['kind'][] = ['difference', 'drawing', 'knowledge', 'project', 'test_bug', 'test_run']
      expect([visibility, kindsOf(await named(guest, word))]).toEqual([visibility, open])
      expect([visibility, kindsOf(await named(guest, word, { projectId: p.projectId }))]).toEqual([visibility, open.filter((kind) => kind !== 'project')])
      expect((await named(guest, `BUG-7 project:${p.key}`)).map((t) => t.objectId)).toEqual([ids.test_bug])
      for (const key of ['FB-7', 'THM-7', 'CR-7']) expect([key, await named(guest, `${key} project:${p.key}`)]).toEqual([key, []])
      // a member finds all of it
      expect(kindsOf(await named(c.members.A.owner, word))).toEqual([...SPECS_SEARCH_NAMED_KINDS].sort())
    }
  })

  test('by the key: any case, with a space or nothing between', async () => {
    const other = await aProject('Second')
    const p = await aProject('Keyed')
    const ids = await oneOfEach(p.projectId, other.projectId, 'Rubidium', p.specId)
    const only = async (q: string) => (await named(owner, `${q} project:${p.key}`)).map((t) => [t.objectId, t.exact])
    for (const q of ['FB-7', 'fb-7', 'FB 7', 'fb7']) expect(await only(q)).toEqual([[ids.feedback, true]])
    expect(await only('THM-7')).toEqual([[ids.theme, true]])
    expect(await only('CR-7')).toEqual([[ids.change_request, true]])
    expect(await only('BUG-7')).toEqual([[ids.test_bug, true]])
    for (const q of ['FB-8', 'FB-70', 'FB-0', 'XY-7', 'FB-', 'FB-99999999999']) expect(await only(q)).toEqual([])
  })

  test('letters with and without their accents, in both ways, and scripts without spaces', async () => {
    const p = await aProject('Letters')
    const titles = ['Größe der Straße', 'Café réservé', 'Rueckgabe im Laden', '請求書の送信', 'Smørrebrød', 'U\u0308bersicht']
    for (const [i, title] of titles.entries()) await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${id()}, ${A}, ${p.projectId}, ${i + 1}, ${title})`
    const first = async (q: string) => (await named(owner, `${q} project:${p.key}`)).map((t) => t.title)
    for (const q of ['größe', 'groesse', 'grosse', 'GRÖSSE', 'strasse gro', 'Straße']) expect(await first(q)).toEqual(['Größe der Straße'])
    for (const q of ['cafe', 'Café', 'reserve']) expect(await first(q)).toEqual(['Café réservé'])
    expect(await first('rückgabe')).toEqual(['Rueckgabe im Laden'])
    for (const q of ['請求書', '送信']) expect(await first(q)).toEqual(['請求書の送信'])
    expect(await first('smorre')).toEqual(['Smørrebrød'])
    for (const q of ['übersicht', 'uebersicht', 'ubersicht']) expect(await first(q)).toEqual(['U\u0308bersicht'])
    // signs that mean something to a pattern of the database are only signs
    await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${id()}, ${A}, ${p.projectId}, 20, '100% of a\\b_c')`
    expect(await first('100%')).toEqual(['100% of a\\b_c'])
    expect(await first('a\\b_c')).toEqual(['100% of a\\b_c'])
    for (const q of ['%%%', '___', "';--", '{}"', '\\\\\\']) expect(await first(q)).toEqual([])
  })

  test('at most five of a kind and twenty in all, the shortest names first; what is deleted, or in an archived project, is not there', async () => {
    const p = await aProject('Many')
    for (let i = 0; i < 9; i++) {
      const title = `Tellurium ${'long '.repeat(i)}name`
      await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${id()}, ${A}, ${p.projectId}, ${i + 1}, ${title})`
      await w.t.admin`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter) values (${id()}, ${A}, ${p.projectId}, ${i + 1}, ${title}, 'x', 'member', '{"kind":"member"}'::jsonb)`
      await w.t.admin`insert into question_sets (id, org_id, project_id, state, title) values (${id()}, ${A}, ${p.projectId}, 'draft', ${title})`
      await w.t.admin`insert into test_bugs (id, org_id, project_id, number, title, description) values (${id()}, ${A}, ${p.projectId}, ${i + 1}, ${title}, 'x')`
      await w.t.admin`insert into test_runs (id, org_id, project_id, name, deleted_at) values (${id()}, ${A}, ${p.projectId}, ${title}, now())`
      await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${id()}, ${A}, ${p.projectId}, ${title}, 'release')`
    }
    const things = await named(owner, 'tellurium')
    expect(things.length).toBe(SPECS_SEARCH_LIMITS.named)
    expect(new Set(things.map((t) => t.kind))).toEqual(new Set(['theme', 'feedback', 'question_set', 'test_bug', 'release']))
    const themes = things.filter((t) => t.kind === 'theme').map((t) => t.title.length)
    expect(themes.length).toBeLessThanOrEqual(5)
    expect(themes).toEqual([...themes].sort((a, b) => a - b))
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p.projectId}`
    expect(await named(owner, 'tellurium')).toEqual([])
  })
})

describe('who sees it', () => {
  test('a private project: nothing for a member without a role on it, everything with one; its name is not told either', async () => {
    const other = await aProject('Elsewhere')
    const p = await aProject('Yttrium secret')
    await oneOfEach(p.projectId, other.projectId, 'Yttrium', p.specId)
    const editor = c.members.A.editor
    expect(await named(editor, 'yttrium')).toEqual([])
    expect(await named(editor, p.key)).toEqual([])
    expect((await app.call(editor, 'GET', `/api/v1/orgs/${A}/specs-search?q=yttrium&projectId=${p.projectId}`)).status).toBe(404)
    await w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${p.projectId}, ${editor.userId}, 'viewer')`
    expect(kindsOf(await named(editor, 'yttrium'))).toEqual([...SPECS_SEARCH_NAMED_KINDS].sort())
    await w.t.admin`delete from spec_project_members where project_id = ${p.projectId} and user_id = ${editor.userId}`
    expect(await named(editor, 'yttrium')).toEqual([])
  })

  test('somebody with a role on a part of a project finds none of what belongs to no part', async () => {
    const other = await aProject('Beside')
    const p = await aProject('Scandium shop')
    await oneOfEach(p.projectId, other.projectId, 'Scandium', p.specId)
    const partner = await w.signIn(`nam-part-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, partner, 'editor')
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p.projectId}, ${partner.userId}, 'editor', now(), now())`
    expect(await named(partner, 'scandium')).toEqual([])
  })

  test("a file that only named people open, another person's draft of a drawing, and the files of the organisation", async () => {
    const p = await aProject('Closed', { visibility: 'organisation' })
    const { admin, viewer, editor } = c.members.A
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: p.projectId, name: 'Gallium salaries.xlsx', createdBy: owner.userId, chunks: [] })
    const [drawing, kept] = [id(), id()]
    for (const [drawingId, title, keptAt] of [[drawing, 'Gallium draft', null], [kept, 'Gallium kept', new Date()]] as const) {
      await w.t.admin`insert into spec_drawings (id, org_id, project_id, kind, title, created_at, updated_at) values (${drawingId}, ${A}, ${p.projectId}, 'clickable', ${title}, now(), now())`
      await w.t.admin`insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, made_at, made_by, kept_at) values (${A}, ${drawingId}, 1, '<p>x</p>', true, now(), ${admin.userId}, ${keptAt})`
    }
    const titles = async (who: Person, q = 'gallium') => (await named(who, q)).map((t) => t.title).sort()
    expect(await titles(editor)).toEqual(['Gallium kept', 'Gallium salaries.xlsx'])
    expect(await titles(admin)).toEqual(['Gallium draft', 'Gallium kept', 'Gallium salaries.xlsx'])
    await readByOnly(w.t.admin, { orgId: A, projectId: p.projectId, fileId, people: [viewer.userId] })
    expect(await titles(viewer)).toEqual(['Gallium kept', 'Gallium salaries.xlsx'])
    // also not to an owner of the organisation
    expect(await titles(editor)).toEqual(['Gallium kept'])
    expect(await titles(owner)).toEqual(['Gallium kept'])
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${fileId}`
    expect(await titles(viewer)).toEqual(['Gallium kept'])

    const ofOrg = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: null, name: 'Indium house rules.md', createdBy: owner.userId, chunks: [] })
    expect(await named(viewer, 'indium')).toEqual([
      expect.objectContaining({ kind: 'knowledge', objectId: ofOrg, projectId: null, projectKey: null, url: `/o/${c.orgA.slug}/specs/knowledge/file/${ofOrg}` }),
    ])
    expect(await named(viewer, `indium project:${p.key}`)).toEqual([])
    expect(await named(c.members.B.owner, 'indium', {}, { orgId: c.orgB.id })).toEqual([])
  })

  test('the name of a note of Knowledge leads to the note, and is no document of the project', async () => {
    const p = await aProject('Notes')
    const [documentId, fileId] = [id(), id()]
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${documentId}, ${A}, ${p.projectId}, 'knowledge', ${`knowledge-${documentId.replaceAll('-', '')}`}, 'Niobium interview', '', ${'0'.repeat(64)}, 0)`
    await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, document_id) values (${fileId}, ${A}, ${p.projectId}, 'Niobium interview', 'note', 'ready', ${documentId})`
    const answer = await page(owner, 'niobium')
    expect(answer.items).toEqual([])
    expect(answer.named!.map((t) => [t.kind, t.url])).toEqual([['knowledge', `/o/${c.orgA.slug}/specs/${p.key}/knowledge/${fileId}`]])
  })
})

describe('what leaves them out', () => {
  test('filters other than a project, a kind, a place, a further page and a token', async () => {
    const p = await aProject('Filters')
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${id()}, ${A}, ${p.projectId}, 'Hafnium release', 'release')`
    expect((await named(owner, 'hafnium')).length).toBe(1)
    for (const q of ['hafnium in:items', 'hafnium kind:design', 'hafnium spec:sign-in', 'hafnium status:done', 'hafnium assignee:me', 'hafnium is:open']) expect((await page(owner, q)).named).toBeUndefined()
    expect((await page(owner, 'hafnium', { type: 'document' })).named).toBeUndefined()
    expect((await page(owner, 'hafnium', { cursor: btoa(JSON.stringify({ v: 1, p: 2, o: 20 })).replace(/=+$/, '') })).named).toBeUndefined()
    expect((await page(owner, `project:${p.key}`)).named).toBeUndefined()
    const token = await mintToken(w, A, owner, ['specs:read'])
    const res = await callWith(app, token, 'GET', `/api/v1/orgs/${A}/specs-search?q=hafnium`)
    expect(res.status).toBe(200)
    expect((res.body as SpecsSearchPage).named).toBeUndefined()
  })

  test('a release leads to its page once it is frozen; until then to its line in the list, since its page holds nothing yet', async () => {
    const p = await aProject('Frozen')
    const release = id()
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${release}, ${A}, ${p.projectId}, 'Rhenium release', 'release')`
    const list = `/o/${c.orgA.slug}/specs/${p.key}/releases`
    expect((await named(owner, 'rhenium')).map((thing) => thing.url)).toEqual([`${list}#release-${release}`])
    await w.t.admin`update spec_releases set state = 'frozen', frozen_at = now(), counts = '{}'::jsonb, specs_root = 's', steering_root = 't' where id = ${release}`
    expect((await named(owner, 'rhenium')).map((thing) => thing.url)).toEqual([`${list}/${release}`])
  })

  test('a place whose switch is off: its page would not open', async () => {
    const p = await aProject('Switches')
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${id()}, ${A}, ${p.projectId}, 'Osmiridium release', 'release')`
    await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title) values (${id()}, ${A}, ${p.projectId}, 1, 'Osmiridium theme')`
    expect(kindsOf(await named(owner, 'osmiridium'))).toEqual(['release', 'theme'])
    const flags = new FlagService({ env: 'test', source: { load: () => Promise.resolve(new Map([['specs.releases', { enabled: false }]])) }, logger: quiet })
    await flags.start()
    expect(kindsOf(await named(owner, 'osmiridium', {}, { via: w.app({ deps: { flags } }) }))).toEqual(['theme'])
    await flags.stop()
    expect(thingsOff(() => false)).toEqual([])
    expect(thingsOff(() => true)).toEqual([...SPECS_SEARCH_NAMED_KINDS])
  })
})

test('what the words name comes first and once, on whichever page, and all of it comes (#2538)', async () => {
  const p = await aProject('Payments', { visibility: 'organisation' })
  const made = await w.t.db.withOrg(A, async (tx) => {
    const ids: string[] = []
    for (const nth of ['one', 'two', 'three', 'four']) {
      const { documents } = await createSpec(tx, sctx, { userId: owner.userId, source: 'person' }, p.projectId, { name: `Scandium intake ${nth}`, type: 'feature', flow: 'requirements-first' })
      for (const { id: documentId } of documents) {
        await tx.sql`update spec_documents set markdown = ${`# Scandium intake ${nth}\n\nA scandium intake keeps its weight.\n`} where id = ${documentId}`
        await indexDocument(tx, documentId)
        ids.push(documentId)
      }
    }
    return ids
  }, { userId: owner.userId })
  for (const q of ['scandium intake', 'Scandium intake two']) {
    const read: Record<number, string[]> = {}
    for (const limit of [50, 1, 2, 3, 5]) {
      const ids: string[] = []
      for (let cursor: string | null = null; ;) {
        const { items, nextCursor } = await page(owner, q, { limit: String(limit), projectId: p.projectId, ...(cursor && { cursor }) })
        expect(items.length).toBeLessThanOrEqual(limit)
        ids.push(...items.map((item) => item.documentId!))
        cursor = nextCursor
        if (!cursor) break
      }
      expect({ q, limit, twice: ids.length - new Set(ids).size }).toEqual({ q, limit, twice: 0 })
      read[limit] = ids
    }
    expect(read[50]!.length).toBeGreaterThan(2)
    // ten pages are the most that a search shows
    for (const limit of [2, 3, 5]) expect({ q, limit, ids: read[limit]!.toSorted() }).toEqual({ q, limit, ids: read[50]!.toSorted() })
    expect(made).toEqual(expect.arrayContaining(read[1]!))
    expect(read[1]!.length).toBeGreaterThan(2)
  }
})

/** Waits until the index has read `word` (small letters) of the project. */
async function indexed(projectId: string, word: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (((await w.t.admin`select 1 from spec_search_chunks where project_id = ${projectId} and strpos(lower(text), ${word}) > 0 limit 1`) as unknown[]).length > 0) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`"${word}" is not in the index`)
}

const write = (documentId: string, text: string) =>
  applyServerChange(A, documentId, { kind: 'api', actorUserId: owner.userId, ref: 'named-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'named-test'))

describe('the last word half typed', () => {
  test('finds what has it as the beginning of a word, only when nothing has the words as they are', async () => {
    const p = await aProject('Half')
    const text = '# Requirements\n\n## Requirement 1: Baskets\n\nThe system clears baskets after ninety days, and shows the praseodymium total.\n'
    await write(p.requirements, text)
    await indexed(p.projectId, 'praseodymium')
    const texts = async (q: string) => (await page(owner, `${q} project:${p.key}`)).items.map((r) => r.snippet.marks.map(([a, b]) => r.snippet.text.slice(a, b)))
    for (const q of ['praseo', 'baskets praseodym', 'clear baskets ninet', 'total "clears baskets" pras', 'nothing or praseody', 'the praseo']) expect((await texts(q)).length).toBe(1)
    expect((await texts('praseo'))[0]).toEqual(['praseodymium'])
    // not the words before it, nor what is excluded, in quotes or one letter
    for (const q of ['praseo basket nothin', 'prase baskets', 'baskets -praseo', '"baskets praseo', '"praseo"', 'p']) expect(await texts(q)).toEqual(q === 'baskets -praseo' ? [['Baskets', 'baskets']] : [])
  })

  test('all of its pages', async () => {
    const p = await aProject('Pages')
    const text = `# Requirements\n\n${['one', 'two', 'three'].map((word, i) => `## Requirement ${i + 1}: Basket ${word}\n\nThe system shows the promethium total of basket ${word}.\n`).join('\n')}`
    await write(p.requirements, text)
    await indexed(p.projectId, 'promethium')
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const answer: SpecsSearchPage = await page(owner, `prometh project:${p.key}`, { limit: '1', ...(cursor ? { cursor } : {}) })
      expect(answer.items.length).toBe(1)
      seen.push(answer.items[0]!.snippet.text)
      cursor = answer.nextCursor
    } while (cursor && seen.length < 9)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.length).toBe(3)
  })
})

describe('a mistyped word', () => {
  test('nothing found: the search that finds something is named, with the filters; not for a program, nor when it finds nothing either', async () => {
    const p = await aProject('Spelling')
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${id()}, ${A}, ${p.projectId}, 'Ruthenium calculator', 'release')`
    const instead = async (q: string, extra: Record<string, string> = {}, who = owner) => (await page(who, q, extra)).instead
    expect(await instead('ruthenuim calculater')).toBe('ruthenium calculator')
    expect(await instead(`ruthenuim project:${p.key}`)).toBe(`ruthenium project:${p.key}`)
    expect(await instead('ruthenuim', { projectId: p.projectId })).toBe('ruthenium')
    // it finds something already, or nothing in any spelling; the name of a spec finds no work item
    for (const q of ['ruthenium', 'quokkaquokka', 'ruthenuim quokka', 'sgin in:items']) expect(await instead(q)).toBeUndefined()
    // the names of a project that somebody cannot see are not told to them
    expect(await instead('ruthenuim', {}, c.members.A.editor)).toBeUndefined()
    expect((await page(c.members.B.owner, 'ruthenuim', {}, { orgId: c.orgB.id })).instead).toBeUndefined()
    const token = await mintToken(w, A, owner, ['specs:read'])
    expect(((await callWith(app, token, 'GET', `/api/v1/orgs/${A}/specs-search?q=ruthenuim`)).body as SpecsSearchPage).instead).toBeUndefined()
  })
})
