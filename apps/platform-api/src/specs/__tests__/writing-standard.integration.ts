/**
 * GRN-9 through HTTP on PostgreSQL: a project's writing standard for requirements documents. The default for a project
 * that never saved one, save and read with their rights (project admins and owners save; everyone in the project
 * reads; another organisation gets 404), the activity and audit rows (the switches only), and what follows it: a new
 * spec's requirements (stable IDs, Terminology, Behaviour and rules), the built-in requirements template on the
 * Templates tab, a project's own template with `{{prefix}}`, and the guide of the agent's Draft. A project with the
 * default standard writes byte for byte what it wrote before. LNG-3: the language of a project's documents, in the
 * same setting: what starts in it, what keeps its own, and who may change it. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WritingStandard } from '@nexgile/platform-client'
import { EARS_PROMPT_GUIDE, requirementsPromptGuide } from '@nexgile/spec-model/ears'
import { builtInFeatureTemplate, renderFeatureTemplate } from '@nexgile/spec-model/feature-template'
import { parseRequirements } from '@nexgile/spec-model/grammar'
import { DEFAULT_REQUIREMENTS_STANDARD } from '@nexgile/spec-model/requirement-ids'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate } from '@nexgile/spec-model/templates'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { catchUpDocumentFacts } from '../document-facts.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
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
const STABLE_ALL = { requirementIds: 'stable', terminology: true, behaviourRules: true, language: 'en' } as const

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
    expect(off.body).toEqual({ requirementIds: 'numbered', terminology: false, behaviourRules: true, language: 'en' })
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

  test("in a project in German an own template's {{prefix}} leaves out the small words, as the built-in documents beside it do", async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', standard(projectId), { ...STABLE_ALL, language: 'de' })
    const builtIn = await newSpec(projectId, 'Umzug der alten Cluster')
    expect(builtIn.requirements).toContain('### REQ-UAC-001:')
    expect((await w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/templates/spec-requirements`, { markdown: '# {{title}}\n\n### REQ-{{prefix}}-001: Zuerst\n' })).status).toBe(200)
    expect((await newSpec(projectId, 'Ablage der neuen Cluster')).requirements).toBe('# Ablage der neuen Cluster\n\n### REQ-ANC-001: Zuerst\n')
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

describe("LNG-3: the language of a project's documents", () => {
  const GERMAN = { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' } as const
  const docsOf = async (specId: string) =>
    (await w.t.admin`select kind, markdown, revision from spec_documents where spec_id = ${specId} order by kind`) as Array<{ kind: string; markdown: string; revision: string }>

  test('changing it changes new documents only: a spec written before stays as it is, and one made after is in the new language', async () => {
    const projectId = await aProject()
    const before = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Checkout', type: 'feature' })
    const was = await docsOf(before.body.id)
    const saved = await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual(GERMAN)
    expect(await docsOf(before.body.id)).toEqual(was)

    const docs = await newSpec(projectId, 'Kasse', { description: 'In einem Schritt bezahlen.' })
    expect(docs.requirements).toStartWith('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n')
    for (const heading of ['## Einleitung', '## Anforderungen', '### Anforderung 1:', '#### Akzeptanzkriterien', '**User Story:** Als ']) expect(docs.requirements).toContain(heading)
    expect(docs.requirements).toContain('In einem Schritt bezahlen.')
    expect(docs.design).toStartWith('# Designdokument: Kasse\n')
    expect(docs.tasks).toStartWith('# Umsetzungsplan')
    // it reads as the same grammar: a requirement with its criteria
    const parsed = parseRequirements(docs.requirements!)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.criteria.map((criterion) => criterion.id)).toEqual(['1.1', '1.2', '1.3'])
    // a bug fix too
    const bug = await newSpec(projectId, 'Absturz', { type: 'bugfix' })
    expect(bug.bugfix).toStartWith('---\nlanguage: de\n---\n')
    expect(bug.bugfix).toContain('## Aktuelles Verhalten')
    expect(bug.design).toContain('## Ursache')

    // the built-in templates of the Templates tab are in it, the steering documents stay in English
    const builtIn = async (type: string) => (await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/templates/${type}`)).body.builtIn as string
    expect(await builtIn('spec-requirements')).toBe(builtInTemplate('spec-requirements', GERMAN))
    expect(await builtIn('spec-requirements')).toContain('# Anforderungsdokument: {{title}}')
    expect(await builtIn('spec-design')).toContain('# Designdokument')
    expect(await builtIn('steering-tech')).toBe(builtInTemplate('steering-tech'))
  })

  test('a new feature starts in it too, and counts as written only once somebody wrote in it, also after the project changed its language', async () => {
    const projectId = await aProject()
    const feature = async (name: string, more: object = {}) => {
      const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title: 'Rückerstattung über die Straßenkasse', ...more })
      expect(made.status).toBe(201)
      return ((await w.t.admin`select markdown from spec_documents where id = ${made.body.id}`) as Array<{ markdown: string }>)[0]!.markdown
    }
    await setFullDepth(w, true, A)
    // three features of one title: each has letters of its own for its requirements
    const lettersOf = (markdown: string) => /REQ-([A-Z0-9]+)-001/.exec(markdown)![1]!
    const page = (language: 'en' | 'de' | 'fr', prefix: string) => renderFeatureTemplate(builtInFeatureTemplate(language), { title: 'Rückerstattung über die Straßenkasse', prefix })
    const english = await feature('english')
    expect(english).toBe(page('en', 'RUDS'))
    await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    const german = await feature('deutsch')
    expect(german).toBe(page('de', lettersOf(german)))
    expect(german).toStartWith('# Rückerstattung über die Straßenkasse\n\n## Überblick\n')
    expect(german).toContain('\n## Regeln\n')
    await w.call(P.admin, 'PUT', standard(projectId), { ...GERMAN, language: 'fr' })
    const french = await feature('francais')
    expect(french).toBe(page('fr', lettersOf(french)))
    expect(new Set([english, german, french].map(lettersOf)).size).toBe(3)
    await catchUpDocumentFacts(w.t.db, A, { projectId }, 100)
    const facts = async () => (await w.t.admin`select name, is_written as "isWritten" from spec_documents where project_id = ${projectId} and kind = 'feature' order by name`) as Array<{ name: string; isWritten: boolean }>
    expect(await facts()).toEqual(['deutsch', 'english', 'francais'].map((name) => ({ name, isWritten: false })))
    await w.t.admin`update spec_documents set markdown = ${german.replace(/<([^>]+)>/g, 'Die $1 der Kasse')}, revision = revision + 1 where project_id = ${projectId} and name = 'deutsch'`
    await catchUpDocumentFacts(w.t.db, A, { projectId }, 100)
    expect((await facts()).filter((f) => f.isWritten).map((f) => f.name)).toEqual(['deutsch'])
  })

  test('the approvals know a document nobody wrote yet in every language, also after the project changed its own', async () => {
    const projectId = await aProject()
    for (const language of ['de', 'fr'] as const) {
      await w.call(P.admin, 'PUT', standard(projectId), { ...GERMAN, language })
      const { id } = (await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: `Absturz ${language}`, type: 'bugfix' })).body
      await w.call(P.admin, 'PUT', standard(projectId), { ...GERMAN, language: 'en' })
      const seen: Array<[string, boolean | undefined]> = []
      for (const phase of ['bugfix', 'design', 'tasks']) {
        const { phases } = (await w.call(P.owner, 'GET', `${org()}/specs/${id}/approvals`)).body as { phases: Array<{ phase: string; starter?: boolean; revision: number }> }
        const now = phases.find((p) => p.phase === phase)!
        seen.push([phase, now.starter])
        expect((await w.call(P.owner, 'POST', `${org()}/specs/${id}/phases/${phase}/approve`, { revision: now.revision })).status).toBe(200)
      }
      expect(seen).toEqual([['bugfix', true], ['design', true], ['tasks', true]])
    }
  })

  test('with stable IDs: the ID, and everything else in French', async () => {
    const projectId = await aProject()
    await w.call(P.owner, 'PUT', standard(projectId), { ...STABLE_ALL, language: 'fr' })
    const docs = await newSpec(projectId, 'Paiement')
    expect(docs.requirements).toStartWith('---\nlanguage: fr\n---\n')
    expect(docs.requirements).toMatch(/### REQ-[A-Z]+-001 ?: /)
    const parsed = parseRequirements(docs.requirements!)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.criteria).toHaveLength(3)
    expect(parsed.criteria[0]!.id).toMatch(/^AC-[A-Z]+-001\.1$/)
  })

  test("a project's own template wins over the language", async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    const own = '# Requirements: {{title}}\n\nOur own words.\n'
    expect((await w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/templates/spec-requirements`, { markdown: own })).status).toBe(200)
    expect((await newSpec(projectId, 'Kasse')).requirements).toBe('# Requirements: Kasse\n\nOur own words.\n')
  })

  test('only a project admin or owner changes it; the change is in the activity and the audit log, with the language only', async () => {
    const projectId = await aProject()
    const put = (who: Person, body: unknown = GERMAN) => w.call(who, 'PUT', standard(projectId), body)
    expect((await put(P.viewer)).status).toBe(403)
    expect((await put(P.editor)).status).toBe(403)
    expect((await put(P.orgEditor)).status).toBe(404)
    expect((await put(P.outsider)).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', standard(projectId))).body.language).toBe('en')
    expect((await put(P.admin, { ...GERMAN, language: 'es' })).status).toBe(400)
    expect((await put(P.admin, { ...GERMAN, language: null })).status).toBe(400)
    expect(await activity(projectId)).toHaveLength(0)

    expect((await put(P.admin)).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', standard(projectId))).body).toEqual(GERMAN)
    const data = { project_id: projectId, changed: ['language'], requirement_ids: 'numbered', terminology: false, behaviour_rules: false, source_required: false, language: 'de' }
    expect(await activity(projectId)).toEqual([{ actor: P.admin.userId, data }])
    const audit = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.writing_standard.updated' and details->>'project_id' = ${projectId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit.map((row) => row.details)).toEqual([data])
  })

  test('a save without a language (a page loaded before this setting) keeps the one saved', async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    const kept = await w.call(P.admin, 'PUT', standard(projectId), { requirementIds: 'numbered', terminology: true, behaviourRules: false })
    expect(kept.body).toEqual({ ...GERMAN, terminology: true })
    expect((await activity(projectId)).at(-1)!.data).toMatchObject({ changed: ['terminology'], language: 'de' })
  })

  test("a document that shows no language is checked in the project's; one that says its language keeps it", async () => {
    const projectId = await aProject()
    const languageOf = async (specId: string) => {
      const checks = await w.call(P.viewer, 'GET', `${org()}/specs/${specId}/checks`)
      expect(checks.status).toBe(200)
      return (checks.body.languages as Array<{ file: string; language: string }>).map((l) => `${l.file}:${l.language}`)
    }
    const create = async (name: string) => (await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature' })).body.id as string
    await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    const german = await create('Deutsch')
    await w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/templates/spec-requirements`, { markdown: 'x\n' })
    const bare = await create('Leer')
    expect(await languageOf(german)).toEqual(['requirements:de'])
    expect(await languageOf(bare)).toEqual(['requirements:de'])
    await w.call(P.admin, 'PUT', standard(projectId), { ...GERMAN, language: 'fr' })
    expect(await languageOf(german)).toEqual(['requirements:de'])
    expect(await languageOf(bare)).toEqual(['requirements:fr'])
  })
  test('tasks, the traceability and test cases name the criteria of a German document by their ids', async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', standard(projectId), GERMAN)
    const requirements = `---
language: de
---

# Anforderungsdokument: Kasse

## Anforderungen

### Anforderung 1: Zahlen

#### Akzeptanzkriterien

1. WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen
2. FALLS die Karte abgelehnt wird, DANN DARF die Kasse den Warenkorb NICHT leeren
`
    const tasks = '# Umsetzungsplan: Kasse\n\n- [ ] 1. Zahlung anzeigen\n  - _Requirements: 1.1_\n- [ ] 2. Falscher Verweis\n  - _Requirements: 4.1_\n'
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const { spec } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, actor, projectId, { name: 'Kasse', type: 'feature', markdown: { requirements, tasks } }), { userId: P.owner.userId })
    const trace = await w.call(P.viewer, 'GET', `${org()}/specs/${spec.id}/traceability`)
    expect(trace.status).toBe(200)
    expect(trace.body.criteria.map((x: { id: string; tasks: Array<{ id: string }> }) => [x.id, x.tasks.map((t) => t.id)])).toEqual([['1.1', ['1']], ['1.2', []]])
    const checks = await w.call(P.viewer, 'GET', `${org()}/specs/${spec.id}/checks`)
    expect((checks.body.findings as Array<{ code: string; message: string }>).filter((f) => f.code.startsWith('EARS') || f.code === 'SPEC102').map((f) => f.message)).toEqual([expect.stringContaining('4.1')])

    const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/test-cases`, { title: 'Bestellnummer nach dem Zahlen', steps: [{ action: 'Zahlen', expected: 'Die Bestellnummer steht da' }], status: 'active', criteria: [`${spec.slug}:1.1`] })
    expect(made.status, made.text).toBe(201)
    expect(made.body.testCase.criteria).toEqual([expect.objectContaining({ ref: `${spec.slug}:1.1`, text: 'WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen' })])
    const unknown = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/test-cases`, { title: 'x', steps: [], criteria: [`${spec.slug}:9.9`] })
    expect(unknown.status).toBe(422)
  })
})
