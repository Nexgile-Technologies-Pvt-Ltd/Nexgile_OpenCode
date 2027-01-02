/**
 * SPC-01 M2 through HTTP on PostgreSQL: every specs route, called as each project role, the view-only organisation
 * member, an organisation admin without a project role, a member of another organisation and a signed-out caller;
 * the starter documents byte for byte against the desktop `createSpec`; keys, the last owner, idempotency, races,
 * validation, limits, rate limits, soft delete and restore, the Markdown route, pagination, activity and audit.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { DEFAULT_APPROVAL_POLICY, DOCX_CONTENT_TYPE, SPEC_OWN_LETTERS } from '@nexgile/platform-client'
import { createSpec as createDesktopSpec, getSpecDir, getSpecWorkflow } from '@nexgile/shared/specs'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import type { DesignLevel, SpecFlow } from '@nexgile/spec-model/flows'
import { importExport } from '../../../test/helpers/code-imports.ts'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { specsActionsOf, type SpecsAction, type SpecsRole } from '../authz.ts'
import { archiveProject, connectRepository, createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, getProject, getSpecRow, putMember, type SpecsContext, type SpecsLimits } from '../store.ts'
import { createApprovalTemplate } from '../approval-templates.ts'
import { FLAGS } from '../../flags/registry.ts'
import { changeFlag } from '../../flags/store.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createSuggestion, suggestionsEnv } from '../suggestions.ts'
import { createCategory } from '../design-docs/categories.ts'
import { createContract } from '../contracts/store.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { useCatalogueForTests } from '../builtin-skills.ts'
import { addLibrarySkill } from '../library-skills.ts'
import { publishVersion, type LibraryEnv } from '../../skills-library/service.ts'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { BUILTIN_SKILLS, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { setSpecFeatures } from '../features.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { registerDocumentJobKinds } from '../agent-jobs/document-kinds.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { commentsEnv, createThread, setThreadStatus } from '../comments.ts'
import { approvalsEnv, approvePhaseOf, updatePolicyOf } from '../approvals.ts'
import { addDependency, addLink, cancelWorkItem, createWorkItem } from '../work-items/service.ts'
import { addContext } from '../work-items/context.ts'
import { readItem } from '../work-items/records.ts'
import { createPhase, createView } from '../work-items/views.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import type { Tracer } from '../../observability/tracing.ts'
import { aRuleChange } from '../../../test/helpers/feature-rules.ts'
import { anOverlap, AREA_KEY } from '../../../test/helpers/overlaps.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { someCallers } from '../../../test/helpers/api-callers.ts'
import { anEntry, anImpactReport, aRuleEntry } from '../../../test/helpers/impact.ts'
import { ruleKeyOf } from '../impact/read.ts'
import { anUrgentFix } from '../../../test/helpers/urgent-fixes.ts'
import { FIXTURE_EFFECTIVE_ROLES, FIXTURE_PEOPLE, FIXTURE_ROLES, type FixturePerson } from './fixtures.ts'
import { createAttachmentMetrics, inspectAttachmentJob } from '../attachments.ts'
import { png } from './attachment-fixtures.ts'
import { createNote } from '../../knowledge/files.ts'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
const P = {} as Record<FixturePerson, Person>
let sctx: SpecsContext
let collab: CollabService

/** The world's limits: high enough that the hundreds of projects the matrix makes in A never reach one. */
const WORLD_LIMITS: SpecsLimits = { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 100_000 }

beforeAll(async () => {
  w = await orgsWorld({ config: { specs: WORLD_LIMITS } })
  c = await twoOrgs(w, 'spc')
  A = c.orgA.id
  // The fixture's people (fixtures.ts), signed in: five organisation editors with one project role each, the
  // view-only member (project editor, capped at viewer), A's admin without a project role, and B's owner.
  for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer', 'orgViewer'] as const) {
    P[who] = await w.signIn(`spc-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], FIXTURE_ROLES[who].orgRole)
  }
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: WORLD_LIMITS, now: () => w.clock.now }
  registerDocumentJobKinds()
  // SPC-04: suggestions change live documents through this process's co-editing service, as main.ts starts it
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  // ACC-2: agent jobs and Ask the agent work on the organisation's default shared AI connection
  await shareAiConnection(w, c.members.A.owner, A)
  // CWK-2: a route behind a switch that is off by default
  await changeFlag(w.t.db, 'specs.run_steps', () => ({ enabled: true, allowOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SPC-01 test: Ask for a change on' })
  expect(await w.deps.flags.refresh()).toBe(true)
}, 120_000)
afterAll(async () => {
  await collab?.close()
  await w?.close()
})

const api = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>, app: WorldApp = w) => app.call(who, method, path, body, headers)
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
/** A small table, as DBR-2's routes take it. */
const EXPORT = { name: 'limits.csv', content: Buffer.from('CODE;MAX\nA;1').toString('base64') }
const CALLS = { name: 'calls.csv', content: Buffer.from('PROGRAM;RUNS\nA;1').toString('base64') }

let keys = 0
const nextKey = () => `T${(++keys).toString(36).toUpperCase().padStart(4, '0')}`

/** A repository of `orgId`'s GitHub installation (rows as PLT-05's sync writes them). */
async function aRepository(orgId = A): Promise<{ id: string; fullName: string }> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const n = ++keys
  const fullName = `acme-spc/repo-${n}-${Date.now().toString(36)}`
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(800_000 + n)}, ${`acme-spc-${n}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${c.members.A.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(950_000 + n)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${now})`
  return { id, fullName }
}

interface Scene {
  /** SPC-11: a view the owner shared and a phase, when asked for them. */
  viewId: string | null
  phaseId: string | null
  projectId: string
  key: string
  specId: string
  slug: string
  documentIds: string[]
  connectionId: string | null
  /** The design document (SPC-04's routes) and its pending suggestion, when asked for one. */
  designId: string
  suggestionId: string | null
  /** A steering document of the project (SPC-08's routes), when asked for one. */
  projectDocId: string | null
  /** A skill of the project (SSK-1's routes), when asked for one. */
  skillId: string | null
  /** A queued agent job drafting the spec's requirements, started by the owner (SAG-01's routes), when asked for one. */
  agentJobId: string | null
  /** A thread on the design document (SPC-05's routes) and its first comment, when asked for one. */
  threadId: string | null
  commentId: string | null
  /** The requirements document (SPC-07's routes: requirements is the current phase of the spec). */
  requirementsId: string
  /**
   * SPC-10: three work items of the spec (the second waits for the first; the third, alone, is canceled when asked) and
   * a thread linked to the first, when asked for them.
   */
  itemKey: string | null
  otherKey: string | null
  thirdKey: string | null
  linkId: string | null
  /** WI-3: the first item's Context link to the requirements document, when asked for work items. */
  contextLinkId: string | null
  /** #1865: the line of the history about what a coding agent changed on the second item. */
  programLine: string | null
  /** TRC-1: a source of the requirements document, the owner's, when asked for one. */
  sourceId: string | null
  /** An API contract of the spec (DSI-1). */
  contractId: string | null
  /** IMP-4: an imported log and a caller by hand of the contract, when asked for them. */
  apiCallers: { logId: string; callerId: string } | null
  /** A database whose definitions the owner imported (DBR-1.2). */
  codeImportId: string | null
  /** REG-1: an open point of the project about the spec, the owner's, when asked for one. */
  openPoint: { number: number; updatedAt: string; linkId: string } | null
  changeRequest: { number: number; version: number } | null
  /** A named version of the design document (SPC-06's routes), when asked for one. */
  versionId: string | null
  /** SPC-17: a ready image of the design document and a ready file of the first item, both the owner's, when asked for them. */
  imageId: string | null
  itemFileId: string | null
  /** EDT-3: a ready HTML prototype of the design document, the owner's, with the image. */
  prototypeId: string | null
  /** SAG-02: a Markdown note of the project, the owner's, stored (its conversion never runs here), when asked for one. */
  knowledgeFileId: string | null
  /** SAG-02 M3: that note linked to the design document, when asked for one. */
  knowledgeLinkId: string | null
  /** SRC-1: the source of the scene's file (`knowledge: 'sourced'`, or `'connected'` for one a connection keeps), which names it `original-1`. */
  knowledgeSourceId: string | null
  /** DOC-3: a design category of the project, when asked for one. */
  categoryId: string | null
  /** KB-3: the document of a second note of the project, written in the editor, with the note. */
  knowledgeDocumentId: string | null
  /** DOC-1: a feature document the spec changes, when asked for one. */
  featureId: string | null
  /** IMP-3: a rule of that feature and the spec's change of it, when asked for one. */
  ruleId: string | null
  ruleChangeId: string | null
  /** IMP-6: the pair of the spec with another open one that changes the same feature, when asked for one. */
  overlapId: string | null
  /** A finished impact report with one rule (IMP-1's routes), when asked for one. */
  impactReportId: string | null
  /** IMP-5: an urgent fix of the project whose pull request is merged, open or closed, when asked for one. */
  fixId: string | null
  /** SSK-4: the project's copy of A's Specs agent library skill, holding version 1 of 2, when asked for one. */
  libraryCopyId: string | null
}

/** The design document of a scene with a suggestion: one suggestion is on the first sentence, the second is free. */
const SUGGESTION_DESIGN = '# Design\n\nFirst anchor sentence.\n\nSecond anchor sentence.\n'

/**
 * A private project of A owned by the fixture's `owner`, with the fixture's project roles, a feature spec `login-flow`
 * and, when asked, a connected repository, the spec deleted, a steering document, a queued agent job, a pending
 * suggestion or a comment thread (open or resolved) on its design document (by `author`, the owner when none): what the
 * matrix calls each write route on.
 */
async function scene(
  opts: { repository?: boolean; deletedSpec?: boolean; suggestion?: boolean; projectDoc?: boolean | 'deleted'; skill?: boolean; category?: boolean; feature?: boolean; ruleChange?: boolean; overlap?: boolean; impact?: boolean; openPoint?: boolean; changeRequest?: 'draft' | 'sent' | 'accepted'; urgentFix?: boolean | 'closed'; agentJob?: boolean; thread?: 'open' | 'resolved'; approval?: SceneApproval; workItems?: boolean | 'canceled'; version?: boolean; views?: boolean; attachments?: boolean; knowledge?: boolean | 'failed' | 'linked' | 'sourced' | 'connected'; archived?: boolean; libraryCopy?: boolean; source?: boolean; contract?: boolean; apiCallers?: boolean; codeImport?: boolean } = {},
  author?: Person | null,
): Promise<Scene> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const repo = opts.repository ? await aRepository() : null
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const key = nextKey()
      const project = await createProject(tx, sctx, owner, { name: 'Specs demo', key, description: 'The test project', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer', 'orgViewer'] as const) {
        await putMember(tx, sctx, owner, project.id, P[who].userId, FIXTURE_ROLES[who].projectRole as SpecsRole)
      }
      const { spec, documents } = await createSpec(tx, sctx, owner, project.id, {
        name: 'Login flow',
        type: 'feature',
        description: 'Sign in with email',
        ...(opts.suggestion ? { markdown: { design: SUGGESTION_DESIGN } } : {}),
      })
      if (opts.deletedSpec) await deleteSpec(tx, sctx, owner, spec.id)
      const connection = repo ? await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId: repo.id }) : null
      const designId = documents.find((d) => d.kind === 'design')?.id ?? documents[0]!.id
      const projectDoc = opts.projectDoc ? await createProjectDoc(tx, sctx, owner, project.id, { kind: 'steering', name: 'api-rules', title: 'API rules' }) : null
      if (projectDoc && opts.projectDoc === 'deleted') await deleteProjectDoc(tx, sctx, owner, projectDoc.id)
      const skill = opts.skill ? await createProjectDoc(tx, sctx, owner, project.id, { kind: 'skill', name: 'write-api-errors', title: 'Write API errors', category: 'design', description: 'Use when wording API errors.' }) : null
      const category = opts.category ? await createCategory(tx, sctx, owner, project.id, { name: 'Integrations', startingText: '## Systems' }) : null
      const feature = opts.feature || opts.ruleChange || opts.overlap ? await createProjectDoc(tx, sctx, owner, project.id, { kind: 'feature', name: 'checkout', title: 'Checkout' }) : null
      if (feature) await setSpecFeatures(tx, sctx, owner, spec.id, [feature.id])
      const pair = feature && opts.overlap ? await anOverlap(tx, sctx, owner, { projectId: project.id, specId: spec.id, featureId: feature.id, agreedHow: 'We talked.' }) : null
      const change = feature && opts.ruleChange ? await aRuleChange(tx, sctx, owner, { featureId: feature.id, specId: spec.id, requirementsId: documents.find((d) => d.kind === 'requirements')!.id }) : null
      const impact = opts.impact ? await anImpactReport(tx, { projectId: project.id, specId: spec.id, askedBy: P.owner.userId, name: 'employees', now: w.clock.now, groups: { rules: [anEntry('Raise is paid'), ...(change ? [aRuleEntry({ id: change.ruleId, documentId: feature!.id, ref: 'REQ-PAY-001', text: 'Pay' })] : [])] } }) : null
      // queued: no worker runs in this file, so it never reaches a runner
      const agentJob = opts.agentJob
        ? await createAgentJobWith(agentJobsEnvOf(w.deps), tx, { projectId: project.id, kind: 'draft', target: 'requirements', specId: spec.id, requestedBy: P.owner.userId, source: 'person' })
        : null
      const version = opts.version
        ? await writeDocumentVersion(tx, designId, { kind: 'named', name: 'Shared with the client', createdBy: P.owner.userId }, { audit: sctx.audit, maxDocumentBytes: 524_288 })
        : null
      const contract = opts.contract || opts.apiCallers ? await createContract(tx, sctx, owner, spec.id, { name: 'orders.yaml', from: 'starter' }) : null
      return {
        projectId: project.id,
        key,
        specId: spec.id,
        slug: spec.slug,
        documentIds: documents.map((d) => d.id),
        connectionId: connection?.id ?? null,
        designId,
        suggestionId: null,
        projectDocId: projectDoc?.id ?? null,
        skillId: skill?.id ?? null,
        categoryId: category?.id ?? null,
        featureId: feature?.id ?? null,
        ruleId: change?.ruleId ?? null,
        ruleChangeId: change?.changeId ?? null,
        overlapId: pair?.overlapId ?? null,
        impactReportId: impact,
        fixId: opts.urgentFix ? await anUrgentFix(tx, { projectId: project.id, ownerId: P.owner.userId, text: 'Payments no longer fail', now: sctx.now(), merged: true, state: opts.urgentFix === 'closed' ? 'done' : 'open' }) : null,
        agentJobId: agentJob?.id ?? null,
        threadId: null,
        commentId: null,
        requirementsId: documents.find((d) => d.kind === 'requirements')!.id,
        itemKey: null as string | null,
        otherKey: null as string | null,
        thirdKey: null as string | null,
        linkId: null as string | null,
        contextLinkId: null as string | null,
        programLine: null as string | null,
        versionId: version?.versionId ?? null,
        // SPC-11: a view shared by the owner and a phase
        viewId: opts.views ? (await createView(tx, wctx(), owner, project.id, { name: 'Team board', kind: 'board', query: {}, shared: true })).id : null,
        phaseId: opts.views ? (await createPhase(tx, wctx(), owner, project.id, { name: 'Beta' })).id : null,
        imageId: null as string | null,
        itemFileId: null as string | null,
        prototypeId: null as string | null,
        knowledgeFileId: null as string | null,
        knowledgeLinkId: null as string | null,
        knowledgeSourceId: null as string | null,
        knowledgeDocumentId: null as string | null,
        libraryCopyId: null as string | null,
        sourceId: null as string | null,
        contractId: contract?.id ?? null,
        apiCallers: contract && opts.apiCallers ? await someCallers(tx, { projectId: project.id, documentId: contract.id, name: 'orders.yaml' }, { by: P.owner.userId, name: 'shop', now: sctx.now() }) : null,
        codeImportId: null as string | null,
        openPoint: null as Scene['openPoint'],
        changeRequest: null as Scene['changeRequest'],
      }
    },
    { userId: P.owner.userId },
  )
  const by = { userId: (author ?? P.owner).userId, source: 'person' as const }
  let result: Scene = made
  if (opts.suggestion) {
    const suggestion = await createSuggestion(suggestionsEnv(w.deps), by, A, made.designId, { kind: 'replace', anchor: { quote: { exact: 'First anchor' } }, text: 'Primary anchor' })
    result = { ...result, suggestionId: suggestion.id }
  }
  if (opts.libraryCopy) result = { ...result, libraryCopyId: (await libraryCopyOf(made.projectId)).id }
  if (opts.thread) {
    // made outside the routes' rate limit, so the matrix's own calls are all it counts
    const env = commentsEnv(w.deps)
    delete env.rateLimits
    const thread = await createThread(env, by, A, made.designId, { anchor: { type: 'document' }, body: 'Is this the final flow?' })
    if (opts.thread === 'resolved') await setThreadStatus(env, by, A, thread.id, 'resolved')
    result = { ...result, threadId: thread.id, commentId: thread.comments[0]!.id }
  }
  if (opts.changeRequest) result = { ...result, changeRequest: await changeRequestOf(made.projectId, made.requirementsId, opts.changeRequest) }
  if (opts.openPoint) result = { ...result, openPoint: await openPointOf(made.projectId, made.specId) }
  if (opts.source) result = { ...result, sourceId: ((await addSourceAs(P.owner, made.requirementsId)).body as { id: string }).id }
  if (opts.codeImport) result = { ...result, codeImportId: (await importExport(w.deps, { orgId: A, projectId: made.projectId, userId: P.owner.userId, name: made.key })).importId }
  if (opts.approval) await approvalScene(made, opts.approval, author ?? P.owner)
  if (opts.workItems) result = { ...result, ...(await workItemScene(made, opts.workItems === 'canceled')) }
  if (opts.attachments) {
    const item = result.itemKey ? ((await w.t.admin`select id from work_items where org_id = ${A} and project_id = ${made.projectId} and number = ${Number(result.itemKey.split('-').pop())}`) as Array<{ id: string }>)[0]!.id : null
    result = {
      ...result,
      imageId: await readyAttachment(made.projectId, 'document', made.designId, 'image/png', png(64, 32)),
      itemFileId: item ? await readyAttachment(made.projectId, 'work_item', item, 'text/plain', new TextEncoder().encode('build ok\n')) : null,
      prototypeId: await readyAttachment(made.projectId, 'document', made.designId, 'text/html', new TextEncoder().encode('<!doctype html><button>Pay</button>\n')),
    }
  }
  if (opts.knowledge) result = { ...result, knowledgeFileId: await knowledgeNote(made.projectId, opts.knowledge === 'failed'), knowledgeDocumentId: await knowledgeDocument(made.projectId) }
  if (opts.knowledge === 'linked') {
    const linkId = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id, created_by) values (${linkId}, ${A}, ${result.knowledgeFileId}, 'document', ${made.designId}, ${P.owner.userId})`
    result = { ...result, knowledgeLinkId: linkId }
  }
  if (opts.knowledge === 'sourced' || opts.knowledge === 'connected') {
    const sourceId = Bun.randomUUIDv7()
    const kind = opts.knowledge === 'sourced' ? 'api' : 'memory'
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, created_by, readers_rule) values (${sourceId}, ${A}, ${made.projectId}, ${kind}, 'Handbook', ${P.owner.userId}, 'everyone')`
    if (opts.knowledge === 'connected') await w.t.admin`update knowledge_sources set withdrawal_id = id, withdrawal_asked_at = now() where id = ${sourceId}`
    await w.t.admin`update knowledge_files set source_id = ${sourceId}, external_id = 'original-1', source_state = 'current' where id = ${result.knowledgeFileId}`
    result = { ...result, knowledgeSourceId: sourceId }
  }
  // SPJ-2: archived by its owner through the service (what the restore route takes)
  if (opts.archived) await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, owner, made.projectId), { userId: P.owner.userId })
  return result
}

/**
 * SAG-02: the owner's note in the project, through the service (outside the routes' rate limit), stored as PLT-17's
 * server upload; `failed` marks it as a failed conversion (what Retry takes).
 */
async function knowledgeNote(projectId: string, failed: boolean): Promise<string> {
  const file = await createNote(w.t.db, { audit: w.deps.auditSink, config: w.config.knowledge }, w.deps.objects, { userId: P.owner.userId }, {
    orgId: A,
    projectId,
    name: `matrix-${nextKey()}.md`,
    markdown: '# Matrix\n\nA note of the permission matrix.\n',
  })
  if (failed) await w.t.admin`update knowledge_files set status = 'failed', failed_reason = 'convert_error' where id = ${file.id}`
  return file.id
}

/** KB-3: the document of the owner's note in the project written in the editor (`specs.knowledge_documents` on). */
async function knowledgeDocument(projectId: string): Promise<string> {
  const file = await createNote(w.t.db, { audit: w.deps.auditSink, config: w.config.knowledge }, w.deps.objects, { userId: P.owner.userId }, {
    orgId: A,
    projectId,
    name: `matrix-${nextKey()}.md`,
    markdown: '# Matrix\n\nA note written in the editor.\n',
    documents: true,
  })
  return file.documentId!
}

/** DBR-1.2: an upload request for an export of a database. */
const AN_EXPORT = { fileName: 'export.txt', contentType: 'text/plain', sizeBytes: 64, sha256: 'b'.repeat(64) }

/** SAG-02: an upload request for one small Markdown file with a new name. */
const knowledgeUpload = () => ({ files: [{ name: `matrix-${nextKey()}.md`, contentType: 'text/markdown', sizeBytes: 64, sha256: 'b'.repeat(64) }] })
const KNOWLEDGE_CHECK = { files: [{ name: 'matrix.md', contentType: 'text/markdown', sizeBytes: 64, sha256: 'b'.repeat(64) }] }

/** SPC-17: the owner's upload through the routes and the in-memory store, then the inspection the class queued. */
async function readyAttachment(projectId: string, targetType: 'document' | 'work_item', targetId: string, contentType: string, body: Uint8Array): Promise<string> {
  const sha256 = createHash('sha256').update(body).digest('hex')
  const name = contentType === 'image/png' ? 'diagram.png' : contentType === 'text/html' ? 'checkout.html' : 'build.log'
  const created = await api(P.owner, 'POST', `${org()}/spec-projects/${projectId}/attachments`, { targetType, targetId, name, contentType, sizeBytes: body.length, sha256 })
  expect(created.status).toBe(201)
  expect((await w.fetch(created.body.upload.url, { method: 'PUT', headers: created.body.upload.headers, body })).status).toBe(200)
  expect((await api(P.owner, 'POST', `${org()}/objects/${created.body.objectId}/complete`)).status).toBe(200)
  expect(await w.deps.objects.verify(A, created.body.objectId)).toEqual({ state: 'ready' })
  const env = { db: w.t.db, objects: w.deps.objects, auditSink: w.deps.auditSink, metrics: createAttachmentMetrics(w.deps.metrics.registry) }
  expect(await inspectAttachmentJob(env, w.deps.logger, A, created.body.attachment.id)).toBe('ready')
  return created.body.attachment.id as string
}

/**
 * SPC-10: three items of the scene's spec made by the owner (the second waits for the first, the third is alone and,
 * when asked, canceled) and a thread linked to the first.
 */
async function workItemScene(
  s: { projectId: string; key: string; specId: string; requirementsId: string },
  cancelThird: boolean,
): Promise<{ itemKey: string; otherKey: string; thirdKey: string; linkId: string; contextLinkId: string; programLine: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const first = await createWorkItem(tx, wctx, owner, s.projectId, { title: 'Sign in with email', specId: s.specId, description: { purpose: 'People sign in.' } })
      const second = await createWorkItem(tx, wctx, owner, s.projectId, { title: 'Remember the device', specId: s.specId })
      const third = await createWorkItem(tx, wctx, owner, s.projectId, { title: 'Sign out everywhere', status: 'ready' })
      await addDependency(tx, wctx, owner, second.id, first.id)
      const { link } = await addLink(tx, wctx, owner, first.id, { kind: 'thread', workspaceId: Bun.randomUUIDv7(), threadId: Bun.randomUUIDv7() })
      // WI-3: the first item's Context holds the spec's requirements document
      const context = await addContext(tx, wctx, { audit: w.deps.auditSink }, owner, first.id, { kind: 'document', targetId: s.requirementsId }, { knowledgeEnabled: true })
      if (cancelThird) await cancelWorkItem(tx, wctx, owner, third.id)
      // written as its rows are, so that the item keeps its first version
      await tx.named('test.program_change')`
        insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, source_ref, field, old, new, at)
        values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${second.id}, ${owner.userId}, 'mcp', 'Claude Code', 'priority', '"low"'::jsonb, '"none"'::jsonb, ${new Date(w.clock.now)})`
      const [line] = await tx.named('test.program_line')<{ id: string }>`
        insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, data)
        values (${A}, ${s.projectId}, ${owner.userId}, 'mcp', 'specs.work_item.updated', 'work_item', ${second.id}, '{}'::jsonb) returning id::text as id`
      return { itemKey: `${s.key}-${first.number}`, otherKey: `${s.key}-${second.number}`, thirdKey: `${s.key}-${third.number}`, linkId: link.id, contextLinkId: context.link.id, programLine: line!.id }
    },
    { userId: P.owner.userId },
  )
}

/**
 * SPC-07's starting points, made through the service: `own`: requirements needs 2 approvals and `author` gave one (when
 * they may: what withdraw takes back); `finishable`: the owner approved while 2 were needed, then 1 is (what Finish
 * completes); `approved`: the owner approved requirements (what reopen opens again); `stepped`: one step of the owners
 * and admins is open (SGN-1: what send back sends back).
 */
type SceneApproval = 'own' | 'finishable' | 'approved' | 'stepped'
async function approvalScene(s: { specId: string; requirementsId: string }, kind: SceneApproval, author: Person): Promise<void> {
  const env = approvalsEnv(w.deps)
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const policy = (required: number) => w.t.db.withOrg(A, (tx) => updatePolicyOf(env, tx, owner, s.specId, { required }), { userId: P.owner.userId })
  const approveAs = async (who: Person) => {
    const [row] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s.requirementsId}`) as Array<{ revision: number }>
    return approvePhaseOf(env, { userId: who.userId, source: 'person' }, A, s.specId, 'requirements', { revision: row!.revision })
  }
  if (kind === 'approved') {
    await approveAs(P.owner)
    return
  }
  if (kind === 'stepped') {
    const steps = [{ id: 'legal', name: 'Legal', order: 1, approverRoles: ['owner' as const, 'admin' as const], approvers: [], required: 1 }]
    await w.t.db.withOrg(A, (tx) => updatePolicyOf(env, tx, owner, s.specId, { steps }), { userId: P.owner.userId })
    return
  }
  await policy(2)
  if (kind === 'own') await approveAs(author).catch(() => undefined)
  else {
    await approveAs(P.owner)
    await policy(1)
  }
}

function wctx() {
  return { audit: w.deps.auditSink, now: () => w.clock.now }
}

const count = async (table: 'spec_activity' | 'audit_events', where: { verb?: string }) => {
  const rows =
    table === 'spec_activity'
      ? await w.t.admin`select count(*)::int as n from spec_activity where org_id = ${A} and (${where.verb ?? null}::text is null or verb = ${where.verb ?? null})`
      : await w.t.admin`select count(*)::int as n from audit_events where org_id = ${A} and action like 'specs.%' and (${where.verb ?? null}::text is null or action = ${where.verb ?? null})`
  return (rows[0] as { n: number }).n
}

// ---- the permission matrix ----

type Caller = FixturePerson | 'anonymous'
const CALLERS: readonly Caller[] = [...FIXTURE_PEOPLE, 'anonymous']

