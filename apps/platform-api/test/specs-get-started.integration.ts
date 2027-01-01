/**
 * GRN-1.3 on PostgreSQL: what the web app reads of the Get started workflow, `specs.workflows.get`: the project's run
 * (GRN-1.1's `spec_workflow_runs`) and `offer`, whether the **Get started** button shows for the person.
 *
 * Covered: a new project offers it to its owner, admin, editor and commenter, not to a viewer (who still reads the
 * run); another organisation's person gets 404 and a signed-out request 401; the starter set keeps the offer, while a
 * product document with text of its own, a spec (even one deleted since is not counted) or a run at `done` take it
 * away; a run saved by the chat is read as its step only; the switches (`specs.agent_workflows` off: 404, and the
 * run is kept; `specs.agent_chat`, `specs.agent_chat_skills` or `specs.agent_writes` off: no offer); an archived project is not found.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SpecWorkflowView } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { createProjectDoc, createStarterSet } from '../src/specs/project-docs.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../src/specs/store.ts'
import { putWritingStandard } from '../src/specs/templates.ts'
import { saveWorkflowRun } from '../src/specs/workflow-runs.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  c = await twoOrgs(w, 'gst')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`gst-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await flags?.stop()
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `GS${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

/** A private project of A owned by the owner, with an admin, an editor, a commenter and a viewer. */
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name: 'Tool library', key: nextKey(), description: 'GRN-1.3', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
    return project.id
  })
}

