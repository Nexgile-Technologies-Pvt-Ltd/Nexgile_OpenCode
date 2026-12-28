/**
 * AUTO-2.1 on PostgreSQL: the Recommended automations of a project through the API, with the fixture catalogue of
 * recommended-fixtures.ts (AppDeps.recommendedAutomations) until SYNC-1.2 and SYNC-2.2 ship the real entries.
 *
 * Covered (the story's criteria through the API):
 * - the list: the entries whose skill ships (an entry whose skill does not is not listed), a code push without a
 *   repository, each with the project's automations made from it (and no first run: the fixture entries have none;
 *   SYNC-1.2's in mcp-push-changes.integration.ts); every member reads it, `canManage` for Editors up;
 * - Add: a turned-off automation as the caller with the entry's trigger, instructions, skill, tools and restrictions,
 *   recording the entry and its version (the row, the answer and the audit row, which holds no instruction text); an
 *   entry already added answers 409 `already_added` (also two adds at once: one wins); a code push takes the project's
 *   repository (missing, another project's or given for another trigger: 400), one automation per repository; an entry
 *   not listed or unknown: 404; a viewer: 403; another organisation: 404; the kill switch: 403; the same
 *   `Idempotency-Key` makes one automation; once the added automation is deleted, Add works again;
 * - the update: a raised version shows Update available; the update replaces the instructions, skill and tools, and
 *   keeps the name, trigger, restrictions, run-as person and whether it is on; the audit row names both versions; an
 *   older confirmed version answers 409 `version_changed`, a second update `up_to_date`, a scratch automation
 *   `not_recommended`, an entry the app no longer offers `not_offered` (and no update shows); an Allow the run-as person
 *   may no longer use answers 422 and changes nothing; a viewer 403.
 * - SYNC-5: an entry that checks against a knowledge file: the update keeps the file the person picked (and the Admin
 *   who updates need not pick it again); a file the person changed since stays too.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { changeFlag } from '../../flags/store.ts'
import { createNote } from '../../knowledge/files.ts'
import { SHIPPED_CATALOGUE } from '../recommended-catalogue.ts'
import { CODE_DRIFT, mutableCatalogue, REVIEW_DESIGN, UNSHIPPED } from './recommended-fixtures.ts'
import { BUILD_IT_ENTRY } from '@nexgile/spec-model/automations/recommended/build-it'

setDefaultTimeout(60_000)

let w: OrgsWorld
let app: WorldApp
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const catalogue = mutableCatalogue()
let keys = 0

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => app.call(who, method, path, body, headers)
const errorOf = (a: Answer) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.[0]?.path]
const list = (who: Person, projectId: string) => call(who, 'GET', `${org()}/spec-projects/${projectId}/recommended-automations`)
const add = (who: Person, projectId: string, entryId: string, body?: unknown, headers?: Record<string, string>) =>
  call(who, 'POST', `${org()}/spec-projects/${projectId}/recommended-automations/${entryId}/add`, body, headers)
const update = (who: Person, automationId: string, version: number) => call(who, 'POST', `${org()}/automations/${automationId}/recommended-update`, { version })
const getA = (who: Person, id: string) => call(who, 'GET', `${org()}/automations/${id}`)

/** A private project of A with the editor and the viewer in it (its writing-rules skills come with it). */
async function project(kind: 'project' | 'programme' = 'project'): Promise<string> {
  const key = `RC${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Recommended ${key}`, key, description: 'AUTO-2', visibility: 'private', kind })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