const addSourceAs = (who: Person | null, documentId: string) => api(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/sources`, { anchor: '#introduction', target: { kind: 'statement', statement: 'Agreed in the kick-off' } })

const arrivalsPath = (s: Pick<Scene, 'projectId'>) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/arriving-meetings`
const meetingPath = (s: Pick<Scene, 'projectId' | 'knowledgeFileId'>) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/meetings/${s.knowledgeFileId}`
const checksPath = (s: Pick<Scene, 'projectId'>) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/rule-checks`
/** RUL-3: the scene's rule waits for this person, whatever they may do. */
async function aCheckFor(s: Pick<Scene, 'ruleId'>, who: Person | null): Promise<string> {
  const [check] = (await w.t.admin`
    insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_by, sent_at)
    select ${Bun.randomUUIDv7()}, org_id, project_id, document_id, id, ${who?.userId ?? null}, text, ${'a'.repeat(64)}, ${'0'.repeat(32)}, ${P.owner.userId}, now() from feature_rules where id = ${s.ruleId}
    on conflict (org_id, rule_id, expert_user_id) where expert_user_id is not null do update set updated_at = now()
    returning id`) as [{ id: string }]
  return check.id
}

const interviewsPath = (s: Pick<Scene, 'projectId'>) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/expert-interviews`
const expertQuestionsPath = (s: Pick<Scene, 'projectId'>) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/expert-questions`
/** RUL-5: questions for this person, whatever they may do, with a sentence made of one of their answers. */
async function anInterviewFor(s: Pick<Scene, 'projectId'>, who: Person | null, as: { state?: 'draft' | 'sent'; confirmed?: boolean } = {}): Promise<{ id: string; waitingId: string; unknownId: string; statementId: string }> {
  const [id, waitingId, unknownId, saidId, statementId] = Array.from({ length: 5 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string]
  const { state = 'sent', confirmed = false } = as
  const now = new Date()
  await w.t.admin`update expert_interviews set state = 'stopped' where org_id = ${A} and project_id = ${s.projectId}`
  await w.t.admin`
    insert into expert_interviews (id, org_id, project_id, expert_user_id, created_by, state, sent_at, created_at, updated_at)
    values (${id}, ${A}, ${s.projectId}, ${who?.userId ?? null}, ${P.owner.userId}, ${state}, ${state === 'sent' ? now : null}, ${now}, '2026-01-01T00:00:00Z')`
  for (const [questionId, position, answer] of [[waitingId, 10, null], [unknownId, 20, 'unknown'], [saidId, 30, 'answered']] as const)
    await w.t.admin`
      insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question, state, answer, answered_at, read_at)
      values (${questionId}, ${A}, ${s.projectId}, ${id}, ${position}, 'own', 'How long may it take?', ${answer ?? 'waiting'}, ${answer === 'answered' ? 'Five days' : null}, ${answer ? now : null}, ${answer ? now : null})`
  await w.t.admin`
    insert into expert_statements (id, org_id, project_id, interview_id, question_id, position, what, section, text, state, decided_at, problem)
    values (${statementId}, ${A}, ${s.projectId}, ${id}, ${saidId}, 0, 'new', 'requirements', 'It may take five days.', ${confirmed ? 'confirmed' : 'proposed'}, ${confirmed ? now : null}, ${confirmed ? 'no_feature' : null})`
  return { id, waitingId, unknownId, statementId }
}

const addPointAs = (who: Person | null, projectId: string, specId: string) =>
  api(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/open-points`, {
    title: 'Which limit holds?',
    sides: [{ target: { kind: 'statement', statement: 'Refunds take five days' } }, { target: { kind: 'statement', statement: 'Refunds take two days' } }],
    links: [{ specId }],
  })
async function openPointOf(projectId: string, specId: string): Promise<NonNullable<Scene['openPoint']>> {
  const { point } = (await addPointAs(P.owner, projectId, specId)).body as { point: { number: number; updatedAt: string; links: Array<{ id: string }> } }
  return { number: point.number, updatedAt: point.updatedAt, linkId: point.links[0]!.id }
}
const pointPath = (s: Scene) => `/api/v1/orgs/${A}/spec-projects/${s.projectId}/open-points/${s.openPoint!.number}`

const changePath = (projectId: string, number?: number) => `/api/v1/orgs/${A}/spec-projects/${projectId}/change-requests${number ? `/${number}` : ''}`
async function changeRequestOf(projectId: string, documentId: string, state: 'draft' | 'sent' | 'accepted'): Promise<NonNullable<Scene['changeRequest']>> {
  let { request } = (await api(P.owner, 'POST', changePath(projectId), { title: 'Refunds in two days', askedBy: 'The customer', why: 'Their law changed', what: 'Two days', places: [{ documentId, anchor: null, change: 'changed' }], effortDays: 3, dateStays: true })).body as { request: { number: number; version: number } }
  if (state !== 'draft') ({ request } = (await api(P.owner, 'POST', `${changePath(projectId, request.number)}/send`, { version: request.version })).body as { request: { number: number; version: number } })
  if (state === 'accepted') ({ request } = (await api(P.owner, 'POST', `${changePath(projectId, request.number)}/decisions`, { decision: 'accepted', reason: 'Agreed', version: request.version })).body as { request: { number: number; version: number } })
  return { number: request.number, version: request.version }
}
const changeOf = (s: Scene) => changePath(s.projectId, s.changeRequest!.number)

interface RouteCase {
  /**
   * A project action (its matrix row), `org.read` (every member), `project.create` (organisation writers) or
   * `org.manage` (the organisation's Owners and Admins: SAG-02's organisation files). `project.keep`: whoever sees the
   * project and may keep something of their own in it, which a Viewer of the organisation may not (KNW-6).
   */
  action: SpecsAction | 'org.read' | 'project.create' | 'org.manage' | 'project.copy' | 'project.keep'
  ok: number
  /** Fresh data for each caller (a write route), or one scene shared by every caller (a read route). */
  fresh?: { repository?: boolean; deletedSpec?: boolean; suggestion?: boolean; projectDoc?: boolean | 'deleted'; skill?: boolean; category?: boolean; feature?: boolean; ruleChange?: boolean; overlap?: boolean; impact?: boolean; openPoint?: boolean; changeRequest?: 'draft' | 'sent' | 'accepted'; urgentFix?: boolean | 'closed'; agentJob?: boolean; thread?: 'open' | 'resolved'; approval?: SceneApproval; workItems?: boolean | 'canceled'; version?: boolean; views?: boolean; attachments?: boolean; knowledge?: boolean | 'failed' | 'linked' | 'sourced' | 'connected'; archived?: boolean; libraryCopy?: boolean; source?: boolean; contract?: boolean; apiCallers?: boolean; codeImport?: boolean }
  call(s: Scene, who: Person | null): Promise<Answer>
}

/**
 * What a route behind `specs.full_depth` (#2219) answers here, where nobody turned the switch on or off for the organisation: `status` where
 * it is on for everybody, and 403 `feature_disabled` where it is not. The tests of each part turn it on by themselves.
 */
const inDepth = (status: number): number => (FLAGS.some((f) => f.key === 'specs.full_depth' && f.defaultOn) ? status : 403)

/** #2408: the project as a copy (of itself) that stopped before its labels. */
const aStoppedCopy = (projectId: string) =>
  w.t.admin`insert into spec_project_copies (id, org_id, source_project_id, project_id, parts, done, status, failed_part, error) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${projectId}, '{product,labels}', '{product}', 'failed', 'labels', 'interrupted') on conflict do nothing`

const MATRIX: Record<string, RouteCase> = {
  'specs.projects.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/spec-projects?limit=100`) },
  'specs.projects.create': {
    action: 'project.create',
    ok: 201,
    call: (_s, who) => api(who, 'POST', `${org()}/spec-projects`, { name: 'New project', key: nextKey(), visibility: 'private' }),
  },
  'specs.projects.getByKey': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/by-key/${s.key}`) },
  'specs.projects.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}`) },
  // ACC-3.1's project home: whoever may view the project
  'specs.projects.home': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/home`) },
  // SHL-2: the list behind a number of the home
  'specs.projects.stage': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/stages/requirements`) },
  // SHL-3: what waits for the person, an entry of it, and "Not today"
  'specs.projects.agentsAtWork': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/agents-at-work`) },
  'specs.projects.opened': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/opened`) },
  'specs.projects.waits': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/waits`) },
  'specs.projects.wait': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/waits/comment/${Bun.randomUUIDv7()}`) },
  'specs.projects.putOff': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/waits/comment/${Bun.randomUUIDv7()}/put-off`, { putOff: false, timeZone: 'UTC' }) },
  // SHL-1: the numbers in the side menu
  'specs.projects.menuCounts': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/menu-counts`) },
  'specs.projects.firstSteps': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/first-steps`) },
  // RPL-4: the next step of an area dismissed for the project, by whoever may edit its documents
  'specs.projects.areaStep': {
    action: 'document.edit',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      await w.t.admin`
        insert into spec_workflow_runs (org_id, project_id, workflow, state)
        values (${A}, ${s.projectId}, 'get_started', ${{ step: 'done', product: 'mixed', areas: [{ name: 'Billing', answer: 'stays' }] }}::jsonb)
        on conflict (org_id, project_id, workflow) do nothing`
      return api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/area-steps`, { area: 'Billing', answer: 'stays', dismissed: true })
    },
  },
  // GRN-1.3: a project's Get started run, for anyone who may view the project
  'specs.workflows.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/workflows/get_started`) },
  'specs.projects.update': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { name: 'Renamed' }) },
  'specs.projects.delete': { action: 'project.delete', ok: 202, fresh: {}, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}`) },
  // SPJ-2: restore an archived project (the same right as archiving it); the archived projects each caller may restore
  'specs.projects.restore': { action: 'project.delete', ok: 200, fresh: { archived: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/restore`) },
  // SPJ-1: copy a project (its parts, exclusions and the rest of its cases: src/specs/__tests__/project-copy.integration.ts)
  'specs.projects.copy': {
    action: 'project.copy',
    ok: 201,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/copy`, { name: 'Copy', key: nextKey(), visibility: 'private', parts: ['product', 'labels'] }),
  },
  'specs.projects.copyRecord': {
    action: 'project.view',
    ok: 200,
    call: async (s, who) => {
      // the shared scene stands for a project made as a copy (of itself)
      await w.t.admin`insert into spec_project_copies (id, org_id, source_project_id, project_id, parts, done, status) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${s.projectId}, '{labels}', '{labels}', 'done') on conflict do nothing`
      return api(who, 'GET', `${org()}/spec-projects/${s.projectId}/copy`)
    },
  },
  // #2408: the parts that are not there yet, and "keep it as it is" (more of both: src/specs/__tests__/project-copy-rest.integration.ts)
  'specs.projects.copyRest': {
    action: 'project.delete',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      await aStoppedCopy(s.projectId)
      return api(who, 'POST', `${org()}/spec-projects/${s.projectId}/copy/rest`)
    },
  },
  'specs.projects.keepCopy': {
    action: 'project.delete',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      await aStoppedCopy(s.projectId)
      return api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/copy/rest`)
    },
  },
  'specs.projects.listArchived': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/archived-spec-projects?limit=100`) },
  'specs.members.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/members`) },
  'specs.members.put': {
    action: 'members.manage',
    ok: 200,
    fresh: {},
    call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${c.members.A.editor.userId}`, { role: 'commenter' }),
  },
  'specs.members.remove': {
    action: 'members.manage',
    ok: 204,
    fresh: {},
    call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/members/${P.viewer.userId}`),
  },
  'specs.repositories.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/repositories`) },
  'specs.repositories.connect': {
    action: 'repositories.manage',
    ok: 201,
    fresh: {},
    call: async (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: (await aRepository()).id }),
  },
  'specs.repositories.update': {
    action: 'repositories.manage',
    ok: 200,
    fresh: { repository: true },
    call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/repositories/${s.connectionId}`, { agentReads: 'when_needed' }),
  },
  'specs.codeRepositories.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-repositories`) },
  'specs.codeRepositories.read': { action: 'repositories.manage', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/code-repositories/read`, { repositoryId: crypto.randomUUID() }) },
  'specs.repositories.disconnect': {
    action: 'repositories.manage',
    ok: 204,
    fresh: { repository: true },
    call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.connectionId}`),
  },
  'specs.specs.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/specs`) },
  'specs.specs.create': {
    action: 'spec.create',
    ok: 201,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Dark mode toggle', type: 'feature' }),
  },
  'specs.specs.getBySlug': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/specs/by-slug/${s.slug}`) },
  'specs.specs.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}`) },
  'specs.specs.update': { action: 'document.edit', ok: 200, fresh: {}, call: (s, who) => api(who, 'PATCH', `${org()}/specs/${s.specId}`, { title: 'Sign-in flow' }) },
  'specs.specs.delete': { action: 'spec.delete', ok: 204, fresh: {}, call: (s, who) => api(who, 'DELETE', `${org()}/specs/${s.specId}`) },
  'specs.specs.restore': { action: 'spec.delete', ok: 200, fresh: { deletedSpec: true }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/restore`) },
  'specs.specs.listDeleted': { action: 'spec.delete', ok: 200, fresh: { deletedSpec: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/deleted-specs`) },
  'specs.document.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.documentIds[0]}`) },
  'specs.document.markdown': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.documentIds[0]}/markdown`) },
  'specs.activity.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/activity`) },
  // SPC-02: any reader gets a ticket (`access` says whether it may write; src/specs/collab/__tests__/collab.integration.ts)
  'specs.collab.ticket': { action: 'document.read', ok: 201, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.documentIds[0]}/collab-ticket`) },
  // the project event stream (its events, resume and limit: src/specs/collab/__tests__/collab.integration.ts)
  'specs.events.stream': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/events`) },
  // SPC-04 (the rest of the suggestion cases: src/specs/__tests__/suggestions.integration.ts)
  'specs.suggestions.create': {
    action: 'document.suggest',
    ok: 201,
    fresh: { suggestion: true },
    call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'Second anchor' } }, text: 'Next anchor' }),
  },
  'specs.suggestions.register': {
    action: 'document.edit',
    ok: 200,
    fresh: { suggestion: true },
    call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/suggestions/register`, { id: Bun.randomUUIDv7(), kind: 'insert', anchor: { quote: { exact: 'Second anchor' } } }),
  },
  // steps for another state of the document; those of the app are in suggestions.integration.ts
  'specs.suggestions.write': { action: 'document.suggest', ok: 409, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/suggestions/written`, { id: crypto.randomUUID(), on: '0.0', steps: [{}] }) },
  'specs.suggestions.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/suggestions`) },
  // EDT-2's review bar: the project's documents with pending suggestions, for whoever may view the project
  // TRC-1: what a criterion rests on (sources of a pending suggestion: requirement-sources.integration.ts)
  'specs.sources.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.requirementsId}/sources`) },
  'specs.sources.toCheck': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/sources-to-check`) },
  'specs.sources.without': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/requirements-without-source`) },
  'specs.sources.version': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/document-versions/${s.versionId}/sources`) },
  'specs.sources.create': { action: 'document.edit', ok: 201, fresh: {}, call: (s, who) => addSourceAs(who, s.requirementsId) },
  'specs.sources.remove': { action: 'document.edit', ok: 204, fresh: { source: true }, call: (s, who) => api(who, 'DELETE', `${org()}/documents/${s.requirementsId}/sources/${s.sourceId}`) },
  // REG-1: a person who may only comment changes and unlinks their own points: open-points.integration.ts
  // SCP-3: who edits writes, sends, takes back and copies; Standard's Owners and Admins decide and say that one is done
  'specs.changeRequests.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', changePath(s.projectId)) },
  'specs.changeRequests.create': { action: 'document.edit', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', changePath(s.projectId), { title: 'Refunds in two days' }) },
  'specs.changeRequests.get': { action: 'project.view', ok: 200, fresh: { changeRequest: 'draft' }, call: (s, who) => api(who, 'GET', changeOf(s)) },
  'specs.changeRequests.update': { action: 'document.edit', ok: 200, fresh: { changeRequest: 'draft' }, call: (s, who) => api(who, 'PATCH', changeOf(s), { title: 'Another title', version: s.changeRequest!.version }) },
  'specs.changeRequests.delete': { action: 'document.edit', ok: 204, fresh: { changeRequest: 'draft' }, call: (s, who) => api(who, 'DELETE', changeOf(s)) },
  'specs.changeRequests.effect': { action: 'project.view', ok: 200, fresh: { changeRequest: 'draft' }, call: (s, who) => api(who, 'GET', `${changeOf(s)}/effect`) },
  'specs.changeRequests.send': { action: 'document.edit', ok: 200, fresh: { changeRequest: 'draft' }, call: (s, who) => api(who, 'POST', `${changeOf(s)}/send`, { version: s.changeRequest!.version }) },
  'specs.changeRequests.takeBack': { action: 'document.edit', ok: 200, fresh: { changeRequest: 'sent' }, call: (s, who) => api(who, 'POST', `${changeOf(s)}/take-back`, { version: s.changeRequest!.version }) },
  'specs.changeRequests.decide': { action: 'project.manage', ok: 200, fresh: { changeRequest: 'sent' }, call: (s, who) => api(who, 'POST', `${changeOf(s)}/decisions`, { decision: 'refused', reason: 'Too late', version: s.changeRequest!.version }) },
  'specs.changeRequests.finish': { action: 'project.manage', ok: 200, fresh: { changeRequest: 'accepted' }, call: (s, who) => api(who, 'POST', `${changeOf(s)}/done`) },
  'specs.changeRequests.copy': { action: 'document.edit', ok: 201, fresh: { changeRequest: 'accepted' }, call: (s, who) => api(who, 'POST', `${changeOf(s)}/copies`) },
  'specs.changeRequests.export': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/change-requests.csv`) },
  'specs.changeRequests.places': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/change-request-places?q=login`) },
  'specs.changeRequests.settings': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/change-request-settings`, { required: true, templateId: null }) },
  'specs.changeRequests.ofPhase': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/phases/requirements/change-requests`) },
  'specs.openPoints.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/open-points`) },
  'specs.openPoints.get': { action: 'project.view', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'GET', pointPath(s)) },
  'specs.openPoints.create': { action: 'document.comment', ok: 201, fresh: {}, call: (s, who) => addPointAs(who, s.projectId, s.specId) },
  'specs.openPoints.update': { action: 'document.edit', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'PATCH', pointPath(s), { title: 'Another title', updatedAt: s.openPoint!.updatedAt }) },
  'specs.openPoints.decide': { action: 'document.edit', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/decisions`, { outcome: 'decided', decision: 'Five days', reason: 'The contract says so', updatedAt: s.openPoint!.updatedAt }) },
  // an open point has no decision to write down: decided ones are open-points.integration.ts
  'specs.openPoints.log': { action: 'document.edit', ok: 400, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/decision-log`, { updatedAt: s.openPoint!.updatedAt }) },
  // REG-4 (the rest of their cases: open-points-assumptions.integration.ts)
  'specs.openPoints.restsOnIt': { action: 'project.view', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'GET', `${pointPath(s)}/rests-on-it`) },
  // a chat of nobody's: who may do it learns that there is none, which is not "you may not"
  'specs.openPoints.keepQuestions': { action: 'document.comment', ok: 404, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/open-points/from-questions`, { chatId: crypto.randomUUID() }) },
  'specs.openPoints.changes': { action: 'document.edit', ok: 422, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/changes`) },
  'specs.openPoints.followUp': { action: 'workItem.write', ok: 404, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/follow-ups`, { itemId: crypto.randomUUID() }) },
  // the point is not a rule that is to be fixed (open-points-behaviour.integration.ts files bugs and suggests words)
  'specs.openPoints.fileBug': { action: 'document.edit', ok: 400, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/bug`, { updatedAt: s.openPoint!.updatedAt }) },
  // IMP-7: the made-up point is a contradiction: only what is kept on purpose is held by a test
  'specs.openPoints.holdTest': { action: 'workItem.write', ok: 400, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/test`, { updatedAt: s.openPoint!.updatedAt }) },
  'specs.openPoints.suggestWording': { action: 'document.suggest', ok: 400, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/wording`) },
  'specs.openPoints.comment': { action: 'document.comment', ok: 201, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/comments`, { body: 'I asked them' }) },
  'specs.openPoints.link': { action: 'document.comment', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'POST', `${pointPath(s)}/links`, { documentId: s.requirementsId }) },
  'specs.openPoints.unlink': { action: 'document.edit', ok: 200, fresh: { openPoint: true }, call: (s, who) => api(who, 'DELETE', `${pointPath(s)}/links/${s.openPoint!.linkId}`) },
  'specs.sources.codeFiles': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.requirementsId}/code-files`) },
  // RUL-1.2: the source is a statement, which no push changes: who may confirm gets as far as that (rule-evidence/__tests__/pushes.integration.ts)
  'specs.sources.confirm': { action: 'document.edit', ok: 409, fresh: { source: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.requirementsId}/sources/${s.sourceId}/confirm`, { changedAt: new Date().toISOString() }) },
  // TRC-4: the source is a statement, which has no days: who may say them gets as far as that (src/knowledge/validity/__tests__/validity.integration.ts)
  'specs.sources.validity.set': { action: 'document.edit', ok: 400, fresh: { source: true }, call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.requirementsId}/sources/${s.sourceId}/validity`, { validity: null }) },
  // TRC-5: the source is a statement, which nobody keeps, and the comment answers no question: who may ask and take an answer gets as far as that (src/specs/source-questions/__tests__/source-questions.integration.ts)
  'specs.sourceQuestions.get': { action: 'document.comment', ok: 409, fresh: { source: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.requirementsId}/sources/${s.sourceId}/question`) },
  'specs.sourceQuestions.ask': { action: 'document.comment', ok: 409, fresh: { source: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.requirementsId}/sources/${s.sourceId}/question`, { question: 'Is that still so?' }) },
  'specs.sourceQuestions.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/source-questions`) },
  'specs.sourceQuestions.takeReply': { action: 'document.edit', ok: 404, fresh: { thread: 'open' }, call: (s, who) => api(who, 'POST', `${org()}/comments/${s.commentId}/source`) },
  'specs.suggestions.pendingDocuments': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/pending-suggestions`) },
  'specs.suggestions.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/suggestions/${s.suggestionId}`) },
  'specs.suggestions.accept': { action: 'suggestion.decide', ok: 200, fresh: { suggestion: true }, call: (s, who) => api(who, 'POST', `${org()}/suggestions/${s.suggestionId}/accept`) },
  'specs.suggestions.reject': { action: 'suggestion.decide', ok: 200, fresh: { suggestion: true }, call: (s, who) => api(who, 'POST', `${org()}/suggestions/${s.suggestionId}/reject`, { note: 'Not now' }) },
  'specs.suggestions.decide': {
    action: 'suggestion.decide',
    ok: 200,
    fresh: { suggestion: true },
    call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/suggestions/decide`, { decision: 'reject' }),
  },
  // nothing was decided on it, which is what who may decide hears (decision-undos.integration.ts undoes)
  'specs.suggestions.undo': { action: 'suggestion.decide', ok: 200, fresh: { suggestion: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/suggestions/undo`, { ids: [s.suggestionId] }) },
  // the author withdraws (the scene's suggestion is the caller's own)
  'specs.suggestions.withdraw': { action: 'document.suggest', ok: 200, fresh: { suggestion: true }, call: (s, who) => api(who, 'POST', `${org()}/suggestions/${s.suggestionId}/withdraw`) },
  // SPC-08 product and steering documents (the rest of their cases: src/specs/__tests__/project-docs.integration.ts)
  'specs.projectDocs.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/documents`) },
  'specs.projectDocs.create': {
    action: 'spec.create',
    ok: 201,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'steering', name: 'tech', title: 'Technology' }),
  },
  'specs.projectDocs.starterSet': { action: 'spec.create', ok: 200, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/documents/starter-set`) },
  'specs.projectDocs.update': { action: 'document.edit', ok: 200, fresh: { projectDoc: true }, call: (s, who) => api(who, 'PATCH', `${org()}/documents/${s.projectDocId}`, { name: 'http-rules' }) },
  'specs.projectDocs.delete': { action: 'spec.delete', ok: 204, fresh: { projectDoc: true }, call: (s, who) => api(who, 'DELETE', `${org()}/documents/${s.projectDocId}`) },
  'specs.projectDocs.listDeleted': { action: 'spec.delete', ok: 200, fresh: { projectDoc: 'deleted' }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/deleted-documents`) },
  'specs.projectDocs.restore': { action: 'spec.delete', ok: 200, fresh: { projectDoc: 'deleted' }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/deleted-documents/${s.projectDocId}/restore`) },
  // SSK-1 project skills: an Editor deletes one (the rest of their cases: src/specs/__tests__/project-skills.integration.ts)
  'specs.skills.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills`) },
  'specs.skills.delete': { action: 'document.edit', ok: 204, fresh: { skill: true }, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/skills/${s.skillId}`) },
  // SSK-3.1 built-in skills: Add built-in skill, Update and Keep mine on a fresh project, with a newer catalogue for the
  // call (the rest of their cases: src/specs/__tests__/builtin-skills.integration.ts)
  'specs.skills.builtinList': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills/builtin`) },
  // EDT-8: the ratings of the agent's threads per skill (the rest of their cases: comments.integration.ts)
  'specs.skills.ratings': { action: 'project.manage', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills/ratings`) },
  // LRN-2: how often the skills are used (the rest of their cases: src/specs/skill-uses/__tests__)
  'specs.skills.uses': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills/uses`) },
  'specs.skills.usesOf': { action: 'document.read', ok: 200, fresh: { skill: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills/${s.skillId}/uses`) },
  'specs.skills.addBuiltin': {
    action: 'spec.create',
    ok: 201,
    fresh: {},
    call: (s, who) => withNewerBuiltins(() => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/builtin`, { source: 'builtin/test-phase-plan' })),
  },
  'specs.skills.updateBuiltins': {
    action: 'spec.create',
    ok: 200,
    fresh: {},
    call: (s, who) => withNewerBuiltins(() => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/builtin/update`, { update: [], add: ['builtin/test-phase-plan'] })),
  },
  'specs.skills.updateBuiltin': {
    action: 'document.edit',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      const copy = await designRulesOf(s.projectId)
      return withNewerBuiltins(() => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${copy.id}/builtin/update`, { revision: copy.revision }))
    },
  },
  'specs.skills.keepBuiltin': {
    action: 'document.edit',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      const copy = await designRulesOf(s.projectId)
      return withNewerBuiltins(() => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${copy.id}/builtin/keep`, { version: DESIGN_NEWER }))
    },
  },
  // SSK-4 sharing through the organisation Skills Library: publishing a fresh skill, and adding, updating, merging and
  // keeping a copy of A's Specs agent skill on a fresh project (the rest of their cases: library-skills.integration.ts)
  'specs.skills.publish': { action: 'document.edit', ok: 201, fresh: { skill: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${s.skillId}/publish`) },
  'specs.skills.libraryList': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/skills/library`) },
  'specs.skills.addFromLibrary': {
    action: 'spec.create',
    ok: 201,
    fresh: {},
    call: async (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/library`, { skillId: await specsLibrarySkill() }),
  },
  'specs.skills.updateFromLibrary': {
    action: 'document.edit',
    ok: 200,
    fresh: { libraryCopy: true },
    call: async (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${s.libraryCopyId}/library/update`, { revision: await revisionOf(s.libraryCopyId!) }),
  },
  'specs.skills.mergeLibrary': {
    action: 'document.edit',
    ok: 200,
    fresh: { libraryCopy: true },
    call: async (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${s.libraryCopyId}/library/merge`, { version: 2 }),
  },
  'specs.skills.keepLibrary': {
    action: 'document.edit',
    ok: 200,
    fresh: { libraryCopy: true },
    call: async (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/skills/${s.libraryCopyId}/library/keep`, { version: 2 }),
  },
  // SPC-09 system design documents and links (the rest of their cases: src/specs/design-docs/__tests__/design-docs.integration.ts)
  'specs.designDocs.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-documents`) },
  'specs.designDocs.links': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/links`) },
  'specs.designDocs.backlinks': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/backlinks`) },
  // it reads GitHub: this world has no GitHub App, so a caller the matrix allows gets 503 github_app_not_configured
  'specs.designDocs.check': { action: 'document.read', ok: 503, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/links/check`) },
  // RPO-10 the release a document is about (the rest of its cases: src/specs/design-docs/__tests__/document-release.integration.ts)
  'specs.designDocs.setRelease': { action: 'document.edit', ok: 200, fresh: { projectDoc: true }, call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.projectDocId}/release`, { releaseId: null }) },
  // RPO-2.1: a GitLab repository needs no GitHub App, so the repository is looked for first: this project has none
  'specs.designDocs.paths': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/paths?q=todo`) },
  // RPO-1 missing links in the project's other repositories (the rest of its cases: src/specs/design-docs/__tests__/elsewhere.integration.ts)
  'specs.designDocs.elsewhere': { action: 'document.suggest', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/links/elsewhere`) },
  // BRN-2 code coverage reads GitHub too, but answers 200 without it (each repository says why; this project has none)
  'specs.designDocs.coverage': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-coverage`) },
  // CIX-1 names the files it does not count: like the path picker, it looks for the repository first
  'specs.designDocs.coverageLeftOut': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-coverage/left-out?repositoryId=${crypto.randomUUID()}&reason=binary`) },
  // CIX-5 the folders that are not counted: this project has no repository, so a caller the matrix allows gets 404 (the rest: code-rules.integration.ts)
  'specs.codeRules.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-rules`) },
  'specs.codeRules.set': { action: 'repositories.manage', ok: 404, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-rules`, { folder: 'vendor', choice: 'count' }) },
  'specs.codeAreas.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-areas`) },
  'specs.codeAreas.set': { action: 'repositories.manage', ok: 404, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-areas`, { folders: ['src'], previous: [] }) },
  'specs.codePage.set': { action: 'repositories.manage', ok: 404, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-page`, { codePage: 'ibm273' }) },
  'specs.codeRules.noteSeen': { action: 'repositories.manage', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/repositories/${crypto.randomUUID()}/code-rules/note-seen`) },
  // RPO-12 who owns the code: this project has no repository (the rest: src/specs/code-owners/__tests__/code-owners.integration.ts)
  'specs.codeOwners.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-owners`) },
  'specs.codeOwners.read': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/code-owners/read`, { repositoryId: crypto.randomUUID() }) },
  'specs.codeOwners.setPeople': { action: 'document.edit', ok: 400, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/code-owners/people`, { owner: '@acme/billing', userIds: [], previous: [] }) },
  'specs.codeOwners.ofSpec': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/code-owners`) },
  // DBR-4 what uses a name: this project has no repository (the rest: src/specs/code-uses/__tests__/code-uses.integration.ts)
  'specs.codeUses.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-uses?repository=${crypto.randomUUID()}&symbol=orders`) },
  'specs.codeUses.start': { action: 'project.view', ok: 409, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/code-uses/start`) },
  // DBR-2 configuration tables: no table is here, and the project has no repository (the rest: src/specs/config-tables/__tests__/config-tables.integration.ts)
  'specs.configTables.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables`) },
  'specs.configTables.check': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/config-tables/check`, { file: EXPORT }) },
  'specs.configTables.create': { action: 'document.edit', ok: 201, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/config-tables`, { file: EXPORT, name: `T_${crypto.randomUUID()}`, key: ['CODE'], takenOn: '2026-01-02' }) },
  'specs.configTables.candidates': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/candidates?repository=${crypto.randomUUID()}`) },
  'specs.configTables.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}`) },
  // DBR-5 the flags of a list and where the code reads them (the rest: config-flags.integration.ts and flag-reads.integration.ts beside it)
  'specs.configTables.flags': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/flags`) },
  'specs.configTables.flagReads': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/reads?repository=${crypto.randomUUID()}`) },
  // DBR-6 the batch jobs of a plan: no plan is here (the rest: src/specs/config-tables/__tests__/batch-jobs.integration.ts)
  'specs.configTables.jobs': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/jobs`) },
  'specs.configTables.jobsCode': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/jobs/code?repository=${crypto.randomUUID()}`) },
  'specs.configTables.jobsDocument': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/jobs/document`, { version: 1 }) },
  'specs.configTables.jobsMeasurements': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/jobs/measurements`, { version: 1 }) },
  'specs.configTables.import': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}/imports`, { file: EXPORT, takenOn: '2026-01-02', version: 1 }) },
  'specs.configTables.remove': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/config-tables/${crypto.randomUUID()}`) },
  // DBR-8 code that is probably never used: this project has no repository (the rest: src/specs/unused-code/__tests__/unused-code.integration.ts)
  'specs.unusedCode.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/unused-code`) },
  'specs.unusedCode.look': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/unused-code/look`, { repository: crypto.randomUUID() }) },
  'specs.unusedCode.keep': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/unused-code/kept`, { repository: crypto.randomUUID(), file: 'a.ts', name: 'a', in: null, kept: true }) },
  'specs.unusedCode.checkList': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/unused-code/lists/check`, { file: CALLS }) },
  'specs.unusedCode.importList': { action: 'document.edit', ok: 201, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/unused-code/lists`, { file: CALLS, name: 'Scheduler', kind: 'programs', from: '2025-01-01', to: '2025-12-31' }) },
  'specs.unusedCode.removeList': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/unused-code/lists/${crypto.randomUUID()}`) },
  // DBR-10 programs without source: none of these ids is there (the rest: src/specs/lost-programs/__tests__/lost-programs.integration.ts)
  'specs.lostPrograms.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/lost-programs`) },
  'specs.lostPrograms.create': { action: 'document.edit', ok: 201, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs`, { name: `Invoices ${crypto.randomUUID()}`, testAddress: null, isTest: false }) },
  'specs.lostPrograms.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}`) },
  'specs.lostPrograms.update': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}`, { version: 1, name: 'Invoices' }) },
  'specs.lostPrograms.delete': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}`) },
  'specs.lostPrograms.addScreen': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens`, { name: 'Orders', place: null, fields: [], buttons: [], messages: [] }) },
  'specs.lostPrograms.updateScreen': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens/${crypto.randomUUID()}`, { version: 1, name: 'Orders', place: null, fields: [], buttons: [], messages: [] }) },
  'specs.lostPrograms.deleteScreen': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens/${crypto.randomUUID()}`) },
  'specs.lostPrograms.acceptScreen': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens/${crypto.randomUUID()}/accept`, { version: 1 }) },
  'specs.lostPrograms.addTry': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens/${crypto.randomUUID()}/tries`, { field: 'Amount', value: '1', taken: true, answer: null }) },
  'specs.lostPrograms.deleteTry': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/screens/${crypto.randomUUID()}/tries/${crypto.randomUUID()}`) },
  'specs.lostPrograms.addNote': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/notes`, { kind: 'wish', text: 'The screen for refunds' }) },
  'specs.lostPrograms.updateNote': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/notes/${crypto.randomUUID()}`, { done: true }) },
  'specs.lostPrograms.deleteNote': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/notes/${crypto.randomUUID()}`) },
  'specs.lostPrograms.startSession': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/session`, {}) },
  'specs.lostPrograms.stopSession': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/session/stop`, {}) },
  'specs.lostPrograms.writeDocument': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/lost-programs/${crypto.randomUUID()}/document`, {}) },
  // DOC-4 mentions (the rest of their cases: src/specs/design-docs/__tests__/mentions.integration.ts)
  'specs.designDocs.mentions': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/mentions`) },
  'specs.designDocs.mentionedIn': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/mentions?kind=work_item&ref=NEX-1`) },
  'specs.designDocs.mentionTargets': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/mention-targets?q=a`) },
  // DOC-3 the component registry and design categories (the rest of their cases: src/specs/design-docs/__tests__/registry.integration.ts)
  'specs.designDocs.components': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-components`) },
  'specs.designDocs.component': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-components/BillingService`) },
  'specs.designCategories.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-categories`) },
  'specs.designCategories.create': { action: 'project.manage', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/design-categories`, { name: 'Integrations', startingText: '## Systems' }) },
  'specs.designCategories.update': { action: 'project.manage', ok: 200, fresh: { category: true }, call: (s, who) => api(who, 'PATCH', `${org()}/design-categories/${s.categoryId}`, { name: 'Interfaces' }) },
  'specs.designCategories.delete': { action: 'project.manage', ok: 204, fresh: { category: true }, call: (s, who) => api(who, 'DELETE', `${org()}/design-categories/${s.categoryId}`) },
  // DOC-1: a spec's features and a feature's changes
  'specs.features.ofSpec': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/features`) },
  'specs.features.setForSpec': { action: 'document.edit', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'PUT', `${org()}/specs/${s.specId}/features`, { documentIds: [] }) },
  'specs.features.changes': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/changes`) },
  // EAS-1: how complete they are; behind specs.full_depth (the rest: src/specs/depth/__tests__/numbers.integration.ts)
  'specs.features.numbers': { action: 'document.read', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/features/numbers`) },
  // DPH-7: what comes next for a feature; behind the same switch (the rest: src/specs/one-page/__tests__/feature-next.integration.ts)
  'specs.features.next': { action: 'document.read', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/next`) },
  // DGN-4: the features on the map; behind specs.full_depth too (the rest: src/specs/design-map/__tests__/feature-map.integration.ts)
  'specs.mapFeatures.get': { action: 'document.read', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-map/features`) },
  'specs.mapFeatures.about': { action: 'document.read', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-map/about?feature=${s.featureId}`) },
  'specs.mapFeatures.place': { action: 'document.edit', ok: inDepth(404), fresh: { feature: true }, call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.featureId}/map-places`, { add: ['name:orders'], version: 0 }) },
  // DPH-7: a feature and its second page; behind the same switch (the rest: src/specs/one-page/__tests__/join.integration.ts)
  'specs.featurePairs.list': { action: 'document.edit', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/feature-pairs`) },
  'specs.featurePairs.join': { action: 'document.edit', ok: inDepth(409), fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/feature-pairs/join`, { featureId: s.featureId, specId: s.specId }) },
  'specs.featurePairs.takeBack': { action: 'document.edit', ok: inDepth(404), fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/feature-pairs/take-back`, { joinId: s.featureId }) },
  'specs.features.tree': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/features/tree`) },
  'specs.features.connected': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/connected`) },
  // MAP-4: how each feature works inside; a feature with nothing to write its design from is refused (the rest: src/specs/feature-designs/__tests__)
  'specs.featureDesigns.list': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/feature-designs`) },
  'specs.featureDesigns.write': { action: 'document.edit', ok: 409, fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/feature-designs`, { featureIds: [s.featureId] }) },
  // DGN-5: the place of a design that nobody wrote yet; behind specs.full_depth (the rest: src/specs/feature-designs/__tests__/places.integration.ts)
  'specs.featureDesigns.place': { action: 'document.read', ok: inDepth(200), fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/feature-designs/places/checkout`) },
  'specs.featureDesigns.begin': { action: 'spec.create', ok: inDepth(201), fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/feature-designs/places`, { featureId: s.featureId, text: 'A table.' }) },
  // MAP-1: the map of the project's designs, and the parts that the code shows (the rest of its cases: specs/design-map/__tests__/design-map.integration.ts)
  'specs.designMap.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-map`) },
  'specs.designMap.marks': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/design-map/marks?component=Checkout`) },
  'specs.designMap.fromCode': { action: 'document.suggest', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/design-map/from-code`) },
  // MAP-2: a new part, by the form of the map (the rest of its cases: specs/design-map/__tests__/change.integration.ts)
  'specs.designMap.change': { action: 'document.suggest', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/design-map/changes`, { what: 'box', kind: 'service', name: `Part ${crypto.randomUUID()}` }) },
  // LNK-1: what is connected to the feature (the rest of its cases: connections.integration.ts)
  'specs.connections.get': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/connections?of=feature:${s.featureId}`) },
  // LNK-4: the same as a file, and whether a file is one of ours (the rest of its cases: specs/connections/evidence/__tests__/evidence.integration.ts)
  'specs.connections.evidence': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/connections/evidence?of=feature:${s.featureId}`) },
  'specs.connections.checkEvidence': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/connections/evidence/check?sha256=${'0'.repeat(64)}`) },
  // BIG-1: what may go, and deleting many features at once (the rest of their cases: project-room.integration.ts)
  'specs.room.mayGo': { action: 'document.read', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/may-go`) },
  'specs.room.deleteFeatures': { action: 'spec.delete', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/features/delete`, { ids: [s.featureId] }) },
  'specs.features.move': { action: 'document.edit', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'PATCH', `${org()}/documents/${s.featureId}/position`, { parentId: null }) },
  // IMP-3: a feature's rules and what a spec does to them (the rest of their cases: feature-rules.integration.ts)
  'specs.featureRules.list': { action: 'document.read', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/rules`) },
  // RUL-2: a person says that a rule is right (the rest of their cases: rule-evidence/__tests__/rule-evidence.integration.ts)
  'specs.featureRules.confirm': { action: 'document.edit', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.featureId}/rules/${s.ruleId}/confirmation`, { text: 'The system shall take cards up to 100 euros.' }) },
  'specs.featureRules.unconfirm': { action: 'document.edit', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'DELETE', `${org()}/documents/${s.featureId}/rules/${s.ruleId}/confirmation`) },
  // DBR-3.2: why a rule is as it is (this one names no code, which who may ask is told; the rest: rule-why/__tests__/rule-why.integration.ts)
  'specs.ruleWhy.get': { action: 'document.read', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/rules/${s.ruleId}/why`) },
  'specs.ruleWhy.ask': { action: 'document.suggest', ok: 409, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.featureId}/rules/${s.ruleId}/why`) },
  // RUL-6: a second look at the code of a feature (no repository is connected here, which who may start one is told; the rest: second-look/__tests__/second-look.integration.ts)
  // RVW-6: is this comment right? Nothing is asked about a comment that is not there (the rest: src/specs/comment-checks/__tests__)
  'specs.commentChecks.ask': { action: 'document.comment', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/comment-threads/ask-agent`, { threadIds: [crypto.randomUUID()] }) },
  // PGE-6: "Not now" is each reader's own answer; of an alert that is not there nobody can be told (the rest: src/specs/page-alerts/__tests__)
  'specs.alerts.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/alerts`) },
  'specs.alerts.answer': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.designId}/alerts/flags`, { answer: 'later' }) },
  'specs.alerts.tell': { action: 'document.read', ok: 409, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/alerts/untested/tell`) },
  // RVW-5: without a walk there is nothing to answer, skip or ask about (src/specs/review-walk/__tests__)
  'specs.reviewWalk.get': { action: 'document.suggest', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/review-walk`) },
  'specs.reviewWalk.start': { action: 'document.suggest', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/review-walk`, { write: 'none' }) },
  'specs.reviewWalk.answer': { action: 'document.suggest', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/review-walk/answer`, { threadId: s.threadId ?? s.designId, own: { text: 'One day', change: 'insert' } }) },
  'specs.reviewWalk.skip': { action: 'document.suggest', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/review-walk/skip`, { threadId: s.threadId ?? s.designId }) },
  'specs.reviewWalk.ask': { action: 'document.suggest', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/review-walk/ask`, { threadId: s.threadId ?? s.designId, userId: P.owner.userId }) },
  // SOU-2: a comment that is not there is no flag to decide, and a chat of nobody has none (the rest: src/specs/flags/__tests__)
  // SOU-2: behind specs.full_depth (the rest: src/specs/flags/__tests__/flags.integration.ts)
  'specs.flags.decide': { action: 'document.suggest', ok: inDepth(404), call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/comment-threads/${crypto.randomUUID()}/decide`, { madeAt: '2026-12-30T10:00:00.000Z', n: 0 }) },
  'specs.secondLook.get': { action: 'document.read', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.featureId}/second-look`) },
  'specs.secondLook.start': { action: 'document.suggest', ok: 409, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.featureId}/second-look`) },
  'specs.secondLook.take': { action: 'document.suggest', ok: 404, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.featureId}/second-look/take`, { jobId: crypto.randomUUID(), as: 'suggestion', rules: [0] }) },
  'specs.ruleWhy.keep': { action: 'document.edit', ok: 409, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.featureId}/rules/${s.ruleId}/why/source`, { jobId: crypto.randomUUID() }) },
  // KNW-4: what a meeting decided; the scene's note has no text yet, and nothing was found (the rest: meetings/__tests__/meetings.integration.ts)
  'specs.meetings.get': { action: 'project.view', ok: 200, fresh: { knowledge: true }, call: (s, who) => api(who, 'GET', meetingPath(s)) },
  'specs.meetings.read': { action: 'document.suggest', ok: 409, fresh: { knowledge: true }, call: (s, who) => api(who, 'POST', `${meetingPath(s)}/read`, {}) },
  'specs.meetings.update': { action: 'project.view', ok: 404, fresh: { knowledge: true }, call: (s, who) => api(who, 'PATCH', `${meetingPath(s)}/points/${crypto.randomUUID()}`, { ticked: false }) },
  'specs.meetings.suggest': { action: 'project.view', ok: 404, fresh: { knowledge: true }, call: (s, who) => api(who, 'POST', `${meetingPath(s)}/suggest`, { points: [crypto.randomUUID()] }) },
  // SOU-4: behind specs.full_depth (the rest: meetings/__tests__/cases.integration.ts)
  'specs.meetings.cases': { action: 'document.suggest', ok: inDepth(409), fresh: { knowledge: true }, call: (s, who) => api(who, 'POST', `${meetingPath(s)}/cases`, {}) },
  'specs.meetings.answer': { action: 'project.view', ok: inDepth(404), fresh: { knowledge: true }, call: (s, who) => api(who, 'PATCH', `${meetingPath(s)}/questions/${crypto.randomUUID()}`, { answer: 'skip' }) },
  'specs.meetings.ask': { action: 'project.view', ok: inDepth(404), fresh: { knowledge: true }, call: (s, who) => api(who, 'POST', `${meetingPath(s)}/ask`, { questions: [crypto.randomUUID()] }) },
  // KNW-6: a person's own meetings; no place is connected here (the rest: knowledge/meetings/__tests__)
  'specs.arrivals.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', arrivalsPath(s)) },
  'specs.arrivals.series': { action: 'project.keep', ok: 404, call: (s, who) => api(who, 'GET', `${arrivalsPath(s)}/series/${crypto.randomUUID()}`) },
  'specs.arrivals.choose': { action: 'project.keep', ok: 404, call: (s, who) => api(who, 'POST', `${arrivalsPath(s)}/choices`, { kind: 'ask', connectionId: crypto.randomUUID(), isPrivate: true }) },
  'specs.arrivals.change': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'PATCH', `${arrivalsPath(s)}/choices/${crypto.randomUUID()}`, { outsideKnow: true }) },
  'specs.arrivals.stop': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'DELETE', `${arrivalsPath(s)}/choices/${crypto.randomUUID()}`) },
  'specs.arrivals.answer': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${arrivalsPath(s)}/meetings/${crypto.randomUUID()}`, { answer: 'leave' }) },
  // RUL-3: rules sent to people who know them (the rest of their cases: rule-checks/__tests__/rule-checks.integration.ts)
  'specs.ruleChecks.progress': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'GET', checksPath(s)) },
  'specs.ruleChecks.areas': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'GET', `${checksPath(s)}/areas`) },
  'specs.ruleChecks.rules': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'GET', `${checksPath(s)}/rules`) },
  'specs.ruleChecks.mine': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${checksPath(s)}/mine`) },
  'specs.ruleChecks.send': { action: 'document.edit', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', checksPath(s), { areas: [{ documentId: s.featureId, personIds: [P.owner.userId] }] }) },
  'specs.ruleChecks.passOn': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'POST', `${checksPath(s)}/pass-on`, { from: P.owner.userId, to: null }) },
  'specs.ruleChecks.answer': { action: 'document.suggest', ok: 200, fresh: { ruleChange: true }, call: async (s, who) => api(who, 'PUT', `${checksPath(s)}/${await aCheckFor(s, who)}/answer`, { answer: 'unknown' }) },
  // RUL-5: questions to people who know the work (the rest of their cases: expert-interviews/__tests__/expert-interviews.integration.ts)
  'specs.expertInterviews.list': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'GET', interviewsPath(s)) },
  'specs.expertInterviews.start': { action: 'document.edit', ok: 409, call: async (s, who) => (await anInterviewFor(s, P.owner), api(who, 'POST', interviewsPath(s), { expertId: P.owner.userId })) },
  'specs.expertInterviews.get': { action: 'document.edit', ok: 200, call: async (s, who) => api(who, 'GET', `${interviewsPath(s)}/${(await anInterviewFor(s, P.owner)).id}`) },
  'specs.expertInterviews.write': { action: 'document.edit', ok: 200, call: async (s, who) => api(who, 'PUT', `${interviewsPath(s)}/${(await anInterviewFor(s, P.owner, { state: 'draft' })).id}/questions`, { updatedAt: '2026-01-01T00:00:00.000Z', expertId: P.owner.userId, questions: [{ question: 'Who decides?' }] }) },
  'specs.expertInterviews.state': { action: 'document.edit', ok: 200, call: async (s, who) => api(who, 'POST', `${interviewsPath(s)}/${(await anInterviewFor(s, P.owner)).id}/state`, { to: 'stopped' }) },
  'specs.expertInterviews.read': { action: 'document.edit', ok: 200, call: async (s, who) => api(who, 'POST', `${interviewsPath(s)}/${(await anInterviewFor(s, P.owner)).id}/read`) },
  'specs.expertInterviews.pass': {
    action: 'document.edit',
    ok: 200,
    call: async (s, who) => {
      const i = await anInterviewFor(s, null)
      return api(who, 'POST', `${interviewsPath(s)}/${i.id}/questions/${i.unknownId}/pass`, { personId: P.owner.userId })
    },
  },
  'specs.expertInterviews.place': {
    action: 'document.edit',
    ok: 200,
    call: async (s, who) => {
      const i = await anInterviewFor(s, P.owner, { confirmed: true })
      return api(who, 'POST', `${interviewsPath(s)}/${i.id}/statements/${i.statementId}/place`, { leave: true })
    },
  },
  'specs.expertQuestions.mine': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', expertQuestionsPath(s)) },
  'specs.expertQuestions.answer': { action: 'document.suggest', ok: 200, call: async (s, who) => api(who, 'PUT', `${expertQuestionsPath(s)}/${(await anInterviewFor(s, who)).waitingId}`, { answer: 'unknown', who: 'Purchasing' }) },
  'specs.expertQuestions.decide': { action: 'document.suggest', ok: 200, call: async (s, who) => api(who, 'PUT', `${expertQuestionsPath(s)}/statements/${(await anInterviewFor(s, who)).statementId}`, { answer: 'wrong' }) },
  // RUL-1: ids for the rules of a feature (the rest of their cases: rule-evidence/__tests__/rule-evidence.integration.ts)
  'specs.ruleIds.create': { action: 'document.suggest', ok: 200, fresh: { feature: true }, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.featureId}/rule-ids`) },
  'specs.ruleChanges.list': { action: 'document.read', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/rule-changes`) },
  'specs.ruleChanges.create': { action: 'document.edit', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/rule-changes`, { criterionId: '1.1', ruleId: s.ruleId, action: 'change' }) },
  'specs.ruleChanges.update': { action: 'document.edit', ok: 200, fresh: { ruleChange: true }, call: (s, who) => api(who, 'PATCH', `${org()}/specs/${s.specId}/rule-changes/${s.ruleChangeId}`, { reason: 'The bank asks for it' }) },
  'specs.ruleChanges.delete': { action: 'document.edit', ok: 204, fresh: { ruleChange: true }, call: (s, who) => api(who, 'DELETE', `${org()}/specs/${s.specId}/rule-changes/${s.ruleChangeId}`) },
  // IMP-1: what the spec touches (the rest of its cases: impact/__tests__/impact.integration.ts)
  'specs.impact.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/impact`) },
  'specs.impact.look': { action: 'document.edit', ok: 202, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/impact`, { names: [{ name: 'employees' }] }) },
  'specs.impact.mark': { action: 'document.edit', ok: 200, fresh: { impact: true }, call: (s, who) => api(who, 'PUT', `${org()}/specs/${s.specId}/impact/marks`, { reportId: s.impactReportId, keys: [anEntry('Raise is paid').key], mark: 'looked_at' }) },
  // the rest of its cases: holds/__tests__/holds.integration.ts
  'specs.impact.hold': { action: 'workItem.write', ok: 201, fresh: { impact: true, ruleChange: true }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/impact/holds`, { reportId: s.impactReportId, rules: [{ key: ruleKeyOf(s.ruleId!) }] }) },
  'specs.overlaps.list': { action: 'document.read', ok: 200, fresh: { overlap: true }, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/overlaps`) },
  'specs.overlaps.agree': { action: 'document.edit', ok: 200, fresh: { overlap: true }, call: (s, who) => api(who, 'PUT', `${org()}/specs/${s.specId}/overlaps/${s.overlapId}/agreement`, { how: 'Login flow goes first', key: AREA_KEY }) },
  'specs.overlaps.withdraw': { action: 'document.edit', ok: 200, fresh: { overlap: true }, call: (s, who) => api(who, 'DELETE', `${org()}/specs/${s.specId}/overlaps/${s.overlapId}/agreement`) },
  // RPO-8: new code without a document (a scene has none, so a change of a folder answers 404 to whoever may make it)
  'specs.newCode.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/new-code`) },
  'specs.newCode.leaveOut': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/new-code/${crypto.randomUUID()}/leave-out`, { reason: 'Copied from another product' }) },
  'specs.newCode.putBack': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/new-code/${crypto.randomUUID()}/put-back`) },
  'specs.newCode.link': { action: 'document.suggest', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/new-code/${crypto.randomUUID()}/link`, { documentId: crypto.randomUUID() }) },
  'specs.newCode.settings': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/new-code/settings`, { weekly: false, alert: { files: 10, days: 14 } }) },
  // RPO-14: fixes on release branches (a scene has none, so a change of one answers 404 to whoever may make it)
  'specs.releaseFixes.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/release-fixes`) },
  'specs.releaseFixes.makeItem': { action: 'workItem.write', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/release-fixes/${crypto.randomUUID()}/work-item`) },
  'specs.releaseFixes.close': { action: 'workItem.write', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/release-fixes/${crypto.randomUUID()}/close`, { reason: 'Only version 5 has it' }) },
  'specs.releaseFixes.open': { action: 'workItem.write', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/release-fixes/${crypto.randomUUID()}/open`) },
  // DFT-1: differences between code and documents (a scene has none). What an answer needs depends on it: drift/__tests__/differences.integration.ts
  'specs.differences.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences`) },
  'specs.differences.counts': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences/counts`) },
  'specs.differences.get': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences/1`) },
  'specs.differences.decide': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/decide`, { answer: 'code_wrong' }) },
  'specs.differences.handOver': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/hand-over`, { userId: null }) },
  'specs.differences.reopen': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/reopen`) },
  'specs.differences.work': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/work`) },
  'specs.differences.takeTest': { action: 'project.view', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/1/tests/00000000-0000-4000-8000-000000000001`) },
  // DFT-6: all of them in short lines, one answer for several, and the offer of the checks (drift/__tests__/differences-together.integration.ts, differences-checks.integration.ts)
  'specs.differences.overview': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences/overview`) },
  // who may confirm a source; there is no such one here
  'specs.differences.fromSource': { action: 'document.edit', ok: 404, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.requirementsId}/sources/00000000-0000-4000-8000-000000000001/difference`, { words: 'the basket is kept' }) },
  'specs.differences.decideTogether': { action: 'suggestion.decide', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/decide-together`, { answer: 'text_wrong', differences: [{ number: 1 }] }) },
  'specs.differences.checks': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences/checks`) },
  'specs.differences.checksCost': { action: 'project.manage', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/differences/checks/cost`) },
  'specs.differences.switchChecksOn': { action: 'project.manage', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/checks`, { pullRequests: true, merges: false }) },
  'specs.differences.checksNotNow': { action: 'project.manage', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/differences/checks/not-now`) },
  // DFT-5: who looks after a page: every reader is told, who may edit the project's pages chooses (drift/__tests__/differences-people.integration.ts)
  'specs.differences.lookedAfter': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-documents/${s.documentIds[0]}/looked-after`) },
  'specs.differences.lookAfter': { action: 'document.edit', ok: 200, call: (s, who) => api(who, 'PUT', `${org()}/spec-documents/${s.documentIds[0]}/looked-after`, { userId: null }) },
  // IMP-5: urgent fixes: everyone who may view the project reads and exports them, whoever may edit work items records, changes and closes them
  'specs.urgentFixes.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/urgent-fixes`) },
  'specs.urgentFixes.create': { action: 'workItem.write', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/urgent-fixes`, { text: 'Payments no longer fail' }) },
  'specs.urgentFixes.export': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/urgent-fixes/export.csv?quarter=2026-Q4`) },
  'specs.urgentFixes.settings': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/urgent-fixes/settings`, { label: 'hotfix', workingDays: 3, blockAt: null }) },
  'specs.urgentFixes.get': { action: 'project.view', ok: 200, fresh: { urgentFix: true }, call: (s, who) => api(who, 'GET', `${org()}/urgent-fixes/${s.fixId}`) },
  'specs.urgentFixes.update': { action: 'workItem.write', ok: 200, fresh: { urgentFix: true }, call: (s, who) => api(who, 'PATCH', `${org()}/urgent-fixes/${s.fixId}`, { version: 1, text: 'Payments work again' }) },
  'specs.urgentFixes.draft': { action: 'workItem.write', ok: 200, fresh: { urgentFix: true }, call: (s, who) => api(who, 'POST', `${org()}/urgent-fixes/${s.fixId}/draft`, { version: 1 }) },
  'specs.urgentFixes.close': { action: 'workItem.write', ok: 200, fresh: { urgentFix: true }, call: (s, who) => api(who, 'POST', `${org()}/urgent-fixes/${s.fixId}/close`, { as: 'withdrawn', version: 1, note: 'It was no urgent fix' }) },
  'specs.urgentFixes.reopen': { action: 'workItem.write', ok: 200, fresh: { urgentFix: 'closed' }, call: (s, who) => api(who, 'POST', `${org()}/urgent-fixes/${s.fixId}/reopen`, { version: 1 }) },
  // SAG-01 agent jobs (the rest of their cases: src/specs/agent-jobs/__tests__/jobs.integration.ts)
  'specs.agentJobs.create': {
    action: 'document.edit',
    ok: 202,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/agent-jobs`, { kind: 'draft', target: 'requirements', specId: s.specId }),
  },
  'specs.agentJobs.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/agent-jobs`) },
  'specs.agentJobs.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/agent-jobs/${s.agentJobId}`) },
  // ACC-2 (the rest of its cases: src/specs/agent-jobs/__tests__/readiness.integration.ts)
  'specs.agentJobs.readiness': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/agent-readiness`) },
  // the scene's job is the owner's: its requester or a project Admin cancels it (a requester who is not an Admin: jobs.integration.ts)
  'specs.agentJobs.cancel': { action: 'project.manage', ok: 200, fresh: { agentJob: true }, call: (s, who) => api(who, 'POST', `${org()}/agent-jobs/${s.agentJobId}/cancel`) },
  // DBR-1.2's imported databases (the rest of their cases: src/specs/code-imports/__tests__/code-imports.integration.ts)
  'specs.codeImports.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-imports`) },
  'specs.codeImports.create': { action: 'repositories.manage', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/code-imports`, AN_EXPORT) },
  'specs.codeImports.addVersion': { action: 'repositories.manage', ok: 201, fresh: { codeImport: true }, call: (s, who) => api(who, 'POST', `${org()}/code-imports/${s.codeImportId}/versions`, AN_EXPORT) },
  'specs.codeImports.delete': { action: 'repositories.manage', ok: 204, fresh: { codeImport: true }, call: (s, who) => api(who, 'DELETE', `${org()}/code-imports/${s.codeImportId}`) },
  'specs.codeImports.get': { action: 'document.read', ok: 200, fresh: { codeImport: true }, call: (s, who) => api(who, 'GET', `${org()}/code-imports/${s.codeImportId}`) },
  'specs.codeImports.version': { action: 'document.read', ok: 200, fresh: { codeImport: true }, call: (s, who) => api(who, 'GET', `${org()}/code-imports/${s.codeImportId}/versions/1`) },
  'specs.codeImports.file': { action: 'document.read', ok: 200, fresh: { codeImport: true }, call: (s, who) => api(who, 'GET', `${org()}/code-imports/${s.codeImportId}/file?path=README.md`) },
  'specs.codeImports.changes': { action: 'document.read', ok: 200, fresh: { codeImport: true }, call: (s, who) => api(who, 'GET', `${org()}/code-imports/${s.codeImportId}/changes?from=1&to=1`) },
  'specs.codeImports.comparison': { action: 'document.read', ok: 200, fresh: { codeImport: true }, call: (s, who) => api(who, 'GET', `${org()}/code-imports/${s.codeImportId}/comparison`) },
  'specs.codeImports.compare': { action: 'document.read', ok: 202, fresh: { codeImport: true }, call: (s, who) => api(who, 'POST', `${org()}/code-imports/${s.codeImportId}/comparison`) },
  // SPC-08 checks (the rest of their cases: src/specs/__tests__/checks.integration.ts)
  // DSI-1's API contracts (the rest of their cases: src/specs/contracts/__tests__/contracts.integration.ts)
  'specs.contracts.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/contracts`) },
  'specs.contracts.ofProject': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/contracts`) },
  'specs.contracts.create': { action: 'document.edit', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/contracts`, { name: 'orders.yaml' }) },
  'specs.contracts.update': { action: 'document.edit', ok: 200, fresh: { contract: true }, call: (s, who) => api(who, 'PATCH', `${org()}/contracts/${s.contractId}`, { name: 'sales.yaml' }) },
  'specs.contracts.replace': { action: 'document.edit', ok: 200, fresh: { contract: true }, call: (s, who) => api(who, 'PUT', `${org()}/contracts/${s.contractId}/text`, { revision: 1, text: 'openapi: 3.1.0\ninfo: { title: Orders, version: "2" }\npaths: {}\n' }) },
  'specs.contracts.delete': { action: 'document.edit', ok: 204, fresh: { contract: true }, call: (s, who) => api(who, 'DELETE', `${org()}/contracts/${s.contractId}`) },
  'specs.contracts.compare': { action: 'document.read', ok: 200, fresh: { contract: true }, call: (s, who) => api(who, 'GET', `${org()}/contracts/${s.contractId}/compare?base=approved`) },
  // IMP-4: who calls the API of a contract (the rest of their cases: api-callers/__tests__/)
  'specs.apiCallers.get': { action: 'document.read', ok: 200, fresh: { apiCallers: true }, call: (s, who) => api(who, 'GET', `${org()}/contracts/${s.contractId}/callers`) },
  'specs.apiCallers.look': { action: 'document.edit', ok: 204, fresh: { apiCallers: true }, call: (s, who) => api(who, 'POST', `${org()}/contracts/${s.contractId}/callers/look`, {}) },
  // the checks of the file come after the right
  'specs.apiCallers.importLog': { action: 'document.edit', ok: 400, fresh: { apiCallers: true }, call: (s, who) => api(who, 'POST', `${org()}/contracts/${s.contractId}/callers/logs`, undefined, { 'content-type': 'text/csv' }) },
  'specs.apiCallers.deleteLog': { action: 'document.edit', ok: 204, fresh: { apiCallers: true }, call: (s, who) => api(who, 'DELETE', `${org()}/contracts/${s.contractId}/callers/logs/${s.apiCallers!.logId}`) },
  'specs.apiCallers.add': { action: 'document.edit', ok: 201, fresh: { apiCallers: true }, call: (s, who) => api(who, 'POST', `${org()}/contracts/${s.contractId}/callers/by-hand`, { name: 'Partner', contact: 'partner team', note: null, routes: [] }) },
  'specs.apiCallers.change': { action: 'document.edit', ok: 200, fresh: { apiCallers: true }, call: (s, who) => api(who, 'PUT', `${org()}/contracts/${s.contractId}/callers/by-hand/${s.apiCallers!.callerId}`, { name: 'Partner', contact: 'partner team', note: null, routes: ['GET /orders'] }) },
  'specs.apiCallers.remove': { action: 'document.edit', ok: 204, fresh: { apiCallers: true }, call: (s, who) => api(who, 'DELETE', `${org()}/contracts/${s.contractId}/callers/by-hand/${s.apiCallers!.callerId}`) },
  'specs.apiCallers.setPlan': { action: 'document.edit', ok: 200, fresh: { apiCallers: true }, call: (s, who) => api(who, 'PUT', `${org()}/contracts/${s.contractId}/plan`, { version: '2.0', due: '2027-06-01', told: ['partners'], note: null, changeIds: [] }) },
  'specs.apiCallers.deletePlan': { action: 'document.edit', ok: 204, fresh: { apiCallers: true }, call: (s, who) => api(who, 'DELETE', `${org()}/contracts/${s.contractId}/plan`) },
  'specs.impact.apis': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/impact/apis`) },
  // TRC-9: what waits for a person is theirs alone, whatever their role; who manages the project takes the mark off a document (here there is none: 409)
  'specs.heldTexts.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/held-texts`) },
  'specs.heldTexts.decide': {
    action: 'project.view',
    ok: 200,
    async call(s, who) {
      const id = Bun.randomUUIDv7()
      if (who) {
        await w.t.admin`
          insert into spec_held_texts (id, org_id, project_id, person_id, origin, caller, tool, content, file_ids, expires_at)
          values (${id}, ${A}, ${s.projectId}, ${who.userId}, 'program', 'token:x', 'add_comment', '{"arguments": {}}'::jsonb, array[gen_random_uuid()], now() + interval '30 days')`
      }
      return api(who, 'POST', `${org()}/spec-projects/${s.projectId}/held-texts/decide`, { ids: [id], choice: 'cancel' })
    },
  },
  'specs.documentMarks.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.documentIds[0]}/restricted-sources`) },
  'specs.documentMarks.remove': { action: 'project.manage', ok: 409, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.documentIds[0]}/restricted-sources/remove-mark`, { mark: 'a'.repeat(64), reason: 'Nothing of it is left' }) },
  'specs.checks.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/checks`) },
  'specs.document.checks': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/checks`) },
  'specs.traceability.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/traceability`) },
  // SPC-05: editing, deleting, resolving and reopening are the author's (the scene's thread is the caller's own); the
  // rest of the comment cases: src/specs/__tests__/comments.integration.ts
  'specs.comments.listThreads': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/comment-threads`) },
  'specs.comments.createThread': {
    action: 'document.comment',
    ok: 201,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/comment-threads`, { anchor: { type: 'document' }, body: 'Who signs this off?' }),
  },
  'specs.comments.reply': {
    action: 'document.comment',
    ok: 201,
    fresh: { thread: 'open' },
    call: (s, who) => api(who, 'POST', `${org()}/comment-threads/${s.threadId}/comments`, { body: 'The design review does.' }),
  },
  'specs.comments.edit': {
    action: 'document.comment',
    ok: 200,
    fresh: { thread: 'open' },
    call: (s, who) => api(who, 'PATCH', `${org()}/comments/${s.commentId}`, { body: 'Is this the final sign-in flow?' }),
  },
  'specs.comments.delete': { action: 'document.comment', ok: 200, fresh: { thread: 'open' }, call: (s, who) => api(who, 'DELETE', `${org()}/comments/${s.commentId}`) },
  'specs.comments.resolve': { action: 'document.comment', ok: 200, fresh: { thread: 'open' }, call: (s, who) => api(who, 'POST', `${org()}/comment-threads/${s.threadId}/resolve`) },
  'specs.comments.reopen': { action: 'document.comment', ok: 200, fresh: { thread: 'resolved' }, call: (s, who) => api(who, 'POST', `${org()}/comment-threads/${s.threadId}/reopen`) },
  'specs.comments.setAudience': { action: 'document.comment', ok: 200, fresh: { thread: 'open' }, call: (s, who) => api(who, 'PUT', `${org()}/comment-threads/${s.threadId}/audience`, { membersOnly: true }) },
  'specs.comments.setKind': { action: 'document.comment', ok: 200, fresh: { thread: 'open' }, call: (s, who) => api(who, 'PATCH', `${org()}/comment-threads/${s.threadId}`, { kind: 'missing' }) },
  'specs.comments.counts': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/comment-counts`) },
  'specs.comments.markRead': { action: 'document.read', ok: 204, fresh: { thread: 'open' }, call: (s, who) => api(who, 'POST', `${org()}/comment-threads/${s.threadId}/read`) },
  // SPC-07: approve, withdraw and Finish follow the default approval policy (owners and admins), reopen too
  'specs.approvals.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/approvals`) },
  'specs.approvals.candidates': { action: 'project.manage', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/approval-candidates`) },
  'specs.approvals.updatePolicy': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PATCH', `${org()}/specs/${s.specId}/approval-policy`, { blockOnOpenComments: true }) },
  'specs.phases.approve': {
    action: 'phase.approve',
    ok: 200,
    fresh: {},
    call: async (s, who) => {
      const [row] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s.requirementsId}`) as Array<{ revision: number }>
      return api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/approve`, { revision: row!.revision })
    },
  },
  'specs.phases.withdrawApproval': { action: 'phase.approve', ok: 200, fresh: { approval: 'own' }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/approvals/withdraw`) },
  'specs.phases.finish': { action: 'phase.approve', ok: 200, fresh: { approval: 'finishable' }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/finish`) },
  'specs.phases.reopen': { action: 'phase.reopen', ok: 200, fresh: { approval: 'approved' }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/reopen`, { reason: 'One more look' }) },
  'specs.phases.sendBack': { action: 'phase.approve', ok: 200, fresh: { approval: 'stepped' }, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/send-back`, { reason: 'Name the owner' }) },
  'specs.phases.requestReview': {
    action: 'document.edit',
    ok: 201,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/phases/requirements/review-requests`, { userIds: [P.owner.userId] }),
  },
  // SPC-10 work items: viewers read, editors write, admins delete, commenters comment (the rest of their cases:
  // src/specs/work-items/__tests__/work-items.integration.ts)
  'specs.workItems.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/work-items`) },
  'specs.workItems.create': { action: 'workItem.write', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/work-items`, { title: 'Reset a password', specId: s.specId }) },
  'specs.workItems.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}?include=brief`) },
  'specs.workItems.update': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: (s, who) => api(who, 'PATCH', `${org()}/work-items/${s.itemKey}`, { version: 1, priority: 'high' }) },
  'specs.workItems.cancel': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/cancel`, {}) },
  'specs.workItems.restore': { action: 'workItem.write', ok: 200, fresh: { workItems: 'canceled' }, call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.thirdKey}/restore`, {}) },
  'specs.workItems.delete': { action: 'workItem.delete', ok: 204, fresh: { workItems: true }, call: (s, who) => api(who, 'DELETE', `${org()}/work-items/${s.otherKey}`) },
  'specs.workItems.addDependency': {
    action: 'workItem.write',
    ok: 200,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/dependencies`, { waitsFor: s.thirdKey }),
  },
  'specs.workItems.removeDependency': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: (s, who) => api(who, 'DELETE', `${org()}/work-items/${s.otherKey}/dependencies/${s.itemKey}`) },
  'specs.workItems.addLink': {
    action: 'workItem.write',
    ok: 201,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/links`, { kind: 'thread', workspaceId: Bun.randomUUIDv7(), threadId: Bun.randomUUIDv7() }),
  },
  'specs.workItems.removeLink': { action: 'workItem.write', ok: 204, fresh: { workItems: true }, call: (s, who) => api(who, 'DELETE', `${org()}/work-items/${s.itemKey}/links/${s.linkId}`) },
  // WRK-3: a person ticks a line of Done when (the rest of its cases: src/testing/__tests__/line-tests.integration.ts); the scene's item has no such line
  'specs.workItems.tick': { action: 'workItem.write', ok: 409, call: (s, who) => api(who, 'PUT', `${org()}/work-items/${s.itemKey}/ticks`, { line: { criterion: null, text: 'No such line' }, ticked: true }) },
  // nothing changed for this item: it is answered as it is (work-items/__tests__/begun-with.integration.ts has the rest)
  'specs.workItems.stillFits': { action: 'workItem.write', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/still-fits`, { key: 'no-such-words' }) },
  // WI-3: the Context (the rest of its cases: src/specs/work-items/__tests__/context.integration.ts)
  'specs.workItems.context': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/context`) },
  'specs.workItems.addContext': {
    action: 'workItem.write',
    ok: 201,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/context`, { kind: 'document', targetId: s.designId }),
  },
  'specs.workItems.removeContext': {
    action: 'workItem.write',
    ok: 204,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'DELETE', `${org()}/work-items/${s.itemKey}/context/${s.contextLinkId}`),
  },
  'specs.workItems.contextTargets': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/context-targets?kind=document&q=design`) },
  // WI-4: a project's own statuses (each run on a fresh project: a replace leaves them customised, a reset not)
  'specs.workItemStatuses.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/work-item-statuses`) },
  'specs.workItemStatuses.replace': {
    action: 'project.manage',
    ok: 200,
    fresh: {},
    call: (s, who) =>
      api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/work-item-statuses`, {
        statuses: (['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const).map((category, i) => ({ name: category === 'in_review' ? 'QA' : `Step ${i}`, category, ...(i === 0 ? { isDefault: true } : {}) })),
      }),
  },
  'specs.workItemStatuses.reset': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/work-item-statuses`) },
  'specs.workItems.events': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/events`) },
  'specs.workItems.comments': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/comments`) },
  'specs.workItems.comment': { action: 'document.comment', ok: 201, fresh: { workItems: true }, call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/comments`, { body: 'Does this cover SSO?' }) },
  // SPC-10 M2: the scene's tasks.md has no task lines, so a generation makes nothing (the cases with lines: work-items.integration.ts)
  'specs.workItems.generate': { action: 'workItem.write', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/work-items/generate`) },
  'specs.workItems.plan': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/plan`) },
  'specs.workItems.epics': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/epics`) },
  // SPC-12 pull requests (the rest of their cases: src/specs/github/__tests__/pr-sync.integration.ts)
  'specs.workItems.pullRequests': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/pull-requests`) },
  // SPC-11: the views (a shared view is changed by its owner and the project's admins: `project.manage` here)
  'specs.workItems.groups': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/work-items/groups?groupBy=status`) },
  'specs.workItems.next': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/work-items/next`) },
  // CWK-7: the words that stand for the models of the organisation
  'specs.modelWords.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/model-words`) },
  'specs.workItems.export': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/work-items/export.csv?columns=key,title`) },
  // #1865: what a program changed without a press
  'specs.programWork.get': { action: 'workItem.write', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/program-work/${s.programLine}`) },
  'specs.programWork.takeBack': {
    action: 'workItem.write',
    ok: 200,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/program-work/${s.programLine}/take-back`, { until: new Date(w.clock.now).toISOString() }),
  },
  'specs.workItems.bulk': {
    action: 'workItem.write',
    ok: 200,
    fresh: { workItems: true },
    call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/work-items/bulk`, { items: [{ key: s.thirdKey, version: 1 }], set: { priority: 'high' } }),
  },
  'specs.workItems.move': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.thirdKey}/move`, { version: 1, status: 'in_progress', after: s.itemKey }) },
  'specs.workItems.myWork': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/work-items?assignee=none&limit=5`) },
  'specs.views.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/views`) },
  'specs.views.create': { action: 'project.view', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/views`, { name: 'Ready work', kind: 'table', query: { status: ['ready'] } }) },
  'specs.views.myWorkList': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/my-work/views`) },
  'specs.views.myWorkCreate': { action: 'org.read', ok: 201, call: (_s, who) => api(who, 'POST', `${org()}/my-work/views`, { name: 'Urgent', kind: 'table', query: { priority: ['urgent'] } }) },
  'specs.views.update': { action: 'project.manage', ok: 200, fresh: { views: true }, call: (s, who) => api(who, 'PATCH', `${org()}/views/${s.viewId}`, { name: 'Team board (Q1)' }) },
  'specs.views.delete': { action: 'project.manage', ok: 204, fresh: { views: true }, call: (s, who) => api(who, 'DELETE', `${org()}/views/${s.viewId}`) },
  'specs.phases.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/phases`) },
  'specs.phases.create': { action: 'workItem.write', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/phases`, { name: 'Launch' }) },
  'specs.phases.update': { action: 'workItem.write', ok: 200, fresh: { views: true }, call: (s, who) => api(who, 'PATCH', `${org()}/phases/${s.phaseId}`, { name: 'Beta 2' }) },
  'specs.phases.delete': { action: 'workItem.write', ok: 204, fresh: { views: true }, call: (s, who) => api(who, 'DELETE', `${org()}/phases/${s.phaseId}`) },
  // HND-02 cloud runs (the rest of their cases: test/handoff.integration.ts). The create's budget is above the maximum,
  // so a caller the matrix allows passes authorize() and gets 422 budget_invalid; nothing is written. A run is stopped
  // by the person who started it (the owner here), the workspace's owner or a project Admin: the Admin row. They stay
  // among the work item rows, so the kill switch test's last scene before the switch is not one with work items.
  'specs.cloudRuns.options': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/cloud-run-options`) },
  'specs.cloudRuns.create': {
    action: 'workItem.write',
    ok: 422,
    call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/cloud-runs`, { workspaceId: crypto.randomUUID(), repositoryId: crypto.randomUUID(), budgetUsd: 1_000_000 }),
  },
  'specs.cloudRuns.storyOptions': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/cloud-run-options`) },
  // no story of that name: a caller the matrix allows gets 400 and nothing is written
  'specs.cloudRuns.createForStories': {
    action: 'workItem.write',
    ok: 400,
    call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/cloud-runs`, { stories: ['no-story'], workspaceId: crypto.randomUUID(), repositoryId: crypto.randomUUID() }),
  },
  'specs.cloudRuns.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/cloud-runs`) },
  'specs.cloudRuns.get': { action: 'project.view', ok: 200, call: async (s, who) => api(who, 'GET', `${org()}/cloud-runs/${await aRun(s)}`) },
  // the scene's run has no film: a caller the matrix allows gets 404 (films, the picture of a pull request: test/handoff-films.integration.ts)
  'specs.cloudRuns.film': { action: 'project.view', ok: 404, call: async (s, who) => api(who, 'GET', `${org()}/cloud-runs/${await aRun(s)}/films/${crypto.randomUUID()}`) },
  'specs.cloudRuns.filmVideo': { action: 'project.view', ok: 404, call: async (s, who) => api(who, 'GET', `${org()}/cloud-runs/${await aRun(s)}/films/${crypto.randomUUID()}/video`) },
  'specs.cloudRuns.filmPicture': { action: 'project.view', ok: 404, call: async (s, who) => api(who, 'GET', `${org()}/cloud-runs/${await aRun(s)}/films/${crypto.randomUUID()}/pictures/0`) },
  // the scene's run still waits in the queue, which takes no change yet
  'specs.cloudRuns.askForChange': { action: 'workItem.write', ok: 409, call: async (s, who) => api(who, 'POST', `${org()}/cloud-runs/${await aRun(s)}/changes`, { text: 'Say which file is broken.' }) },
  // it does not wait for its AI model: it is answered as it is, and nothing is told
  'specs.cloudRuns.tryNow': { action: 'workItem.write', ok: 200, call: async (s, who) => api(who, 'POST', `${org()}/cloud-runs/${await aRun(s)}/try-now`) },
  'specs.cloudRuns.stop': { action: 'project.manage', ok: 200, fresh: { workItems: true }, call: async (s, who) => api(who, 'POST', `${org()}/cloud-runs/${await aRun(s)}/stop`) },
  // SAG-08 status proposals (the rest of their cases: src/specs/agent-jobs/__tests__/checks.integration.ts): a finished
  // check of the scene's spec with one open done proposal on its first item; each allowed caller decides a fresh one
  'specs.statusProposals.list': { action: 'project.view', ok: 200, fresh: { workItems: true }, call: async (s, who) => api(who, 'GET', `${org()}/agent-jobs/${(await aProposal(s)).jobId}/status-proposals`) },
  'specs.statusProposals.accept': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: async (s, who) => api(who, 'POST', `${org()}/status-proposals/${(await aProposal(s)).proposalId}/accept`) },
  'specs.statusProposals.reject': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: async (s, who) => api(who, 'POST', `${org()}/status-proposals/${(await aProposal(s)).proposalId}/reject`) },
  'specs.statusProposals.acceptAll': { action: 'workItem.write', ok: 200, fresh: { workItems: true }, call: async (s, who) => api(who, 'POST', `${org()}/agent-jobs/${(await aProposal(s)).jobId}/status-proposals/accept-all`) },
  'specs.projects.settings': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/settings`) },
  'specs.projects.updateSettings': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/settings`, { prSync: { commentOnPr: true } }) },
  // each scene has its own repository, so no re-scan waits for another's 10 minutes
  'specs.repositories.rescan': { action: 'repositories.manage', ok: 202, fresh: { repository: true }, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/repositories/${s.connectionId}/rescan`) },
  // SPC-06 versions (the rest of their cases: src/specs/versions/__tests__/versions.integration.ts)
  'specs.versions.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/versions`) },
  'specs.versions.create': { action: 'version.name', ok: 201, fresh: {}, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/versions`, { name: 'Before review' }) },
  'specs.versions.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/document-versions/${s.versionId}`) },
  'specs.versions.download': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/document-versions/${s.versionId}/download`) },
  'specs.versions.rename': { action: 'version.name', ok: 200, fresh: { version: true }, call: (s, who) => api(who, 'PATCH', `${org()}/document-versions/${s.versionId}`, { name: 'After review' }) },
  'specs.versions.timeline': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/versions`) },
  'specs.versions.compare': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/compare?from=${s.versionId}&to=current`) },
  // the scene's version holds the current text: the restore changes no word, and writes its versions
  'specs.versions.restore': {
    action: 'version.restore',
    ok: 200,
    fresh: { version: true },
    call: async (s, who) => api(who, 'POST', `${org()}/document-versions/${s.versionId}/restore`, { revision: await revisionOf(s.designId) }),
  },
  'specs.versions.restoreToPreview': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/restore-to?at=${new Date(w.clock.now).toISOString()}`) },
  'specs.versions.restoreTo': {
    action: 'version.restore',
    ok: 200,
    fresh: {},
    call: (s, who) => api(who, 'POST', `${org()}/specs/${s.specId}/restore-to`, { at: new Date(w.clock.now).toISOString(), revisions: {} }),
  },
  // SPC-13 (the export itself: src/specs/repo-sync/__tests__/export.integration.ts). This world has no GitHub App, so a
  // caller the matrix allows passes authorize() and gets 503 github_app_not_configured; nothing is written.
  'specs.exports.create': { action: 'repo.export', ok: 503, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/exports`, { repositoryId: crypto.randomUUID() }) },
  'specs.exports.get': { action: 'project.view', ok: 200, fresh: { repository: true }, call: async (s, who) => api(who, 'GET', `${org()}/spec-exports/${await anExport(s)}`) },
  'specs.archives.spec': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/archive.zip`) },
  // EDT-6: a page's documents as one Markdown file (its other cases: src/specs/repo-sync/__tests__/combined.integration.ts)
  'specs.downloads.combined': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/download/combined?module=requirements`) },
  // SGN-3: Word files (get and download are the person's who asked: src/specs/doc-files/__tests__/files.integration.ts) and
  // the organisation's template: an upload that is no Word file is refused, after the caller's role was checked
  'specs.documentFiles.createForDocument': { action: 'document.read', ok: 202, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.requirementsId}/files`, { format: 'docx' }) },
  'specs.documentFiles.create': { action: 'document.read', ok: 202, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/document-files`, { format: 'docx', of: { specId: s.specId } }) },
  // SGN-3.3: no Word file, and an item: src/specs/doc-files/__tests__/returned.integration.ts has the rest
  'specs.returnedFiles.read': { action: 'document.comment', ok: 422, call: (s, who) => api(who, 'POST', `${org()}/documents/${s.requirementsId}/returned-file`, undefined, { 'content-type': DOCX_CONTENT_TYPE }) },
  'specs.returnedFiles.add': {
    action: 'document.comment',
    ok: 200,
    call: (s, who) =>
      api(who, 'POST', `${org()}/documents/${s.requirementsId}/returned-items`, {
        items: [{ key: '1'.repeat(32), kind: 'comment', author: 'Ben Miller', at: null, text: 'From Word', words: '', answers: [], paragraph: null, anchor: null, threadId: null, as: 'comment' }],
      }),
  },
  'specs.wordTemplate.get': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/word-template`) },
  'specs.wordTemplate.put': { action: 'org.manage', ok: 422, call: (_s, who) => api(who, 'PUT', `${org()}/word-template?name=a.docx`, undefined, { 'content-type': DOCX_CONTENT_TYPE }) },
  'specs.wordTemplate.delete': { action: 'org.manage', ok: 204, call: (_s, who) => api(who, 'DELETE', `${org()}/word-template`) },
  'specs.archives.project': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/archive.zip`) },
  // the import (src/specs/repo-sync/__tests__/apply.integration.ts): preview and apply answer 503 here too
  'specs.imports.create': { action: 'repo.import', ok: 503, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/imports`, { repositoryId: crypto.randomUUID() }) },
  'specs.imports.get': { action: 'document.read', ok: 200, fresh: { repository: true }, call: async (s, who) => api(who, 'GET', `${org()}/spec-imports/${await anImport(s)}`) },
  'specs.imports.apply': { action: 'repo.import', ok: 503, fresh: { repository: true }, call: async (s, who) => api(who, 'POST', `${org()}/spec-imports/${await anImport(s)}/apply`, {}) },
  'specs.imports.discard': { action: 'repo.import', ok: 204, fresh: { repository: true }, call: async (s, who) => api(who, 'DELETE', `${org()}/spec-imports/${await anImport(s)}`) },
  'specs.repoStatus.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/specs/${s.specId}/repo-status`) },
  // SPC-17 (the uploads, refusals, limits and the sweep: attachments.integration.ts). An image of a document takes the
  // right to suggest; a file of an item may be deleted by those who write items (and its uploader for 24 hours).
  'specs.attachments.create': {
    action: 'document.suggest',
    ok: 201,
    call: (s, who) =>
      api(who, 'POST', `${org()}/spec-projects/${s.projectId}/attachments`, { targetType: 'document', targetId: s.designId, name: 'screenshot.png', contentType: 'image/png', sizeBytes: 64, sha256: 'a'.repeat(64) }),
  },
  'specs.attachments.read': { action: 'document.read', ok: 302, call: (s, who) => api(who, 'GET', `${org()}/attachments/${s.imageId}`) },
  'specs.attachments.info': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/attachments/${s.imageId}/info`) },
  'specs.attachments.html': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/attachments/${s.prototypeId}/html`) },
  'specs.attachments.delete': { action: 'workItem.write', ok: 204, fresh: { workItems: true, attachments: true }, call: (s, who) => api(who, 'DELETE', `${org()}/attachments/${s.itemFileId}`) },
  'specs.attachments.listForItem': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/attachments`) },
  // SAG-06 (the checks themselves, their skips, limits and GitHub writes: drift.integration.ts). Everyone who can see the
  // project reads its drift settings and checks; changing them and Retry are the project's Admins' and Owners'.
  'specs.drift.settings': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/drift/settings`) },
  'specs.drift.updateSettings': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}/drift/settings`, { comment: true }) },
  'specs.drift.checks': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/drift/checks`) },
  'specs.drift.retry': { action: 'project.manage', ok: 202, fresh: { repository: true }, call: async (s, who) => api(who, 'POST', `${org()}/drift-checks/${await aStaleDriftCheck(s)}/retry`, {}) },
  // SAG-02 (uploads, versions, search, limits and the specs.knowledge switch: src/knowledge/__tests__/knowledge-routes.integration.ts).
  // A project's files are read by everyone with a role on the project and changed by its Editors and above (the
  // workItem.write row); the organisation's own files are read by every member and changed by its Owners and Admins.
  'specs.knowledge.org.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/knowledge`) },
  'specs.knowledge.org.upload': { action: 'org.manage', ok: 201, call: (_s, who) => api(who, 'POST', `${org()}/knowledge`, knowledgeUpload()) },
  'specs.knowledge.org.added': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/knowledge-added?since=2026-01-01T00:00:00.000Z`) },
  'specs.knowledge.org.checkFiles': { action: 'org.manage', ok: 200, call: (_s, who) => api(who, 'POST', `${org()}/knowledge/check`, KNOWLEDGE_CHECK) },
  'specs.knowledge.org.createNote': {
    action: 'org.manage',
    ok: 201,
    call: (_s, who) => api(who, 'POST', `${org()}/knowledge/notes`, { name: `matrix-${nextKey()}.md`, markdown: '# Organisation note\n' }),
  },
  'specs.knowledge.project.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/knowledge`) },
  'specs.knowledge.project.upload': { action: 'workItem.write', ok: 201, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/knowledge`, knowledgeUpload()) },
  'specs.knowledge.project.added': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/knowledge-added?since=2026-01-01T00:00:00.000Z`) },
  'specs.knowledge.project.checkFiles': { action: 'workItem.write', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/knowledge/check`, KNOWLEDGE_CHECK) },
  'specs.knowledge.project.createNote': {
    action: 'workItem.write',
    ok: 201,
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/knowledge/notes`, { name: `matrix-${nextKey()}.md`, markdown: '# Project note\n' }),
  },
  // KB-2: folders are read where their files are read and changed by those who change those files: a project's by its
  // Editors and above, the organisation's by its Owners and Admins (names, levels, limits, the specs.knowledge_folders
  // switch and the organisation's folder roles: src/knowledge/__tests__/knowledge-folders.integration.ts)
  'specs.knowledge.org.folders.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/knowledge-folders`) },
  'specs.knowledge.org.folders.create': { action: 'org.manage', ok: 201, call: (_s, who) => api(who, 'POST', `${org()}/knowledge-folders`, { name: `matrix-${nextKey()}` }) },
  'specs.knowledge.project.folders.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/knowledge-folders`) },
  'specs.knowledge.project.folders.create': {
    action: 'workItem.write',
    ok: 201,
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/knowledge-folders`, { name: `matrix-${nextKey()}` }),
  },
  'specs.knowledge.folders.update': { action: 'workItem.write', ok: 200, call: async (s, who) => api(who, 'PATCH', `${org()}/knowledge-folders/${await aProjectFolder(s)}`, { name: `matrix-${nextKey()}` }) },
  'specs.knowledge.folders.delete': { action: 'workItem.write', ok: 204, call: async (s, who) => api(who, 'DELETE', `${org()}/knowledge-folders/${await aProjectFolder(s)}`) },
  // SRC-1: sources are read where their files are read and changed by those who change those files (tokens, their own
  // role, limits and the specs.knowledge_sources switch: src/knowledge/__tests__/knowledge-sources.integration.ts)
  'specs.knowledge.org.sources.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/knowledge-sources`) },
  'specs.knowledge.org.sources.create': { action: 'org.manage', ok: 201, call: (_s, who) => api(who, 'POST', `${org()}/knowledge-sources`, { name: `matrix-${nextKey()}` }) },
  'specs.knowledge.project.sources.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/knowledge-sources`) },
  'specs.knowledge.project.sources.create': {
    action: 'workItem.write',
    ok: 201,
    call: (s, who) => api(who, 'POST', `${org()}/spec-projects/${s.projectId}/knowledge-sources`, { name: `matrix-${nextKey()}` }),
  },
  'specs.knowledge.sources.update': {
    action: 'workItem.write',
    ok: 200,
    fresh: { knowledge: 'sourced' },
    call: (s, who) => api(who, 'PATCH', `${org()}/knowledge-sources/${s.knowledgeSourceId}`, { name: `matrix-${nextKey()}` }),
  },
  'specs.knowledge.sources.delete': { action: 'workItem.write', ok: 204, fresh: { knowledge: 'sourced' }, call: (s, who) => api(who, 'DELETE', `${org()}/knowledge-sources/${s.knowledgeSourceId}`) },
  'specs.knowledge.sources.seen': {
    action: 'workItem.write',
    ok: 200,
    fresh: { knowledge: 'sourced' },
    call: (s, who) => api(who, 'POST', `${org()}/knowledge-sources/${s.knowledgeSourceId}/seen`, { externalIds: [] }),
  },
  'specs.knowledge.sources.deleteFile': {
    action: 'workItem.write',
    ok: 204,
    fresh: { knowledge: 'sourced' },
    call: (s, who) => api(who, 'DELETE', `${org()}/knowledge-sources/${s.knowledgeSourceId}/files?externalId=original-1`),
  },
  'specs.knowledge.sources.notCopied': { action: 'workItem.write', ok: 200, fresh: { knowledge: 'connected' }, call: (s, who) => api(who, 'GET', `${org()}/knowledge-sources/${s.knowledgeSourceId}/not-copied`) },
  'specs.knowledge.sources.retry': { action: 'workItem.write', ok: 200, fresh: { knowledge: 'connected' }, call: (s, who) => api(who, 'POST', `${org()}/knowledge-sources/${s.knowledgeSourceId}/retry`) },
  'specs.knowledge.sources.withdrawal': {
    action: 'project.manage',
    ok: 200,
    fresh: { knowledge: 'connected' },
    call: (s, who) => api(who, 'POST', `${org()}/knowledge-sources/${s.knowledgeSourceId}/withdrawal`, { id: s.knowledgeSourceId, answer: 'keep' }),
  },
  'specs.knowledge.sources.sync': { action: 'workItem.write', ok: 200, fresh: { knowledge: 'connected' }, call: (s, who) => api(who, 'POST', `${org()}/knowledge-sources/${s.knowledgeSourceId}/sync`) },
  'specs.knowledge.completeUpload': { action: 'workItem.write', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/knowledge/${s.knowledgeFileId}/versions/1/complete`) },
  // EDT-7: a document's shares are its project's Owners' and Admins' (src/specs/__tests__/shares.integration.ts); every
  // member lists the documents shared with them
  'specs.shares.list': { action: 'members.manage', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.documentIds[0]}/shares`) },
  'specs.shares.put': {
    action: 'members.manage',
    ok: 200,
    fresh: {},
    call: (s, who) => api(who, 'PUT', `${org()}/documents/${s.documentIds[0]}/shares/${c.members.A.editor.userId}`, { role: 'commenter' }),
  },
  'specs.shares.remove': {
    action: 'members.manage',
    ok: 204,
    fresh: {},
    call: async (s, who) => {
      await w.t.admin`insert into spec_document_shares (org_id, project_id, document_id, user_id, role) values (${A}, ${s.projectId}, ${s.documentIds[0]}, ${c.members.A.editor.userId}, 'viewer') on conflict do nothing`
      return api(who, 'DELETE', `${org()}/documents/${s.documentIds[0]}/shares/${c.members.A.editor.userId}`)
    },
  },
  'specs.shares.mine': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/shared-documents`) },
  // SPC-14: every member may search; the search keeps to the projects they can view (search.integration.ts)
  // EAS-5: behind specs.full_depth (the rest: src/specs/search/everywhere/__tests__)
  'specs.search.everywhere': { action: 'org.read', ok: inDepth(200), call: (_s, who) => api(who, 'GET', `${org()}/specs-search/everywhere?q=matrix`) },
  'specs.search.code': { action: 'project.view', ok: inDepth(200), call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/code-search?q=matrix`) },
  'specs.search.query': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/specs-search?q=matrix`) },
  'specs.knowledge.search': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/knowledge/search?q=matrix`) },
  'specs.knowledge.get': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/knowledge/${s.knowledgeFileId}`) },
  'specs.knowledge.text': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/knowledge/${s.knowledgeFileId}/text`) },
  'specs.knowledge.quotes': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/knowledge/${s.knowledgeFileId}/quotes`) },
  'specs.knowledge.update': { action: 'workItem.write', ok: 200, fresh: { knowledge: true }, call: (s, who) => api(who, 'PATCH', `${org()}/knowledge/${s.knowledgeFileId}`, { name: 'renamed.md' }) },
  'specs.knowledge.delete': { action: 'workItem.write', ok: 204, fresh: { knowledge: true }, call: (s, who) => api(who, 'DELETE', `${org()}/knowledge/${s.knowledgeFileId}`) },
  'specs.knowledge.retry': { action: 'workItem.write', ok: 202, fresh: { knowledge: 'failed' }, call: (s, who) => api(who, 'POST', `${org()}/knowledge/${s.knowledgeFileId}/retry`, {}) },
  // DRD-13: a file that needs no password answers 409 to whoever may enter one (knowledge-passwords.integration.ts)
  'specs.knowledge.unlock': { action: 'workItem.write', ok: 409, call: (s, who) => api(who, 'POST', `${org()}/knowledge/${s.knowledgeFileId}/password`, { version: 1, password: 'maple' }) },
  'specs.knowledge.download': { action: 'project.view', ok: 302, call: (s, who) => api(who, 'GET', `${org()}/knowledge/${s.knowledgeFileId}/versions/1/download`) },
  // KB-1.3: the bytes of a version to show inline (its types, sizes and switch: knowledge-routes.integration.ts)
  'specs.knowledge.preview': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/knowledge/${s.knowledgeFileId}/versions/1/preview`) },
  // KB-3: opening a note in the editor takes reading it (the first open makes its document); the note of a knowledge
  // document is read as the document (knowledge-documents.integration.ts)
  'specs.knowledge.document': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'POST', `${org()}/knowledge/${s.knowledgeFileId}/document`) },
  'specs.knowledge.note': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.knowledgeDocumentId}/knowledge-note`) },
  // SAG-02 M3's links (src/knowledge/__tests__/knowledge-links.integration.ts): reading a target's links takes reading
  // the target; adding or removing one takes writing it (an item's workItem.write, a document's document.edit).
  'specs.knowledge.links.workItem.list': { action: 'project.view', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/work-items/${s.itemKey}/knowledge-links`) },
  'specs.knowledge.links.workItem.create': {
    action: 'workItem.write',
    ok: 201,
    fresh: { workItems: true, knowledge: true },
    call: (s, who) => api(who, 'POST', `${org()}/work-items/${s.itemKey}/knowledge-links`, { fileId: s.knowledgeFileId }),
  },
  'specs.knowledge.links.document.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/documents/${s.designId}/knowledge-links`) },
  'specs.knowledge.links.document.create': {
    action: 'document.edit',
    ok: 201,
    fresh: { knowledge: true },
    call: (s, who) => api(who, 'POST', `${org()}/documents/${s.designId}/knowledge-links`, { fileId: s.knowledgeFileId }),
  },
  'specs.knowledge.links.delete': { action: 'document.edit', ok: 204, fresh: { knowledge: 'linked' }, call: (s, who) => api(who, 'DELETE', `${org()}/knowledge-links/${s.knowledgeLinkId}`) },
  // DOC-5 (#702): a project's templates are read by everyone with a role on it and changed by its Admins and above; the
  // organisation's are read by every member and changed by its Owners and Admins (templates.integration.ts). The
  // organisation's reset follows its save, so no later scene's project copies a template.
  'specs.templates.list': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/templates`) },
  'specs.templates.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/templates/spec-requirements`) },
  'specs.templates.put': {
    action: 'project.manage',
    ok: 200,
    fresh: {},
    call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/templates/spec-requirements`, { markdown: '# {{title}}\n\n## Requirements\n' }),
  },
  'specs.templates.reset': { action: 'project.manage', ok: 204, fresh: {}, call: (s, who) => api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}/templates/spec-requirements`) },
  // GRN-9's writing standard: read by whoever may read the project's documents, saved by those who manage it. The save
  // writes the default standard, so no later scene sees a changed one.
  'specs.writingStandard.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/writing-standard`) },
  'specs.writingStandard.put': {
    action: 'project.manage',
    ok: 200,
    fresh: {},
    call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/writing-standard`, { requirementIds: 'numbered', terminology: false, behaviourRules: false }),
  },
  'specs.orgTemplates.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/spec-templates`) },
  'specs.orgTemplates.get': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/spec-templates/spec-design`) },
  'specs.orgTemplates.put': { action: 'org.manage', ok: 200, call: (_s, who) => api(who, 'PUT', `${org()}/spec-templates/spec-design`, { markdown: '# {{title}}\n\n## Design\n' }) },
  'specs.orgTemplates.reset': { action: 'org.manage', ok: 204, call: (_s, who) => api(who, 'DELETE', `${org()}/spec-templates/spec-design`) },
  // SGN-1: an organisation's approval templates as its document templates; a project's choice (Standard here, so no later
  // scene's spec starts with another policy) by those who manage it.
  'specs.approvalTemplates.list': { action: 'org.read', ok: 200, call: (_s, who) => api(who, 'GET', `${org()}/approval-templates`) },
  'specs.approvalTemplates.create': { action: 'org.manage', ok: 201, call: (_s, who) => api(who, 'POST', `${org()}/approval-templates`, { name: `By ${crypto.randomUUID()}`, policy: DEFAULT_APPROVAL_POLICY }) },
  'specs.approvalTemplates.update': { action: 'org.manage', ok: 200, call: async (_s, who) => api(who, 'PATCH', `${org()}/approval-templates/${await anApprovalTemplate()}`, { name: `By ${crypto.randomUUID()}` }) },
  'specs.approvalTemplates.delete': { action: 'org.manage', ok: 204, call: async (_s, who) => api(who, 'DELETE', `${org()}/approval-templates/${await anApprovalTemplate()}`) },
  'specs.approvalDefault.get': { action: 'document.read', ok: 200, call: (s, who) => api(who, 'GET', `${org()}/spec-projects/${s.projectId}/approval-default`) },
  'specs.approvalDefault.put': { action: 'project.manage', ok: 200, fresh: {}, call: (s, who) => api(who, 'PUT', `${org()}/spec-projects/${s.projectId}/approval-default`, { templateId: null }) },
}

/** An approval template of the organisation: a new one for each call, also while Specs is off (and then without an audit entry, which that test counts). */
async function anApprovalTemplate(): Promise<string> {
  const { userId } = c.members.A.owner
  const made = await w.t.db.withOrg(A, (tx) => createApprovalTemplate(tx, { ...sctx, audit: { record: async () => undefined } as unknown as SpecsContext['audit'] }, { userId, source: 'person' }, { name: `Template ${crypto.randomUUID()}`, policy: DEFAULT_APPROVAL_POLICY }), { userId })
  return made.id
}

const runs = new Map<string, Promise<string>>()
/** A queued cloud run of the scene's first item (HND-02), started by the owner in a workspace of theirs: one per item. */
function aRun(s: Scene): Promise<string> {
  const key = s.itemKey!
  let run = runs.get(key)
  if (!run) {
    run = (async () => {
      const repo = await aRepository()
      const ws = Bun.randomUUIDv7()
      const id = Bun.randomUUIDv7()
      const now = new Date(w.clock.now)
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
        values (${ws}, ${A}, ${`spc-run-${id.slice(-8)}`}, ${P.owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
      await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${ws}, ${A}, ${P.owner.userId}, 'owner', ${P.owner.userId}, ${now})`
      await w.t.admin`
        insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, updated_at)
        select ${id}, ${A}, ${s.projectId}, i.id, ${ws}, ${repo.id}, ${P.owner.userId}, 5, 'queued', ${now}, ${now}
        from work_items i where i.org_id = ${A} and i.project_id = ${s.projectId} and i.number = ${Number(key.split('-').pop())}`
      return id
    })()
    runs.set(key, run)
  }
  return run
}

