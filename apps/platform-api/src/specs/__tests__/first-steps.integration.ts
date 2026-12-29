/**
 * HLP-1 on PostgreSQL: the six steps to the first change that is built. Eight projects, each at another point of the way, whose ticks are
 * compared with what the project holds; every step done, undone and done again, whoever does it; the places that the next step leads to;
 * who gets no steps; the five steps of the home, which older pages read; and the time, also that of the home. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_IMPORT_FOLDERS, PROJECT_CHECKLIST_STEPS, PROJECT_FIRST_STEPS, ProjectFirstSteps, ProjectHome, type ProjectFirstStep } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { readFirstSteps } from '../first-steps.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedLargeProject } from '../work-items/seed-large.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let owner: Person
let editor: Person
let viewer: Person
let outsider: Person

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'first')
  A = c.orgA.id
  owner = c.members.A.owner
  editor = c.members.A.editor
  viewer = c.members.A.viewer
  outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const by = () => ({ userId: owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: owner.userId }) as Promise<T>
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const ok = async (call: Promise<{ status: number; body: any }>, status = 200) => {
  const res = await call
  expect([res.status, res.body?.error?.code]).toEqual([status, undefined])
  return res.body
}
const stepsFor = async (who: Person, projectId: string): Promise<ProjectFirstSteps> => ProjectFirstSteps.parse(await ok(w.call(who, 'GET', at(projectId, '/first-steps'))))
const doneIn = (answer: ProjectFirstSteps): ProjectFirstStep[] => answer.steps.filter((one) => one.done).map((one) => one.step)
const done = async (projectId: string): Promise<ProjectFirstStep[]> => doneIn(await stepsFor(editor, projectId))

let keys = 0
async function newProject(): Promise<string> {
  const key = `FS${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `First ${key}`, key, visibility: 'private' })
    await putMember(tx, sctx, by(), project.id, editor.userId, 'editor')
    await putMember(tx, sctx, by(), project.id, viewer.userId, 'viewer')
    return project.id
  })
}

const REQUIREMENTS = ['# Requirements: Saved basket', '', '### Requirement 1: Keep it', '', '**User Story:** As a buyer, I want it kept, so that I can come back.', '', '#### Acceptance Criteria', '', '1. WHEN a buyer signs in THEN THE shop SHALL show the basket', ''].join('\n')
const DESIGN = '# Design\n\n## Overview\n\nThe basket is kept in a table of its own.\n'
const TASKS = '# Tasks\n\n- [ ] 1. Make the table\n- [ ] 2. Show the basket\n'

interface Spec {
  id: string
  slug: string
  docs: Record<string, string>
}
const newSpec = (projectId: string, name: string, markdown: Partial<Record<'requirements' | 'design' | 'tasks' | 'bugfix', string>> = {}, type: 'feature' | 'bugfix' = 'feature'): Promise<Spec> => {
  w.clock.now += 1000
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, by(), projectId, { name, type, flow: type === 'bugfix' ? 'bugfix' : 'requirements-first', markdown } as never)
    return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
}
async function store(documentId: string, markdown: string) {
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}
const approve = (specId: string, phase: string) =>
  w.t.admin`update specs set workflow = jsonb_set(jsonb_set(workflow, '{approvals}', coalesce(workflow -> 'approvals', '{}')), array['approvals', ${phase}::text], jsonb_build_object('at', now()::text, 'by', ${owner.userId}::text)) where id = ${specId}`
const note = (projectId: string, name = 'decisions.md', who = editor) => ok(w.call(who, 'POST', at(projectId, '/knowledge/notes'), { name, markdown: '# Decisions\n\nA basket is kept for thirty days.\n' }), 201)
async function file(projectId: string, status: string, { version = 1, name = 'offer.pdf' } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${id}, ${A}, ${projectId}, ${`${id}-${name}`}, 'file', ${version}, ${status}, ${editor.userId})`
  return id
}
async function connect(projectId: string, provider = 'github', fullName?: string): Promise<{ link: string; repo: string }> {
  const [inst, repo, link] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, ${provider}, ${`i-${inst}`}, 'acme', 'Organization')`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
    values (${repo}, ${A}, ${inst}, ${provider}, ${`r-${repo}`}, ${fullName ?? `acme/c-${repo.slice(-8)}`}, true, 'https://github.com/acme/c', 'https://github.com/acme/c.git', now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${projectId}, ${repo})`
  return { link, repo }
}
const disconnect = ({ link }: { link: string }) => w.t.admin`delete from spec_project_repositories where id = ${link}`
interface Item {
  id: string
  key: string
  version: number
}
async function newItem(projectId: string, title: string, specId: string | null = null): Promise<Item> {
  const made = await ok(w.call(editor, 'POST', at(projectId, '/work-items'), { title }), 201)
  if (specId) await w.t.admin`update work_items set spec_id = ${specId} where id = ${made.id}`
  return made
}
/** A run of Cowork on the item, with the repository of another project: a run is no connected code. */
async function run(item: Item, status: string, { prUrl = null }: { prUrl?: string | null } = {}): Promise<string> {
  const [id, workspace, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  runsCode ??= (await connect(await newProject())).repo
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspace}, ${A}, ${`first-${id.slice(-8)}`}, ${editor.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
  await w.t.admin`
    insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, pr_url, created_at, started_at, updated_at, finished_at)
    select ${id}, ${A}, i.project_id, i.id, ${workspace}, ${runsCode}, ${editor.userId}, 5, ${status}, ${prUrl}, ${now}, ${now}, ${now}, ${status === 'finished' ? now : null} from work_items i where i.id = ${item.id}`
  return id
}
let runsCode: string | null = null

describe('the steps of eight projects', () => {
  /** What each project holds, and what has to be ticked for it. */
  const PROJECTS: ReadonlyArray<{ holds: string; make(p: string): Promise<unknown>; ticks: readonly ProjectFirstStep[] }> = [
    { holds: 'nothing', make: async () => {}, ticks: [] },
    { holds: 'a note', make: (p) => note(p), ticks: ['documents'] },
    { holds: 'code and a spec that nobody wrote', make: async (p) => [await connect(p), await newSpec(p, 'Only a title')], ticks: ['code'] },
    { holds: 'requirements, and nothing before them', make: (p) => newSpec(p, 'Saved basket', { requirements: REQUIREMENTS }), ticks: ['requirement'] },
    { holds: 'a recording, requirements and a design', make: async (p) => [await file(p, 'processing', { name: 'talk.mp3' }), await newSpec(p, 'Saved basket', { requirements: REQUIREMENTS, design: DESIGN })], ticks: ['documents', 'requirement', 'design'] },
    { holds: 'work items only', make: (p) => newItem(p, 'Repair the door'), ticks: ['work_items'] },
    { holds: 'an item that Cowork finished', make: async (p) => run(await newItem(p, 'Repair the door'), 'finished'), ticks: ['work_items', 'build'] },
    {
      holds: 'everything',
      make: async (p) => {
        await note(p)
        await connect(p)
        const spec = await newSpec(p, 'Saved basket', { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS })
        await run(await newItem(p, 'Make the table', spec.id), 'finished', { prUrl: 'https://github.com/acme/shop/pull/7' })
      },
      ticks: PROJECT_FIRST_STEPS,
    },
  ]
  test('each tick is what the project holds, in all eight, and nothing of one project ticks another', async () => {
    const made: string[] = []
    for (const one of PROJECTS) {
      const p = await newProject()
      await one.make(p)
      made.push(p)
    }
    for (const [i, one] of PROJECTS.entries()) {
      const answer = await stepsFor(editor, made[i]!)
      expect([one.holds, ...answer.steps.map((s) => s.step)]).toEqual([one.holds, ...PROJECT_FIRST_STEPS])
      expect([one.holds, ...doneIn(answer)]).toEqual([one.holds, ...one.ticks])
      // the project's state, the same for whoever may write in it
      expect((await stepsFor(owner, made[i]!)).steps).toEqual(answer.steps)
    }
  })
})

describe('each step from the state of the project', () => {
  test('documents: what is being read or read counts and is counted; what is uploading, failed, refused or deleted does not; the only one deleted opens the step again', async () => {
    const p = await newProject()
    for (const status of ['uploading', 'failed', 'refused', 'deleted']) await file(p, status)
    expect(await stepsFor(editor, p)).toMatchObject({ files: 0 })
    expect(await done(p)).toEqual([])
    await note(p)
    await file(p, 'uploading', { version: 2 })
    expect(await stepsFor(editor, p)).toMatchObject({ files: 2 })
    expect(await done(p)).toEqual(['documents'])
    await w.t.admin`update knowledge_files set status = 'deleted' where project_id = ${p}`
    expect(await done(p)).toEqual([])
  })

  test('code: a repository or uploaded code; a copy of a database is none; disconnected, the step is open again', async () => {
    const p = await newProject()
    await connect(p, 'import', `${CODE_IMPORT_FOLDERS.database}/shop`)
    expect(await done(p)).toEqual([])
    const connected = await connect(p)
    expect(await done(p)).toEqual(['code'])
    await disconnect(connected)
    expect(await done(p)).toEqual([])
    await connect(p, 'import', `${CODE_IMPORT_FOLDERS.archive}/shop`)
    expect(await done(p)).toEqual(['code'])
  })

  test('requirement and design: starter texts are none; a text of its own is, and so is an approval; a bug report counts too; a deleted spec opens both', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Saved basket')
    expect(await done(p)).toEqual([])
    await store(spec.docs.requirements!, REQUIREMENTS)
    expect(await done(p)).toEqual(['requirement'])
    await store(spec.docs.design!, DESIGN)
    expect(await done(p)).toEqual(['requirement', 'design'])
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${A}/specs/${spec.id}`)).status).toBe(204)
    expect(await done(p)).toEqual([])

    const approved = await newSpec(p, 'Decided in a meeting')
    await approve(approved.id, 'requirements')
    expect(await done(p)).toEqual(['requirement'])
    await approve(approved.id, 'design')
    expect(await done(p)).toEqual(['requirement', 'design'])
    await w.t.admin`update specs set deleted_at = now() where id = ${approved.id}`

    const bug = await newSpec(p, 'Basket is lost', {}, 'bugfix')
    expect(await done(p)).toEqual([])
    await store(bug.docs.bugfix!, ['# Bugfix Document: Basket is lost', '', '## Summary', '', 'A sign-in empties the basket.', '', '## Current Behaviour', '', '- C1: WHEN a buyer signs in THEN THE shop empties the basket', '', '## Expected Behaviour', '', '- E1: WHEN a buyer signs in THEN THE shop SHALL keep the basket', ''].join('\n'))
    expect(await done(p)).toEqual(['requirement'])
  })

  test('work items and build: a canceled item is none, nor one of a deleted spec; a run counts when it is finished or has a pull request, not while it works or after it failed', async () => {
    const p = await newProject()
    const item = await newItem(p, 'Make the table')
    expect(await done(p)).toEqual(['work_items'])
    const running = await run(item, 'running')
    expect(await done(p)).toEqual(['work_items'])
    await w.t.admin`update work_item_runs set status = 'failed', finished_at = now() where id = ${running}`
    expect(await done(p)).toEqual(['work_items'])
    await run(item, 'finished')
    expect(await done(p)).toEqual(['work_items', 'build'])
    const { version } = await ok(w.call(editor, 'GET', `/api/v1/orgs/${A}/work-items/${item.key}`))
    await ok(w.call(editor, 'POST', `/api/v1/orgs/${A}/work-items/${item.key}/cancel`, { version }))
    expect(await done(p)).toEqual([])

    // somebody built it with their own tool: the pull request is linked to the item
    const other = await newItem(p, 'Show the basket')
    await w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_by) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${other.id}, 'pull_request', ${{ repo: 'acme/shop', number: 8, url: 'https://github.com/acme/shop/pull/8' }}::jsonb, 'manual', ${editor.userId})`
    expect(await done(p)).toEqual(['work_items', 'build'])
    await w.t.admin`update work_item_links set unlinked_at = now() where item_id = ${other.id}`
    expect(await done(p)).toEqual(['work_items'])
    const spec = await newSpec(p, 'Gone')
    await w.t.admin`update work_items set spec_id = ${spec.id} where id = ${other.id}`
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    expect(await done(p)).toEqual([])
  })

  test('where no AI is used, an item that a person says is done is built; with AI it takes a run or a pull request', async () => {
    const p = await newProject()
    const item = await newItem(p, 'Paint the sign')
    await w.t.admin`update work_items set status = 'in_progress' where id = ${item.id}`
    await ok(w.call(owner, 'PUT', `/api/v1/orgs/${A}/ai-use`, { usesAi: false }))
    try {
      expect(await done(p)).toEqual(['work_items'])
      await w.t.admin`update work_items set status = 'done' where id = ${item.id}`
      expect(await done(p)).toEqual(['work_items', 'build'])
    } finally {
      await ok(w.call(owner, 'PUT', `/api/v1/orgs/${A}/ai-use`, { usesAi: true }))
    }
    expect(await done(p)).toEqual(['work_items'])
  })

  test('two people do steps at the same moment, and ask at the same moment: both steps are ticked for both, and every answer is a 200', async () => {
    const p = await newProject()
    await Promise.all([note(p, 'one.md', owner), note(p, 'two.md', editor), newItem(p, 'Make the table'), newSpec(p, 'Saved basket', { requirements: REQUIREMENTS })])
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => stepsFor(i % 2 ? owner : editor, p)))
    for (const answer of answers) expect([answer.files, ...doneIn(answer)]).toEqual([2, 'documents', 'requirement', 'work_items'])
  })
})

