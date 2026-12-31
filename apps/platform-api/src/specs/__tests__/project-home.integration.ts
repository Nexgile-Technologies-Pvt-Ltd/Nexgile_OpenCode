/**
 * ACC-3.1 on PostgreSQL: the project home (`GET …/spec-projects/:projectId/home`). Each needs-attention kind with the
 * rights of each role (owner, admin, editor, commenter, viewer, an organisation member outside a private project,
 * another organisation, signed out) and how an entry leaves the list; each prompt rule and the role it needs; the
 * limits of a list; and the time of the answer on a project of 500 specs (1,500 documents) and 2,000 work items made
 * by SPC-11's large-data seed, measured and printed. ACC-4: the getting-started checklist's five steps, each from the
 * project's state (and back when that state goes), for the people who may create specs, and its time with 100,000 MCP
 * calls of other projects in the organisation. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpus, totalmem } from 'node:os'
import { PROJECT_CHECKLIST_STEPS, PROJECT_HOME_LIMITS, ProjectHome } from '@nexgile/platform-client'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { INTERNAL_AGENT_CLIENT_ID } from '../../modules/oauth/internal-agent-client.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedLargeProject } from '../work-items/seed-large.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'commenter' | 'victor' | 'stranger' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const ROLES = ['owner', 'admin', 'editor', 'mia', 'commenter', 'victor'] as const

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'home')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.outsider = c.members.B.owner
  const stamp = Date.now().toString(36)
  for (const who of ['mia', 'commenter', 'stranger'] as const) {
    P[who] = await w.signIn(`home-${who}-${stamp}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  P.victor = c.members.A.viewer
  // 500 specs of three documents each need more than the default 1,000 documents of a project
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1], userId = P.owner.userId) => w.t.db.withOrg(A, fn, { userId }) as Promise<T>
const one = async <T = Record<string, unknown>>(q: Promise<unknown>): Promise<T> => ((await q) as T[])[0] as T

let keys = 0
/** A private project of A's owner: the editor and Mia edit, a commenter comments, Victor views; the stranger is outside. */
async function newProject(): Promise<{ id: string; key: string }> {
  const key = `HM${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name: `Home ${key}`, key, visibility: 'private' })
    await putMember(tx, sctx, owner(), project.id, P.editor.userId, 'editor')
    await putMember(tx, sctx, owner(), project.id, P.mia.userId, 'editor')
    await putMember(tx, sctx, owner(), project.id, P.commenter.userId, 'commenter')
    await putMember(tx, sctx, owner(), project.id, P.victor.userId, 'viewer')
    return { id: project.id, key }
  })
}

interface Spec {
  id: string
  slug: string
  docs: Record<string, string>
}

let specs = 0
async function newSpec(projectId: string, markdown: Partial<Record<'requirements' | 'design' | 'tasks', string>> = {}): Promise<Spec> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, owner(), projectId, { name: `Home spec ${++specs}`, type: 'feature', flow: 'requirements-first', markdown })
    return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
}

/** A document's new text at a new revision (the checks cache is per revision). */
async function store(documentId: string, markdown: string) {
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}

async function home(who: Person | null, projectId: string, orgId = A) {
  return w.call(who, 'GET', `${org(orgId)}/spec-projects/${projectId}/home`)
}
async function homeOf(who: Person, projectId: string): Promise<ProjectHome> {
  const res = await home(who, projectId)
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
  return ProjectHome.parse(res.body)
}
async function promptsOf(projectId: string): Promise<Record<(typeof ROLES)[number], string[]>> {
  const out = {} as Record<(typeof ROLES)[number], string[]>
  for (const who of ROLES) out[who] = (await homeOf(P[who], projectId)).prompts
  return out
}
async function countsOf(projectId: string, kind: keyof ProjectHome['needsAttention']): Promise<Record<(typeof ROLES)[number], number>> {
  const out = {} as Record<(typeof ROLES)[number], number>
  for (const who of ROLES) out[who] = (await homeOf(P[who], projectId)).needsAttention[kind].count
  return out
}

const TRACE_REQUIREMENTS = [
  '# Requirements Document',
  '',
  '### Requirement 1: Sign in',
  '',
  '**User Story:** As a user, I want to sign in, so that I can work.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the user signs in THEN THE system SHALL show the home page',
  '2. IF the password is wrong THEN THE system SHALL show an error',
  '',
].join('\n')
const tasksNaming = (ids: readonly string[]) => ['# Implementation Plan', '', ...ids.flatMap((id, i) => [`- [ ] ${i + 1}. Build ${id}`, `  - _Requirements: ${id}_`]), ''].join('\n')

describe('rights', () => {
  test('every role of the project gets its home; signed out 401; outside a private project, another organisation and an unknown id 404', async () => {
    const p = await newProject()
    for (const who of ROLES) expect([who, (await home(P[who], p.id)).status]).toEqual([who, 200])
    expect((await home(null, p.id)).status).toBe(401)
    for (const [who, res] of [
      ['stranger', await home(P.stranger, p.id)],
      ['outsider', await home(P.outsider, p.id)],
      ['outsider in its own organisation', await home(P.outsider, p.id, c.orgB.id)],
      ['unknown project', await home(P.owner, crypto.randomUUID())],
    ] as const) {
      expect([who, res.status, res.body?.error?.code]).toEqual([who, 404, 'not_found'])
    }
    // an archived project is gone from it too
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}`)).status).toBe(202)
    expect((await home(P.owner, p.id)).status).toBe(404)
  })
})