const proposals = new Map<string, Promise<{ jobId: string; proposalId: string }>>()
/** SAG-08: a finished check of the scene's spec with an open done proposal on the scene's first item. */
function aProposal(s: Scene): Promise<{ jobId: string; proposalId: string }> {
  const key = s.itemKey!
  let made = proposals.get(key)
  if (!made) {
    made = (async () => {
      const jobId = Bun.randomUUIDv7()
      const proposalId = Bun.randomUUIDv7()
      const commit = 'b'.repeat(40)
      const now = new Date(w.clock.now)
      await w.t.admin`
        insert into agent_jobs (id, org_id, project_id, spec_id, kind, source, requested_by, status, base_versions, max_cost_usd, base_commit, created_at, finished_at)
        values (${jobId}, ${A}, ${s.projectId}, ${s.specId}, 'check_against_code', 'person', ${P.owner.userId}, 'succeeded', '[]'::jsonb, 1, ${commit}, ${now}, ${now})`
      await w.t.admin`
        insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit, created_at)
        select ${proposalId}, ${A}, ${jobId}, i.id, i.version, 'done', 'done', 'The code implements it.', ${commit}, ${now}
        from work_items i where i.org_id = ${A} and i.project_id = ${s.projectId} and i.number = ${Number(key.split('-').pop())}`
      return { jobId, proposalId }
    })()
    proposals.set(key, made)
  }
  return made
}