const view = (who: Person | null, projectId: string, workflow = 'get_started', orgId = A) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/workflows/${workflow}`)

async function offers(projectId: string): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {}
  for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const) {
    const res = await view(P[who], projectId)
    expect(res.status).toBe(200)
    expect(SpecWorkflowView.safeParse(res.body).success).toBe(true)
    out[who] = res.body.offer
  }
  return out
}

async function setFlag(key: string, rules: Record<string, unknown> | null): Promise<void> {
  if (rules) flagRows.rows.set(key, rules)
  else flagRows.rows.delete(key)
  await flags.refresh()
}

const ALL_BUT_VIEWER = { owner: true, admin: true, editor: true, commenter: true, viewer: false }
const NONE = { owner: false, admin: false, editor: false, commenter: false, viewer: false }

describe('specs.workflows.get', () => {
  test('a new project offers Get started to everyone who may suggest, not a viewer; another organisation 404, signed out 401, an unknown workflow 400', async () => {
    const projectId = await aProject()
    expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
    expect((await view(P.viewer, projectId)).body).toEqual({ run: null, offer: false })
    expect((await view(P.outsider, projectId)).status).toBe(404)
    expect((await view(P.outsider, projectId, 'get_started', c.orgB.id)).status).toBe(404)
    expect((await view(null, projectId)).status).toBe(401)
    expect((await view(P.owner, projectId, 'no_such_workflow')).status).toBe(400)
    // another workflow is read, never offered here (BRN-1 has its own way in)
    expect((await view(P.owner, projectId, 'reverse_engineering')).body).toEqual({ run: null, offer: false })
  })

  test('the starter set keeps the offer; a product document with text of its own takes it away', async () => {
    const projectId = await aProject()
    await inA((tx) => createStarterSet(tx, sctx, owner(), projectId))
    expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
    await w.t.admin`
      update spec_documents set markdown = '# Problem and goals' || chr(10) || chr(10) || '## The problem' || chr(10) || chr(10) || 'Neighbours buy tools they use once.' || chr(10)
      where project_id = ${projectId} and kind = 'product' and name = 'problem'`
    expect(await offers(projectId)).toEqual(NONE)
  })

  test('WLK-1: in full depth a plan under way is gone on with once its product documents are written, until the first feature or a run that writes them all; without the switch it is as it was', async () => {
    const projectId = await aProject()
    await inA((tx) => createStarterSet(tx, sctx, owner(), projectId))
    const write = (text: string) => w.t.admin`update spec_documents set markdown = '# Problem and goals' || chr(10) || chr(10) || ${text}::text || chr(10) where project_id = ${projectId} and kind = 'product' and name = 'problem'`
    await write('Neighbours buy tools they use once.')
    await setFlag('specs.full_depth', { enabled: true, allowOrgs: [A] })
    try {
      // nobody began a plan: what somebody wrote by hand is no reason to ask it all again
      expect(await offers(projectId)).toEqual(NONE)
      await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'features', product: 'new' }, P.editor.userId))
      expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
      await setFlag('specs.full_depth', { enabled: false })
      expect(await offers(projectId)).toEqual(NONE)
      await setFlag('specs.full_depth', { enabled: true, allowOrgs: [A] })
      // the tree is approved: the pages come from that run
      const run = Bun.randomUUIDv7()
      await w.t.admin`insert into recovery_runs (id, org_id, project_id, way, state, files_per_area, kind) values (${run}, ${A}, ${projectId}, 'tree', 'running', 60, 'write')`
      expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
      await w.t.admin`update recovery_runs set tree_version = 1 where id = ${run}`
      expect(await offers(projectId)).toEqual(NONE)
      await w.t.admin`delete from recovery_runs where id = ${run}`
      await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'done', product: 'new' }, P.editor.userId))
      expect(await offers(projectId)).toEqual(NONE)
      await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'features', product: 'new' }, P.editor.userId))
      await inA((tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name: 'borrow', title: 'Borrow a tool' }))
      expect(await offers(projectId)).toEqual(NONE)
    } finally {
      await setFlag('specs.full_depth', null)
    }
  })

  test('WLK-1: a plan whose agent waits for an answer names that chat, to its person alone, until they answered, put it away or the plan is over', async () => {
    const projectId = await aProject()
    const [skill] = (await w.t.admin`select id from spec_documents where project_id = ${projectId} and skill_source = 'builtin/get-started'`) as Array<{ id: string }>
    expect(skill).toBeDefined()
    let at = w.clock.now
    const chat = async (last: { role: string; questions: unknown[] }, withSkill = true) => {
      const id = Bun.randomUUIDv7()
      at += 1_000
      await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${id}, ${A}, ${projectId}, ${P.editor.userId}, 'Get started', ${new Date(at)}, ${new Date(at)})`
      for (const [i, m] of [{ role: 'person', questions: [] as unknown[] }, last].entries()) {
        await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, skill_ids, questions, created_at)
          values (${Bun.randomUUIDv7()}, ${A}, ${id}, ${m.role}, 'Get started', 'done', ${i + 1}, ${m.role === 'person' && withSkill ? `{${skill!.id}}` : '{}'}::uuid[], ${m.questions.length > 0 ? m.questions : null}::jsonb, ${new Date(at + i)})`
      }
      return id
    }
    const question = { id: 'q1', kind: 'text', text: 'Which features first?' }
    const asks = async (who: Person = P.editor) => (await view(who, projectId)).body.asks ?? null
    const waits = await chat({ role: 'agent', questions: [question] })
    // nothing is under way yet
    expect(await asks()).toBeNull()
    await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'features', product: 'new' }, P.editor.userId))
    expect([await asks(), await asks(P.admin)]).toEqual([waits, null])
    // a newer chat about something else, and one of the plan that asks nothing, change nothing
    await chat({ role: 'agent', questions: [question] }, false)
    await chat({ role: 'agent', questions: [] })
    expect(await asks()).toBe(waits)
    const newer = await chat({ role: 'agent', questions: [question] })
    expect(await asks()).toBe(newer)
    await w.t.admin`update spec_agent_chats set archived_at = now() where id = ${newer}`
    expect(await asks()).toBe(waits)
    // answered
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${waits}, 'person', 'All of them', 'done', 3, ${new Date(at + 9_000)})`
    expect(await asks()).toBeNull()
  })

  test('WLK-1: before a plan begins it says that most files are in another language than the documents will be, and no more once that is changed or the plan runs', async () => {
    const projectId = await aProject()
    const file = (languages: string[], over: { status?: string; chosen?: string } = {}) => w.t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by, languages, language)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${`f${nextKey()}.md`}, 'file', ${over.status ?? 'ready'}, ${P.owner.userId}, ${`{${languages.join(',')}}`}::text[], ${over.chosen ?? null})`
    const said = async (who: Person = P.editor) => (await view(who, projectId)).body.language ?? null
    const german = { sources: 'de', documents: 'en' }
    await file(['de', 'en'])
    try {
      await setFlag('specs.full_depth', { enabled: false })
      expect(await said(), 'the switch is off').toBeNull()
      await setFlag('specs.full_depth', { enabled: true, allowOrgs: [A] })
      expect([await said(), await said(P.owner), await said(P.viewer)]).toEqual([german, german, null])
      // one that is still being read says nothing yet; what a person chose for a file counts before what was found
      await file(['en'], { status: 'processing' })
      await file(['en'], { chosen: 'fr' })
      await file(['fr'])
      expect(await said()).toEqual({ sources: 'fr', documents: 'en' })
      await inA((tx) => putWritingStandard(tx, sctx, owner(), projectId, { requirementIds: 'stable', terminology: true, behaviourRules: false, language: 'fr' }))
      expect(await said()).toBeNull()
      // the languages in which nothing can be written, and files without one
      await w.t.admin`update knowledge_files set languages = '{es}', language = null where project_id = ${projectId}`
      expect(await said()).toBeNull()
      await w.t.admin`update knowledge_files set languages = '{}' where project_id = ${projectId}`
      expect(await said()).toBeNull()
      // the plan is under way: its pages have a language already
      await w.t.admin`update knowledge_files set languages = '{de}' where project_id = ${projectId}`
      expect(await said()).toEqual({ sources: 'de', documents: 'fr' })
      await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'product', product: 'new' }, P.editor.userId))
      expect(await said()).toBeNull()
    } finally {
      await setFlag('specs.full_depth', null)
    }
  })

  test('a spec takes it away, and a deleted one gives it back', async () => {
    const projectId = await aProject()
    const made = await inA((tx) => createSpec(tx, sctx, owner(), projectId, { name: 'Borrow requests', type: 'feature' }))
    expect(await offers(projectId)).toEqual(NONE)
    await inA((tx) => deleteSpec(tx, sctx, owner(), made.spec.id))
    expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
  })

  test("the run the chat saved, read by anyone in the project as its step only (no feature names); a run at done takes the offer away", async () => {
    const projectId = await aProject()
    await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'design', product: 'new', scope: 'one', features: [{ name: 'Borrow requests 🔧', step: 'design', spec: 'borrow-requests', featureDocument: 'borrow-requests' }] }, P.editor.userId))
    const read = await view(P.viewer, projectId)
    expect(read.body).toEqual({ offer: false, run: { step: 'design', updatedAt: expect.any(String) } })
    expect(JSON.stringify(read.body)).not.toContain('Borrow requests')
    expect((await view(P.editor, projectId)).body.offer).toBe(true)
    await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'done', product: 'new' }, P.editor.userId))
    expect(await offers(projectId)).toEqual(NONE)
  })

  test('switches: specs.agent_workflows off answers 404 and keeps the run; Ask the agent, its skills or its writes off offer nothing; an archived project is not found', async () => {
    const projectId = await aProject()
    await inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', { step: 'product', product: 'new' }, P.editor.userId))
    await setFlag('specs.agent_workflows', { enabled: false })
    try {
      expect((await view(P.owner, projectId)).status).toBe(404)
    } finally {
      await setFlag('specs.agent_workflows', null)
    }
    expect((await view(P.owner, projectId)).body.run.step).toBe('product')
    // Ask the agent, its skills or its writes off: no offer (the run is still read)
    for (const key of ['specs.agent_chat', 'specs.agent_chat_skills', 'specs.agent_writes']) {
      await setFlag(key, { enabled: false })
      try {
        expect(await offers(projectId)).toEqual(NONE)
        expect((await view(P.owner, projectId)).body.run.step).toBe('product')
      } finally {
        await setFlag(key, null)
      }
    }
    expect(await offers(projectId)).toEqual(ALL_BUT_VIEWER)
    await inA((tx) => archiveProject(tx, sctx, owner(), projectId))
    expect((await view(P.owner, projectId)).status).toBe(404)
  })
})