describe('where the next step leads', () => {
  test('the document that somebody began, the spec that waits for its design, the one that waits for its work items, and the item to build: the newest of each', async () => {
    const p = await newProject()
    expect((await stepsFor(editor, p)).next).toEqual({ requirement: null, design: null, workItems: null, build: null })
    await newSpec(p, 'Older')
    const bug = await newSpec(p, 'Basket is lost', {}, 'bugfix')

    expect((await stepsFor(editor, p)).next).toEqual({ requirement: { slug: bug.slug, title: 'Basket is lost', begins: 'bugfix' }, design: null, workItems: null, build: null })
    const spec = await newSpec(p, 'Saved basket', { requirements: REQUIREMENTS })
    expect((await stepsFor(editor, p)).next).toMatchObject({ design: { slug: spec.slug, title: 'Saved basket' }, workItems: { slug: spec.slug, hasTasks: false } })
    await store(spec.docs.design!, DESIGN)
    expect((await stepsFor(editor, p)).next).toMatchObject({ design: null, workItems: { slug: spec.slug, hasTasks: false } })
    await store(spec.docs.tasks!, TASKS)
    expect((await stepsFor(editor, p)).next).toMatchObject({ workItems: { slug: spec.slug, hasTasks: true }, build: null })

    // an item of the spec comes before one that somebody wrote down by hand, also when it is younger
    const byHand = await newItem(p, 'Repair the door')
    expect((await stepsFor(editor, p)).next.build).toBe(byHand.key)
    const ofSpec = await newItem(p, 'Make the table', spec.id)
    expect((await stepsFor(editor, p)).next).toMatchObject({ workItems: null, build: ofSpec.key })
    // one that is being built, or done, is nothing to begin
    const running = await run(ofSpec, 'running')
    expect((await stepsFor(editor, p)).next.build).toBe(byHand.key)
    await w.t.admin`delete from work_item_runs where id = ${running}`
    await w.t.admin`update work_items set status = 'done' where id = ${ofSpec.id}`
    expect((await stepsFor(editor, p)).next.build).toBe(byHand.key)
  })

  test('the item to build is one that Cowork can build: not a blocked one, one that is divided into others or one that says nothing, unless there is no other', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Visit reminders', { requirements: REQUIREMENTS, design: DESIGN, tasks: TASKS })
    const next = async () => (await stepsFor(editor, p)).next.build
    const whole = await newItem(p, 'Send the reminder the day before', spec.id)
    const silent = await newItem(p, 'Make the table', spec.id)
    // nothing says more than its title: the first one of the spec
    expect(await next()).toBe(whole.key)
    const part = await newItem(p, 'Read the visits', spec.id)
    await w.t.admin`update work_items set parent_id = ${whole.id} where id = ${part.id}`
    expect(await next()).toBe(silent.key)
    await w.t.admin`update work_items set requirement_ids = '{1.1}' where id = ${part.id}`
    expect(await next()).toBe(part.key)
    // what the whole says does not make it one to build, while it has a part that is not canceled
    await w.t.admin`update work_items set purpose = 'Nobody forgets a visit.' where id = ${whole.id}`
    expect(await next()).toBe(part.key)
    // a purpose of white space says nothing; a line of its own does, and an item of the project then waits behind those of a spec
    await w.t.admin`update work_items set purpose = ${' \n\t'} where id = ${silent.id}`
    expect(await next()).toBe(part.key)
    const own = await newItem(p, 'Order the paper')
    await w.t.admin`update work_items set acceptance = ${JSON.stringify(['There is paper.'])}::text::jsonb where id = ${own.id}`
    expect(await next()).toBe(part.key)
    await w.t.admin`update work_items set status = 'blocked', blocked_reason = 'No text message service yet' where id = ${part.id}`
    expect(await next()).toBe(own.key)
    await w.t.admin`update work_items set status = 'canceled' where id in (${own.id}, ${part.id})`
    expect(await next()).toBe(whole.key)
    await w.t.admin`update work_items set status = 'canceled' where id in (${whole.id}, ${silent.id})`
    expect(await next()).toBeNull()
  })

  test('an editor who may not connect code reads who can, an owner reads nobody, and once there is code nobody is named', async () => {
    const p = await newProject()
    const [mine] = (await w.t.admin`select display_name as name from users where id = ${owner.userId}`) as Array<{ name: string }>
    const answer = await stepsFor(editor, p)
    expect(answer.connectors.length).toBeGreaterThan(0)
    expect(answer.connectors[0]).toBe(mine!.name)
    const [other] = (await w.t.admin`select display_name as name from users where id = ${editor.userId}`) as Array<{ name: string }>
    if (other!.name !== mine!.name) expect(answer.connectors).not.toContain(other!.name)
    expect((await stepsFor(owner, p)).connectors).toEqual([])
    await connect(p)
    expect((await stepsFor(editor, p)).connectors).toEqual([])
  })
})