/** A previewed import of the scene's repository with nothing to apply (SPC-13). */
async function anImport(s: Scene): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_imports (id, org_id, project_id, repository_id, ref, commit_sha, created_by)
    values (${id}, ${A}, ${s.projectId}, ${s.connectionId}, 'main', ${'a'.repeat(40)}, ${P.owner.userId})`
  return id
}

/** A completed drift check of the scene's repository whose GitHub write failed (SAG-06), as the write job leaves it; a new head each call. */
/** KB-2: an empty folder of the scene's project, made for one call (a delete takes it away). */
async function aProjectFolder(s: Scene): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${id}, ${A}, ${s.projectId}, ${`matrix-folder-${id}`}, ${P.owner.userId})`
  return id
}

async function aStaleDriftCheck(s: Scene): Promise<string> {
  const id = Bun.randomUUIDv7()
  const [link] = (await w.t.admin`select git_repository_id from spec_project_repositories where id = ${s.connectionId}`) as Array<{ git_repository_id: string }>
  await w.t.admin`insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, stale_from, github_error, conclusion,
      repository_private, requested_by, delivery_id, completed_at)
    values (${id}, ${A}, ${s.projectId}, ${link!.git_repository_id}, 7, ${`${id.replaceAll('-', '')}${'b'.repeat(8)}`}, 'main', 'stale', 'completed', 'github_unavailable', 'success',
      true, ${P.owner.userId}, ${`matrix-${id}`}, now())`
  return id
}