/** A repository of A connected to the project. */
async function repository(projectId: string): Promise<string> {
  const k = (Date.now() % 1_000_000) * 100 + ++keys
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(61_000_000 + k)}, ${`rec-${k}`}, 'organization', 'selected', now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${inst}, 'github', ${String(62_000_000 + k)}, ${`rec-${k}/repo`}, 'main', true, ${`http://127.0.0.1:4110/rec-${k}/repo`}, ${`http://127.0.0.1:4110/rec-${k}/repo.git`}, now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${id}, now())`
  return id
}

const rowOf = async (id: string) =>
  ((await w.t.admin`select recommended_id, recommended_version, enabled, run_as_user_id, created_by, next_run_at from automations where id = ${id}`) as Array<Record<string, unknown>>)[0]

/** The operator's switch for organisation A alone, as `bun run admin flags set <key> --deny-org` sets it. */
async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `AUTO-2 test: ${key} ${on ? 'on' : 'off'}` },
  )
  // this file's app has a flag service of its own
  await app.deps.flags.refresh()
}

const countIn = async (projectId: string) => ((await w.t.admin`select count(*)::int as n from automations where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n

/** Adds an entry as `who` and answers the automation (201 expected). */
async function added(who: Person, projectId: string, entryId: string, body?: unknown): Promise<Record<string, any>> {
  const a = await add(who, projectId, entryId, body)
  if (a.status !== 201) throw new Error(`add answered ${a.status} ${a.text}`)
  return a.body.automation
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'rec')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  app = w.app({ deps: { recommendedAutomations: catalogue } })
})

afterAll(async () => {
  await w?.close()
})

describe('the list', () => {
  test('the entries whose skill ships, in order; a code push names no repository; every member reads it, Editors up may add', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const asViewer = await list(P.viewer, p)
    expect(asViewer.status).toBe(200)
    expect(asViewer.body.canManage).toBe(false)
    expect(asViewer.body.items.map((e: { id: string }) => e.id)).toEqual(['fixture-review-design', 'fixture-code-drift'])
    const [design, drift] = asViewer.body.items
    expect(design).toEqual({
      id: 'fixture-review-design',
      version: 1,
      name: 'Review design changes',
      description: REVIEW_DESIGN.description,
      skill: 'design-writing-rules',
      trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 10 },
      action: { type: 'agent_prompt', instructions: REVIEW_DESIGN.instructions, tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' }, skill: 'design-writing-rules' },
      restrictions: expect.objectContaining({ maxCostUsdPerRun: 0.5, maxRunsPerDay: 10, mayOpenPullRequests: false, allowedSourceSlugs: [] }),
      firstRun: null,
      added: [],
      knowledgeFileRequired: false,
      adminsOnly: false,
    })
    expect(drift.trigger).toEqual({ type: 'code_push', branches: ['main'] })
    expect((await list(P.editor, p)).body.canManage).toBe(true)
    expect((await list(P.admin, p)).body.canManage).toBe(true)
    // another organisation sees nothing of A's project
    expect((await call(P.outsider, 'GET', `${org()}/spec-projects/${p}/recommended-automations`)).status).toBe(404)
  })
})