describe('prompts', () => {
  test('a new project: owner and admin get the overview, the first spec and a repository; editors the first two; commenter and viewer none', async () => {
    const p = await newProject()
    const fresh = await promptsOf(p.id)
    expect(fresh).toEqual({
      owner: ['write_product_overview', 'first_spec', 'connect_repository'],
      admin: ['write_product_overview', 'first_spec', 'connect_repository'],
      editor: ['write_product_overview', 'first_spec'],
      mia: ['write_product_overview', 'first_spec'],
      commenter: [],
      victor: [],
    })
  })

  test('first_spec goes with the first spec; a deleted spec brings it back', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('first_spec')
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBe(204)
    expect((await homeOf(P.editor, p.id)).prompts).toContain('first_spec')
  })

  test('write_product_overview stays while the product documents hold only their starter text, and goes with a line of the team’s own', async () => {
    const p = await newProject()
    const ids = await inA<string[]>(async (tx) => {
      const out: string[] = []
      for (const starter of STARTER_PROJECT_DOCS) out.push((await createProjectDoc(tx, sctx, owner(), p.id, { kind: starter.kind, name: starter.name, title: starter.title, template: starter.name })).id)
      return out
    })
    expect((await homeOf(P.editor, p.id)).prompts).toContain('write_product_overview')
    const users = STARTER_PROJECT_DOCS.findIndex((d) => d.name === 'users')
    const text = STARTER_PROJECT_DOCS[users]!.markdown.replace('_Each kind of user, with what they are trying to get done._', 'Office managers who book rooms for 200 people.')
    await store(ids[users]!, text)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('write_product_overview')
    // a deleted document's text does not count
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${ids[users]!}`
    expect((await homeOf(P.editor, p.id)).prompts).toContain('write_product_overview')
  })

  test('connect_repository goes once a repository is connected', async () => {
    const p = await newProject()
    expect((await homeOf(P.admin, p.id)).prompts).toContain('connect_repository')
    const inst = Bun.randomUUIDv7()
    const repo = Bun.randomUUIDv7()
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
      values (${repo}, ${A}, ${inst}, 'github', ${`r-${repo}`}, 'acme/home', true, 'https://github.com/acme/home', 'https://github.com/acme/home.git', now())`
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${repo})`
    expect((await homeOf(P.admin, p.id)).prompts).not.toContain('connect_repository')
  })

  test('WHL-6: writing down the whole product is offered while there is code or a document and nothing says what the product does, to who may edit, behind specs.full_depth', async () => {
    const flip = async (on: boolean) => {
      for (const key of ['specs.full_depth', 'specs.recovery_runs'] as const) await changeFlag(w.t.db, key, () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'WHL-6 test' })
      await w.deps.flags.refresh()
    }
    const p = await newProject()
    const offered = async (who: Person = P.editor) => (await homeOf(who, p.id)).lacksWholeProduct === true
    await flip(true)
    try {
      expect(await offered()).toBe(false)
      // the documents of a product that nobody built yet are read as well: those that are ready, and the project's own
      const paper = (projectId: string | null) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Brief.md', createdBy: P.owner.userId, chunks: [{ path: [], text: 'One place for all invoices.' }] })
      const status = (id: string, to: string) => w.t.admin`update knowledge_files set status = ${to} where id = ${id}`
      const everybodys = await paper(null)
      expect(await offered()).toBe(false)
      const brief = await paper(p.id)
      expect(await offered()).toBe(true)
      expect(await offered(P.victor)).toBe(false)
      await status(brief, 'held')
      expect(await offered()).toBe(false)
      await status(brief, 'ready')
      await w.t.admin`update knowledge_files set withdrawn_at = now() where id = ${brief}`
      expect(await offered()).toBe(false)
      await w.t.admin`update knowledge_files set withdrawn_at = null where id = ${brief}`
      await readByOnly(w.t.admin, { orgId: A, projectId: p.id, fileId: brief, people: [P.editor.userId] })
      expect(await offered()).toBe(false)
      for (const id of [brief, everybodys]) await status(id, 'deleted')
      // WLK-1: a page about the product itself, once it holds a line of the team's own (Get started wrote them)
      expect(await offered()).toBe(false)
      const starter = STARTER_PROJECT_DOCS.find((d) => d.name === 'users')!
      const page = await inA<{ id: string }>((tx) => createProjectDoc(tx, sctx, owner(), p.id, { kind: starter.kind, name: starter.name, title: starter.title, template: starter.name }))
      expect(await offered()).toBe(false)
      await store(page.id, starter.markdown.replace('_Each kind of user, with what they are trying to get done._', 'The people of the house.'))
      expect(await offered()).toBe(true)
      expect(await offered(P.victor)).toBe(false)
      await w.t.admin`update spec_documents set deleted_at = now() where id = ${page.id}`
      expect(await offered()).toBe(false)
      const [inst, repo, link] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
        values (${repo}, ${A}, ${inst}, 'github', ${`r-${repo}`}, 'acme/shop', true, 'https://github.com/acme/shop', 'https://github.com/acme/shop.git', now())`
      await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${p.id}, ${repo})`
      expect(Object.fromEntries(await Promise.all(ROLES.map(async (who) => [who, await offered(P[who])])))).toEqual({ owner: true, admin: true, editor: true, mia: true, commenter: false, victor: false })
      // a run that writes it, or wrote it to its end; one that was stopped wrote nothing for certain
      const run = Bun.randomUUIDv7()
      await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind) values (${run}, ${A}, ${p.id}, 'running', 10, 'write')`
      expect(await offered()).toBe(false)
      await w.t.admin`update recovery_runs set state = 'stopped', ended_at = now() where id = ${run}`
      expect(await offered()).toBe(true)
      await w.t.admin`update recovery_runs set state = 'done' where id = ${run}`
      expect(await offered()).toBe(false)
      await w.t.admin`delete from recovery_runs where id = ${run}`
      expect(await offered()).toBe(true)
      await flip(false)
      expect(await offered()).toBe(false)
      await flip(true)
      // the first page of a feature says something of it
      expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/documents`, { kind: 'feature', name: 'basket', title: 'Basket' })).status).toBe(201)
      expect(await offered()).toBe(false)
    } finally {
      await flip(false)
    }
  })

  test('items_without_phase: only once the project has phases and an open item is in none; Done and Canceled items do not count', async () => {
    const p = await newProject()
    const base = `${org()}/spec-projects/${p.id}`
    const made = await w.call(P.editor, 'POST', `${base}/work-items`, { title: 'Loose item' })
    expect(made.status).toBe(201)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('items_without_phase')
    const phase = await w.call(P.owner, 'POST', `${base}/phases`, { name: 'Phase one' })
    expect(phase.status).toBe(201)
    const all = await promptsOf(p.id)
    expect(Object.entries(all).filter(([, v]) => v.includes('items_without_phase')).map(([k]) => k)).toEqual(['owner', 'admin', 'editor', 'mia'])
    const moved = await w.call(P.editor, 'PATCH', `${org()}/work-items/${made.body.key}`, { version: made.body.version, phaseId: phase.body.id })
    expect(moved.status).toBe(200)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('items_without_phase')
    const done = await w.call(P.editor, 'POST', `${base}/work-items`, { title: 'Finished loose item', status: 'done' })
    expect(done.status).toBe(201)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('items_without_phase')
  })

  test('requirements_without_design: approved requirements and a starter design show it; design text, or requirements not approved, do not', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('requirements_without_design')
    const revision = (await one<{ n: number }>(w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs.requirements!}`)).n
    const approved = await w.call(P.owner, 'POST', `${org()}/specs/${spec.id}/phases/requirements/approve`, { revision })
    expect([approved.status, approved.body?.error?.code]).toEqual([200, undefined])
    const all = await promptsOf(p.id)
    expect(Object.entries(all).filter(([, v]) => v.includes('requirements_without_design')).map(([k]) => k)).toEqual(['owner', 'admin', 'editor', 'mia'])
    await store(spec.docs.design!, '# Design Document: Home spec\n\n## Overview\n\nA session cookie of 12 hours, renewed on use.\n')
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('requirements_without_design')
  })

  test('uncovered_criteria: a spec whose tasks name one of two criteria shows it; tasks naming both, or no tasks, do not', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id, { requirements: TRACE_REQUIREMENTS, tasks: tasksNaming(['1.1']) })
    const all = await promptsOf(p.id)
    expect(Object.entries(all).filter(([, v]) => v.includes('uncovered_criteria')).map(([k]) => k)).toEqual(['owner', 'admin', 'editor', 'mia'])
    await store(spec.docs.tasks!, tasksNaming(['1.1', '1.2']))
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('uncovered_criteria')
    await store(spec.docs.tasks!, '# Implementation Plan\n\nNothing yet.\n')
    expect((await homeOf(P.editor, p.id)).prompts).not.toContain('uncovered_criteria')
  })
})