/** A failed export of the scene's project to its repository (SPC-13), as the export writes it. */
async function anExport(s: Scene): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_exports (id, org_id, project_id, repository_id, base_branch, status, error, finished_at, created_by)
    values (${id}, ${A}, ${s.projectId}, ${s.connectionId}, 'main', 'failed', 'repository_changed', now(), ${P.owner.userId})`
  return id
}

/** The document's current revision (a restore names the one the person saw). */
/** The design writing rules' version one above the shipped one (SSK-2.2 shipped 2). */
const DESIGN_NEWER = BUILTIN_SKILLS.find((skill) => skill.source === 'writing-rules/design')!.version + 1
/**
 * SSK-3.1: the shipped catalogue with the design writing rules one version newer ({@link DESIGN_NEWER}) and a skill
 * of the test's own, `builtin/test-phase-plan`, no project has yet, for the length of one call: what Update, Keep mine
 * and Add built-in skill need to answer 200 and 201.
 */
const NEWER_BUILTINS: readonly BuiltinSkill[] = [
  ...BUILTIN_SKILLS.map((skill) => (skill.source === 'writing-rules/design' ? { ...skill, version: DESIGN_NEWER } : skill)),
  {
    source: 'builtin/test-phase-plan',
    name: 'test-phase-plan',
    title: 'Test phase plan',
    description: 'Use when the team asks for a plan of the next phase.',
    category: 'work_items',
    version: 1,
    protected: false,
    markdown: '---\nname: test-phase-plan\ndescription: "Use when the team asks for a plan of the next phase."\ncategory: work_items\n---\n\n# Test phase plan\n\nPlan the next phase in steps.\n',
  },
]
async function withNewerBuiltins(call: () => Promise<Answer>): Promise<Answer> {
  useCatalogueForTests(NEWER_BUILTINS)
  try {
    return await call()
  } finally {
    useCatalogueForTests(null)
  }
}
let librarySkillOnce: Promise<string> | null = null
/**
 * SSK-4: a Specs agent skill of A's library with two approved versions (the second adds a step), published by A's owner
 * through the service once for the file: its id.
 */
function specsLibrarySkill(): Promise<string> {
  librarySkillOnce ??= (async () => {
    const env: LibraryEnv = {
      db: w.t.db,
      objects: w.deps.objects,
      audit: w.deps.auditSink,
      notifier: w.deps.notifier,
      metrics: { publish: w.deps.metrics.skillsLibraryPublish, bundleBytes: w.deps.metrics.skillsLibraryBundleBytes },
      log: w.deps.logger,
    }
    const actor = { userId: P.owner.userId, reviewer: true, auditActor: { type: 'user' as const, id: P.owner.userId }, meta: { requestId: null, ip: null, userAgent: null } }
    const md = (steps: string) => `---\nname: matrix-library-skill\ndescription: "Use when wording API errors."\ncategory: design\n---\n\n# Matrix library skill\n\n${steps}\n`
    let skillId = ''
    for (const steps of ['Step one.', 'Step one.\n\nStep two.']) {
      const tar = packLibraryBundle('matrix-library-skill', [{ path: 'SKILL.md', bytes: new TextEncoder().encode(md(steps)) }])
      skillId = (await publishVersion(env, actor, { orgId: A, tar, from: { kind: 'specs_project', source: 'project' }, target: 'specs_agent' })).skill.id
    }
    await w.t.admin`update library_skill_versions set review = 'approved', reviewed_at = now() where skill_id = ${skillId}`
    return skillId
  })()
  return librarySkillOnce
}
/** SSK-4: the project's copy of {@link specsLibrarySkill} at the newest text, holding version 1 (so 2 is offered), and its revision. */
async function libraryCopyOf(projectId: string): Promise<{ id: string; revision: number }> {
  const doc = await addLibrarySkill({ db: w.t.db, objects: w.deps.objects, specs: sctx }, { userId: P.owner.userId, source: 'person' }, A, projectId, await specsLibrarySkill())
  await w.t.admin`update spec_documents set skill_source_version = 1 where id = ${doc.id}`
  return { id: doc.id, revision: doc.revision }
}
/** The project's copy of the design writing rules, and its revision. */
const designRulesOf = async (projectId: string) =>
  ((await w.t.admin`select id, revision::int as revision from spec_documents where project_id = ${projectId} and skill_source = 'writing-rules/design'`) as Array<{ id: string; revision: number }>)[0]!

const revisionOf = async (documentId: string) => ((await w.t.admin`select revision::int as r from spec_documents where id = ${documentId}`) as Array<{ r: number }>)[0]!.r

/** The status the matrix says `caller` gets on a route. */
function expectedStatus(route: RouteCase, caller: Caller): number {
  if (caller === 'anonymous') return 401
  if (caller === 'outsider') return 404
  if (route.action === 'org.read') return route.ok
  if (route.action === 'project.create') return FIXTURE_ROLES[caller].orgRole === 'viewer' ? 403 : route.ok
  if (route.action === 'org.manage') return FIXTURE_ROLES[caller].orgRole === 'owner' || FIXTURE_ROLES[caller].orgRole === 'admin' ? route.ok : 403
  // SPJ-1, KNW-6: any role on the project, and an organisation role that may create projects
  if (route.action === 'project.copy' || route.action === 'project.keep') return !FIXTURE_EFFECTIVE_ROLES[caller] ? 404 : FIXTURE_ROLES[caller].orgRole === 'viewer' ? 403 : route.ok
  const role = FIXTURE_EFFECTIVE_ROLES[caller]
  if (!role) return 404
  return specsActionsOf(role, FIXTURE_ROLES[caller].orgRole).includes(route.action) ? route.ok : 403
}