describe('Add', () => {
  test("an Editor adds an entry: turned off, as them, with the entry's trigger, instructions, skill, tools and restrictions; recorded with its version", async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const a = await add(P.editor, p, REVIEW_DESIGN.id)
    expect(a.status).toBe(201)
    const auto = a.body.automation
    expect(auto).toMatchObject({
      projectId: p,
      name: 'Review design changes',
      enabled: false,
      state: 'disabled',
      trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 10 },
      action: { type: 'agent_prompt', instructions: REVIEW_DESIGN.instructions, tools: { comment_on_document: 'allow', suggest_spec_change: 'deny' }, skill: 'design-writing-rules' },
      restrictions: { maxCostUsdPerRun: 0.5, maxRunsPerDay: 10 },
      runAs: { userId: P.editor.userId },
      pendingRunAs: null,
      createdBy: { userId: P.editor.userId },
      nextRunAt: null,
      recommended: { entryId: REVIEW_DESIGN.id, version: 1, latestVersion: 1, updateAvailable: false },
    })
    expect(await rowOf(auto.id)).toMatchObject({ recommended_id: REVIEW_DESIGN.id, recommended_version: 1, enabled: false, run_as_user_id: P.editor.userId, created_by: P.editor.userId, next_run_at: null })
    const audits = (await auditRows(w.t.admin, A, 'automations.created')).filter((r) => r.target_id === auto.id)
    expect(audits.map((r) => r.details)).toEqual([
      { project_id: p, trigger: 'document_edited', action: 'agent_prompt', run_as_user_id: P.editor.userId, enabled: false, recommended_id: REVIEW_DESIGN.id, recommended_version: 1 },
    ])
    expect(JSON.stringify(audits)).not.toContain(REVIEW_DESIGN.instructions)

    // the list shows it as added; the project's automations show where it came from
    const listed = (await list(P.viewer, p)).body.items.find((e: { id: string }) => e.id === REVIEW_DESIGN.id)
    expect(listed.added).toEqual([{ automationId: auto.id, name: 'Review design changes', version: 1, updateAvailable: false, changesTrigger: false }])
    const all = await call(P.viewer, 'GET', `${org()}/spec-projects/${p}/automations`)
    expect(all.body.items.map((x: Record<string, unknown>) => x.recommended)).toEqual([{ entryId: REVIEW_DESIGN.id, version: 1, latestVersion: 1, updateAvailable: false }])

    // the person turns it on
    expect((await call(P.editor, 'POST', `${org()}/automations/${auto.id}/enable`)).body.automation.enabled).toBe(true)
  })

  test('an entry already added answers 409 already_added with its automation; two adds at once make one; after a delete, Add works again', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const first = await added(P.editor, p, REVIEW_DESIGN.id)
    const again = await add(P.admin, p, REVIEW_DESIGN.id)
    expect(errorOf(again)).toEqual([409, 'conflict', 'already_added'])
    expect(again.body.error.details.automationId).toBe(first.id)
    expect(await countIn(p)).toBe(1)

    // renamed and edited, it still counts as added
    await call(P.editor, 'PATCH', `${org()}/automations/${first.id}`, { name: 'Our design review' })
    expect(errorOf(await add(P.editor, p, REVIEW_DESIGN.id))).toEqual([409, 'conflict', 'already_added'])

    expect((await call(P.editor, 'DELETE', `${org()}/automations/${first.id}`)).status).toBe(200)
    const both = await Promise.all([add(P.editor, p, REVIEW_DESIGN.id), add(P.admin, p, REVIEW_DESIGN.id)])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    expect(await countIn(p)).toBe(1)
  })

  test('a code push takes the project\'s repository: missing, another project\'s or for another trigger is 400; one automation per repository', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const other = await project()
    const repo = await repository(p)
    const repo2 = await repository(p)
    const elsewhere = await repository(other)
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id, {}))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id, { repositoryId: elsewhere }))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id, { repositoryId: 'not-a-uuid' }))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id, { repositoryId: repo, extra: true }))[0]).toBe(400)
    expect(errorOf(await add(P.editor, p, REVIEW_DESIGN.id, { repositoryId: repo }))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    // SYNC-1.2: a first run only for an entry that has one (these fixture entries have none); false is no first run
    expect(errorOf(await add(P.editor, p, CODE_DRIFT.id, { repositoryId: repo, firstRun: true }))).toEqual([400, 'validation_failed', 'body.firstRun'])
    expect(errorOf(await add(P.editor, p, REVIEW_DESIGN.id, { firstRun: true }))).toEqual([400, 'validation_failed', 'body.firstRun'])
    expect(await countIn(p)).toBe(0)

    const one = await added(P.editor, p, CODE_DRIFT.id, { repositoryId: repo, firstRun: false })
    expect(one.trigger).toEqual({ type: 'code_push', repositoryId: repo, branches: ['main'] })
    expect(one.action).toEqual({ type: 'agent_prompt', instructions: CODE_DRIFT.instructions, tools: {}, skill: null })
    const twice = await add(P.editor, p, CODE_DRIFT.id, { repositoryId: repo })
    expect(errorOf(twice)).toEqual([409, 'conflict', 'already_added'])
    expect(twice.body.error.details.automationId).toBe(one.id)
    const two = await added(P.editor, p, CODE_DRIFT.id, { repositoryId: repo2 })
    expect(two.trigger.repositoryId).toBe(repo2)
    const listed = (await list(P.editor, p)).body.items.find((e: { id: string }) => e.id === CODE_DRIFT.id)
    expect(listed.added.map((x: { automationId: string }) => x.automationId)).toEqual([one.id, two.id])
  })

  test('an entry whose skill does not ship, or that the app does not have, answers 404; a malformed id 400; a viewer 403; another organisation 404', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    expect(errorOf(await add(P.editor, p, UNSHIPPED.id))[0]).toBe(404)
    expect(errorOf(await add(P.editor, p, 'no-such-entry'))[0]).toBe(404)
    expect(errorOf(await add(P.editor, p, 'Bad_Entry'))[0]).toBe(400)
    expect(errorOf(await add(P.viewer, p, REVIEW_DESIGN.id))[0]).toBe(403)
    expect(errorOf(await add(P.outsider, p, REVIEW_DESIGN.id))[0]).toBe(404)
    // once its skill ships, it is listed and added
    const shipping = { ...catalogue, entries: [REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED], skillShips: () => true }
    const later = w.app({ deps: { recommendedAutomations: shipping } })
    expect((await later.call(P.editor, 'GET', `${org()}/spec-projects/${p}/recommended-automations`)).body.items.map((e: { id: string }) => e.id)).toContain(UNSHIPPED.id)
    expect((await later.call(P.editor, 'POST', `${org()}/spec-projects/${p}/recommended-automations/${UNSHIPPED.id}/add`)).status).toBe(201)
    expect(await countIn(p)).toBe(1)
  })

  test('SGN-4.2: an entry for programmes alone is offered and added in a programme, and in a project neither', async () => {
    const shipped = w.app({ deps: { recommendedAutomations: SHIPPED_CATALOGUE } })
    const [ordinary, programme] = [await project(), await project('programme')]
    const offered = async (id: string) => (await shipped.call(P.editor, 'GET', `${org()}/spec-projects/${id}/recommended-automations`)).body.items.map((e: { id: string }) => e.id)
    expect(await offered(ordinary)).not.toContain('programme-week')
    expect(await offered(programme)).toContain('programme-week')
    const adds = (who: Person, id: string) => shipped.call(who, 'POST', `${org()}/spec-projects/${id}/recommended-automations/programme-week/add`)
    expect(errorOf(await adds(P.owner, ordinary))[0]).toBe(404)
    // it writes as the person who adds it, and only those who run the programme may write its weekly state
    const refused = await adds(P.editor, programme)
    expect(errorOf(refused)).toEqual([422, 'invalid_action', 'run_as_not_allowed'])
    const added = await adds(P.owner, programme)
    expect(added.status).toBe(201)
    expect(added.body.automation).toMatchObject({ enabled: false, trigger: { type: 'schedule', cron: '0 14 * * 5' } })
    expect(await countIn(ordinary)).toBe(0)
  })

  test('the same Idempotency-Key makes one automation; the kill switch refuses Add', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const headers = { 'idempotency-key': `rec-add-${Date.now()}` }
    const first = await add(P.editor, p, REVIEW_DESIGN.id, undefined, headers)
    const again = await add(P.editor, p, REVIEW_DESIGN.id, undefined, headers)
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.automation.id).toBe(first.body.automation.id)
    expect(await countIn(p)).toBe(1)

    const off = w.app({ config: { automations: { disabled: true, orgRunsPerHour: 120, projectMax: 100 } }, deps: { recommendedAutomations: catalogue } })
    const q = await project()
    expect(errorOf(await off.call(P.editor, 'POST', `${org()}/spec-projects/${q}/recommended-automations/${REVIEW_DESIGN.id}/add`))).toEqual([403, 'feature_disabled', undefined])
    expect(await countIn(q)).toBe(0)
  })

  test('#1118: the switch specs.automations off for the organisation refuses Add as it refuses create, and makes nothing; the list still reads; on again, Add works', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    await setFlag('specs.automations', false)
    try {
      const refused = await add(P.editor, p, REVIEW_DESIGN.id)
      expect([refused.status, refused.body?.error?.code, refused.body?.error?.details?.flag]).toEqual([403, 'feature_disabled', 'specs.automations'])
      expect(await countIn(p)).toBe(0)
      expect((await list(P.editor, p)).status).toBe(200)
      // a Viewer hears about the role and somebody outside nothing, as before
      expect((await add(P.viewer, p, REVIEW_DESIGN.id)).body?.error?.code).toBe('forbidden')
      expect((await add(P.outsider, p, REVIEW_DESIGN.id)).status).toBe(404)
    } finally {
      await setFlag('specs.automations', true)
    }
    expect((await add(P.editor, p, REVIEW_DESIGN.id)).status).toBe(201)
    expect(await countIn(p)).toBe(1)
  })
})