describe('who gets them', () => {
  test('a viewer, somebody with a part of the project and a guest get no step, no name and no title', async () => {
    const p = await newProject()
    await newSpec(p, 'Secret plan')
    const none = { steps: [], files: 0, next: { requirement: null, design: null, workItems: null, build: null }, connectors: [] }
    expect(await stepsFor(viewer, p)).toEqual(none)
    for (const role of ['commenter', 'editor'] as const) {
      const guest = await w.signIn(uniqueEmail(`first-guest-${role}`))
      await guestRows(w.t.admin, { orgId: A, projectId: p, by: owner.userId, userId: guest.userId, email: guest.email, role, now: w.clock.now })
      expect(await stepsFor(guest, p)).toEqual(none)
    }
    const part = await inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: 'shipping', title: 'Shipping' } as never)).id)
    const supplier = await w.signIn(uniqueEmail('first-supplier'))
    await addMember(w, A, supplier, 'editor')
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p}, ${supplier.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${p}, ${supplier.userId}, ${part})`
    expect(await stepsFor(supplier, p)).toEqual(none)
  })

  test('another organisation, a member who is not on the project, a deleted project and somebody signed out get nothing', async () => {
    const p = await newProject()
    const stranger = await w.signIn(uniqueEmail('first-stranger'))
    await addMember(w, A, stranger, 'editor')
    for (const who of [outsider, stranger]) {
      const res = await w.call(who, 'GET', at(p, '/first-steps'))
      expect([res.status, res.body.error.code]).toEqual([404, 'not_found'])
    }
    expect((await w.call(null, 'GET', at(p, '/first-steps'))).status).toBe(401)
    expect((await w.call(owner, 'GET', at(Bun.randomUUIDv7(), '/first-steps'))).status).toBe(404)
    expect((await w.call(owner, 'GET', at('not-an-id', '/first-steps'))).status).toBe(400)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p}`
    expect((await w.call(owner, 'GET', at(p, '/first-steps'))).status).toBe(404)
  })
})