describe('the permission matrix over HTTP', () => {
  test('every specs route is in the matrix', async () => {
    const { SPECS_MAP_WORD_ROUTES, SPECS_PAGE_TAKE_ROUTES, SPECS_SENT_PAGE_ROUTES, SPECS_DEPTH_ROUTES, SPECS_SEVERAL_ANSWERS_ROUTES, SPECS_REQUIREMENT_CASE_ROUTES, SPECS_SUMMARY_ROUTES, SPECS_DRAWING_ROUTES, SPECS_FEEDBACK_MAIL_ROUTES, SPECS_OFFER_ROUTES, SPECS_SKILL_PROPOSAL_ROUTES, SPECS_FEEDBACK_SENDER_ROUTES, SPECS_FEEDBACK_ALARM_ROUTES, SPECS_AUTOMATION_OVERVIEW_ROUTES, SPECS_AUTOMATION_OFFER_ROUTES, SPECS_OLD_SYSTEM_ROUTES, SPECS_CODE_SORTS_ROUTES, SPECS_PAST_WORK_ROUTES, SPECS_RULE_REASONS_ROUTES, SPECS_RULE_VERDICT_ROUTES, SPECS_RULE_SAMPLE_ROUTES, SPECS_WORD_CHANGE_ROUTES, SPECS_VALUE_CHANGE_ROUTES, SPECS_OUTSIDE_ACTION_ROUTES, SPECS_OLD_SYSTEM_FILE_ROUTES, SPECS_AUTOMATION_NOTE_ROUTES, SPECS_THEME_VERDICT_ROUTES, SPECS_THEME_ANSWER_ROUTES, SPECS_CONTENTS_ROUTES, KNOWLEDGE_THREAD_ROUTES, KNOWLEDGE_MAIL_ROUTES, KNOWLEDGE_SHARED_ROUTES, GUEST_ROUTES, KNOWLEDGE_REMOVAL_ROUTES, ROUTES, SPECS_AGENT_CHAT_ROUTES, SPECS_PAGES_TO_TAKE_ROUTES, SPECS_AREA_ROUTES, SPECS_AUTOMATIONS_ROUTES, SPECS_COMPARISON_ROUTES, SPECS_CONTROL_ROUTES, SPECS_CLOSING_ROUTES, SPECS_RETIREMENT_ROUTES, SPECS_DEMAND_ROUTES, SPECS_DEPUTY_ROUTES, SPECS_FEEDBACK_ROUTES, SPECS_FINDING_ROUTES, SPECS_FORK_ROUTES, SPECS_MEASUREMENT_ROUTES, SPECS_RESULT_ROUTES, SPECS_PLATFORM_ROUTES, SPECS_SHARED_REQUIREMENT_ROUTES, SPECS_TEST_DATA_ROUTES, SPECS_SIGNATURE_ROUTES, SPECS_MIGRATION_ROUTES, SPECS_PRODUCT_MERGE_ROUTES, SPECS_PROGRAMME_ROUTES, SPECS_PROJECT_REQUEST_ROUTES, SPECS_PARITY_ROUTES, SPECS_TRANSITION_ROUTES, SPECS_CUTOVER_ROUTES, SPECS_RECOVERY_ROUTES, SPECS_RECOVERY_TREE_ROUTES, SPECS_RECOVERY_REPORT_ROUTES, SPECS_RECOVERY_WORK_ROUTES, SPECS_RECHECK_ROUTES, SPECS_QUALITY_ROUTES, SPECS_PAST_VERSION_ROUTES, SPECS_RELEASES_ROUTES, SPECS_REPOSITORY_TEMPLATE_ROUTES, SPECS_STANDARDS_ROUTES, SPECS_TERM_ROUTES, SPECS_RULE_TESTS_ROUTES, SPECS_AI_TEST_ROUTES, SPECS_TESTS_ROUTES, SPECS_LINE_TEST_ROUTES, SPECS_THEME_CASES_ROUTES, SPECS_SYSTEMS_ROUTES, SPECS_TICKET_LEVELS_ROUTES, SPECS_TICKET_FIELDS_ROUTES, SPECS_PARITY_RUN_ROUTES, SPECS_TOPIC_ROUTES, SPECS_PLACE_ROUTES, SPECS_PROGRAMME_RELEASE_ROUTES, SPECS_QUESTION_SET_ROUTES, SPECS_GOALS_ROUTES, SPECS_SCOPE_ROUTES, SPECS_VARIANT_ROUTES, SPECS_OLD_SPECS_ROUTES } = await import('@nexgile/platform-client')
    // the collaboration socket is a WebSocket route (its refusals are in src/specs/collab/__tests__/collab.integration.ts);
    // SAG-05's feedback routes take PLT-04's feedback.* actions, with their own matrix (src/feedback/__tests__/feedback.integration.ts);
    // SAG-04's automation routes take the automations.* actions, with their own (src/automations/__tests__/automations.integration.ts);
    // TST-1's test case routes take the tests.* actions, with their own (src/testing/__tests__/test-cases.integration.ts);
    // SCP-4's release routes take the releases.* actions, with their own (src/specs/releases/__tests__/releases.integration.ts);
    // SAG-09's agent chats are personal: any member who may view the project starts one, and only that person reads or
    // changes it, so another member, an admin and another organisation get 404, a viewer may not apply a proposal, and
    // signed out is 401 (src/specs/agent-chat/__tests__/chat.integration.ts, and turns.integration.ts for the answer stream)
    expect(Object.keys(MATRIX).sort()).toEqual(
      Object.keys(ROUTES)
        .filter(
          (id) =>
            id.startsWith('specs.') &&
            id !== 'specs.collab.socket' &&
            // EDT-7: one document shared with the caller answers 200 to whoever it is shared with (any project role or
            // none) and 404 to everyone else, so no project role decides it (src/specs/__tests__/shares.integration.ts)
            id !== 'specs.shares.mineGet' &&
            // SGN-3: a made file is its person's, whatever their role (src/specs/doc-files/__tests__/files.integration.ts)
            id !== 'specs.documentFiles.get' &&
            id !== 'specs.documentFiles.download' &&
            // DBR-1.2: a runner's Git has a token of its workspace and no person (src/specs/code-imports/__tests__/code-imports.integration.ts)
            !id.startsWith('specs.codeImports.git.') &&
            // RPO-17: a folder of code comes in parts, with its own role test (src/specs/code-imports/__tests__/code-uploads.integration.ts)
            !id.startsWith('specs.codeUploads.') &&
            // DSI-6: the decision about a file's personal data, with its own (src/knowledge/__tests__/personal-data.integration.ts)
            !id.startsWith('specs.knowledge.personalData.') &&
            // DRD-8: the pictures of a file, with their own (src/knowledge/__tests__/knowledge-pictures.integration.ts)
            !id.startsWith('specs.knowledge.pictures.') &&
            // DRD-5.3: the text read on scanned pages, with its own (src/knowledge/__tests__/recognise-job.integration.ts)
            !id.startsWith('specs.knowledge.pages.') &&
            // DRD-14: a recording and who speaks in it, with their own (src/knowledge/__tests__/knowledge-recordings.integration.ts)
            !id.startsWith('specs.knowledge.speakers.') &&
            !id.startsWith('specs.knowledge.recording.') &&
            // BTN-3: the address that messages are forwarded to, with its own (src/feedback/mail/__tests__/feedback-mail.integration.ts)
            !id.startsWith('specs.feedbackMail.') &&
            // KNW-3: a person's private area, with their own (src/specs/private-areas/__tests__/publish.integration.ts)
            !id.startsWith('specs.knowledge.private.') &&
            // KNW-2: pages inside pages, with their own (src/knowledge/tree/__tests__/tree.integration.ts)
            !id.startsWith('specs.knowledge.tree.') &&
            // TIM-4: who has a workspace, behind specs.full_depth, with its own (src/modules/runners/line/__tests__/who.integration.ts)
            id !== 'specs.projects.workspaceLine' &&
            // REG-2: the near-copies of files, with their own (src/knowledge/copies/__tests__/copies.integration.ts)
            !id.includes('.copies.') &&
            // REG-3: what state a file is in, with its own (src/knowledge/states/__tests__/states.integration.ts)
            id !== 'specs.knowledge.state.set' &&
            // SRC-16: how much a file counts, with its own (src/knowledge/trust/__tests__/trust.integration.ts)
            id !== 'specs.knowledge.trust.set' &&
            // SRC-15: the rules of confidentiality labels, and the label of a file, with their own (src/knowledge/labels/__tests__/labels.integration.ts)
            !id.startsWith('specs.knowledgeLabels.') &&
            // TRC-3: a file is withdrawn by hand, with its own (src/knowledge/withdrawals/__tests__/withdrawals.integration.ts)
            id !== 'specs.knowledge.withdrawal.set' &&
            // TRC-5: who keeps a file, with its own (src/knowledge/owners/__tests__/owners.integration.ts)
            id !== 'specs.knowledge.owner.set' &&
            // TRC-4: from which and until which day a file holds, with its own (src/knowledge/validity/__tests__/validity.integration.ts)
            id !== 'specs.knowledge.validity.set' &&
            // TRC-2: two versions of a file, for who may open it (src/specs/source-changes/__tests__/to-check.integration.ts)
            id !== 'specs.knowledge.versions.compare' &&
            // SRC-2: connections are of the organisation's Owners and Admins (src/knowledge/__tests__/knowledge-connections.integration.ts)
            !id.startsWith('specs.knowledgeConnections.') &&
            // JSY-1.1: Jira projects are chosen by the organisation's Owners and Admins, with its own (src/trackers/__tests__/trackers.integration.ts)
            !id.startsWith('specs.trackers.') &&
            // JSY-2.1: and so is keeping one in step (src/trackers/sync/__tests__/sync.integration.ts)
            !id.startsWith('specs.trackerSync.') &&
            // JSY-2.2: sending to Jira, and tickets for work items (src/trackers/send/__tests__/making.integration.ts)
            !id.startsWith('specs.trackerSending.') &&
            // DSI-5: files in Figma are chosen by the organisation's Owners and Admins, with its own (src/specs/frames/__tests__/frames.integration.ts)
            !id.startsWith('specs.figma.') &&
            // SRC-17: places to publish to are of the organisation's Owners and Admins, and publishing has its own (src/specs/publishing/__tests__/publishing.integration.ts)
            !/^specs\.(publishTargets|publishing|publication)\./.test(id) &&
            !['specs.workItems.makeTicket', 'specs.workItems.retryTicket', 'specs.workItems.ticketTargets'].includes(id) &&
            // the tickets of a whole spec, with their own (src/trackers/levels/__tests__/levels.integration.ts)
            !(id in SPECS_TICKET_LEVELS_ROUTES) && !(id in SPECS_TICKET_FIELDS_ROUTES) &&
            // the systems that a project's agent asks, with their own (src/knowledge/__tests__/connected-systems.integration.ts, connected-system-people.integration.ts)
            !(id in SPECS_SYSTEMS_ROUTES) &&
            // KNW-6: a person's own sign-in where their meetings are belongs to no project (src/knowledge/meetings/__tests__/arriving-meetings-choices.integration.ts)
            !['specs.arrivals.signIn', 'specs.arrivals.disconnect'].includes(id) &&
            !(id in SPECS_FEEDBACK_ROUTES) &&
            // SCP-8: business cases take the feedback.* actions, with their own (src/feedback/__tests__/theme-cases.integration.ts)
            !(id in SPECS_THEME_CASES_ROUTES) &&
            // BTN-1: a customer's own application, with who may set a sender up (src/feedback/__tests__/send.integration.ts)
            !(id in SPECS_FEEDBACK_SENDER_ROUTES) &&
            // BTN-4: a project's monitoring, with who may set its address up (src/feedback/alarms/__tests__/alarms.integration.ts)
            !(id in SPECS_FEEDBACK_ALARM_ROUTES) &&
            // BTN-3's address for emails: who may see it and make it (src/feedback/mail/__tests__/feedback-mail.integration.ts)
            !(id in SPECS_FEEDBACK_MAIL_ROUTES) &&
            // FDB-1: whether a theme is true and big enough, with its own (src/feedback/__tests__/theme-verdicts.integration.ts)
            !(id in SPECS_THEME_VERDICT_ROUTES) &&
            // FDB-2: what should happen with a theme, with its own (src/feedback/__tests__/theme-answers.integration.ts)
            !(id in SPECS_THEME_ANSWER_ROUTES) &&
            // IMP-10: a security finding is its people's, whatever their project role (src/specs/__tests__/findings.integration.ts)
            !(id in SPECS_FINDING_ROUTES) &&
            // DSI-4: the terms of a project and of its organisation, with their own (src/specs/__tests__/terms.integration.ts)
            !(id in SPECS_TERM_ROUTES) &&
            !(id in SPECS_MAP_WORD_ROUTES) &&
            // SCP-5: the organisation's entries of the quality targets, with their own (src/specs/__tests__/quality.integration.ts)
            !(id in SPECS_QUALITY_ROUTES) &&
            // SCP-1: the lists of demands, with their own (src/specs/demands/__tests__/demands.integration.ts);
            // SCP-2: who a list is for, and what stands outside a contract (contract-scope.integration.ts beside it)
            !(id in SPECS_DEMAND_ROUTES) &&
            // SCP-7: the controls of a regulation, with their own (src/specs/controls/__tests__/controls.integration.ts)
            !(id in SPECS_CONTROL_ROUTES) &&
            // SCP-12: the topics of a project and the organisation's own, with their own (src/specs/topics/__tests__/topics.integration.ts)
            !(id in SPECS_TOPIC_ROUTES) &&
            // DPH-3: the cases that every requirement goes through, with their own (src/specs/requirement-cases/__tests__/requirement-cases.integration.ts)
            !(id in SPECS_REQUIREMENT_CASE_ROUTES) &&
            // DPH-5: depth/__tests__/checks.integration.ts
            !(id in SPECS_DEPTH_ROUTES) &&
            // NXT-2: several-answers/__tests__/several-answers.integration.ts
            !(id in SPECS_SEVERAL_ANSWERS_ROUTES) &&
            // SCP-11: what a requirement is worth and what fits, with their own (src/specs/scope/__tests__/scope.integration.ts)
            !(id in SPECS_SCOPE_ROUTES) &&
            // SCP-14: the goals of a project and what serves them, with their own (src/specs/goals/__tests__/goals.integration.ts)
            !(id in SPECS_GOALS_ROUTES) &&
            // SCP-10: the variants of a project, with their own (src/specs/variants/__tests__/variants.integration.ts)
            !(id in SPECS_VARIANT_ROUTES) &&
            // SCP-6: questions for each role, with their own (src/specs/question-sets/__tests__/question-sets.integration.ts)
            !(id in SPECS_QUESTION_SET_ROUTES) &&
            // DSI-2: the company's standards, whose rules belong to people of the organisation (src/standards/__tests__/standards.integration.ts)
            !(id in SPECS_STANDARDS_ROUTES) &&
            // JSY-5: the history from before Nexgile, with its own (src/specs/past-versions/__tests__/past-versions.integration.ts)
            !(id in SPECS_PAST_VERSION_ROUTES) &&
            // SGN-5: who answers a request depends on the side and the person a project names (src/specs/__tests__/project-requests.integration.ts)
            !(id in SPECS_PROJECT_REQUEST_ROUTES) &&
            // SGN-2: what a project's Owners and Admins do about guests, with their own (src/specs/__tests__/guests.integration.ts)
            !(id in GUEST_ROUTES) &&
            // SGN-8: whose deputy somebody may set depends on the person who is away, with its own (src/specs/deputies/__tests__/deputies.integration.ts)
            !(id in SPECS_DEPUTY_ROUTES) &&
            // SGN-4: programmes, whose people and whose projects' people have different rights, with their own table (src/specs/programmes/__tests__/programmes.integration.ts)
            !(id in SPECS_PROGRAMME_ROUTES) &&
            // SGN-4.2: their releases and weekly pages, with theirs (src/specs/programmes/__tests__/programme-releases.integration.ts)
            !(id in SPECS_PROGRAMME_RELEASE_ROUTES) &&
            // SGN-7: a role on a part of a project, with their own (src/specs/areas/__tests__/areas.integration.ts)
            !(id in SPECS_AREA_ROUTES) &&
            // RPL-2: the rehearsals of a spec that moves data, with their own (src/specs/__tests__/rehearsals.integration.ts)
            !(id in SPECS_MIGRATION_ROUTES) &&
            // SCP-9: the organisation's repository templates and the repositories started from them, with their own (src/specs/__tests__/repository-templates.integration.ts)
            !(id in SPECS_REPOSITORY_TEMPLATE_ROUTES) &&
            // RPL-1: a parity plan is between two projects, and the roles on both decide (src/specs/__tests__/parity.integration.ts)
            !(id in SPECS_PARITY_ROUTES) &&
            // RPL-5's have their own role test (cutover.integration.ts)
            !(id in SPECS_CUTOVER_ROUTES) &&
            // RPO-7's too (recovery-runs.integration.ts)
            !(id in SPECS_RECOVERY_ROUTES) &&
            // WHL-2's tree of a whole product too (recovery-tree.integration.ts)
            !(id in SPECS_RECOVERY_TREE_ROUTES) &&
            // WHL-5's report of a run too (recovery-report.integration.ts)
            !(id in SPECS_RECOVERY_REPORT_ROUTES) &&
            // WHL-4's run while it works too (recovery-work.integration.ts)
            !(id in SPECS_RECOVERY_WORK_ROUTES) &&
            // RPO-16's are of several projects, with their own role test (comparisons.integration.ts)
            !(id in SPECS_COMPARISON_ROUTES) &&
            // RUL-7's have their own role test (rechecks.integration.ts)
            !(id in SPECS_RECHECK_ROUTES) &&
            // RUL-9's have their own role test (old-specs.integration.ts)
            !(id in SPECS_OLD_SPECS_ROUTES) &&
            // OLD-2's too (code-sorts.integration.ts)
            !(id in SPECS_CODE_SORTS_ROUTES) &&
            // PAS-1's too (past-work.integration.ts)
            !(id in SPECS_PAST_WORK_ROUTES) &&
            // SOU-5's too (rule-reasons.integration.ts)
            !(id in SPECS_RULE_REASONS_ROUTES) &&
            // RVW-4: what a finding offers is a suggestion on the document, with its own (finding-offers.integration.ts)
            !(id in SPECS_OFFER_ROUTES) &&
            // OLD-3's too (rule-verdicts.integration.ts)
            !(id in SPECS_RULE_VERDICT_ROUTES) &&
            // OLD-5: who draws a sample and who was asked to grade it, with its own (src/specs/rule-samples/__tests__/rule-samples.integration.ts)
            !(id in SPECS_RULE_SAMPLE_ROUTES) &&
            // OLD-6's too (src/specs/word-changes/__tests__/word-changes.integration.ts)
            !(id in SPECS_WORD_CHANGE_ROUTES) &&
            !(id in SPECS_VALUE_CHANGE_ROUTES) &&
            // NXT-1's too: a yes also needs an account over there (src/specs/outside-actions/__tests__/outside-actions.integration.ts)
            !(id in SPECS_OUTSIDE_ACTION_ROUTES) &&
            // OLD-7's too: what is in the files decides who gets them (src/specs/old-system-files/__tests__/old-system-files.integration.ts)
            !(id in SPECS_OLD_SYSTEM_FILE_ROUTES) &&
            // OLD-1's too (old-system.integration.ts)
            !(id in SPECS_OLD_SYSTEM_ROUTES) &&
            // CWK-5: a public address of a picture, and a link that names no organisation, with their own (test/handoff-films.integration.ts)
            !['specs.cloudRuns.publicPicture', 'specs.cloudRuns.find'].includes(id) &&
            // LRN-1's have their own role test (src/automations/__tests__/overview.integration.ts)
            !(id in SPECS_AUTOMATION_OVERVIEW_ROUTES) &&
            // SWI-1's too (src/automations/offers/__tests__/offers.integration.ts)
            !(id in SPECS_AUTOMATION_OFFER_ROUTES) &&
            // KNW-5's have their own role test, with guests and a person's draft (drawings.integration.ts)
            !(id in SPECS_DRAWING_ROUTES) &&
            // PGE-7's too (summaries/__tests__/summaries.integration.ts)
            !(id in SPECS_SUMMARY_ROUTES) &&
            // OLD-8's too, with an API token (src/testing/test-data/__tests__/test-data.integration.ts)
            !(id in SPECS_TEST_DATA_ROUTES) &&
            !(id in SPECS_FORK_ROUTES) &&
            // SRC-19's are for the organisation's Owners and Admins (src/knowledge/removal/__tests__/removal.integration.ts)
            !(id in KNOWLEDGE_REMOVAL_ROUTES) &&
            !(id in KNOWLEDGE_SHARED_ROUTES) &&
            !(id in KNOWLEDGE_MAIL_ROUTES) &&
            !(id in KNOWLEDGE_THREAD_ROUTES) &&
            // RPL-6's have their own role test, with an API token's import (parity-runs.integration.ts)
            !(id in SPECS_PARITY_RUN_ROUTES) &&
            !(id in SPECS_MEASUREMENT_ROUTES) &&
            // SHL-5's have their own role test (src/specs/results/__tests__/results.integration.ts)
            !(id in SPECS_RESULT_ROUTES) &&
            // SGN-6's have their own role test, over two projects (shared-requirements.integration.ts)
            !(id in SPECS_SHARED_REQUIREMENT_ROUTES) &&
            // IMP-9's have their own role test (platform-upgrades.integration.ts)
            !(id in SPECS_PLATFORM_ROUTES) &&
            // SGN-11's have their own role test, with a policy that asks for a signature (signatures.integration.ts)
            !(id in SPECS_SIGNATURE_ROUTES) &&
            // RPL-9's have their own role test, with who keeps the dates of a closed project (parity-closing.integration.ts)
            !(id in SPECS_CLOSING_ROUTES) &&
            // IMP-11's have their own role test, with the approver (retirement.integration.ts)
            !(id in SPECS_RETIREMENT_ROUTES) &&
            // RPL-8's have their own role test, over the target and its old products (product-merges.integration.ts)
            !(id in SPECS_PRODUCT_MERGE_ROUTES) &&
            // DOC-7's have their own role test, with a part of a project (folders/__tests__/folders.integration.ts)
            !(id in SPECS_CONTENTS_ROUTES) &&
            // RPL-7's have their own role test, with who sees the names (places.integration.ts)
            !(id in SPECS_PLACE_ROUTES) &&
            // RPL-3's have their own role test (transition.integration.ts)
            !(id in SPECS_TRANSITION_ROUTES) &&
            !(id in SPECS_AUTOMATIONS_ROUTES) &&
            // LRN-3: the notes of an automation, with their own (src/automations/__tests__/notes.integration.ts)
            !(id in SPECS_AUTOMATION_NOTE_ROUTES) &&
            // LRN-4: proposals for a better skill and what the automation read, with their own (skill-learning/__tests__/skill-proposals.integration.ts)
            !(id in SPECS_SKILL_PROPOSAL_ROUTES) &&
            !(id in SPECS_TESTS_ROUTES) &&
            // WRK-3: the tests at each line of a work item, with their own (src/testing/__tests__/line-tests.integration.ts)
            !(id in SPECS_LINE_TEST_ROUTES) &&
            // RUL-8: results from a file and what is still to try, with their own (src/testing/__tests__/rule-tests.integration.ts)
            !(id in SPECS_RULE_TESTS_ROUTES) &&
            // DSI-7: the test sets of features that use AI, with their own (src/testing/__tests__/ai-sets.integration.ts)
            !(id in SPECS_AI_TEST_ROUTES) &&
            !(id in SPECS_RELEASES_ROUTES) &&
            !(id in SPECS_AGENT_CHAT_ROUTES) &&
            !(id in SPECS_PAGES_TO_TAKE_ROUTES) &&
            // BIG-3: a press belongs to who pressed (src/specs/page-takes/__tests__/page-takes.integration.ts)
            !(id in SPECS_PAGE_TAKE_ROUTES) &&
            // BIG-3: a page that was sent to somebody (src/specs/page-sends/__tests__/page-sends.integration.ts)
            !(id in SPECS_SENT_PAGE_ROUTES) &&
            // SOU-2: the flags of a page that waits belong to the person of the chat too (src/specs/flags/__tests__/flags.integration.ts)
            id !== 'specs.flags.proposed',
        )
        .sort(),
    )
  })

  test('each route, as each project role, the view-only member, an organisation admin, an outsider and nobody: the matrix status, and refusals change nothing', async () => {
    const shared = await scene({ suggestion: true, agentJob: true, workItems: true, version: true, attachments: true, knowledge: true })
    const problems: string[] = []
    let calls = 0
    for (const [id, route] of Object.entries(MATRIX)) {
      for (const caller of CALLERS) {
        const s = route.fresh ? await scene(route.fresh, caller === 'anonymous' ? null : P[caller]) : shared
        const want = expectedStatus(route, caller)
        const before = want >= 400 ? await count('spec_activity', {}) : 0
        const answer = await route.call(s, caller === 'anonymous' ? null : P[caller])
        calls++
        if (answer.status !== want) problems.push(`${id} as ${caller}: ${answer.status} (${answer.text.slice(0, 160)}), expected ${want}`)
        if (want === 401 && answer.body?.error?.code !== 'unauthenticated') problems.push(`${id} as nobody: ${answer.body?.error?.code}, expected unauthenticated`)
        if (want >= 400 && (await count('spec_activity', {})) !== before) problems.push(`${id} as ${caller}: a refused call wrote activity`)
      }
    }
    expect(problems).toEqual([])
    expect(calls).toBe(Object.keys(MATRIX).length * CALLERS.length)
    // Nearly all of the time makes projects: a route that changes something has a new one for each caller (some 1,500 in all),
    // and a new project gets a copy of each built-in skill. 300 s were no longer enough on a machine with 4 cores.
  }, 900_000)

  // 503 says that something is not there: no Git host is connected in this world
  const isOurError = ({ status }: Answer) => status >= 500 && status !== 503
  /** What the log says of it: the answer itself names no reason. */
  const whyOurs = (answer: Answer): string => {
    const requestId = (answer.body as { error?: { requestId?: string } } | null)?.error?.requestId
    const line = requestId && w.lines.findLast((one) => one.includes('"level":"error"') && one.includes(requestId))
    return line ? (JSON.parse(line) as { err?: { message?: string } }).err?.message ?? line.slice(0, 300) : answer.text.slice(0, 160)
  }
  const changing = Object.entries(MATRIX).filter(([, route]) => route.fresh)

  test('each route that changes something, pressed three times in the same moment by two people: nobody gets an error of ours', async () => {
    const problems: string[] = []
    for (const [id, route] of changing) {
      // the limits of a minute are unused
      w.clock.now += 61_000
      const s = await scene(route.fresh!, P.owner)
      for (const answer of await Promise.all([P.owner, P.admin, P.owner].map((who) => route.call(s, who)))) if (isOurError(answer)) problems.push(`${id}: ${answer.status} (${answer.text.slice(0, 160)})`)
    }
    expect(problems).toEqual([])
  }, 900_000)

  // Different changes of one project at once, chosen by chance: CHANCE_MS=60000 bun test ./<this file> -t 'chosen by chance'. An error names
  // the routes that ran beside each other; ROUTES='specs.a specs.b' runs just these, again and again. The log of PostgreSQL says "deadlock detected".
  test.skipIf(!process.env.CHANCE_MS)('fourteen changes of one project in the same moment, chosen by chance: nobody gets an error of ours', async () => {
    const named = (process.env.ROUTES ?? '').split(' ').filter(Boolean).map((id) => [id, MATRIX[id]!] as const)
    const some = changing.filter(([id]) => !/^specs\.projects\.(delete|restore|copy)$/.test(id))
    const problems: string[] = []
    let rounds = 0
    for (const until = Date.now() + Number(process.env.CHANCE_MS); Date.now() < until; rounds++) {
      const picked = named.length > 0 ? named : Array.from({ length: 14 }, () => some[Math.floor(Math.random() * some.length)]!)
      const fresh: Record<string, unknown> = {}
      for (const [, route] of picked) for (const [key, value] of Object.entries(route.fresh ?? {})) if (value === true || !(key in fresh)) fresh[key] = value
      w.clock.now += 61_000
      // a few of the scenes do not go together
      const s = await scene(fresh as RouteCase['fresh'] & object, P.owner).catch(() => null)
      if (!s) continue
      const answers = await Promise.all(picked.map(async ([id, route], n) => ({ id, answer: await route.call(s, n % 2 === 0 ? P.owner : P.admin).catch(() => null) })))
      for (const { id, answer } of answers) if (answer && isOurError(answer)) problems.push(`${id}: ${answer.status} (${whyOurs(answer)}) beside ${picked.map(([other]) => other).join(' ')}`)
    }
    console.log(`${rounds} rounds`)
    expect(problems).toEqual([])
  }, 3_600_000)

  /** Somebody has the project's row, as whoever makes something in it; `begin` waits for it; then `next` asks for a row that `begin` may not have yet. */
  async function besideACreation<T>(projectId: string, begin: () => Promise<Answer>, next: (tx: OrgTx) => Promise<T>): Promise<Answer> {
    let begun: Promise<Answer> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await getProject(tx, projectId, { forUpdate: true })
        begun = begin()
        expect(await answeredOrWaiting(w, begun)).toBe('waiting')
        await next(tx)
      },
      { userId: P.owner.userId },
    )
    return begun!
  }

  test('a rule is held while somebody makes a contract of the same spec: both go through', async () => {
    const s = await scene({ impact: true, ruleChange: true }, P.owner)
    const held = await besideACreation(s.projectId, () => MATRIX['specs.impact.hold']!.call(s, P.admin), (tx) => createContract(tx, sctx, { userId: P.owner.userId, source: 'person' }, s.specId, { name: 'orders.yaml', from: 'starter' }))
    expect(held.status).toBe(201)
  })

  test('a repository is disconnected while somebody makes a design for it: the design stays, without the repository', async () => {
    const s = await scene({ repository: true }, P.owner)
    let made = ''
    const gone = await besideACreation(s.projectId, () => MATRIX['specs.repositories.disconnect']!.call(s, P.admin), async (tx) => {
      const design = await createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, s.projectId, { kind: 'system_design', name: 'design-parts', title: 'Parts', scope: 'overview' })
      expect(design.repositoryId).toBe(s.connectionId)
      made = design.id
    })
    expect(gone.status).toBe(204)
    expect((await w.t.admin`select repository_id from spec_documents where id = ${made}`)[0]).toEqual({ repository_id: null })
  })

  test('what only names a spec or a work item does not wait for whoever changes it', async () => {
    const s = await scene({ workItems: true }, P.owner)
    const [item] = (await w.t.admin`select id from work_items where project_id = ${s.projectId} limit 1`) as [{ id: string }]
    await w.t.db.withOrg(A, async (tx) => {
      await getSpecRow(tx, s.specId, { forUpdate: true })
      await readItem(tx, item.id, { forUpdate: true })
      // as each foreign key asks for the row that it names
      const named = w.t.db.withOrg(A, async (other) => {
        await other.named('test.name_spec')`select 1 from specs where id = ${s.specId} for key share`
        await other.named('test.name_item')`select 1 from work_items where id = ${item.id} for key share`
        return 'named'
      })
      expect(await Promise.race([named, Bun.sleep(4_000).then(() => 'waits')])).toBe('named')
    })
  })

  test('RPL-9: in the project of a system that was switched off its Owner only reads, with every route; they keep its members, and may archive it', async () => {
    w.clock.now += 3_601_000
    const other = await scene()
    const shared = await scene({ suggestion: true, agentJob: true, workItems: true, version: true, attachments: true, knowledge: true })
    await switchOff(w.t.admin, A, shared.projectId, other.projectId)
    const kept: string[] = []
    const problems: string[] = []
    for (const [id, route] of Object.entries(MATRIX)) {
      const s = route.fresh ? await scene(route.fresh) : shared
      const turnOn = route.fresh ? await switchOff(w.t.admin, A, s.projectId, other.projectId) : null
      const ofProject = !['org.read', 'project.create', 'org.manage', 'project.copy'].includes(route.action)
      // a run or job of their own is stopped, and a view only they see is theirs: neither changes the project
      const own = ['specs.agentJobs.cancel', 'specs.cloudRuns.stop', 'specs.views.update', 'specs.views.delete'].includes(id)
      const writes = ofProject && !own && !specsActionsOf('viewer', 'owner').includes(route.action as SpecsAction)
      if (writes && ['members.manage', 'project.delete'].includes(route.action)) kept.push(id)
      // #2408: whoever may archive it may finish a copy that stopped, but nothing comes into a project that is read only
      const comesIn = ['specs.projects.copyRest', 'specs.projects.keepCopy'].includes(id)
      // #2544: what people said of the project is read as before by whoever may write in it
      const record = ['specs.ruleChecks.progress', 'specs.ruleChecks.rules', 'specs.expertInterviews.list', 'specs.expertInterviews.get'].includes(id)
      const want = comesIn || (writes && !record && !kept.includes(id)) ? 403 : expectedStatus(route, 'owner')
      const before = want >= 400 ? await count('spec_activity', {}) : 0
      const answer = await route.call(s, P.owner)
      if (answer.status !== want) problems.push(`${id}: ${answer.status} (${answer.text.slice(0, 160)}), expected ${want}`)
      if (want === 403 && (await count('spec_activity', {})) !== before) problems.push(`${id}: a refused call wrote activity`)
      await turnOn?.()
    }
    expect(problems).toEqual([])
    expect(kept.sort()).toEqual(['specs.members.put', 'specs.members.remove', 'specs.shares.list', 'specs.shares.put', 'specs.shares.remove'])
  }, 300_000)

  test('an organisation editor creates a project and is its owner; the view-only member gets 403', async () => {
    const created = await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Checkout', key: nextKey(), visibility: 'private' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ name: 'Checkout', visibility: 'private', myRole: 'owner' })
    expect(created.body.allowed).toContain('project.delete')
    const members = await api(P.editor, 'GET', `${org()}/spec-projects/${created.body.id}/members`)
    expect(members.body.items).toEqual([expect.objectContaining({ userId: P.editor.userId, role: 'owner', addedBy: P.editor.userId })])
    const refused = await api(P.orgViewer, 'POST', `${org()}/spec-projects`, { name: 'Nope', key: nextKey(), visibility: 'private' })
    expect(refused.status).toBe(403)
  })

  test('the project answer carries the caller role and what it allows; the list shows only what the caller can view', async () => {
    const s = await scene()
    const asCommenter = await api(P.commenter, 'GET', `${org()}/spec-projects/${s.projectId}`)
    expect(asCommenter.body.myRole).toBe('commenter')
    expect(asCommenter.body.allowed).toEqual(['document.comment', 'document.read', 'document.suggest', 'project.view'])
    expect((await api(P.orgViewer, 'GET', `${org()}/spec-projects/${s.projectId}`)).body.myRole).toBe('viewer')
    expect((await api(P.orgAdmin, 'GET', `${org()}/spec-projects/${s.projectId}`)).body.myRole).toBe('admin')
    // A's editor (organisation member, no project role) does not see the private project, in the list or by id.
    const stranger = c.members.A.editor
    const list = await api(stranger, 'GET', `${org()}/spec-projects?limit=100`)
    expect(list.status).toBe(200)
    expect(list.body.items.map((p: { id: string }) => p.id)).not.toContain(s.projectId)
    expect((await api(stranger, 'GET', `${org()}/spec-projects/${s.projectId}`)).status).toBe(404)
    // Organisation visibility shows it to every member as viewer.
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { visibility: 'organisation' })).status).toBe(200)
    const seen = await api(stranger, 'GET', `${org()}/spec-projects?limit=100`)
    expect(seen.body.items.find((p: { id: string }) => p.id === s.projectId)).toMatchObject({ myRole: 'viewer' })
  })

  test('each listed project carries its live specs count and when its newest activity was (SPC-16); without activity, its updatedAt', async () => {
    const s = await scene()
    const other = await scene()
    const listed = async (projectId: string) => {
      const list = await api(P.owner, 'GET', `${org()}/spec-projects?limit=100`)
      expect(list.status).toBe(200)
      return list.body.items.find((p: { id: string }) => p.id === projectId) as { specsCount: number; featuresCount: number; lastActivityAt: string; updatedAt: string }
    }
    const newest = async (projectId: string) =>
      ((await w.t.admin`select max(at) as at from spec_activity where org_id = ${A} and project_id = ${projectId}`)[0] as { at: Date }).at.toISOString()
    const before = await listed(s.projectId)
    expect(before).toMatchObject({ specsCount: 1, lastActivityAt: await newest(s.projectId) })
    // Two more specs, one deleted: two live ones; the newest activity is the deletion
    const second = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Dark mode toggle', type: 'feature' })
    const third = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Broken login', type: 'bugfix' })
    expect([second.status, third.status]).toEqual([201, 201])
    expect((await api(P.owner, 'DELETE', `${org()}/specs/${third.body.id}`)).status).toBe(204)
    const after = await listed(s.projectId)
    expect(after.specsCount).toBe(2)
    expect(after.lastActivityAt).toBe(await newest(s.projectId))
    expect(Date.parse(after.lastActivityAt)).toBeGreaterThanOrEqual(Date.parse(before.lastActivityAt))
    const [deleted] = await w.t.admin`select verb, at from spec_activity where org_id = ${A} and project_id = ${s.projectId} order by id desc limit 1`
    expect((deleted as { verb: string; at: Date }).verb).toBe('specs.spec.deleted')
    expect(after.lastActivityAt).toBe((deleted as { at: Date }).at.toISOString())
    // Another project's activity does not move this one's
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${other.projectId}/specs`, { name: 'Other spec', type: 'feature' })).status).toBe(201)
    expect((await listed(s.projectId)).lastActivityAt).toBe(after.lastActivityAt)
    expect((await listed(other.projectId)).specsCount).toBe(2)
    // features count on their own, without those that are retired or deleted
    const features = await listed(s.projectId)
    const made: string[] = []
    for (const name of ['billing', 'refunds', 'letters', 'archive']) {
      const res = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'feature', name, title: name })
      expect(res.status).toBe(201)
      made.push(res.body.id)
    }
    await w.t.admin`update spec_documents set retired_at = now() where id = ${made[2]!}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${made[3]!}`
    expect(await listed(s.projectId)).toMatchObject({ specsCount: 2, featuresCount: features.featuresCount + 2 })
    // A project without activity rows (a seed that wrote none) reads its updatedAt
    await w.t.admin`delete from spec_activity where org_id = ${A} and project_id = ${other.projectId}`
    const bare = await listed(other.projectId)
    expect(bare.lastActivityAt).toBe(bare.updatedAt)
  })
})

// ---- the starter documents, byte for byte ----

describe('creating a spec writes what the desktop createSpec writes', () => {
  test('both types, every flow createSpec allows for the type, both design levels (and none)', async () => {
    const s = await scene()
    const root = mkdtempSync(join(tmpdir(), 'spc01-desktop-'))
    // A's organisation owner acts as the project's admin; its own rate limit covers these 24 specs.
    const author = c.members.A.owner
    try {
      const flows: Array<SpecFlow | undefined> = [undefined, 'requirements-first', 'design-first', 'quick', 'bugfix']
      const levels: Array<DesignLevel | undefined> = [undefined, 'high-level', 'low-level']
      let i = 0
      for (const type of ['feature', 'bugfix'] as const) {
        for (const flow of type === 'feature' ? flows : ([undefined, 'requirements-first'] as Array<SpecFlow | undefined>)) {
          for (const designLevel of levels) {
            const name = `  Dark mode toggle ${++i}  `
            const description = i % 2 ? `Let people switch themes.\nKeep the choice per device (${i}).` : undefined
            const desktop = createDesktopSpec(root, name, type, { flow, designLevel, description })
            const body = { name, type, ...(flow ? { flow } : {}), ...(designLevel ? { designLevel } : {}), ...(description !== undefined ? { description } : {}) }
            const created = await api(author, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, body)
            expect(created.status).toBe(201)
            expect(created.body.slug).toBe(desktop.name)
            expect(created.body.title).toBe(name.trim())
            const dir = getSpecDir(root, desktop.name)
            const kinds = created.body.documents.map((d: { kind: SpecDocKind }) => d.kind)
            expect(kinds).toEqual(type === 'feature' ? ['requirements', 'design', 'tasks'] : ['bugfix', 'design', 'tasks'])
            for (const doc of created.body.documents as Array<{ id: string; kind: SpecDocKind }>) {
              const md = await api(author, 'GET', `${org()}/documents/${doc.id}/markdown`)
              expect({ type, flow, designLevel, kind: doc.kind, same: md.text === readFileSync(join(dir, SPEC_DOC_FILE_NAMES[doc.kind]), 'utf8') }).toEqual({ type, flow, designLevel, kind: doc.kind, same: true })
            }
            const wf = getSpecWorkflow(root, desktop.name)
            expect({ flow: created.body.workflow.flow, designLevel: created.body.workflow.designLevel }).toEqual({ flow: wf?.flow, designLevel: wf?.designLevel })
          }
        }
      }
      expect(i).toBe(21)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 120_000)

  test('the Markdown route: text/markdown with the ETag of the stored SHA-256; the JSON route has the same text', async () => {
    const s = await scene()
    const md = await api(P.viewer, 'GET', `${org()}/documents/${s.documentIds[0]}/markdown`)
    const doc = await api(P.viewer, 'GET', `${org()}/documents/${s.documentIds[0]}`)
    expect(md.status).toBe(200)
    expect(md.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(md.headers.get('etag')).toBe(`"${doc.body.markdownSha256}"`)
    expect(new Bun.CryptoHasher('sha256').update(md.text).digest('hex')).toBe(doc.body.markdownSha256)
    expect(doc.body).toMatchObject({ kind: 'requirements', revision: 1, lock: 'none', specId: s.specId, markdown: md.text, sizeBytes: Buffer.byteLength(md.text) })
    expect(md.text).toContain('Login flow')
  })

  test('a taken name: 409 with a suggested slug; a name with no letters or digits: 422 invalid_name; a bugfix spec gets the bugfix flow', async () => {
    const s = await scene()
    const taken = await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Login Flow', type: 'feature' })
    expect(taken.status).toBe(409)
    expect(taken.body.error.details).toEqual({ reason: 'slug_taken', slug: 'login-flow', suggestedSlug: 'login-flow-2' })
    expect((await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: '!!! ???', type: 'feature' })).body.error.code).toBe('invalid_name')
    const bug = await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Crash on save', type: 'bugfix', flow: 'design-first' })
    expect(bug.body.workflow.flow).toBe('bugfix')
    const bySlug = await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/specs/by-slug/crash-on-save`)
    expect(bySlug.body).toEqual((await api(P.viewer, 'GET', `${org()}/specs/${bug.body.id}`)).body)
    expect((await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/specs/by-slug/no-such-spec`)).status).toBe(404)
    expect((await api(P.viewer, 'GET', `${org()}/spec-projects/by-key/ZZZZZ`)).status).toBe(404)
    expect((await api(P.viewer, 'GET', `${org()}/spec-projects/by-key/${s.key}`)).body.id).toBe(s.projectId)
  })
})

// ---- keys, owners, idempotency, races ----

describe('project keys', () => {
  test('422 unless the key matches, 409 key_taken for another project of the organisation, 409 key_locked once a work item exists', async () => {
    for (const key of ['nex', 'N', 'NEXGILE', '1AB', 'NE-X', '']) {
      const res = await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Bad key', key, visibility: 'private' })
      expect({ key, status: res.status, code: res.body.error?.code }).toEqual({ key, status: 422, code: 'invalid_key' })
    }
    const s = await scene()
    const other = await scene()
    expect((await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Dup', key: s.key, visibility: 'private' })).body.error.code).toBe('key_taken')
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${other.projectId}`, { key: s.key })).body.error.code).toBe('key_taken')
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${other.projectId}`, { key: 'lower' })).body.error.code).toBe('invalid_key')
    const renamed = await api(P.owner, 'PATCH', `${org()}/spec-projects/${other.projectId}`, { key: nextKey() })
    expect(renamed.status).toBe(200)
    // SPC-10 moves next_item_number past 1 with its first work item.
    await w.t.admin`update spec_projects set next_item_number = 2 where id = ${other.projectId}`
    const locked = await api(P.owner, 'PATCH', `${org()}/spec-projects/${other.projectId}`, { key: nextKey() })
    expect({ status: locked.status, code: locked.body.error.code }).toEqual({ status: 409, code: 'key_locked' })
    // The same key again is no change, so it is not refused.
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${other.projectId}`, { key: renamed.body.key, name: 'Still here' })).status).toBe(200)
  })

  test('422 key_reserved for letters that the app uses in every project, such as TC for its test cases; a project that has them from before keeps them', async () => {
    const s = await scene()
    for (const [key, means] of Object.entries(SPEC_OWN_LETTERS)) {
      const made = await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Ticket Center', key, visibility: 'private' })
      expect([made.status, made.body.error]).toEqual([422, expect.objectContaining({ code: 'key_reserved', details: { key, means } })])
      const renamed = await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key })
      expect([renamed.status, renamed.body.error?.code]).toEqual([422, 'key_reserved'])
    }
    await w.t.admin`update spec_projects set key = 'TC' where id = ${s.projectId}`
    const kept = await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key: 'TC', name: 'Ticket Center' })
    expect([kept.status, kept.body.key, kept.body.name]).toEqual([200, 'TC', 'Ticket Center'])
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key: 'TC2' })).body.key).toBe('TC2')
    // and does not get them back
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key: 'TC' })).body.error.code).toBe('key_reserved')
  })

  test('#2523: two people change the name, the description or the key from the same moment: the second one is told, and nothing is overwritten', async () => {
    const s = await scene()
    const change = (who: Parameters<typeof api>[0], body: object) => api(who, 'PATCH', `${org()}/spec-projects/${s.projectId}`, body)
    const now = async () => (await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}`)).body
    const was = { name: 'Specs demo', description: 'The test project', key: s.key }
    const [key, other] = [nextKey(), nextKey()]
    expect((await change(P.owner, { description: 'What Olivia wrote', was: { description: was.description } })).status).toBe(200)
    const late = await change(P.admin, { name: 'Shop', description: 'What Adam wrote', was })
    expect([late.status, late.body.error.code, late.body.error.details]).toEqual([409, 'conflict', { reason: 'changed_meanwhile', now: { description: 'What Olivia wrote' } }])
    expect(await now()).toMatchObject({ name: 'Specs demo', description: 'What Olivia wrote' })
    // what nobody else changed goes through, and so does a request that comes twice
    for (let i = 0; i < 2; i++) expect((await change(P.admin, { name: 'Shop', key, was: { name: was.name, key: was.key } })).status).toBe(200)
    const both = await change(P.owner, { name: 'Till', key: other, was: { name: was.name, key: was.key } })
    expect([both.status, both.body.error.details.now]).toEqual([409, { name: 'Shop', key }])
    // emptied meanwhile is another description too
    expect((await change(P.admin, { description: null, was: { description: 'What Olivia wrote' } })).status).toBe(200)
    expect((await change(P.owner, { description: 'Once more', was: { description: 'What Olivia wrote' } })).body.error.details.now).toEqual({ description: null })
    // who does not say what they saw goes on as before
    expect((await change(P.owner, { description: 'Once more' })).status).toBe(200)
    expect(await now()).toMatchObject({ name: 'Shop', key, description: 'Once more' })
  })

  test('QAL (#1865): the key of before leads to the project, for the same people, until another project has it', async () => {
    const s = await scene()
    const byKey = (who: Parameters<typeof api>[0], key: string) => api(who, 'GET', `${org()}/spec-projects/by-key/${key}`)
    const [second, third] = [nextKey(), nextKey()]
    for (const key of [second, third]) expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key })).status).toBe(200)
    for (const key of [s.key, second, third]) expect((await byKey(P.viewer, key)).body).toMatchObject({ id: s.projectId, key: third })
    // who may not see the project does not learn that it had this key
    expect((await byKey(P.outsider, s.key)).status).toBe((await byKey(P.outsider, 'ZZZZZ')).status)
    // the key is free: a new project has it, and the address is that one's from now on
    const made = await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Another one', key: s.key, visibility: 'private' })
    expect([made.status, made.body.key]).toEqual([201, s.key])
    expect((await byKey(P.editor, s.key)).body.id).toBe(made.body.id)
    expect((await byKey(P.owner, s.key)).status).toBe(404)
    expect((await byKey(P.owner, second)).body.id).toBe(s.projectId)
    // it gives the key up as well: the last one that had it
    expect((await api(P.editor, 'PATCH', `${org()}/spec-projects/${made.body.id}`, { key: nextKey() })).status).toBe(200)
    expect((await byKey(P.editor, s.key)).body.id).toBe(made.body.id)
    // an archived project answers to no key
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}`)).status).toBe(202)
    expect((await byKey(P.owner, second)).status).toBe(404)
  })

  test('two parallel creates with one key: one 201 and one 409 key_taken (the unique index decides)', async () => {
    const key = nextKey()
    const [a, b] = await Promise.all([
      api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Race A', key, visibility: 'private' }),
      api(P.commenter, 'POST', `${org()}/spec-projects`, { name: 'Race B', key, visibility: 'private' }),
    ])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    expect([a, b].find((r) => r.status === 409)?.body.error.code).toBe('key_taken')
    expect((await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A} and key = ${key}`)[0].n).toBe(1)
  })
})

describe('the last owner', () => {
  test('removing or demoting the last owner: 409 last_owner, members unchanged; only owners give or take the owner role', async () => {
    const s = await scene()
    const membersOf = async () => (await w.t.admin`select user_id, role from spec_project_members where project_id = ${s.projectId} order by user_id`) as unknown[]
    const before = await membersOf()
    const demote = await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.owner.userId}`, { role: 'admin' })
    expect({ status: demote.status, code: demote.body.error.code }).toEqual({ status: 409, code: 'last_owner' })
    const remove = await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/members/${P.owner.userId}`)
    expect({ status: remove.status, code: remove.body.error.code }).toEqual({ status: 409, code: 'last_owner' })
    expect(await membersOf()).toEqual(before)
    // An admin may not make an owner (403), an owner may.
    expect((await api(P.admin, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.editor.userId}`, { role: 'owner' })).status).toBe(403)
    expect((await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.editor.userId}`, { role: 'owner' })).body.role).toBe('owner')
    // Someone outside the organisation cannot be added.
    const notMember = await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${c.members.B.viewer.userId}`, { role: 'viewer' })
    expect({ status: notMember.status, code: notMember.body.error.code }).toEqual({ status: 422, code: 'not_org_member' })
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/members/${c.members.A.viewer.userId}`)).status).toBe(404)
  })

  test('an owner who may only view in the organisation does not count: the owner who acts as one stays until another does', async () => {
    const s = await scene()
    const member = (userId: string) => `${org()}/spec-projects/${s.projectId}/members/${userId}`
    expect((await api(P.owner, 'PUT', member(P.orgViewer.userId), { role: 'owner' })).status).toBe(200)
    // before, this left a project that nobody could give an owner any more: the viewer's right to is the view-only role's
    for (const [method, body] of [['PUT', { role: 'viewer' }], ['DELETE', undefined]] as const) {
      const res = await api(P.owner, method, member(P.owner.userId), body)
      expect({ status: res.status, code: res.body.error.code }).toEqual({ status: 409, code: 'last_owner' })
    }
    expect((await api(P.orgViewer, 'PUT', member(P.editor.userId), { role: 'owner' })).status).toBe(403)
    // the viewer can go, and an owner who acts as one lets the first go
    expect((await api(P.owner, 'PUT', member(P.orgViewer.userId), { role: 'viewer' })).status).toBe(200)
    expect((await api(P.owner, 'PUT', member(P.editor.userId), { role: 'owner' })).status).toBe(200)
    expect((await api(P.owner, 'DELETE', member(P.owner.userId))).status).toBe(204)
  })

  test('a role chosen on an old page lets nobody in again, and takes nothing from who was given another one meanwhile', async () => {
    const s = await scene()
    const member = `${org()}/spec-projects/${s.projectId}/members/${P.editor.userId}`
    const put = async (body: Record<string, unknown>) => {
      const res = await api(P.owner, 'PUT', member, body)
      return [res.status, res.body.error?.code ?? res.body.role, res.body.error?.details ?? null]
    }
    const roleNow = async () => ((await w.t.admin`select role from spec_project_members where project_id = ${s.projectId} and user_id = ${P.editor.userId}`) as Array<{ role: string }>)[0]?.role ?? null
    expect(await put({ role: 'commenter', was: 'editor' })).toEqual([200, 'commenter', null])
    // the page of the other owner still shows an editor, and that of a third one nobody
    expect(await put({ role: 'viewer', was: 'editor' })).toEqual([409, 'version_conflict', { role: 'commenter' }])
    expect(await put({ role: 'viewer', was: null })).toEqual([409, 'version_conflict', { role: 'commenter' }])
    expect(await roleNow()).toBe('commenter')
    // both wanted the same: there is nothing to say
    expect(await put({ role: 'commenter', was: 'editor' })).toEqual([200, 'commenter', null])
    expect((await api(P.admin, 'DELETE', member)).status).toBe(204)
    expect(await put({ role: 'viewer', was: 'commenter' })).toEqual([409, 'version_conflict', { role: null }])
    expect(await roleNow()).toBeNull()
    // whoever knows that they are not there adds them, and so does a program that says nothing of what it knows
    expect(await put({ role: 'viewer', was: null })).toEqual([200, 'viewer', null])
    expect(await put({ role: 'editor' })).toEqual([200, 'editor', null])
  })

  test('the list says what a role counts for: an editor who may only view in the organisation counts as a Viewer', async () => {
    const s = await scene()
    const path = `${org()}/spec-projects/${s.projectId}/members`
    const put = await api(P.owner, 'PUT', `${path}/${P.orgViewer.userId}`, { role: 'editor' })
    expect({ status: put.status, role: put.body.role, countsAs: put.body.countsAs }).toEqual({ status: 200, role: 'editor', countsAs: 'viewer' })
    const list = await api(P.owner, 'GET', path)
    const roles = Object.fromEntries((list.body.items as { userId: string; role: string; countsAs?: string }[]).map((m) => [m.userId, [m.role, m.countsAs]]))
    expect(roles[P.orgViewer.userId]).toEqual(['editor', 'viewer'])
    // nobody else has a second role: theirs counts as it is
    expect(roles[P.editor.userId]).toEqual(['editor', undefined])
    expect(roles[P.owner.userId]).toEqual(['owner', undefined])
    // a role that is no more than a Viewer's needs no second one
    expect((await api(P.owner, 'PUT', `${path}/${P.orgViewer.userId}`, { role: 'viewer' })).body.countsAs).toBeUndefined()
  })

  test('two owners demoting each other at once leave exactly one owner; the other request answers 409 last_owner', async () => {
    const s = await scene()
    expect((await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.editor.userId}`, { role: 'owner' })).status).toBe(200)
    const [a, b] = await Promise.all([
      api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.editor.userId}`, { role: 'admin' }),
      api(P.editor, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.owner.userId}`, { role: 'admin' }),
    ])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect([a, b].find((r) => r.status === 409)?.body.error.code).toBe('last_owner')
    expect((await w.t.admin`select count(*)::int as n from spec_project_members where project_id = ${s.projectId} and role = 'owner'`)[0].n).toBe(1)
  })
})

