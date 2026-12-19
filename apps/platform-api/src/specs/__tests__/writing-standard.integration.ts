/**
 * GRN-9 through HTTP on PostgreSQL: a project's writing standard for requirements documents. The default for a project
 * that never saved one, save and read with their rights (project admins and owners save; everyone in the project
 * reads; another organisation gets 404), the activity and audit rows (the switches only), and what follows it: a new
 * spec's requirements (stable IDs, Terminology, Behaviour and rules), the built-in requirements template on the
 * Templates tab, a project's own template with `{{prefix}}`, and the guide of the agent's Draft. A project with the
 * default standard writes byte for byte what it wrote before. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WritingStandard } from '@nexgile/platform-client'
import { EARS_PROMPT_GUIDE, requirementsPromptGuide } from '@nexgile/spec-model/ears'
import { parseRequirements } from '@nexgile/spec-model/grammar'
import { DEFAULT_REQUIREMENTS_STANDARD } from '@nexgile/spec-model/requirement-ids'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate } from '@nexgile/spec-model/templates'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'orgAdmin' | 'orgEditor' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wstd')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`wstd-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Spec creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `WS${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Standard', key: nextKey(), description: 'GRN-9', visibility: 'private' })
      for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const standard = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/writing-standard`
const STABLE_ALL = { requirementIds: 'stable', terminology: true, behaviourRules: true } as const

async function newSpec(projectId: string, name: string, extra: Record<string, unknown> = {}): Promise<Record<string, string>> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', ...extra })
  expect(res.status).toBe(201)
  const rows = (await w.t.admin`select kind, markdown from spec_documents where spec_id = ${res.body.id}`) as Array<{ kind: string; markdown: string }>
  return Object.fromEntries(rows.map((r) => [r.kind, r.markdown]))
}

async function activity(projectId: string) {
  return (await w.t.admin`select actor_user_id as "actor", data from spec_activity where project_id = ${projectId} and verb = 'specs.writing_standard.updated' order by id`) as Array<{
    actor: string | null
    data: Record<string, unknown>
  }>
}

describe("a project's writing standard", () => {
  test('a project that never saved one has the default, and its specs start as they always did', async () => {
    const projectId = await aProject()
    const read = await w.call(P.viewer, 'GET', standard(projectId))
    expect(read.status).toBe(200)
    expect(WritingStandard.safeParse(read.body).success).toBe(true)
    expect(read.body).toEqual(DEFAULT_REQUIREMENTS_STANDARD)
    const docs = await newSpec(projectId, 'Sign in', { description: 'Why.' })
    expect(docs.requirements).toBe(buildStarterDocument('requirements', 'Sign in', 'Why.'))
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/templates/spec-requirements`)).body.builtIn).toBe(builtInTemplate('spec-requirements'))
  })

  test('with stable IDs on, a new spec starts with REQ-<prefix>-001 and both sections, and its criteria are AC-<prefix>-001.N', async () => {
    const projectId = await aProject()
    const saved = await w.call(P.admin, 'PUT', standard(projectId), STABLE_ALL)
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual(STABLE_ALL)
    expect((await w.call(P.viewer, 'GET', standard(projectId))).body).toEqual(STABLE_ALL)

    const docs = await newSpec(projectId, 'Checkout', { description: 'Pay in one step.' })
    expect(docs.requirements).toBe(buildStarterDocument('requirements', 'Checkout', 'Pay in one step.', 'feature', undefined, undefined, { standard: STABLE_ALL }))
    expect(docs.requirements).toContain('### REQ-CHK-001: <requirement title>')
    expect(docs.requirements).toContain('## Terminology')
    expect(docs.requirements).toContain('## Behaviour and rules')
    const parsed = parseRequirements(docs.requirements!)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.criteria.map((c) => c.id)).toEqual(['AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-001.3'])
    // the other documents do not change
    expect(docs.design).toBe(buildStarterDocument('design', 'Checkout', undefined))
    expect(docs.tasks).toBe(buildStarterDocument('tasks', 'Checkout', undefined))
    // a bugfix spec has no requirements document: nothing changes for it
    const bug = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Crash', type: 'bugfix' })
    expect(bug.status).toBe(201)

    // the Templates tab shows the built-in requirements template of the standard, with {{prefix}}
    const tmpl = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/templates/spec-requirements`)
    expect(tmpl.body).toMatchObject({ customised: false, builtIn: builtInTemplate('spec-requirements', STABLE_ALL), markdown: builtInTemplate('spec-requirements', STABLE_ALL) })
    expect(tmpl.body.builtIn).toContain('### REQ-{{prefix}}-001:')
    // other types are not affected
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/templates/spec-design`)).body.builtIn).toBe(builtInTemplate('spec-design'))

    // only what changed is recorded, never more than the switches
    const rows = await activity(projectId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      actor: P.admin.userId,
      data: { project_id: projectId, changed: ['requirement_ids', 'terminology', 'behaviour_rules'], requirement_ids: 'stable', terminology: true, behaviour_rules: true },
    })
    const audit = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.writing_standard.updated' and details->>'project_id' = ${projectId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit).toHaveLength(1)
  })

  test('saving the same standard again records nothing; turning it back off restores the old text exactly', async () => {
    const projectId = await aProject()
    await w.call(P.owner, 'PUT', standard(projectId), STABLE_ALL)
    const again = await w.call(P.owner, 'PUT', standard(projectId), STABLE_ALL)
    expect(again.status).toBe(200)
    expect(await activity(projectId)).toHaveLength(1)
    const off = await w.call(P.owner, 'PUT', standard(projectId), { requirementIds: 'numbered', terminology: false, behaviourRules: true })
    expect(off.body).toEqual({ requirementIds: 'numbered', terminology: false, behaviourRules: true })
    expect((await activity(projectId)).at(-1)!.data).toMatchObject({ changed: ['requirement_ids', 'terminology'] })
    const docs = await newSpec(projectId, 'Search')
    expect(docs.requirements).toContain('### Requirement 1: <requirement title>')
    expect(docs.requirements).not.toContain('## Terminology')
    expect(docs.requirements).toContain('## Behaviour and rules')
    await w.call(P.owner, 'PUT', standard(projectId), DEFAULT_REQUIREMENTS_STANDARD)
    expect((await newSpec(projectId, 'Export')).requirements).toBe(buildStarterDocument('requirements', 'Export', undefined))
  })

  test("a project's own requirements template wins, its {{prefix}} filled in from the spec's name", async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', standard(projectId), { requirementIds: 'stable', terminology: false, behaviourRules: false })
    const own = '# Requirements: {{title}}\n\n## Requirements\n\n### REQ-{{prefix}}-001: First\n\n#### Acceptance Criteria\n\n1. THE system SHALL work\n'
    expect((await w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/templates/spec-requirements`, { markdown: own })).status).toBe(200)
    const docs = await newSpec(projectId, 'Password reset')
    expect(docs.requirements).toBe('# Requirements: Password reset\n\n## Requirements\n\n### REQ-PR-001: First\n\n#### Acceptance Criteria\n\n1. THE system SHALL work\n')
    expect(parseRequirements(docs.requirements!).criteria.map((c) => c.id)).toEqual(['AC-PR-001.1'])
  })

  test('only project admins and owners save it; everyone in the project reads it; another organisation gets 404', async () => {
    const projectId = await aProject()
    const put = (who: Person, body: unknown = STABLE_ALL) => w.call(who, 'PUT', standard(projectId), body)
    expect((await put(P.editor)).status).toBe(403)
    expect((await put(P.viewer)).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', standard(projectId))).status).toBe(200)
    expect((await w.call(P.editor, 'GET', standard(projectId))).status).toBe(200)
    // an organisation admin acts as the project's admin; an organisation editor outside the private project sees nothing
    expect((await put(P.orgAdmin)).status).toBe(200)
    expect((await w.call(P.orgEditor, 'GET', standard(projectId))).status).toBe(404)
    expect((await w.call(P.orgEditor, 'PUT', standard(projectId), STABLE_ALL)).status).toBe(404)
    // another organisation, with A's ids under its own or A's organisation
    expect((await w.call(P.outsider, 'GET', standard(projectId))).status).toBe(404)
    expect((await w.call(P.outsider, 'PUT', standard(projectId), DEFAULT_REQUIREMENTS_STANDARD)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', standard(projectId, c.orgB.id))).status).toBe(404)
    // what the refused calls tried did not happen
    expect((await w.call(P.viewer, 'GET', standard(projectId))).body).toEqual(STABLE_ALL)
    // a body that is not the whole standard, or holds anything else, is refused
    expect((await put(P.owner, { requirementIds: 'stable' })).status).toBe(400)
    expect((await put(P.owner, { ...STABLE_ALL, requirementIds: 'roman' })).status).toBe(400)
    expect((await put(P.owner, { ...STABLE_ALL, prefix: 'CHK' })).status).toBe(400)
    expect((await w.call(P.owner, 'GET', `${org()}/spec-projects/00000000-0000-4000-8000-000000000000/writing-standard`)).status).toBe(404)
  })

  test('an archived project answers 404, and its standard is kept for a restore', async () => {
    const projectId = await aProject()
    await w.call(P.owner, 'PUT', standard(projectId), STABLE_ALL)
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${projectId}`)).status).toBe(202)
    expect((await w.call(P.owner, 'GET', standard(projectId))).status).toBe(404)
    expect((await w.call(P.owner, 'PUT', standard(projectId), DEFAULT_REQUIREMENTS_STANDARD)).status).toBe(404)
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/restore`)).status).toBe(200)
    expect((await w.call(P.owner, 'GET', standard(projectId))).body).toEqual(STABLE_ALL)
  })

  test("the agent's Draft of requirements gets the stable guide; the pull request switches are kept beside it", async () => {
    const projectId = await aProject()
    const before = (await w.t.admin`select settings from spec_projects where id = ${projectId}`) as Array<{ settings: Record<string, unknown> }>
    await w.call(P.admin, 'PUT', standard(projectId), STABLE_ALL)
    const after = (await w.t.admin`select settings from spec_projects where id = ${projectId}`) as Array<{ settings: Record<string, unknown> }>
    expect(after[0]!.settings.prSync).toEqual(before[0]!.settings.prSync)
    expect(after[0]!.settings.requirementsStandard).toEqual(STABLE_ALL)
    const read = await w.t.db.withOrg(A, (tx) => projectWritingStandard(tx, projectId), { userId: P.owner.userId })
    expect(read).toEqual(STABLE_ALL)
    expect(requirementsPromptGuide(read)).toContain('REQ-<PREFIX>-NNN')
    expect(requirementsPromptGuide(await w.t.db.withOrg(A, (tx) => projectWritingStandard(tx, Bun.randomUUIDv7()), { userId: P.owner.userId }))).toBe(EARS_PROMPT_GUIDE)
  })
})