describe('older pages, copies and time', () => {
  test('somebody who came after the project had finished work is told so, for its first change is not theirs; whoever was there before is not', async () => {
    const p = await newProject()
    const came = async (who: Person, at: string) => w.t.admin`update spec_project_members set created_at = ${at}::timestamptz where project_id = ${p} and user_id = ${who.userId}`
    const later = async (who: Person) => (await stepsFor(who, p)).cameLater
    await came(owner, '2025-01-01T00:00:00Z')
    await came(editor, '2025-06-01T00:00:00Z')
    const item = await newItem(p, 'Repair the door')
    // nothing is finished yet
    expect([await later(owner), await later(editor)]).toEqual([undefined, undefined])
    const finished = async (id: string, at: string) => {
      await w.t.admin`update work_items set status = 'done', created_at = '2025-01-02T00:00:00Z' where id = ${id}`
      await w.t.admin`insert into work_item_events (id, org_id, project_id, item_id, source, field, old, new, at) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${id}, 'person', 'status', '"ready"', '"done"', ${at}::timestamptz)`
    }
    // they were there when it was finished, although it is older than their role
    await finished(item.id, '2025-07-01T00:00:00Z')
    expect([await later(owner), await later(editor)]).toEqual([undefined, undefined])
    await finished((await newItem(p, 'Paint the wall')).id, '2025-05-01T00:00:00Z')
    expect([await later(owner), await later(editor)]).toEqual([undefined, true])
    // opened again it is not finished
    await w.t.admin`update work_items set status = 'in_progress' where project_id = ${p} and title = 'Paint the wall'`
    expect(await later(editor)).toBeUndefined()
    // one that came with an import as finished was finished when it was made
    const imported = await newItem(p, 'From the old tracker')
    await w.t.admin`delete from work_item_events where item_id = ${imported.id}`
    await w.t.admin`update work_items set status = 'done', created_at = '2025-02-01T00:00:00Z' where id = ${imported.id}`
    expect([await later(owner), await later(editor)]).toEqual([undefined, true])
    // an Admin of the organisation without a role of their own on it was never there
    const admin = await w.signIn(uniqueEmail('admin'))
    await addMember(w, A, admin, 'admin')
    expect((await stepsFor(admin, p)).steps).toHaveLength(6)
    expect(await later(admin)).toBe(true)
    await w.t.admin`update work_items set status = 'ready' where project_id = ${p}`
    expect(await later(admin)).toBeUndefined()
  })

  test('the home still answers with its five steps, which older pages read', async () => {
    const p = await newProject()
    const { checklist } = ProjectHome.parse(await ok(w.call(editor, 'GET', at(p, '/home'))))
    expect(checklist.map((one) => one.step)).toEqual([...PROJECT_CHECKLIST_STEPS])
    expect([...PROJECT_CHECKLIST_STEPS]).toEqual(['knowledge', 'repository', 'first_feature', 'work_items', 'coding_agent'])
  })

  test('a project with 2,000 items and 300 specs: under 20 ms in the database at the 95th percentile, and nothing is added to the home', async () => {
    const { projectId: p } = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now, specs: sctx }, { orgId: A, projectKey: 'FSLOAD', items: 2000, seed: 20_261_228 })
    await inA((tx) => putMember(tx, sctx, by(), p, editor.userId, 'editor'))
    for (let i = 0; i < 300; i++) await newSpec(p, `Load ${i}`, i % 3 ? { requirements: REQUIREMENTS } : {})
    await w.t.admin`analyze`
    await stepsFor(editor, p)
    const measure = async (read: () => Promise<unknown>) => {
      const times: number[] = []
      for (let i = 0; i < 40; i++) {
        const t0 = performance.now()
        await read()
        times.push(performance.now() - t0)
      }
      const sorted = times.sort((a, b) => a - b)
      return { median: sorted[20]!, p95: sorted[37]! }
    }
    const query = await inA<{ median: number; p95: number }>((tx) => measure(() => readFirstSteps(tx, p, editor.userId)))
    const answer = await measure(() => stepsFor(editor, p))
    console.log(`[hlp1-first-steps] the query: median ${query.median.toFixed(1)} ms, p95 ${query.p95.toFixed(1)} ms; the whole answer: median ${answer.median.toFixed(1)} ms, p95 ${answer.p95.toFixed(1)} ms`)
    expect(query.p95).toBeLessThan(20)
    expect(answer.p95).toBeLessThan(100)
  }, 300_000)
})