describe('needs attention', () => {
  test('an approval asked of Mia shows in her home only, newest per phase; it leaves when she approves', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    // Mia may approve this spec (an approver by name), and two approvals are needed
    const policy = await w.call(P.owner, 'PATCH', `${org()}/specs/${spec.id}/approval-policy`, { approvers: [P.mia.userId], required: 2 })
    expect([policy.status, policy.body?.error?.code]).toEqual([200, undefined])
    const asked = await w.call(P.editor, 'POST', `${org()}/specs/${spec.id}/phases/requirements/review-requests`, { userIds: [P.mia.userId, P.admin.userId] })
    expect([asked.status, asked.body?.error?.code]).toEqual([201, undefined])
    expect(await countsOf(p.id, 'approvals')).toEqual({ owner: 0, admin: 1, editor: 0, mia: 1, commenter: 0, victor: 0 })
    const mine = (await homeOf(P.mia, p.id)).needsAttention.approvals.items[0]!
    expect(mine).toMatchObject({ requestId: asked.body.id, specId: spec.id, specSlug: spec.slug, phase: 'requirements', documentId: spec.docs.requirements })
    expect(mine.requestedByName).toEqual(expect.any(String))
    // asked again ten minutes later: still one entry, the newest request
    w.clock.now += 11 * 60_000
    const again = await w.call(P.editor, 'POST', `${org()}/specs/${spec.id}/phases/requirements/review-requests`, { userIds: [P.mia.userId] })
    expect(again.status).toBe(201)
    const twice = (await homeOf(P.mia, p.id)).needsAttention.approvals
    expect([twice.count, twice.items[0]!.requestId]).toEqual([1, again.body.id])
    // Mia approves: it leaves her list, and stays in the admin's (one more approval is needed)
    const revision = (await one<{ n: number }>(w.t.admin`select revision::int as n from spec_documents where id = ${spec.docs.requirements!}`)).n
    expect((await w.call(P.mia, 'POST', `${org()}/specs/${spec.id}/phases/requirements/approve`, { revision })).status).toBe(200)
    expect(await countsOf(p.id, 'approvals')).toMatchObject({ mia: 0, admin: 1 })
    // the admin approves: the phase is approved, the request closes
    expect((await w.call(P.admin, 'POST', `${org()}/specs/${spec.id}/phases/requirements/approve`, { revision })).status).toBe(200)
    expect(await countsOf(p.id, 'approvals')).toMatchObject({ mia: 0, admin: 0 })
  })

  test('a person asked who may no longer approve (now a Viewer), or a deleted spec, leaves the list', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    await w.call(P.owner, 'PATCH', `${org()}/specs/${spec.id}/approval-policy`, { approvers: [P.mia.userId] })
    expect((await w.call(P.editor, 'POST', `${org()}/specs/${spec.id}/phases/requirements/review-requests`, { userIds: [P.mia.userId] })).status).toBe(201)
    expect((await homeOf(P.mia, p.id)).needsAttention.approvals.count).toBe(1)
    await inA((tx) => putMember(tx, sctx, owner(), p.id, P.mia.userId, 'viewer'))
    expect((await homeOf(P.mia, p.id)).needsAttention.approvals.count).toBe(0)
    await inA((tx) => putMember(tx, sctx, owner(), p.id, P.mia.userId, 'editor'))
    expect((await homeOf(P.mia, p.id)).needsAttention.approvals.count).toBe(1)
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBe(204)
    expect((await homeOf(P.mia, p.id)).needsAttention.approvals.count).toBe(0)
  })

  test('a document with pending suggestions shows for people who may decide them, not its author’s own, not a Commenter or Viewer; deciding clears it', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    const doc = spec.docs.design!
    const suggest = async (author: Person, source: 'person' | 'agent' = 'person') => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, after_text, created_at, updated_at)
        values (${id}, ${A}, ${p.id}, ${doc}, ${author.userId}, ${source}, ${`${source}:${author.userId}`}, 'insert', ${{ type: 'document' }}::jsonb, 'More', ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
      return id
    }
    const first = await suggest(P.editor)
    await suggest(P.editor)
    expect(await countsOf(p.id, 'suggestions')).toEqual({ owner: 1, admin: 1, editor: 0, mia: 1, commenter: 0, victor: 0 })
    expect((await homeOf(P.mia, p.id)).needsAttention.suggestions.items[0]).toMatchObject({ documentId: doc, specId: spec.id, specSlug: spec.slug, kind: 'design', name: null, pending: 2 })
    // Mia's own suggestion counts for the editor
    await suggest(P.mia)
    expect((await homeOf(P.editor, p.id)).needsAttention.suggestions.items[0]).toMatchObject({ documentId: doc, pending: 1 })
    expect((await homeOf(P.owner, p.id)).needsAttention.suggestions.items[0]).toMatchObject({ pending: 3 })
    // what an agent wrote for Mia waits for her too
    await suggest(P.mia, 'agent')
    expect((await homeOf(P.mia, p.id)).needsAttention.suggestions.items[0]).toMatchObject({ pending: 3 })
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_at = now(), decided_by = ${P.owner.userId} where document_id = ${doc}`
    expect(await countsOf(p.id, 'suggestions')).toEqual({ owner: 0, admin: 0, editor: 0, mia: 0, commenter: 0, victor: 0 })
    expect(first).toEqual(expect.any(String))
  })

  test('comment threads: the people in a thread see what others wrote since they opened it or wrote in it; opening it, writing in it, resolving it or deleting the document clears it', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    const doc = spec.docs.requirements!
    const at = (s: number) => new Date(w.clock.now + s * 1000)
    const thread = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at, updated_at) values (${thread}, ${A}, ${p.id}, ${doc}, ${{ type: 'document' }}::jsonb, ${P.owner.userId}, ${at(0)}, ${at(0)})`
    const say = (author: Person, seconds: number, mentions: string[] = []) =>
      w.t.admin`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, mentions, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${thread}, ${author.userId}, 'person', 'Words', ${`{${mentions.join(',')}}`}::uuid[], ${at(seconds)})`
    await say(P.owner, 0)
    // only the owner is in it so far, and only they wrote
    expect(await countsOf(p.id, 'comments')).toEqual({ owner: 0, admin: 0, editor: 0, mia: 0, commenter: 0, victor: 0 })
    // the editor replies and mentions Mia; the commenter replies too, after everyone else (writing counts as reading)
    await say(P.editor, 1, [P.mia.userId])
    await say(P.commenter, 2)
    expect(await countsOf(p.id, 'comments')).toEqual({ owner: 1, admin: 0, editor: 1, mia: 1, commenter: 0, victor: 0 })
    expect((await homeOf(P.owner, p.id)).needsAttention.comments.items[0]).toMatchObject({ documentId: doc, specSlug: spec.slug, kind: 'requirements', threads: 1, threadId: thread })
    // the owner opens the thread: gone for them, until someone writes again
    w.clock.now += 5_000
    expect((await w.call(P.owner, 'POST', `${org()}/comment-threads/${thread}/read`)).status).toBe(204)
    expect((await homeOf(P.owner, p.id)).needsAttention.comments.count).toBe(0)
    await say(P.mia, 10)
    expect((await homeOf(P.owner, p.id)).needsAttention.comments.count).toBe(1)
    // a deleted comment is not new
    await w.t.admin`update spec_comments set deleted_at = now(), body = '', mentions = '{}' where thread_id = ${thread} and author_user_id = ${P.mia.userId}`
    expect((await homeOf(P.owner, p.id)).needsAttention.comments.count).toBe(0)
    // resolved: gone for everyone
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${P.owner.userId} where id = ${thread}`
    expect(await countsOf(p.id, 'comments')).toEqual({ owner: 0, admin: 0, editor: 0, mia: 0, commenter: 0, victor: 0 })
    await w.t.admin`update spec_comment_threads set status = 'open', resolved_at = null, resolved_by = null where id = ${thread}`
    // Mia's deleted reply still marks what she had read; the commenter writes after it
    expect((await homeOf(P.mia, p.id)).needsAttention.comments.count).toBe(0)
    await say(P.commenter, 12)
    expect(await countsOf(p.id, 'comments')).toEqual({ owner: 1, admin: 0, editor: 1, mia: 1, commenter: 0, victor: 0 })
    // the spec deleted: its documents' threads are gone from the home
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBe(204)
    expect((await homeOf(P.mia, p.id)).needsAttention.comments.count).toBe(0)
  })

  test('status proposals of Check against code show for people who may change work items, until decided', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    const item = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'Checked item <b>bold</b>' })
    expect(item.status).toBe(201)
    const jobId = Bun.randomUUIDv7()
    const proposalId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into agent_jobs (id, org_id, project_id, spec_id, kind, source, requested_by, status, base_versions, max_cost_usd, base_commit, finished_at)
      values (${jobId}, ${A}, ${p.id}, ${spec.id}, 'check_against_code', 'person', ${P.owner.userId}, 'succeeded', '[]'::jsonb, 1, ${'a'.repeat(40)}, now())`
    await w.t.admin`
      insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit)
      values (${proposalId}, ${A}, ${jobId}, ${item.body.id}, ${item.body.version}, 'done', 'partial', 'Half of it', ${'a'.repeat(40)})`
    expect(await countsOf(p.id, 'statusProposals')).toEqual({ owner: 1, admin: 1, editor: 1, mia: 1, commenter: 0, victor: 0 })
    expect((await homeOf(P.mia, p.id)).needsAttention.statusProposals.items[0]).toMatchObject({ proposalId, jobId, workItemId: item.body.id, key: item.body.key, title: 'Checked item <b>bold</b>', verdict: 'partial' })
    // the same item in the next check: one line, which leads to the newer check
    const [nextJob, nextProposal] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`
      insert into agent_jobs (id, org_id, project_id, spec_id, kind, source, requested_by, status, base_versions, max_cost_usd, base_commit, finished_at)
      values (${nextJob}, ${A}, ${p.id}, ${spec.id}, 'check_against_code', 'person', ${P.owner.userId}, 'succeeded', '[]'::jsonb, 1, ${'b'.repeat(40)}, now())`
    await w.t.admin`
      insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit)
      values (${nextProposal}, ${A}, ${nextJob}, ${item.body.id}, ${item.body.version}, 'done', 'done', 'All of it', ${'b'.repeat(40)})`
    expect(await countsOf(p.id, 'statusProposals')).toEqual({ owner: 1, admin: 1, editor: 1, mia: 1, commenter: 0, victor: 0 })
    expect((await homeOf(P.mia, p.id)).needsAttention.statusProposals.items).toMatchObject([{ proposalId: nextProposal, jobId: nextJob, verdict: 'done' }])
    // decided, and the older one still asks; then the item changes, and nobody can accept or reject what was found before
    await w.t.admin`update work_item_status_proposals set state = 'rejected', decided_at = now(), decided_by = ${P.mia.userId} where id = ${nextProposal}`
    expect((await homeOf(P.mia, p.id)).needsAttention.statusProposals.items).toMatchObject([{ proposalId }])
    expect((await w.call(P.editor, 'PATCH', `${org()}/work-items/${item.body.key}`, { version: item.body.version, title: 'Checked item, with a new name' })).status).toBe(200)
    expect(await countsOf(p.id, 'statusProposals')).toEqual({ owner: 0, admin: 0, editor: 0, mia: 0, commenter: 0, victor: 0 })
    await w.t.admin`update work_item_status_proposals set item_version = item_version + 1 where id = ${proposalId}`
    expect(await countsOf(p.id, 'statusProposals')).toEqual({ owner: 1, admin: 1, editor: 1, mia: 1, commenter: 0, victor: 0 })
    await w.t.admin`update work_item_status_proposals set state = 'rejected', decided_at = now(), decided_by = ${P.mia.userId} where id = ${proposalId}`
    expect(await countsOf(p.id, 'statusProposals')).toEqual({ owner: 0, admin: 0, editor: 0, mia: 0, commenter: 0, victor: 0 })
  })

  test('blocked items: only the person’s own; unblocking clears it; a list holds ten, newest first, and counts them all', async () => {
    const p = await newProject()
    const base = `${org()}/spec-projects/${p.id}/work-items`
    const blocked = await w.call(P.editor, 'POST', base, { title: 'Waits on the vendor', status: 'blocked', blockedReason: 'The vendor’s API is down 🚧', assigneeId: P.mia.userId })
    expect([blocked.status, blocked.body?.error?.code]).toEqual([201, undefined])
    await w.call(P.editor, 'POST', base, { title: 'Someone else’s', status: 'blocked', blockedReason: 'Waiting', assigneeId: P.editor.userId })
    await w.call(P.editor, 'POST', base, { title: 'Not blocked', status: 'ready', assigneeId: P.mia.userId })
    const mia = (await homeOf(P.mia, p.id)).needsAttention.blockedItems
    expect(mia).toEqual({ count: 1, items: [expect.objectContaining({ workItemId: blocked.body.id, key: blocked.body.key, title: 'Waits on the vendor', blockedReason: 'The vendor’s API is down 🚧' })] })
    expect((await homeOf(P.victor, p.id)).needsAttention.blockedItems.count).toBe(0)
    const unblocked = await w.call(P.editor, 'PATCH', `${org()}/work-items/${blocked.body.key}`, { version: blocked.body.version, status: 'in_progress' })
    expect(unblocked.status).toBe(200)
    expect((await homeOf(P.mia, p.id)).needsAttention.blockedItems.count).toBe(0)
    // twelve: ten listed, the most recently changed first, all twelve counted
    for (let i = 1; i <= 12; i++) {
      w.clock.now += 1000
      const made = await w.call(P.editor, 'POST', base, { title: `Blocked ${i}`, status: 'blocked', blockedReason: `Reason ${i}`, assigneeId: P.mia.userId })
      expect(made.status).toBe(201)
    }
    const many = (await homeOf(P.mia, p.id)).needsAttention.blockedItems
    expect(many.count).toBe(12)
    expect(many.items.map((i) => i.title)).toEqual(Array.from({ length: PROJECT_HOME_LIMITS.items }, (_, i) => `Blocked ${12 - i}`))
  })
})