describe('idempotency', () => {
  test('the same Idempotency-Key and body create one project and replay the answer; another body answers 409 idempotency_key_reused', async () => {
    const body = { name: 'Replayed', key: nextKey(), visibility: 'private' }
    const first = await api(P.editor, 'POST', `${org()}/spec-projects`, body, { 'idempotency-key': `spc-${body.key}` })
    const again = await api(P.editor, 'POST', `${org()}/spec-projects`, body, { 'idempotency-key': `spc-${body.key}` })
    expect(first.status).toBe(201)
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(again.text).toBe(first.text)
    expect((await w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A} and key = ${body.key}`)[0].n).toBe(1)
    const other = await api(P.editor, 'POST', `${org()}/spec-projects`, { ...body, name: 'Other' }, { 'idempotency-key': `spc-${body.key}` })
    expect({ status: other.status, reason: other.body.error.details?.reason }).toEqual({ status: 409, reason: 'idempotency_key_reused' })
  })
})

// ---- validation ----

describe('request rules', () => {
  test('an unknown key, a bad root, a 121-character name and a control character answer 400 naming the path; 2 MiB answers 413', async () => {
    const s = await scene()
    const bad: Array<[string, string, unknown, string]> = [
      ['POST', `${org()}/spec-projects`, { name: 'X', key: 'ABC', visibility: 'private', owner: 'me' }, 'body.owner'],
      ['POST', `${org()}/spec-projects`, { name: 'x'.repeat(121), key: 'ABC', visibility: 'private' }, 'body.name'],
      ['POST', `${org()}/spec-projects`, { name: 'Tab\u0000name', key: 'ABC', visibility: 'private' }, 'body.name'],
      ['POST', `${org()}/spec-projects`, { name: '   ', key: 'ABC', visibility: 'private' }, 'body.name'],
      ['POST', `${org()}/spec-projects`, { name: 'Ok', key: 'ABC', visibility: 'public' }, 'body.visibility'],
      ['PATCH', `${org()}/spec-projects/${s.projectId}`, { description: 'bell\u0007' }, 'body.description'],
      ['POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Ok', type: 'feature', extra: true }, 'body.extra'],
    ]
    for (const root of ['../x', '/etc', 'a/.git/b', 'a//b', 'a/./b', 'a\\b', 'x/', '.git']) {
      bad.push(['POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: Bun.randomUUIDv7(), specsRoot: root }, 'body.specsRoot'])
    }
    for (const [method, path, body, at] of bad) {
      const res = await api(P.owner, method, path, body)
      expect({ path: at, status: res.status, code: res.body.error?.code, named: (res.body.error?.details ?? []).some((d: { path: string }) => d.path.startsWith(at)) }).toEqual({
        path: at,
        status: 400,
        code: 'validation_failed',
        named: true,
      })
    }
    expect((await api(P.owner, 'GET', `${org()}/spec-projects/not-a-uuid`)).status).toBe(400)
    expect((await api(P.owner, 'GET', `${org()}/specs/${Bun.randomUUIDv7()}`)).status).toBe(404)
    const big = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Big', type: 'feature', description: 'x'.repeat(2 * 1024 * 1024) })
    expect({ status: big.status, code: big.body.error?.code }).toEqual({ status: 413, code: 'payload_too_large' })
    // Names are trimmed, and a description keeps its line breaks.
    const ok = await api(P.editor, 'POST', `${org()}/spec-projects`, { name: '  Spaced  ', key: nextKey(), description: 'Line 1\nLine 2\tend', visibility: 'private' })
    expect(ok.body).toMatchObject({ name: 'Spaced', description: 'Line 1\nLine 2\tend' })
  })

  test('connecting: another organisation’s repository is 404, a second connection 409; default roots; a deleted repository connection leaves its specs', async () => {
    const s = await scene()
    const mine = await aRepository()
    const theirs = await aRepository(c.orgB.id)
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: theirs.id })).status).toBe(404)
    const connected = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: mine.id, steeringRoot: 'docs/steering' })
    expect(connected.status).toBe(201)
    expect(connected.body).toMatchObject({ gitRepositoryId: mine.id, fullName: mine.fullName, specsRoot: '.nexgile/specs', steeringRoot: 'docs/steering', removed: false })
    const again = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: mine.id })
    expect({ status: again.status, reason: again.body.error.details?.reason }).toEqual({ status: 409, reason: 'repository_connected' })
    const spec = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'In the repo', type: 'feature', repositoryId: connected.body.id })
    expect(spec.body.repositoryId).toBe(connected.body.id)
    const list = await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/repositories`)
    expect(list.body.items.map((r: { id: string }) => r.id)).toEqual([connected.body.id])
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${connected.body.id}`)).status).toBe(204)
    const after = await api(P.viewer, 'GET', `${org()}/specs/${spec.body.id}`)
    expect(after.body.repositoryId).toBeNull()
    expect(after.body.documents).toHaveLength(3)
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${connected.body.id}`)).status).toBe(404)
  })
})

// ---- soft delete, archive ----