describe('the update', () => {
  test("a raised version shows Update available; the update replaces the instructions, skill and tools and keeps the rest", async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const auto = await added(P.editor, p, REVIEW_DESIGN.id)
    // the team makes it theirs: a name, a narrower trigger, their own restrictions; it is turned on
    const edited = await call(P.editor, 'PATCH', `${org()}/automations/${auto.id}`, {
      name: 'Our design review',
      trigger: { type: 'document_edited', kinds: ['design'], quietMinutes: 30 },
      restrictions: { maxCostUsdPerRun: 0.2, maxRunsPerDay: 3 },
    })
    expect(edited.status).toBe(200)
    await call(P.editor, 'POST', `${org()}/automations/${auto.id}/enable`)

    const v2 = { ...REVIEW_DESIGN, version: 2, instructions: 'Read the edited design. Suggest fixes for each passage that breaks the rules.', tools: { suggest_spec_change: 'confirm' as const, comment_on_document: 'allow' as const }, skill: 'requirements-writing-rules' }
    catalogue.set([v2, CODE_DRIFT, UNSHIPPED])
    // the skill of v2 does not ship in the fixture catalogue: v2 is not listed, so no update shows yet
    expect((await getA(P.viewer, auto.id)).body.automation.recommended).toEqual({ entryId: REVIEW_DESIGN.id, version: 1, latestVersion: null, updateAvailable: false })
    const v2b = { ...v2, skill: 'design-writing-rules' }
    catalogue.set([v2b, CODE_DRIFT, UNSHIPPED])
    expect((await getA(P.viewer, auto.id)).body.automation.recommended).toEqual({ entryId: REVIEW_DESIGN.id, version: 1, latestVersion: 2, updateAvailable: true })
    const listed = (await list(P.viewer, p)).body.items.find((e: { id: string }) => e.id === REVIEW_DESIGN.id)
    expect(listed.added).toEqual([{ automationId: auto.id, name: 'Our design review', version: 1, updateAvailable: true, changesTrigger: false }])

    // a viewer may not; an older version than the entry's answers version_changed
    expect(errorOf(await update(P.viewer, auto.id, 2))[0]).toBe(403)
    const stale = await update(P.admin, auto.id, 1)
    expect(errorOf(stale)).toEqual([409, 'conflict', 'version_changed'])
    expect(stale.body.error.details.latestVersion).toBe(2)

    // an Admin who is not the run-as person updates it
    const before = (await getA(P.editor, auto.id)).body.automation
    const done = await update(P.admin, auto.id, 2)
    expect(done.status).toBe(200)
    const after = done.body.automation
    expect(after.action).toEqual({ type: 'agent_prompt', instructions: v2b.instructions, tools: v2b.tools, skill: 'design-writing-rules' })
    expect(after.name).toBe('Our design review')
    expect(after.trigger).toEqual(before.trigger)
    expect(after.restrictions).toEqual(before.restrictions)
    expect(after.restrictions).toMatchObject({ maxCostUsdPerRun: 0.2, maxRunsPerDay: 3 })
    expect(after.runAs.userId).toBe(P.editor.userId)
    expect(after.pendingRunAs).toBeNull()
    expect([after.enabled, after.state]).toEqual([true, 'active'])
    expect(after.recommended).toEqual({ entryId: REVIEW_DESIGN.id, version: 2, latestVersion: 2, updateAvailable: false })
    expect(await rowOf(auto.id)).toMatchObject({ recommended_version: 2, run_as_user_id: P.editor.userId })

    const audits = (await auditRows(w.t.admin, A, 'automations.recommended_updated')).filter((r) => r.target_id === auto.id)
    expect(audits.map((r) => [r.actor_id, r.details])).toEqual([[P.admin.userId, { project_id: p, entry_id: REVIEW_DESIGN.id, from_version: 1, to_version: 2 }]])
    const edits = (await auditRows(w.t.admin, A, 'automations.updated')).filter((r) => r.target_id === auto.id)
    expect(edits.at(-1)?.details).toEqual({ project_id: p, fields: ['action'], awaiting_take_over: false })
    expect(JSON.stringify([...audits, ...edits])).not.toContain('Suggest fixes')

    // nothing newer: up_to_date
    expect(errorOf(await update(P.admin, auto.id, 2))).toEqual([409, 'conflict', 'up_to_date'])
  })

  test('CWK-6: Build it of the version before starts with the label at any time once it is updated; one whose trigger somebody changed keeps it', async () => {
    const { formerTrigger, ...build } = BUILD_IT_ENTRY
    const before = { ...build, version: 1, trigger: formerTrigger!, restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 10, cloudTaskPermissionMode: 'allow-all' as const, mayOpenPullRequests: true } }
    catalogue.set([before])
    const [asItWas, changed] = [await project(), await project()]
    const [one, two] = [await added(P.admin, asItWas, before.id), await added(P.admin, changed, before.id)]
    const bugs = { type: 'work_item_created', labels: ['build it', 'bug'] }
    expect((await call(P.admin, 'PATCH', `${org()}/automations/${two.id}`, { trigger: bugs })).status).toBe(200)

    catalogue.set([BUILD_IT_ENTRY])
    const listed = async (p: string) => (await list(P.admin, p)).body.items[0].added
    expect(await listed(asItWas)).toMatchObject([{ version: 1, updateAvailable: true, changesTrigger: true }])
    expect(await listed(changed)).toMatchObject([{ version: 1, updateAvailable: true, changesTrigger: false }])
    for (const id of [one.id, two.id]) expect((await update(P.admin, id, BUILD_IT_ENTRY.version)).status).toBe(200)
    expect((await getA(P.admin, one.id)).body.automation.trigger).toEqual({ type: 'work_item_labeled', labels: ['build it'] })
    expect((await getA(P.admin, two.id)).body.automation.trigger).toEqual(bugs)
    expect(await listed(asItWas)).toMatchObject([{ version: BUILD_IT_ENTRY.version, updateAvailable: false, changesTrigger: false }])

    // added now it has the limits of a day; the form and the list say who may start it: everybody who edits
    const third = await added(P.admin, await project(), BUILD_IT_ENTRY.id)
    expect(third.trigger).toEqual({ type: 'work_item_labeled', labels: ['build it'] })
    expect(third.restrictions).toMatchObject({ maxCostUsdPerRun: 5, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 2, mayOpenPullRequests: true })
    // an Editor may not add what opens pull requests by itself
    expect(errorOf(await add(P.editor, await project(), BUILD_IT_ENTRY.id))[0]).toBe(403)
  })

  test('SYNC-5: an entry that checks against a knowledge file: the update replaces the instructions and keeps the file the person picked, or changed to since', async () => {
    const STANDARDS = { ...REVIEW_DESIGN, id: 'fixture-standards', name: 'Standards review', knowledgeFile: 'required' as const }
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED, STANDARDS])
    const p = await project()
    const note = async (name: string) =>
      (await createNote(w.t.db, { audit: w.deps.auditSink, config: w.config.knowledge }, w.deps.objects, { userId: P.owner.userId }, { orgId: A, projectId: p, name, markdown: `# ${name}\n\n1. A rule.\n`, documents: true })).id
    const first = await note('Architecture standards')
    const second = await note('Security standards')
    const listed = (await list(P.viewer, p)).body.items.find((e: { id: string }) => e.id === STANDARDS.id)
    expect(listed.knowledgeFileRequired).toBe(true)
    expect((await list(P.viewer, p)).body.items.find((e: { id: string }) => e.id === REVIEW_DESIGN.id).knowledgeFileRequired).toBe(false)
    const auto = await added(P.editor, p, STANDARDS.id, { knowledgeFileId: first })
    expect(auto.action.knowledgeFileId).toBe(first)

    // a raised version: the update keeps the file
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED, { ...STANDARDS, version: 2, instructions: 'Check the design against the standards, quoting each rule broken.' }])
    const done = await update(P.admin, auto.id, 2)
    expect(done.status).toBe(200)
    expect(done.body.automation.action).toEqual({ type: 'agent_prompt', instructions: 'Check the design against the standards, quoting each rule broken.', tools: STANDARDS.tools, skill: STANDARDS.skill, knowledgeFileId: first })

    // the team picks another file; the next update keeps that one
    const changed = await call(P.editor, 'PATCH', `${org()}/automations/${auto.id}`, { action: { ...done.body.automation.action, knowledgeFileId: second } })
    expect(changed.status).toBe(200)
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED, { ...STANDARDS, version: 3, instructions: 'Check the design against the standards.' }])
    const third = await update(P.editor, auto.id, 3)
    expect(third.status).toBe(200)
    expect(third.body.automation.action.knowledgeFileId).toBe(second)
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
  })

  test('a scratch automation: not_recommended; an entry the app no longer offers: no update shows, not_offered', async () => {
    catalogue.set([REVIEW_DESIGN, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const scratch = await call(P.editor, 'POST', `${org()}/spec-projects/${p}/automations`, {
      name: 'Scratch',
      trigger: { type: 'knowledge_file_added' },
      action: { type: 'agent_prompt', instructions: 'Read the new file.', tools: {} },
    })
    expect(scratch.body.automation.recommended).toBeNull()
    expect(errorOf(await update(P.editor, scratch.body.automation.id, 1))).toEqual([409, 'conflict', 'not_recommended'])

    const auto = await added(P.editor, p, REVIEW_DESIGN.id)
    catalogue.set([CODE_DRIFT, UNSHIPPED])
    expect((await getA(P.editor, auto.id)).body.automation.recommended).toEqual({ entryId: REVIEW_DESIGN.id, version: 1, latestVersion: null, updateAvailable: false })
    expect(errorOf(await update(P.editor, auto.id, 2))).toEqual([409, 'conflict', 'not_offered'])
    // the entry is gone from the list, so the automation shows nowhere there
    expect((await list(P.editor, p)).body.items.map((e: { id: string }) => e.id)).toEqual([CODE_DRIFT.id])
  })

  test('an Allow the run-as person may no longer use answers 422 and changes nothing', async () => {
    catalogue.set([{ ...REVIEW_DESIGN, tools: { comment_on_document: 'confirm' } }, CODE_DRIFT, UNSHIPPED])
    const p = await project()
    const auto = await added(P.editor, p, REVIEW_DESIGN.id)
    // the run-as person is a viewer of the project now; version 2 sets a comment to Allow
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p, P.editor.userId, 'viewer'), { userId: P.owner.userId })
    catalogue.set([{ ...REVIEW_DESIGN, version: 2 }, CODE_DRIFT, UNSHIPPED])
    const refused = await update(P.admin, auto.id, 2)
    expect(refused.status).toBe(422)
    expect(refused.body.error.code).toBe('invalid_action')
    expect(refused.body.error.details).toMatchObject({ reason: 'run_as_not_allowed', tool: 'comment_on_document', userId: P.editor.userId })
    const still = (await getA(P.admin, auto.id)).body.automation
    expect(still.action.tools).toEqual({ comment_on_document: 'confirm' })
    expect(still.recommended).toEqual({ entryId: REVIEW_DESIGN.id, version: 1, latestVersion: 2, updateAvailable: true })
    expect(await auditRows(w.t.admin, A, 'automations.recommended_updated').then((rows) => rows.filter((r) => r.target_id === auto.id))).toEqual([])
  })
})