describe('checklist', () => {
  const OPEN = { knowledge: false, repository: false, first_feature: false, work_items: false, coding_agent: false }
  async function stepsOf(projectId: string, who: Person = P.editor): Promise<Record<string, boolean>> {
    return Object.fromEntries((await homeOf(who, projectId)).checklist.map((s) => [s.step, s.done]))
  }
  async function connectRepository(projectId: string): Promise<string> {
    const inst = Bun.randomUUIDv7()
    const repo = Bun.randomUUIDv7()
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
      values (${repo}, ${A}, ${inst}, 'github', ${`r-${repo}`}, ${`acme/c-${repo.slice(-8)}`}, true, 'https://github.com/acme/c', 'https://github.com/acme/c.git', now())`
    const link = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${projectId}, ${repo})`
    return link
  }
  /** One `mcp.tool_called` event as mcp/audit.ts writes it, through the audit sink (its catalogue check included). */
  async function mcpCall(orgId: string, projectId: string | null, outcome: 'success' | 'denied' | 'failure', who: Person = P.editor, clientId = 'api_token') {
    await w.deps.auditSink.record({
      action: 'mcp.tool_called',
      orgId,
      actor: { type: 'user', id: who.userId },
      outcome,
      details: {
        tool: 'get_work_item',
        code: outcome === 'success' ? 'ok' : outcome === 'denied' ? 'forbidden' : 'internal',
        durationMs: 12,
        clientId,
        clientName: 'Claude Code',
        clientVersion: null,
        grantId: null,
        ...(projectId ? { projectId } : {}),
      },
      ip: null,
      userAgent: null,
      requestId: null,
    })
  }

  test('a new project: five open steps in order for owner, admin and editors; none for a commenter or viewer, who cannot act on them', async () => {
    const p = await newProject()
    expect((await homeOf(P.owner, p.id)).checklist).toEqual(PROJECT_CHECKLIST_STEPS.map((step) => ({ step, done: false })))
    const counts = Object.fromEntries(await Promise.all(ROLES.map(async (who) => [who, (await homeOf(P[who], p.id)).checklist.length])))
    expect(counts).toEqual({ owner: 5, admin: 5, editor: 5, mia: 5, commenter: 0, victor: 0 })
  })

  test('knowledge: a note of the project checks it; an organisation note, or files uploading, failed, refused or deleted, do not; a new version uploading over one keeps it', async () => {
    const p = await newProject()
    const orgNote = await w.call(P.admin, 'POST', `${org()}/knowledge/notes`, { name: `org-${p.key}.md`, markdown: '# Glossary\n\nA ledger is the yearly archive.' })
    expect(orgNote.status).toBe(201)
    const file = async (status: string, version = 1) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
        values (${id}, ${A}, ${p.id}, ${`f-${id}.pdf`}, 'file', ${version}, ${status}, ${P.editor.userId})`
      return id
    }
    for (const status of ['uploading', 'failed', 'refused', 'deleted']) await file(status)
    expect(await stepsOf(p.id)).toEqual(OPEN)
    const note = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/knowledge/notes`, { name: 'decisions.md', markdown: '# Decisions\n\nInvoices are kept for ten years.' })
    expect([note.status, note.body?.error?.code]).toEqual([201, undefined])
    expect(await stepsOf(p.id)).toEqual({ ...OPEN, knowledge: true })
    // the note deleted: open again; a ready file's second version uploading still counts
    await w.t.admin`update knowledge_files set status = 'deleted' where project_id = ${p.id} and kind = 'note'`
    expect((await stepsOf(p.id)).knowledge).toBe(false)
    const second = await file('uploading', 2)
    expect((await stepsOf(p.id)).knowledge).toBe(true)
    await w.t.admin`update knowledge_files set status = 'ready', current_version = 1 where id = ${second}`
    expect((await stepsOf(p.id)).knowledge).toBe(true)
  })

  test('repository and work items: a connected repository and one work item check theirs; disconnecting or deleting the item opens them again', async () => {
    const p = await newProject()
    const link = await connectRepository(p.id)
    expect(await stepsOf(p.id)).toEqual({ ...OPEN, repository: true })
    const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'First item' })
    expect(made.status).toBe(201)
    expect(await stepsOf(p.id)).toEqual({ ...OPEN, repository: true, work_items: true })
    // a canceled item is still a work item
    expect((await w.call(P.editor, 'POST', `${org()}/work-items/${made.body.key}/cancel`, { version: made.body.version })).status).toBe(200)
    expect((await stepsOf(p.id)).work_items).toBe(true)
    expect((await w.call(P.owner, 'DELETE', `${org()}/work-items/${made.body.key}`)).status).toBe(204)
    await w.t.admin`delete from spec_project_repositories where id = ${link}`
    expect(await stepsOf(p.id)).toEqual(OPEN)
  })

  test('first feature: starter requirements, or text with placeholders left, do not; written requirements, approved ones or Get started done do; a deleted spec opens it again', async () => {
    const p = await newProject()
    const spec = await newSpec(p.id)
    expect((await stepsOf(p.id)).first_feature).toBe(false)
    // the starter text with every placeholder line taken out is still the starter's
    const starter = (await one<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${spec.docs.requirements!}`)).markdown
    const stripped = starter.split('\n').filter((line) => findTemplatePlaceholders(line).length === 0).join('\n')
    expect(findTemplatePlaceholders(stripped)).toEqual([])
    await store(spec.docs.requirements!, stripped)
    expect((await stepsOf(p.id)).first_feature).toBe(false)
    // one criterion written, one placeholder left
    await store(spec.docs.requirements!, `${TRACE_REQUIREMENTS}3. WHEN <trigger> THEN THE <system> SHALL <response>\n`)
    expect((await stepsOf(p.id)).first_feature).toBe(false)
    await store(spec.docs.requirements!, TRACE_REQUIREMENTS)
    expect(await stepsOf(p.id)).toEqual({ ...OPEN, first_feature: true })
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBe(204)
    expect((await stepsOf(p.id)).first_feature).toBe(false)

    // approved starter requirements count (the team decided they are done)
    const approvedSpec = await newSpec(p.id)
    const revision = (await one<{ n: number }>(w.t.admin`select revision::int as n from spec_documents where id = ${approvedSpec.docs.requirements!}`)).n
    const approved = await w.call(P.owner, 'POST', `${org()}/specs/${approvedSpec.id}/phases/requirements/approve`, { revision })
    expect([approved.status, approved.body?.error?.code]).toEqual([200, undefined])
    expect((await stepsOf(p.id)).first_feature).toBe(true)
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${approvedSpec.id}`)).status).toBe(204)
    expect((await stepsOf(p.id)).first_feature).toBe(false)

    // GRN-1's Get started finished; a run at another step does not count
    await w.t.admin`insert into spec_workflow_runs (org_id, project_id, workflow, state) values (${A}, ${p.id}, 'get_started', ${{ step: 'work_items' }}::jsonb)`
    expect((await stepsOf(p.id)).first_feature).toBe(false)
    await w.t.admin`update spec_workflow_runs set state = ${{ step: 'done' }}::jsonb where project_id = ${p.id}`
    expect((await stepsOf(p.id)).first_feature).toBe(true)
  })

  test('first feature: a bug report written counts; the starter text of the project’s writing standard or of its own template does not', async () => {
    const p = await newProject()
    const base = `${org()}/spec-projects/${p.id}`
    expect((await w.call(P.owner, 'PUT', `${base}/writing-standard`, { requirementIds: 'stable', terminology: true, behaviourRules: true })).status).toBe(200)
    const standardSpec = await newSpec(p.id)
    const starter = (await one<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${standardSpec.docs.requirements!}`)).markdown
    expect(starter).toContain('Terminology')
    await store(standardSpec.docs.requirements!, starter.split('\n').filter((line) => findTemplatePlaceholders(line).length === 0).join('\n'))
    expect((await stepsOf(p.id)).first_feature).toBe(false)

    const template = '# {{title}}\n\n## Goal\n\nWhat the feature is for, in one sentence.\n\n## Rules\n\nEach rule on its own line.\n'
    expect((await w.call(P.owner, 'PUT', `${base}/templates/spec-requirements`, { markdown: template })).status).toBe(200)
    const templated = await newSpec(p.id)
    expect((await one<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${templated.docs.requirements!}`)).markdown).toContain('What the feature is for')
    expect((await stepsOf(p.id)).first_feature).toBe(false)
    const text = (await one<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${templated.docs.requirements!}`)).markdown
    await store(templated.docs.requirements!, text.replace('Each rule on its own line.', 'A room is booked for 30 minutes at least.'))
    expect((await stepsOf(p.id)).first_feature).toBe(true)

    const q = await newProject()
    const bug = await inA<{ id: string; docs: Record<string, string> }>(async (tx) => {
      const made = await createSpec(tx, sctx, owner(), q.id, { name: 'Login loop', type: 'bugfix', flow: 'requirements-first' })
      return { id: made.spec.id, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
    })
    expect((await stepsOf(q.id)).first_feature).toBe(false)
    const report = (await one<{ markdown: string }>(w.t.admin`select markdown from spec_documents where id = ${bug.docs.bugfix!}`)).markdown
    await store(bug.docs.bugfix!, report.replace('<Describe the bug in one or two sentences.>', 'Signing in with SSO sends the person back to the sign-in page.'))
    expect((await stepsOf(q.id)).first_feature).toBe(true)
  })

  test('coding agent: a successful MCP call on this project checks it; a refused or failed call, one on another project or none, or another organisation’s, do not', async () => {
    const p = await newProject()
    const other = await newProject()
    await mcpCall(A, p.id, 'denied')
    await mcpCall(A, p.id, 'failure')
    await mcpCall(A, other.id, 'success')
    await mcpCall(A, null, 'success')
    // the product's own agent (Ask the agent, drafting) calls the same tools: nobody connected anything for it
    await mcpCall(A, p.id, 'success', P.editor, INTERNAL_AGENT_CLIENT_ID)
    await mcpCall(c.orgB.id, p.id, 'success', P.outsider)
    expect(await stepsOf(p.id)).toEqual(OPEN)
    await mcpCall(A, p.id, 'success', P.mia)
    expect(await stepsOf(p.id)).toEqual({ ...OPEN, coding_agent: true })
    // every person who may create specs sees the project's state, whoever called
    expect((await stepsOf(p.id, P.owner)).coding_agent).toBe(true)
    expect((await stepsOf(other.id)).coding_agent).toBe(true)
  })
})

describe('time', () => {
  test('500 specs (1,500 documents) and 2,000 work items: the home answers within 500 ms at the 95th percentile', async () => {
    const started = performance.now()
    const seeded = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now, specs: sctx }, { orgId: A, projectKey: 'HLOAD', items: 2000, seed: 20_261_219 })
    const projectId = seeded.projectId
    await inA((tx) => putMember(tx, sctx, owner(), projectId, P.mia.userId, 'editor'))
    // 500 specs in batches of 50, a tenth with tasks, a tenth with approved requirements; one starter product set
    for (let batch = 0; batch < 10; batch++) {
      await inA(async (tx) => {
        for (let i = 0; i < 50; i++) {
          const n = batch * 50 + i
          await createSpec(tx, sctx, owner(), projectId, { name: `Load spec ${n}`, type: 'feature', flow: 'requirements-first', markdown: n % 10 === 0 ? { requirements: TRACE_REQUIREMENTS, tasks: tasksNaming(['1.1']) } : {} })
        }
      })
    }
    await w.t.admin`
      update specs set workflow = jsonb_set(workflow, '{approvals,requirements}', jsonb_build_object('at', now()::text, 'by', ${P.owner.userId}::text))
      where project_id = ${projectId} and slug like 'load-spec-%5'`
    await inA(async (tx) => {
      for (const starter of STARTER_PROJECT_DOCS) await createProjectDoc(tx, sctx, owner(), projectId, { kind: starter.kind, name: starter.name, title: starter.title, template: starter.name })
    })
    await w.t.admin`update work_items set status = 'blocked', blocked_reason = 'Load', assignee_user_id = ${P.mia.userId} where project_id = ${projectId} and number % 50 = 0`
    // ACC-4: 100,000 MCP calls of another project of the organisation, none of this one (the coding-agent step's worst case)
    const elsewhere = Bun.randomUUIDv7()
    await w.t.admin`
      insert into audit_events (id, org_id, occurred_at, actor_type, actor_id, action, outcome, details)
      select gen_random_uuid(), ${A}, now() - make_interval(secs => g), 'user', ${P.mia.userId}, 'mcp.tool_called', 'success',
        jsonb_build_object('tool', 'get_work_item', 'code', 'ok', 'durationMs', 5, 'clientId', 'api_token', 'clientName', 'Load', 'clientVersion', null, 'grantId', null, 'projectId', ${elsewhere}::text)
      from generate_series(1, 100000) g`
    // and 20,000 calls of the product's own agent on this one, which do not count
    await w.t.admin`
      insert into audit_events (id, org_id, occurred_at, actor_type, actor_id, action, outcome, details)
      select gen_random_uuid(), ${A}, now() - make_interval(secs => g), 'user', ${P.mia.userId}, 'mcp.tool_called', 'success',
        jsonb_build_object('tool', 'read_document', 'code', 'ok', 'durationMs', 5, 'clientId', 'nexgile-specs-agent', 'clientName', 'nexgile-code', 'clientVersion', null, 'grantId', null, 'projectId', ${projectId}::text)
      from generate_series(1, 20000) g`
    await w.t.admin`analyze`
    const counted = await one<{ specs: number; documents: number; items: number }>(w.t.admin`
      select (select count(*)::int from specs where project_id = ${projectId}) as specs,
             (select count(*)::int from spec_documents where project_id = ${projectId}) as documents,
             (select count(*)::int from work_items where project_id = ${projectId}) as items`)
    expect(counted.specs).toBe(500)
    expect(counted.documents).toBeGreaterThanOrEqual(1500)
    expect(counted.items).toBe(2000)
    const seededIn = (performance.now() - started) / 1000

    // warm: the checks threads start and the five specs' traceability is cached, as on a running server
    const cold = performance.now()
    const warm = await homeOf(P.mia, projectId)
    const coldMs = performance.now() - cold
    expect(warm.prompts).toEqual(['write_product_overview', 'items_without_phase', 'requirements_without_design', 'uncovered_criteria'])
    expect(warm.needsAttention.blockedItems.count).toBe(40)
    expect(warm.checklist).toEqual([
      { step: 'knowledge', done: false },
      { step: 'repository', done: false },
      { step: 'first_feature', done: true },
      { step: 'work_items', done: true },
      { step: 'coding_agent', done: false },
    ])
    // the coding-agent test is one probe of 0349's partial index, not a walk of the organisation's MCP calls
    const plan = await one<{ 'QUERY PLAN': Array<{ Plan: unknown; 'Execution Time': number }> }>(w.t.admin`
      explain (analyze, format json) select exists (
        select 1 from audit_events
        where org_id = ${A} and action = 'mcp.tool_called' and outcome = 'success' and (details ->> 'clientId') is distinct from 'nexgile-specs-agent'
          and details ->> 'projectId' = ${projectId}::text) as found`)
    expect(JSON.stringify(plan['QUERY PLAN'][0]!.Plan)).toContain('audit_events_mcp_coding_agent_idx')
    const agentMs = plan['QUERY PLAN'][0]!['Execution Time']
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      const who = i % 2 === 0 ? P.mia : P.owner
      const t0 = performance.now()
      const res = await home(who, projectId)
      times.push(performance.now() - t0)
      expect(res.status).toBe(200)
    }
    const sorted = [...times].sort((a, b) => a - b)
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!
    const median = sorted[Math.floor(sorted.length / 2)]!
    const cpu = cpus()
    console.log(`[acc3-home] machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, Bun ${Bun.version}`)
    console.log(`[acc3-home] seeded ${counted.specs} specs, ${counted.documents} documents, ${counted.items} work items in ${seededIn.toFixed(0)} s`)
    console.log(`[acc3-home] first call (checks threads starting, 5 specs checked): ${coldMs.toFixed(1)} ms`)
    console.log(`[acc3-home] 40 calls through HTTP: median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`)
    console.log(`[acc4-checklist] coding-agent step with 100,000 MCP calls of another project: index probe, ${agentMs.toFixed(3)} ms in PostgreSQL`)
    expect(p95).toBeLessThan(500)
  }, 600_000)
})