describe('deleting and restoring', () => {
  test('a deleted spec answers 404, comes back within 30 days, and answers 404 to restore after them', async () => {
    const s = await scene()
    expect((await api(P.admin, 'DELETE', `${org()}/specs/${s.specId}`)).status).toBe(204)
    expect((await api(P.viewer, 'GET', `${org()}/specs/${s.specId}`)).status).toBe(404)
    expect((await api(P.viewer, 'GET', `${org()}/documents/${s.documentIds[0]}`)).status).toBe(404)
    expect((await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/specs`)).body.items).toEqual([])
    expect((await api(P.admin, 'DELETE', `${org()}/specs/${s.specId}`)).status).toBe(404)
    const restored = await api(P.admin, 'POST', `${org()}/specs/${s.specId}/restore`)
    expect(restored.status).toBe(200)
    expect(restored.body).toMatchObject({ id: s.specId, slug: 'login-flow' })
    expect((await api(P.admin, 'POST', `${org()}/specs/${s.specId}/restore`)).body.error.details).toEqual({ reason: 'not_deleted' })
    // Deleted again, its slug taken by a new spec: restore answers 409 slug_taken.
    await api(P.admin, 'DELETE', `${org()}/specs/${s.specId}`)
    const newer = await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Login flow', type: 'feature' })
    expect(newer.status).toBe(201)
    expect((await api(P.admin, 'POST', `${org()}/specs/${s.specId}/restore`)).body.error.details).toEqual({ reason: 'slug_taken', slug: 'login-flow' })
    await api(P.admin, 'DELETE', `${org()}/specs/${newer.body.id}`)
    // 31 days after the delete it is gone for good (the purge job removes the rows).
    await w.t.admin`update specs set deleted_at = deleted_at - interval '31 days' where id = ${s.specId}`
    expect((await api(P.admin, 'POST', `${org()}/specs/${s.specId}/restore`)).status).toBe(404)
  })

  test('the deleted specs of a project: latest first, page by page, for its Admins, until they are restored or 30 days have passed', async () => {
    const s = await scene()
    const path = `${org()}/spec-projects/${s.projectId}/deleted-specs`
    expect((await api(P.admin, 'GET', path)).body).toEqual({ items: [], nextCursor: null })
    const second = (await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Zweite <b> 💳 Fassung', type: 'bugfix' })).body
    expect((await api(P.admin, 'DELETE', `${org()}/specs/${s.specId}`)).status).toBe(204)
    w.clock.now += 1000
    expect((await api(P.admin, 'DELETE', `${org()}/specs/${second.id}`)).status).toBe(204)
    const first = await api(P.admin, 'GET', `${path}?limit=1`)
    expect(first.body.items).toEqual([{ id: second.id, slug: second.slug, title: 'Zweite <b> 💳 Fassung', type: 'bugfix', deletedAt: new Date(w.clock.now).toISOString(), purgeAfter: new Date(w.clock.now + 30 * 86_400_000).toISOString() }])
    const next = await api(P.admin, 'GET', `${path}?limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`)
    expect([next.body.items.map((i: { id: string }) => i.id), next.body.nextCursor]).toEqual([[s.specId], null])
    for (const who of [P.editor, P.viewer]) expect((await api(who, 'GET', path)).status).toBe(403)
    expect((await api(P.admin, 'POST', `${org()}/specs/${second.id}/restore`)).status).toBe(200)
    await w.t.admin`update specs set deleted_at = deleted_at - interval '31 days' where id = ${s.specId}`
    expect((await api(P.admin, 'GET', path)).body.items).toEqual([])
  })

  test('deleting a project archives it: 202 with the purge date, 404 from then on, out of the list', async () => {
    const s = await scene()
    const res = await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}`)
    expect(res.status).toBe(202)
    expect(new Date(res.body.purgeAfter).getTime() - new Date(res.body.archivedAt).getTime()).toBe(30 * 86_400_000)
    for (const path of [`/spec-projects/${s.projectId}`, `/spec-projects/by-key/${s.key}`, `/specs/${s.specId}`, `/documents/${s.documentIds[0]}`, `/spec-projects/${s.projectId}/activity`]) {
      expect({ path, status: (await api(P.owner, 'GET', `${org()}${path}`)).status }).toEqual({ path, status: 404 })
    }
    const list = await api(P.owner, 'GET', `${org()}/spec-projects?limit=100`)
    expect(list.body.items.map((p: { id: string }) => p.id)).not.toContain(s.projectId)
  })

  // ---- SPJ-2: archive from the app, list the archived projects, restore within 30 days ----

  const archivedIds = async (who: Person) => {
    const res = await api(who, 'GET', `${org()}/archived-spec-projects?limit=100`)
    expect(res.status).toBe(200)
    return res.body.items.map((p: { id: string }) => p.id) as string[]
  }

  test('SPJ-2: archive, then restore brings the project back with its specs, members, settings and connected repository', async () => {
    const s = await scene({ repository: true, workItems: true })
    // settings that must survive: a description, organisation visibility, a pull request setting
    expect((await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { description: 'Kept while archived', visibility: 'organisation' })).status).toBe(200)
    const settingsBefore = await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/settings`)
    expect(settingsBefore.status).toBe(200)
    const membersBefore = (await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/members?limit=100`)).body.items
    const archived = await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}`)
    expect(archived.status).toBe(202)
    // gone from the home list, by id, by key and for its items; listed under Archived for its owner with the purge date
    expect((await api(P.owner, 'GET', `${org()}/spec-projects?limit=100`)).body.items.map((p: { id: string }) => p.id)).not.toContain(s.projectId)
    expect((await api(P.owner, 'GET', `${org()}/work-items/${s.itemKey}`)).status).toBe(404)
    const listed = (await api(P.owner, 'GET', `${org()}/archived-spec-projects?limit=100`)).body.items.find((p: { id: string }) => p.id === s.projectId)
    expect(listed).toMatchObject({ id: s.projectId, key: s.key, name: 'Specs demo', description: 'Kept while archived', visibility: 'organisation', specsCount: 1, archivedAt: archived.body.archivedAt, purgeAfter: archived.body.purgeAfter })
    // a second archive of the same project: 404 (it is not a live project any more)
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}`)).status).toBe(404)
    // the key stays taken while archived
    expect((await api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Same key', key: s.key, visibility: 'private' })).body.error.code).toBe('key_taken')

    const restored = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)
    expect(restored.status).toBe(200)
    expect(restored.body).toMatchObject({ id: s.projectId, key: s.key, description: 'Kept while archived', visibility: 'organisation', myRole: 'owner' })
    expect(restored.body.allowed).toContain('project.delete')
    expect(await archivedIds(P.owner)).not.toContain(s.projectId)
    expect((await api(P.owner, 'GET', `${org()}/spec-projects?limit=100`)).body.items.find((p: { id: string }) => p.id === s.projectId)).toMatchObject({ specsCount: 1 })
    expect((await api(P.viewer, 'GET', `${org()}/specs/${s.specId}`)).status).toBe(200)
    expect((await api(P.viewer, 'GET', `${org()}/documents/${s.documentIds[0]}`)).status).toBe(200)
    expect((await api(P.owner, 'GET', `${org()}/work-items/${s.itemKey}`)).status).toBe(200)
    expect((await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/members?limit=100`)).body.items).toEqual(membersBefore)
    expect((await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/settings`)).body).toEqual(settingsBefore.body)
    expect((await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/repositories`)).body.items).toHaveLength(1)
    // restoring a live project (a second press, another tab): 409 not_archived for those who may; 403 for an editor
    const again = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)
    expect(again.status).toBe(409)
    expect(again.body.error.details).toEqual({ reason: 'not_archived' })
    expect((await api(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(403)
    // one activity row and one audit row each way
    expect(await count('spec_activity', { verb: 'specs.project.restored' })).toBeGreaterThan(0)
    const [audit] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.project.restored' and target_id = ${s.projectId}`) as Array<{ details: unknown }>
    expect(audit?.details).toEqual({ specs: 1 })
  })

  test('SPJ-2: who archives and restores: the project owner and organisation owners and admins; project admins, editors and the view-only member get 403', async () => {
    for (const who of ['admin', 'editor', 'commenter', 'viewer', 'orgViewer'] as const) {
      const s = await scene()
      const refused = await api(P[who], 'DELETE', `${org()}/spec-projects/${s.projectId}`)
      expect({ who, status: refused.status }).toEqual({ who, status: 403 })
      expect((await api(P[who], 'GET', `${org()}/spec-projects/${s.projectId}`)).body.allowed).not.toContain('project.delete')
    }
    // the organisation admin (no project role) and the organisation owner archive and restore any project
    for (const who of [P.orgAdmin, c.members.A.owner]) {
      const s = await scene()
      expect((await api(who, 'GET', `${org()}/spec-projects/${s.projectId}`)).body.allowed).toContain('project.delete')
      expect((await api(who, 'DELETE', `${org()}/spec-projects/${s.projectId}`)).status).toBe(202)
      expect(await archivedIds(who)).toContain(s.projectId)
      expect((await api(who, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(200)
    }
    // an archived project: its members other than the owner may not restore it (403), and do not see it listed
    const s = await scene({ archived: true })
    for (const who of ['admin', 'editor', 'commenter', 'viewer', 'orgViewer'] as const) {
      expect({ who, status: (await api(P[who], 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status }).toEqual({ who, status: 403 })
      expect(await archivedIds(P[who])).not.toContain(s.projectId)
    }
    // a member of the organisation without a role on the private project, and another organisation: 404, not listed
    expect((await api(c.members.A.editor, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(404)
    expect(await archivedIds(c.members.A.editor)).not.toContain(s.projectId)
    expect((await api(P.outsider, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(404)
    expect((await api(P.outsider, 'GET', `${org(c.orgB.id)}/archived-spec-projects?limit=100`)).body.items.map((p: { id: string }) => p.id)).not.toContain(s.projectId)
    expect((await api(null, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(401)
    // still archived after every refusal, and the owner restores it
    expect(await archivedIds(P.owner)).toContain(s.projectId)
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)).status).toBe(200)
  })

  test('SPJ-2: after the purge date the project is no longer listed and restore answers 404; a malformed or unknown id is 404', async () => {
    const s = await scene({ archived: true })
    expect(await archivedIds(P.owner)).toContain(s.projectId)
    // one minute before the 30 days are over (on the service clock) it is listed and can still come back
    const day = 86_400_000
    await w.t.admin`update spec_projects set archived_at = ${new Date(w.clock.now - 30 * day + 60_000)} where id = ${s.projectId}`
    expect(await archivedIds(P.owner)).toContain(s.projectId)
    const early = await scene({ archived: true })
    await w.t.admin`update spec_projects set archived_at = ${new Date(w.clock.now - 30 * day + 60_000)} where id = ${early.projectId}`
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${early.projectId}/restore`)).status).toBe(200)
    // one minute after them: not listed, and restore answers 404 (the purge job deletes it)
    await w.t.admin`update spec_projects set archived_at = ${new Date(w.clock.now - 30 * day - 60_000)} where id = ${s.projectId}`
    expect(await archivedIds(P.owner)).not.toContain(s.projectId)
    expect(await archivedIds(P.orgAdmin)).not.toContain(s.projectId)
    const late = await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/restore`)
    expect(late.status).toBe(404)
    expect((await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}`)).status).toBe(404)
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/not-a-uuid/restore`)).status).toBe(400)
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${Bun.randomUUIDv7()}/restore`)).status).toBe(404)
  })

  test('SPJ-2: the archived list is newest first, pages with a cursor, and a restore counts against the project limit', async () => {
    const first = await scene({ archived: true })
    const second = await scene({ archived: true })
    await w.t.admin`update spec_projects set archived_at = archived_at - interval '1 second' where id = ${first.projectId}`
    const ids = await archivedIds(P.owner)
    expect(ids.indexOf(second.projectId)).toBeLessThan(ids.indexOf(first.projectId))
    const page1 = await api(P.owner, 'GET', `${org()}/archived-spec-projects?limit=1`)
    expect(page1.body.items).toHaveLength(1)
    expect(page1.body.nextCursor).toEqual(expect.any(String))
    const page2 = await api(P.owner, 'GET', `${org()}/archived-spec-projects?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
    expect(page2.status).toBe(200)
    expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id)
    // the limit: an organisation already at its live project limit cannot get one back (422 limit_reached)
    const spare = await scene()
    // (KB-3: the organisation's knowledge project, made by the matrix's organisation notes, is not one of the limit)
    const [{ live }] = (await w.t.admin`select count(*)::int as live from spec_projects where org_id = ${A} and archived_at is null and kind = 'project'`) as Array<{ live: number }>
    const limited = w.app({ config: { specs: { ...WORLD_LIMITS, maxProjectsPerOrg: live } } })
    const full = await api(P.owner, 'POST', `${org()}/spec-projects/${first.projectId}/restore`, undefined, undefined, limited)
    expect(full.status).toBe(422)
    expect(full.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'projects_per_org', max: live } })
    expect(await archivedIds(P.owner)).toContain(first.projectId)
    // one live project fewer, and it comes back
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${spare.projectId}`, undefined, undefined, limited)).status).toBe(202)
    expect((await api(P.owner, 'POST', `${org()}/spec-projects/${first.projectId}/restore`, undefined, undefined, limited)).status).toBe(200)
  })
})

// ---- activity and audit ----

describe('activity and audit', () => {
  test('every change writes one activity row and one audit row with its catalogue action; a refused change writes neither', async () => {
    const s = await scene()
    const repo = await aRepository()
    const steps: Array<[string, () => Promise<Answer>]> = [
      ['specs.project.created', () => api(P.editor, 'POST', `${org()}/spec-projects`, { name: 'Audited', key: nextKey(), visibility: 'private' })],
      ['specs.project.updated', () => api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { name: 'Audited renamed', description: null })],
      ['specs.member.added', () => api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${c.members.A.editor.userId}`, { role: 'viewer' })],
      ['specs.member.role_changed', () => api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${c.members.A.editor.userId}`, { role: 'editor' })],
      ['specs.member.removed', () => api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/members/${c.members.A.editor.userId}`)],
      ['specs.repository.connected', () => api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: repo.id })],
      ['specs.spec.created', () => api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: 'Audited spec', type: 'bugfix' })],
      ['specs.spec.updated', () => api(P.owner, 'PATCH', `${org()}/specs/${s.specId}`, { title: 'Audited title' })],
      ['specs.spec.deleted', () => api(P.owner, 'DELETE', `${org()}/specs/${s.specId}`)],
      ['specs.spec.restored', () => api(P.owner, 'POST', `${org()}/specs/${s.specId}/restore`)],
    ]
    for (const [verb, step] of steps) {
      const before = { activity: await count('spec_activity', {}), audit: await count('audit_events', {}), verbActivity: await count('spec_activity', { verb }), verbAudit: await count('audit_events', { verb }) }
      const res = await step()
      expect({ verb, ok: res.status < 300 }).toEqual({ verb, ok: true })
      const after = { activity: await count('spec_activity', {}), audit: await count('audit_events', {}), verbActivity: await count('spec_activity', { verb }), verbAudit: await count('audit_events', { verb }) }
      expect({ verb, ...after }).toEqual({ verb, activity: before.activity + 1, audit: before.audit + 1, verbActivity: before.verbActivity + 1, verbAudit: before.verbAudit + 1 })
    }
    const connected = await api(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/repositories`)
    const before = { activity: await count('spec_activity', {}), audit: await count('audit_events', {}) }
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${connected.body.items[0].id}`)).status).toBe(204)
    expect({ activity: await count('spec_activity', {}), audit: await count('audit_events', {}) }).toEqual({ activity: before.activity + 1, audit: before.audit + 1 })
    // Refused (409, 422, 403) and no-op changes write nothing.
    const quiet = { activity: await count('spec_activity', {}), audit: await count('audit_events', {}) }
    await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.owner.userId}`, { role: 'viewer' })
    await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { key: 'bad' })
    await api(P.owner, 'PATCH', `${org()}/spec-projects/${s.projectId}`, { name: 'Audited renamed' })
    await api(P.owner, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.viewer.userId}`, { role: 'viewer' })
    expect({ activity: await count('spec_activity', {}), audit: await count('audit_events', {}) }).toEqual(quiet)
    // The audit row of a change names the person, the request and the target; its details are the activity's data.
    const [row] = (await w.t.admin`
      select a.actor_type, a.actor_id, a.target_type, a.target_id, a.request_id, a.details, s.data
      from audit_events a join spec_activity s on s.org_id = a.org_id and s.verb = a.action and s.object_id = a.target_id
      where a.org_id = ${A} and a.action = 'specs.spec.updated' and a.target_id = ${s.specId}`) as Array<Record<string, unknown>>
    expect(row).toMatchObject({ actor_type: 'user', actor_id: P.owner.userId, target_type: 'spec', target_id: s.specId, details: { project_id: s.projectId, fields: ['title'] } })
    expect(row?.request_id).toBeTruthy()
    expect(row?.details).toEqual(row?.data)
  })

  test('the activity feed: newest first, ids and counts only, paged by cursor', async () => {
    const s = await scene()
    for (let i = 0; i < 3; i++) await api(P.owner, 'PATCH', `${org()}/specs/${s.specId}`, { title: `Title ${i}` })
    const first = await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/activity?limit=2`)
    expect(first.body.items.map((e: { verb: string }) => e.verb)).toEqual(['specs.spec.updated', 'specs.spec.updated'])
    expect(Number(first.body.items[0].id)).toBeGreaterThan(Number(first.body.items[1].id))
    expect(first.body.items[0]).toMatchObject({ objectType: 'spec', objectId: s.specId, source: 'person', actorUserId: P.owner.userId, chainDepth: 0, data: { project_id: s.projectId, fields: ['title'] } })
    const all: Array<{ id: string; verb: string; about?: { name: string } }> = []
    let cursor: string | null = null
    do {
      const page: Answer = await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/activity?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      all.push(...page.body.items)
      cursor = page.body.nextCursor
    } while (cursor)
    // created, 5 members added, the spec created, 3 title changes; ids strictly decreasing, no entry twice
    expect(all.map((e) => e.verb)).toEqual([
      'specs.spec.updated',
      'specs.spec.updated',
      'specs.spec.updated',
      'specs.spec.created',
      ...Array(5).fill('specs.member.added'),
      'specs.project.created',
    ])
    expect(all.map((e) => Number(e.id))).toEqual(all.map((e) => Number(e.id)).sort((a, b) => b - a))
    // An entry keeps ids and counts only: never a title, name or document text. The name of the thing is read for whoever asks, as it is now (activity-about.ts).
    expect(all.filter((e) => e.verb.startsWith('specs.spec.')).map((e) => e.about)).toEqual(Array(4).fill({ name: 'Title 2' }))
    expect(JSON.stringify(all.map(({ about: _, ...kept }) => kept))).not.toMatch(/Title \d|Login flow|Specs demo|Sign in with email/)
    expect((await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/activity?cursor=bm9wZQ`)).status).toBe(400)
  })

  test('the activity feed across ids that change length (…99, …100): newest first, every entry once', async () => {
    const s = await scene()
    // ids are read as text: a feed that sorted the text would put …99 before …100 and lose entries between pages
    const [row] = (await w.t.admin`select nextval(pg_get_serial_sequence('spec_activity', 'id'))::text as v`) as Array<{ v: string }>
    let start = 10n ** BigInt(row!.v.length) - 4n
    if (start <= BigInt(row!.v)) start = 10n ** BigInt(row!.v.length + 1) - 4n
    await w.t.admin`select setval(pg_get_serial_sequence('spec_activity', 'id'), ${start.toString()}::bigint)`
    for (let i = 0; i < 6; i++) await api(P.owner, 'PATCH', `${org()}/specs/${s.specId}`, { title: `Length ${i}` })
    const written = ((await w.t.admin`select id::text as id from spec_activity a where project_id = ${s.projectId} and id > ${start.toString()}::bigint order by a.id desc`) as Array<{ id: string }>).map((r) => r.id)
    expect(written.length).toBe(6)
    expect(written[0]!.length).toBeGreaterThan(written[5]!.length)
    const all: string[] = []
    let cursor: string | null = null
    do {
      const page: Answer = await api(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/activity?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      all.push(...page.body.items.map((e: { id: string }) => e.id))
      cursor = page.body.nextCursor
    } while (cursor)
    expect(all.slice(0, 6)).toEqual(written)
    expect(new Set(all).size).toBe(all.length)
  })
})

// ---- pagination ----

describe('pagination', () => {
  test('specs, members and projects page with nextCursor and no item twice', async () => {
    const s = await scene()
    for (let i = 0; i < 4; i++) await api(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: `Paged ${i}`, type: 'feature' })
    const collect = async (path: string, limit = 2) => {
      const ids: string[] = []
      let cursor: string | null = null
      do {
        const page: Answer = await api(P.owner, 'GET', `${path}${path.includes('?') ? '&' : '?'}limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`)
        expect(page.status).toBe(200)
        ids.push(...page.body.items.map((x: { id?: string; userId?: string }) => x.id ?? x.userId))
        cursor = page.body.nextCursor
      } while (cursor)
      return ids
    }
    const specs = await collect(`${org()}/spec-projects/${s.projectId}/specs`)
    expect(specs).toHaveLength(5)
    expect(new Set(specs).size).toBe(5)
    const members = await collect(`${org()}/spec-projects/${s.projectId}/members`)
    expect(new Set(members)).toEqual(new Set([P.owner.userId, P.admin.userId, P.editor.userId, P.commenter.userId, P.viewer.userId, P.orgViewer.userId]))
    // the matrix above made hundreds of projects: two a page would be more requests than a person may send in a minute
    const projects = await collect(`${org()}/spec-projects`, 20)
    expect(projects.length).toBeGreaterThan(20)
    expect(new Set(projects).size).toBe(projects.length)
    expect(projects).toContain(s.projectId)
  })
})

// ---- limits and rate limits ----

describe('limits', () => {
  test('each limit answers 422 limit_reached naming it one item past it, and counts specs_limit_reached_total', async () => {
    // A project starts with a copy of each built-in skill (SSK-3: the three writing rules of SSK-2 among them), and a spec
    // has three documents: the limit leaves room for two specs and not a third.
    const maxDocs = BUILTIN_SKILLS.length + 2 * 3
    const small: SpecsLimits = { maxProjectsPerOrg: 2, maxMembersPerProject: 2, maxSpecsPerProject: 2, maxDocumentsPerProject: maxDocs, maxDocumentBytes: 524_288, maxTitleChars: 20 }
    const app = w.app({ config: { specs: small } })
    // A fresh organisation, so the project limit counts only this test's projects.
    const owner = await w.signIn(`spc-limits-${Date.now().toString(36)}@a.test`)
    const made = await app.call(owner, 'POST', '/api/v1/orgs', { name: 'Limits org', slug: `spc-limits-${Date.now().toString(36)}` })
    const orgId = made.body.org.id as string
    const create = (key: string) => api(owner, 'POST', `${org(orgId)}/spec-projects`, { name: `Limited ${key}`, key, visibility: 'private' }, undefined, app)
    const p1 = await create('LIMA')
    expect(p1.status).toBe(201)
    expect((await create('LIMB')).status).toBe(201)
    const third = await create('LIMC')
    expect({ status: third.status, code: third.body.error.code, details: third.body.error.details }).toEqual({ status: 422, code: 'limit_reached', details: { limit: 'projects_per_org', max: 2 } })
    // members: the owner and one more
    await addMember(w, orgId, P.viewer, 'editor')
    await addMember(w, orgId, P.editor, 'editor')
    expect((await api(owner, 'PUT', `${org(orgId)}/spec-projects/${p1.body.id}/members/${P.viewer.userId}`, { role: 'viewer' }, undefined, app)).status).toBe(200)
    expect((await api(owner, 'PUT', `${org(orgId)}/spec-projects/${p1.body.id}/members/${P.editor.userId}`, { role: 'viewer' }, undefined, app)).body.error.details).toEqual({ limit: 'members_per_project', max: 2 })
    // specs: two; documents: maxDocs (the project's skills and two specs of three fill it, so a third spec is one document
    // set past it)
    const specs = (name: string) => api(owner, 'POST', `${org(orgId)}/spec-projects/${p1.body.id}/specs`, { name, type: 'feature' }, undefined, app)
    expect((await specs('One')).status).toBe(201)
    expect((await specs('Two')).status).toBe(201)
    expect((await specs('Three')).body.error.details).toEqual({ limit: 'specs_per_project', max: 2 })
    const docsApp = w.app({ config: { specs: { ...small, maxSpecsPerProject: 10, maxDocumentsPerProject: maxDocs } } })
    expect((await api(owner, 'POST', `${org(orgId)}/spec-projects/${p1.body.id}/specs`, { name: 'Three', type: 'feature' }, undefined, docsApp)).body.error.details).toEqual({ limit: 'documents_per_project', max: maxDocs })
    // A deleted spec's documents do not count: deleting one makes room again.
    const listed = await api(owner, 'GET', `${org(orgId)}/spec-projects/${p1.body.id}/specs`, undefined, undefined, app)
    expect((await api(owner, 'DELETE', `${org(orgId)}/specs/${listed.body.items[0].id}`, undefined, undefined, app)).status).toBe(204)
    expect((await api(owner, 'POST', `${org(orgId)}/spec-projects/${p1.body.id}/specs`, { name: 'Three', type: 'feature' }, undefined, docsApp)).status).toBe(201)
    // and restoring it would pass the limit again
    expect((await api(owner, 'POST', `${org(orgId)}/specs/${listed.body.items[0].id}/restore`, undefined, undefined, docsApp)).body.error.details).toEqual({ limit: 'documents_per_project', max: maxDocs })
    // titles: 20 characters (a 21-character name or title is one past it)
    const longName = await api(owner, 'POST', `${org(orgId)}/spec-projects/${p1.body.id}/specs`, { name: 'x'.repeat(21), type: 'feature' }, undefined, docsApp)
    expect(longName.body.error.details).toEqual({ limit: 'title_chars', max: 20 })
    const retitle = await api(owner, 'PATCH', `${org(orgId)}/specs/${listed.body.items[1].id}`, { title: 'y'.repeat(21) }, undefined, app)
    expect(retitle.body.error.details).toEqual({ limit: 'title_chars', max: 20 })
    expect((await api(owner, 'PATCH', `${org(orgId)}/specs/${listed.body.items[1].id}`, { title: 'y'.repeat(20) }, undefined, app)).status).toBe(200)
    const metrics = app.deps.metrics.registry.render()
    expect(metrics).toContain('specs_limit_reached_total{limit="projects_per_org"} 1')
    expect(metrics).toContain('specs_limit_reached_total{limit="title_chars"} 1')
  })

  test('the 121st write of a minute answers 429 with Retry-After; the 31st spec of an hour too', async () => {
    // The world's clock stands still unless moved: two hours on, so the earlier tests' calls are out of every window.
    w.clock.now += 2 * 3_600_000
    const s = await scene()
    let last: Answer | null = null
    for (let i = 1; i <= 121; i++) {
      last = await api(P.commenter, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.viewer.userId}`, { role: 'viewer' })
      if (i <= 120) expect({ i, status: last.status }).toEqual({ i, status: 403 })
    }
    expect(last?.status).toBe(429)
    expect(last?.body.error.code).toBe('rate_limited')
    expect(Number(last?.headers.get('retry-after'))).toBeGreaterThan(0)
    const author = P.admin
    for (let i = 1; i <= 31; i++) {
      const res = await api(author, 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name: `Hourly ${i}`, type: 'feature' })
      expect({ i, status: res.status }).toEqual({ i, status: i <= 30 ? 201 : 429 })
    }
    // A minute later the write window is free again (the clock of the rate limiter is the world's).
    w.clock.now += 61_000
    expect((await api(P.commenter, 'PUT', `${org()}/spec-projects/${s.projectId}/members/${P.viewer.userId}`, { role: 'viewer' })).status).toBe(403)
  }, 120_000)
})

// ---- the kill switch (OPS-16) ----

/** Turns OPS-16's `specs.enabled` off or on for organisation A only, as `bun run admin flags set … --deny-org` does. */
async function setSpecsEnabled(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.enabled',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SPC-01 test: Specs on again' : 'SPC-01 test: Specs off' },
  )
}

/** Calls `check` every 100 ms until it is true; the milliseconds it took (throws after `limitMs`). */
async function within(limitMs: number, check: () => Promise<boolean>): Promise<number> {
  const start = Date.now()
  while (Date.now() - start < limitMs) {
    if (await check()) return Date.now() - start
    await Bun.sleep(100)
  }
  throw new Error(`not within ${limitMs} ms`)
}

/**
 * A's Specs rows (a digest per table) and its Specs activity and audit counts: what a refused call must leave alone. Each row goes in
 * by its hash: the documents of a scene for every route are too much for one text in PostgreSQL.
 */
async function specsRowsOfA(): Promise<Record<string, unknown>> {
  const [row] = (await w.t.admin`
    select
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from spec_projects t where org_id = ${A}) as projects,
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from spec_project_members t where org_id = ${A}) as members,
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from spec_project_repositories t where org_id = ${A}) as repositories,
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from specs t where org_id = ${A}) as specs,
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from spec_documents t where org_id = ${A}) as documents,
      (select md5(coalesce(string_agg(md5(t::text), ',' order by md5(t::text)), '')) from spec_document_versions t where org_id = ${A}) as versions,
      (select count(*)::int from spec_activity where org_id = ${A}) as activity,
      (select count(*)::int from audit_events where org_id = ${A} and action like 'specs.%') as audit`) as Array<Record<string, unknown>>
  return row!
}

/** Who the kill switch test calls a route as: the project's owner, or for the organisation's knowledge files an organisation Admin. */
const allowedOn = (route: RouteCase): FixturePerson => (route.action === 'org.manage' ? 'orgAdmin' : 'owner')

describe('the specs.enabled kill switch (OPS-16)', () => {
  test('off for A: every specs route answers 403 feature_disabled within 30 s and changes nothing, B keeps working; back on: every route works within 30 s', async () => {
    // The world's flag service, started as main.ts starts it: LISTEN for changes, and a read every 10 s.
    await w.deps.flags.start()
    try {
      // The data each route is called on (a fresh scene for a write route), made before the switch.
      const shared = await scene({ suggestion: true, agentJob: true, workItems: true, version: true, attachments: true, knowledge: true })
      const scenes = new Map<string, Scene>()
      for (const [id, route] of Object.entries(MATRIX)) scenes.set(id, route.fresh ? await scene(route.fresh) : shared)
      // A scene's suggestion loads its document's room, which writes the Markdown, a version and the authors when it
      // unloads 60 s later, on its own clock: on a slow machine among the refused calls. Unloaded now, they write first.
      for (const { id } of (await w.t.admin`select id from spec_documents where org_id = ${A}`) as Array<{ id: string }>) await collab.unloadRoom(id)
      const listA = () => api(P.owner, 'GET', `${org()}/spec-projects?limit=1`)
      expect((await listA()).status).toBe(200)

      const offAt = Date.now()
      await setSpecsEnabled(false)
      const offMs = await within(30_000, async () => (await listA()).status === 403)
      expect(Date.now() - offAt).toBeLessThan(30_000)
      const before = await specsRowsOfA()
      const problems: string[] = []
      for (const [id, route] of Object.entries(MATRIX)) {
        const answer = await route.call(scenes.get(id)!, P[allowedOn(route)])
        if (answer.status !== 403 || answer.body?.error?.code !== 'feature_disabled' || answer.body?.error?.details?.flag !== 'specs.enabled') {
          problems.push(`${id}: ${answer.status} ${answer.text.slice(0, 160)}`)
        }
      }
      expect(problems).toEqual([])
      expect(await specsRowsOfA()).toEqual(before)
      // Another organisation keeps its Specs.
      expect((await api(P.outsider, 'GET', `${org(c.orgB.id)}/spec-projects`)).status).toBe(200)

      // A minute on, so the calls above are out of the rate limiter's window.
      w.clock.now += 61_000
      const onAt = Date.now()
      await setSpecsEnabled(true)
      const onMs = await within(30_000, async () => (await listA()).status === 200)
      expect(Date.now() - onAt).toBeLessThan(30_000)
      for (const [id, route] of Object.entries(MATRIX)) {
        const answer = await route.call(scenes.get(id)!, P[allowedOn(route)])
        if (answer.status !== expectedStatus(route, allowedOn(route))) problems.push(`${id} back on: ${answer.status} ${answer.text.slice(0, 160)}`)
      }
      expect(problems).toEqual([])
      console.log(`specs.enabled: off took effect in ${offMs} ms, on again in ${onMs} ms`)
    } finally {
      await setSpecsEnabled(true)
      await w.deps.flags.stop()
    }
    // a project for every route, as in the matrix above
  }, 400_000)
})

// ---- request spans ----

describe('request spans', () => {
  test('a Specs request span carries the organisation id and the project id, and no names', async () => {
    const spans: Array<{ attributes: Record<string, unknown>; status: number }> = []
    let n = 0
    const tracer: Tracer = {
      enabled: true,
      startRequestSpan() {
        const spanId = (++n).toString(16).padStart(16, '0')
        return { traceId: spanId.padStart(32, '0'), spanId, end: (attributes, status) => void spans.push({ attributes: { ...attributes }, status }) }
      },
      flush: async () => {},
      shutdown: async () => {},
    }
    const traced = w.app({ deps: { tracer } })
    const span = async (method: string, path: string, body?: unknown) => {
      const answer = await api(P.owner, method, path, body, undefined, traced)
      const last = spans.at(-1)!
      expect(last.status).toBe(answer.status)
      return { answer, attributes: last.attributes }
    }
    const s = await scene()
    const gone = await scene()

    const cases: Array<[string, string, unknown, string, string]> = [
      ['GET', `${org()}/spec-projects/${s.projectId}/specs`, undefined, 'specs.specs.list', s.projectId],
      ['GET', `${org()}/spec-projects/by-key/${s.key}`, undefined, 'specs.projects.getByKey', s.projectId],
      ['GET', `${org()}/specs/${s.specId}`, undefined, 'specs.specs.get', s.projectId],
      ['PATCH', `${org()}/specs/${s.specId}`, { title: 'Sign-in flow' }, 'specs.specs.update', s.projectId],
      ['GET', `${org()}/documents/${s.documentIds[0]}`, undefined, 'specs.document.get', s.projectId],
      ['GET', `${org()}/documents/${s.documentIds[0]}/markdown`, undefined, 'specs.document.markdown', s.projectId],
      ['DELETE', `${org()}/specs/${gone.specId}`, undefined, 'specs.specs.delete', gone.projectId],
      ['POST', `${org()}/specs/${gone.specId}/restore`, undefined, 'specs.specs.restore', gone.projectId],
    ]
    for (const [method, path, body, routeId, projectId] of cases) {
      const { answer, attributes } = await span(method, path, body)
      expect({ routeId, status: answer.status < 300 }).toEqual({ routeId, status: true })
      expect(attributes).toMatchObject({ 'nexgile.route_id': routeId, 'nexgile.org.id': A, 'nexgile.spec_project.id': projectId })
    }
    // A new project's span names the new project; the organisation's list names none.
    const created = await span('POST', `${org()}/spec-projects`, { name: 'Traced project', key: nextKey(), visibility: 'private' })
    expect(created.answer.status).toBe(201)
    expect(created.attributes).toMatchObject({ 'nexgile.org.id': A, 'nexgile.spec_project.id': created.answer.body.id })
    const list = await span('GET', `${org()}/spec-projects`)
    expect(list.attributes['nexgile.org.id']).toBe(A)
    expect(list.attributes).not.toHaveProperty('nexgile.spec_project.id')
    // Ids only: no project name, key, title or email address.
    const text = JSON.stringify(spans)
    for (const name of ['Specs demo', 'Traced project', 'Sign-in flow', s.key, P.owner.email]) expect(text).not.toContain(name)
  })
})
