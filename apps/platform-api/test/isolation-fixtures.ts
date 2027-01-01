/**
 * Isolation fixtures (PLT-04 step 9): one entry for every route of ROUTES, which tenant-isolation.integration.ts
 * calls as members of organisation B with organisation A's ids. The type below makes a route without an entry a
 * compile error, and the suite fails naming any route of the running table that has none.
 *
 * Writing one for a new route:
 * - `setup(ctx)` creates what the route acts on in organisation A (through A's members and the API, `addMember`, or rows)
 *   and returns the request a caller would send for it, with A's ids: `input` (path parameters, query, body), `ids`
 *   (A's resource ids the request names, searched for in every answer), and `mixed`: the same request with B's
 *   `orgId` and A's resource ids, for each route that takes a resource id in its path or body;
 * - `expect` is the status a member of B gets (404 by default; 200 or 201 for a route about the caller's own data,
 *   which must still answer nothing of A);
 * - or `exempt: '<reason>'` when the route holds no organisation data (public routes, the caller's own session).
 * `setup` runs before every call, so each call has fresh data (an open invitation to revoke, a new slug to create).
 */
import { fingerprintOf, makeSshKey } from '@nexgile/shared/git/ssh-signature'
import type { OrgTx } from '@nexgile/db'
import { createHash, randomBytes } from 'node:crypto'
import { type ApiTokenScope, currentLegalVersion, DEFAULT_APPROVAL_POLICY, DEVICE_USER_CODE_SIGNS, PERSONAL_DATA_KINDS, type RouteId } from '@nexgile/platform-client'
import { treeOfDraft } from '@nexgile/spec-model/product-tree'
import { INVITATION_TTL_MS, newInvitationToken } from '../src/modules/orgs/invitation-token.ts'
import { ensureOrgKnowledgeProject } from '../src/specs/org-knowledge-project.ts'
import { marksOf, noteSources } from '../src/specs/restricted/marks.ts'
import { archiveProject, connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../src/specs/store.ts'
import { createApprovalTemplate } from '../src/specs/approval-templates.ts'
import { createRequest, decideRequest, sendRequest, type ChangeRequestsEnv } from '../src/specs/change-requests/service.ts'
import { addPoint, type OpenPointsEnv } from '../src/specs/open-points/service.ts'
import { questionSetsEnv } from '../src/specs/question-sets/env.ts'
import { createSet, sendSets } from '../src/specs/question-sets/sets.ts'
import { checkSourceTarget, insertSources, sharedSource } from '../src/specs/requirement-sources.ts'
import { registerSuggestion, type SuggestionsEnv } from '../src/specs/suggestions.ts'
import { createCategory } from '../src/specs/design-docs/categories.ts'
import { createContract } from '../src/specs/contracts/store.ts'
import { newSecrets, sealSecrets } from '../src/studio/hosted/real/keys.ts'
import { syncProjectRules } from '../src/specs/feature-rules.ts'
import { moveFeature } from '../src/specs/feature-tree.ts'
import { writeAreaMember } from '../src/specs/areas/store.ts'
import { createProjectDoc, deleteProjectDoc } from '../src/specs/project-docs.ts'
import { addStep as addCutoverStep, createPlan as createCutoverPlan, propose as proposeCutover } from '../src/specs/cutover/plans.ts'
import { act as actInCutover, startRun as startCutoverRun } from '../src/specs/cutover/runs.ts'
import { readSteps as readCutoverSteps } from '../src/specs/cutover/store.ts'
import { answerPair as answerFeaturePair, openComparison as openFeatureComparison, rulesOf as rulesOfComparison } from '../src/specs/comparisons/service.ts'
import { replaceRows as replaceComparisonRows } from '../src/specs/comparisons/store.ts'
import { createRecheck } from '../src/specs/feature-rechecks/service.ts'
import { writeRules as writeOldSpecRules } from '../src/specs/old-specs/rules.ts'
import { createPlan as createOldSpecPlan } from '../src/specs/old-specs/service.ts'
import { insertFindings as insertOldSpecFindings, readFiles as readOldSpecFiles, writeFiles as writeOldSpecFiles } from '../src/specs/old-specs/store.ts'
import { newPieces } from '../src/specs/code-sorts/pieces.ts'
import { insertSystem, readSystem, setRepositories as setSystemRepositories, writeSystem } from '../src/specs/old-system/store.ts'
import { insertPublication, takePublication, writeReady } from '../src/specs/old-system-files/store.ts'
import { hold, insertSample, placesOf as drawnPlacesOf, setGraders } from '../src/specs/rule-samples/store.ts'
import { insertFile as insertVerdictFile, insertRows as insertVerdictRows } from '../src/specs/rule-samples/verdict-files/store.ts'
import { answerPairs as answerReasonPairs, insertCheck as insertReasonCheck, pairsOf as reasonPairsOf, putPairs as putReasonPairs, putRequests as putReasonRequests, readCheck as readReasonCheck, writeCheck as writeReasonCheck, writeRules as writeReasonRules } from '../src/specs/rule-reasons/store.ts'
import { insertRepositories as insertSortRepositories, insertSort, readRepository as readSortRepository, readSort, writeFiles as writeSortFiles, writePieces, writeRepository as writeSortRepository, writeSort } from '../src/specs/code-sorts/store.ts'
import { addRepositories as addPastWorkRepositories, insertItems as insertPastWorkItems, insertPastWork, insertPhases as insertPastWorkPhases, insertSources as insertPastWorkSources, putIntoPhases as putPastWorkIntoPhases, readPastWork, repositoriesOf as pastWorkRepositoriesOf, writeJoined as writePastWorkJoined, writePastWork } from '../src/specs/past-work/store.ts'
import { insertItems as insertRecheckItems, readItems as readRecheckItems, writeItem as writeRecheckItem, writeRecheck } from '../src/specs/feature-rechecks/store.ts'
import { insertCells, insertComparison, readCells, readComparisons, writeCell, writeComparison } from '../src/specs/product-forks/store.ts'
import { setForks } from '../src/specs/product-forks/service.ts'
import { createRun as createRecoveryRun } from '../src/specs/recovery/service.ts'
import { insertAreas as insertRecoveryAreas, insertRun as insertRecoveryRun, writeRun as writeRecoveryRun } from '../src/specs/recovery/store.ts'
import { TREE_LIMITS as RECOVERY_TREE_SIZES } from '../src/specs/recovery/tree-service.ts'
import { writeTree as writeRecoveryTree } from '../src/specs/recovery/tree-store.ts'
import { rulesWithCode, type RuleWithCode } from '../src/specs/rule-verdicts/evidence.ts'
import { insertVerdicts, verdictsByIds, writeVerdicts } from '../src/specs/rule-verdicts/store.ts'
import { insertChange as insertValueChange, insertPlaces, placeRows } from '../src/specs/value-changes/store.ts'
import { insertChange, insertTexts, readChange, writeChange } from '../src/specs/word-changes/store.ts'
import { addDate as addClosingDate, addPoint as addClosingPoint, closeSystem, propose as proposeClosing, startClosing } from '../src/specs/parity/closing/service.ts'
import { closingJson } from '../src/specs/parity/closing/reads.ts'
import { proposeForRows } from '../src/specs/product-merges/agent.ts'
import { loadMerge } from '../src/specs/product-merges/load.ts'
import { chooseRows, createMerge } from '../src/specs/product-merges/service.ts'
import { importMeasurements } from '../src/specs/measurements/service.ts'
import { readMeasurementFile } from '../src/specs/measurements/read-file.ts'
import { insertShared, readShared } from '../src/specs/shared-requirements/store.ts'
import { importRun as importParityRun, addRule as addParityRunRule, runsOf as parityRunsOf } from '../src/specs/parity/runs/service.ts'
import { addFolder } from '../src/specs/folders/service.ts'
import { addPlaces, placesOf, setStates } from '../src/specs/places/service.ts'
import { writeProposals } from '../src/specs/parity/proposals.ts'
import { createPlan, decideItems, pairItem } from '../src/specs/parity/service.ts'
import { addRecord, addStep, transitionOf } from '../src/specs/parity/transition/service.ts'
import { createSpecsNotifier } from '../src/notifications/producers.ts'
import { setSpecFeatures } from '../src/specs/features.ts'
import { createThread, type CommentsEnv } from '../src/specs/comments.ts'
import { findingsEnv, reportFinding } from '../src/specs/findings.ts'
import { putShare } from '../src/specs/shares.ts'
import { addDependency, addLink, createWorkItem, type WorkItemsContext } from '../src/specs/work-items/service.ts'
import { addContext } from '../src/specs/work-items/context.ts'
import { createPhase, createView } from '../src/specs/work-items/views.ts'
import { writeDocumentVersion } from '../src/specs/collab/versions.ts'
import { insertExport, insertImport, updateExport } from '../src/specs/repo-sync/store.ts'
import { retirementTelling } from '../src/specs/retirement/routes.ts'
import { approversOf, dayOf, decideRetirement, planRetirement } from '../src/specs/retirement/service.ts'
import { currentPlan } from '../src/specs/retirement/store.ts'
import { packEncrypted } from '../src/notifications/email-data.ts'
import { studioEnv } from '../src/studio/env.ts'
import { createProject as createStudioProject, saveVersion as saveStudioVersion, type StudioActor } from '../src/studio/projects/service.ts'
import { addKnowledgeFile } from './helpers/knowledge-file.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { insertToken } from '../src/modules/api-tokens/store.ts'
import { AiSettingsService } from '../src/modules/ai-settings/service.ts'
import { createNoteDocument } from '../src/knowledge/documents.ts'
import { updateFile as updateKnowledgeFile } from '../src/knowledge/files.ts'
import { createUploads } from '../src/knowledge/uploads.ts'
import { createFolder as createKnowledgeFolder } from '../src/knowledge/folders.ts'
import { createLink } from '../src/knowledge/links.ts'
import { deleteTogether } from '../src/knowledge/tree/deleting.ts'
import { lookInside } from '../src/knowledge/tree/inside.ts'
import { insertConnection as insertDocumentConnection } from '../src/knowledge/connections/store.ts'
import { setSystem, storeTools } from '../src/knowledge/systems/store.ts'
import { markDue, storePublishing } from '../src/specs/publishing/store.ts'
import { insertTarget as insertPublishTarget } from '../src/specs/publishing/target-store.ts'
import { insertTracker } from '../src/trackers/store.ts'
import { saveProgram } from '../src/cowork/chat/store.ts'
import { insertHome } from '../src/cowork/chat/workstreams/store.ts'
import { createSource as createKnowledgeSource, pushFiles as pushKnowledgeFiles } from '../src/knowledge/sources.ts'
import { uniqueEmail, type TwoOrgContext } from './helpers/two-orgs.ts'
import { addQuote, createFeedbackItem, createTheme, formIntake, updateForm, type FeedbackEnv } from '../src/feedback/service.ts'
import { makeAddress } from '../src/cowork/task-starts/address.ts'
import { taskStartsEnvOf } from '../src/cowork/task-starts/env.ts'
import { addMessages, putTasks } from '../src/cowork/task-starts/store.ts'
import { insertTrigger } from '../src/cowork/task-triggers/store.ts'
import { makeAlarmAddress } from '../src/feedback/alarms/address.ts'
import { countAlarms } from '../src/feedback/alarms/count.ts'
import { readAlarms } from '../src/feedback/alarms/read.ts'
import { keepTest } from '../src/feedback/connect.ts'
import { makeFeedbackAddress } from '../src/feedback/mail/address.ts'
import { createSender, makeSenderSecret } from '../src/feedback/senders.ts'
import { insertLink } from '../src/feedback/store.ts'
import { addTestCaseComment, createTestCase, type TestsEnv } from '../src/testing/service.ts'
import { testDataEnv } from '../src/testing/test-data/routes.ts'
import { createSet as createTestData, setDataOfCase } from '../src/testing/test-data/service.ts'
import { createTestRun, updateTestExecution } from '../src/testing/runs.ts'
import { createFrozenRelease } from '../src/specs/releases/freeze.ts'
import { freezeEnv } from '../src/specs/releases/routes.ts'
import { createRelease } from '../src/specs/releases/store.ts'
import { createTestBug, linkBugWorkItem } from '../src/testing/bugs.ts'
import { changeNotes } from '../src/automations/notes.ts'
import { createAutomation, lockedAutomation, runNow, type AutomationsEnv } from '../src/automations/service.ts'
import { indexSpec } from '../src/specs/search/indexer.ts'
import { importExport, sendCode } from './helpers/code-imports.ts'
import { exportText } from '../src/testing/db-export.ts'
import { aRuleChange, RULE_FEATURE, writeMarkdown } from './helpers/feature-rules.ts'
import { newCodeFolder } from './helpers/new-code.ts'
import { aDifference } from './helpers/differences.ts'
import { aReleaseFix } from './helpers/release-fixes.ts'
import { someCallers } from './helpers/api-callers.ts'
import { anEntry, anImpactReport } from './helpers/impact.ts'
import { anOverlap } from './helpers/overlaps.ts'
import { anUrgentFix } from './helpers/urgent-fixes.ts'
import { guestInvitationRows, guestRows } from './helpers/guests.ts'
import { contentOfReadySkill, readySkill } from '@nexgile/agent-spec/skills/ready'
import { packageForm, SMALL_PACKAGE } from './helpers/package-form.ts'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { packPluginBundle } from '@nexgile/shared/plugins/bundle'
import { publishVersion, type LibraryEnv } from '../src/skills-library/service.ts'
import { orgPluginsEnv } from '../src/modules/org-plugins/handlers.ts'
import { addFile as addPluginFile, updatePlugin as updateOrgPlugin } from '../src/modules/org-plugins/service.ts'

export interface FixtureRequest {
  params?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
}

export interface FixtureSetup {
  /** The request with A's ids (the cross-organisation pass). */
  input: FixtureRequest
  /** Ids of A's resources in the request (none may come back in an answer). */
  ids: string[]
  /** The request with B's organisation and A's resource ids (the mixed-ids pass), for routes that take a resource id. */
  mixed?: FixtureRequest
  /** What a member of B gets (default 404). */
  expect?: number
  /** What somebody of no organisation gets, where that is another answer: a route about the caller's own data that one of their organisations has to have. */
  expectOfNoOrg?: number
  /**
   * A `session` redirect route with `signedOut` (bind-routes.ts, WEB-16's source callback): what the signed-out pass
   * gets instead of 401, a redirect to a page that says the person is signed out.
   */
  signedOutRedirect?: { status: number; location: string }
}

export type IsolationFixture =
  | { setup(ctx: TwoOrgContext): Promise<FixtureSetup>; exempt?: never }
  | {
      exempt: string
      setup?: never
      /**
       * A route without a session (a webhook) that answers a call without its own credential with something other than
       * 401: the request the signed-out pass sends, and the status and code it must get.
       */
      signedOut?: { request: FixtureRequest; status: number; code: string }
    }

/** An OAuth authorization request of the first-party client, claimed by A's owner (HND-06). */
async function aOAuthRequest(ctx: TwoOrgContext, body: unknown): Promise<FixtureSetup> {
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into oauth_requests (id, client_id, user_id, redirect_uri, scopes, resources, code_challenge, created_at, expires_at)
    values (${id}, 'nexgile-desktop-cloud', ${ctx.members.A.owner.userId}, 'http://localhost:6477/callback', '{specs:read}', '{/mcp}',
      ${'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'}, ${at}, ${new Date(at.getTime() + 600_000)})`
  return { input: { params: { requestId: id }, ...(body === undefined ? {} : { body }) }, ids: [id] }
}

/** The code of a program that waits for a sign-in, opened by A's owner (CLI-1). */
async function aDeviceCode(ctx: TwoOrgContext): Promise<FixtureSetup> {
  const { ids } = await aOAuthRequest(ctx, undefined)
  const at = new Date(ctx.world.clock.now)
  const userCode = Array.from({ length: 8 }, () => DEVICE_USER_CODE_SIGNS[Math.floor(Math.random() * DEVICE_USER_CODE_SIGNS.length)]!).join('')
  await ctx.world.t.admin`
    insert into oauth_device_codes (device_hash, request_id, user_code, created_at, expires_at, interval_seconds)
    values (${createHash('sha256').update(userCode).digest()}, ${ids[0]!}, ${userCode}, ${at}, ${new Date(at.getTime() + 600_000)}, 5)`
  return { input: { body: { userCode } }, ids }
}

/** A live OAuth grant of A's owner to the first-party client (HND-06): the same grant each time, extended. */
/** What everybody of A has seen of a tour (LIB-5, PRV-5). */
async function seenTour(ctx: TwoOrgContext, tour: string): Promise<FixtureSetup> {
  const step = `a_secret_step_${String(++n).replace(/\d/g, (digit) => 'abcdefghij'[Number(digit)]!)}`
  for (const { userId } of Object.values(ctx.members.A)) await ctx.world.t.admin`insert into user_tours (user_id, tour, step) values (${userId}, ${tour}, ${step}) on conflict (user_id, tour) do update set step = excluded.step`
  return { input: { params: { orgId: A(ctx) } }, ids: [step] }
}
async function aOAuthGrant(ctx: TwoOrgContext): Promise<string> {
  const g = await issueTestGrant({ db: ctx.world.t.db, userId: ctx.members.A.owner.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(ctx.world.clock.now) })
  return g.grantId
}

let n = 0
const freshSlug = () => `iso-new-${++n}-${Date.now().toString(36)}`

/** A ready export of organisation A (asked by its owner), or a personal export of A's owner. */
async function anExport(ctx: TwoOrgContext, kind: 'org' | 'personal'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const owner = ctx.members.A.owner.userId
  const at = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into data_exports (id, kind, org_id, owner_user_id, requested_by, status, object_id, file_name, size_bytes, counts, created_at, finished_at, expires_at)
    values (${id}, ${kind}, ${kind === 'org' ? ctx.orgA.id : null}, ${kind === 'personal' ? owner : null}, ${owner}, 'ready', ${Bun.randomUUIDv7()},
      'nexgile-export-a.zip', 100, '{"members": 4}'::jsonb, ${at}, ${at}, ${new Date(at.getTime() + 7 * 86_400_000)})`
  return id
}

/**
 * An open invitation of A, as A's admin would make it (inserted directly: the suite makes a few dozen, more than the
 * 20 an inviter may send in an hour).
 */
/** A token of A (PLT-14): A's owner's personal token, or a service token A's owner made. */
async function aToken(ctx: TwoOrgContext, kind: 'personal' | 'service', scopes: readonly ApiTokenScope[] = ['org:read']): Promise<{ id: string; prefix: string }> {
  const owner = ctx.members.A.owner.userId
  const at = new Date(ctx.world.clock.now)
  const { row } = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) =>
    insertToken(tx, {
      kind,
      userId: kind === 'personal' ? owner : null,
      name: `A ${kind} ${Bun.randomUUIDv7().slice(-6)}`,
      scopes: [...scopes],
      serviceRole: kind === 'service' ? 'viewer' : null,
      createdBy: owner,
      createdAt: at,
      expiresAt: new Date(at.getTime() + 30 * 86_400_000),
    }),
  )
  return { id: row.id, prefix: row.displayPrefix }
}

async function aInvitation(ctx: TwoOrgContext): Promise<{ id: string; token: string; email: string }> {
  const email = uniqueEmail('invited', 'a.test')
  const { token, hash } = newInvitationToken()
  const id = Bun.randomUUIDv7()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`
    insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
    values (${id}, ${ctx.orgA.id}, ${email}, 'viewer', ${Buffer.from(hash)}, ${ctx.members.A.admin.userId}, ${new Date(now)}, ${new Date(now + INVITATION_TTL_MS)})`
  return { id, token, email }
}

/** A step of A's setup, handed to a colleague who has not opened the link: those before it are taken back, so there is always room. */
async function aHandover(ctx: TwoOrgContext): Promise<{ id: string; token: string }> {
  const { token, hash } = newInvitationToken()
  const id = Bun.randomUUIDv7()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`update setup_handovers set revoked_at = ${new Date(now)} where org_id = ${ctx.orgA.id} and step = 'git' and revoked_at is null`
  await ctx.world.t.admin`
    insert into setup_handovers (id, org_id, step, email, token_hash, handed_by, created_at, expires_at)
    values (${id}, ${ctx.orgA.id}, 'git', ${uniqueEmail('colleague', 'a.test')}, ${Buffer.from(hash)}, ${ctx.members.A.admin.userId}, ${new Date(now)}, ${new Date(now + INVITATION_TTL_MS)})`
  return { id, token }
}

/** An open request for the role Editor in A, of a viewer there. */
async function aRoleRequest(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  const userId = Bun.randomUUIDv7()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`insert into users (id, primary_email, email_verified) values (${userId}, ${uniqueEmail('viewer', 'a.test')}, true)`
  await ctx.world.t.admin`insert into memberships (org_id, user_id, role) values (${ctx.orgA.id}, ${userId}, 'viewer')`
  await ctx.world.t.admin`
    insert into role_requests (id, org_id, user_id, created_at, expires_at)
    values (${id}, ${ctx.orgA.id}, ${userId}, ${new Date(now)}, ${new Date(now + 30 * 86_400_000)})`
  return id
}

/** An open request to be let into A, of somebody who is in no organisation. */
async function aJoinRequest(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  const userId = Bun.randomUUIDv7()
  const email = uniqueEmail('asker', 'a.test')
  const now = ctx.world.clock.now
  await ctx.world.t.admin`insert into users (id, primary_email, email_verified) values (${userId}, ${email}, true)`
  await ctx.world.t.admin`
    insert into join_requests (id, org_id, user_id, email, created_at, expires_at)
    values (${id}, ${ctx.orgA.id}, ${userId}, ${email}, ${new Date(now)}, ${new Date(now + 30 * 86_400_000)})`
  return id
}

/**
 * A secret of A, written by A's owner through the secrets service (so it is encrypted with A's key). A workspace
 * secret belongs to a new workspace of A whose owner is none of A's four members, so the role matrix sees each of
 * them refused (403) like the other routes their role may not use.
 */
async function aSecret(ctx: TwoOrgContext, scope: 'org' | 'workspace'): Promise<{ id: string; name: string; workspaceId: string | null }> {
  const owner = ctx.members.A.owner.userId
  const workspaceId = scope === 'workspace' ? ctx.world.workspaces.add(ctx.orgA.id, Bun.randomUUIDv7()) : null
  const name = `ISO_A_${++n}_${Date.now().toString(36).toUpperCase()}`
  const actor = { userId: owner, requestId: `iso-${n}`, ip: '127.0.0.1', userAgent: null }
  const { secret } = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => ctx.world.deps.keys.secrets.put(tx, actor, workspaceId ? { scope: 'workspace', workspaceId } : { scope: 'org' }, name, { value: guardedValue(), kind: 'env' }),
    { userId: owner },
  )
  return { id: secret.id, name, workspaceId }
}

/** The body a member of B sends to overwrite one of A's secrets. */
const intruderValue = () => ({ value: guardedValue(), kind: 'env' })

/**
 * A GitHub installation of A with one repository (rows written directly, as the install flow and the sync would),
 * and an open install attempt of A's admin whose state the caller knows.
 */
async function aInstallation(ctx: TwoOrgContext): Promise<{ id: string; login: string; repoId: string; fullName: string; externalId: string }> {
  const id = Bun.randomUUIDv7()
  const repoId = Bun.randomUUIDv7()
  const externalId = String(700_000 + ++n)
  const login = `acme-a-iso-${n}-${Date.now().toString(36)}`
  const fullName = `${login}/secret-repo-${n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${id}, ${ctx.orgA.id}, 'github', ${externalId}, ${login}, 'organization', 'selected', ${{ metadata: 'read', contents: 'write' }}::jsonb, ${ctx.members.A.admin.userId}, ${now}, ${now})`
  await ctx.world.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repoId}, ${ctx.orgA.id}, ${id}, 'github', ${String(900_000 + n)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${now})`
  return { id, login, repoId, fullName, externalId }
}

/** PRQ-1: a reviewed pull request of A's repository with one finding, and the review switched on for it. */
async function aReview(ctx: TwoOrgContext): Promise<{ repoId: string; fullName: string; findingId: string; ids: string[] }> {
  const c = await aInstallation(ctx)
  const org = ctx.orgA.id
  const [reviewId, findingId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const at = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`insert into review_repositories (org_id, repository_id, is_on, forks, changed_by, changed_at) values (${org}, ${c.repoId}, true, false, ${ctx.members.A.admin.userId}, ${at})`
  await ctx.world.t.admin`
    insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, trigger, status, step, summary, max_cost_usd, created_at, started_at, finished_at)
    values (${reviewId}, ${org}, ${c.repoId}, 7, ${'a'.repeat(40)}, 'main', true, 'host', 'completed', 'write', 'A secret summary', 1, ${at}, ${at}, ${at})`
  await ctx.world.t.admin`
    insert into pull_request_review_findings (id, org_id, review_id, repository_id, pr_number, path, side, line, said_line, code, anchor, severity, category, certainty, title, reason, failure, status, status_at, created_at)
    values (${findingId}, ${org}, ${reviewId}, ${c.repoId}, 7, 'a-secret/file.ts', 'new', 3, 3, 'a secret line', ${'a'.repeat(16)}, 'must', 'security', 'sure', 'A secret finding', 'r', 'f', 'open', ${at}, ${at})`
  // PRQ-2: a rule of the team, and a kind of finding that people closed again and again
  await ctx.world.t.admin`
    insert into review_rules (org_id, repository_id, branch, commit_sha, files, read_at)
    values (${org}, ${c.repoId}, 'main', ${'a'.repeat(40)}, (${{ v: [{ path: 'REVIEW.md', state: 'read', text: 'A secret rule', sha: null }] }}::jsonb) -> 'v', ${at})`
  await ctx.world.t.admin`insert into review_kinds (org_id, repository_id, kind, state, created_at) values (${org}, ${c.repoId}, 'secret kind', 'proposed', ${at})`
  return { repoId: c.repoId, fullName: c.fullName, findingId, ids: [c.repoId, c.fullName, reviewId, findingId, 'A secret summary', 'A secret finding', 'a-secret/file.ts', 'A secret rule', 'secret kind'] }
}

function reviewFixture(make: (r: { repoId: string; findingId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aReview(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** PRQ-9: a rule of A that approved a pull request, with the lock open. */
function approvalFixture(make: (r: { repoId: string; ruleId: string; approvalId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown; /** Nothing of A is in it but the organisation. */ namesNothing?: true }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aInstallation(ctx)
      const org = ctx.orgA.id
      const [ruleId, approvalId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [at, since] = [new Date(ctx.world.clock.now), new Date(ctx.world.clock.now - 20 * 86_400_000)]
      const by = ctx.members.A.owner.userId
      const rule = { paths: ['a-secret/**'], maxLines: 40, authors: [], checks: ['a secret check'], maxPerDay: 3 }
      await ctx.world.t.admin`insert into org_git_settings (org_id, approvals_open, approvals_open_by, approvals_open_at, updated_at) values (${org}, true, ${by}, ${at}, ${at}) on conflict (org_id) do update set approvals_open = true`
      await ctx.world.t.admin`
        insert into review_approval_rules (id, org_id, repository_id, paths, max_lines, checks, max_per_day, state, watch_since, approve_since, created_by, created_at, changed_by, changed_at)
        values (${ruleId}, ${org}, ${c.repoId}, array['a-secret/**'], 40, array['a secret check'], 3, 'approve', ${since}, ${at}, ${by}, ${since}, ${by}, ${at})`
      await ctx.world.t.admin`
        insert into review_approvals (id, org_id, repository_id, rule_id, rule, pr_number, head_sha, state, files, lines, checks, host_ref, given_at, looked_at, created_at, changed_at)
        values (${approvalId}, ${org}, ${c.repoId}, ${ruleId}, ${rule}::jsonb, 7, ${'a'.repeat(40)}, 'approved', 1, 2, (${{ v: [{ name: 'a secret check', state: 'passed' }] }}::jsonb) -> 'v', '1', ${at}, ${at}, ${at}, ${at})`
      const { namesNothing, ...input } = make({ repoId: c.repoId, ruleId, approvalId }, ctx)
      return { input, ids: [c.repoId, c.fullName, ruleId, approvalId, 'a-secret/**', 'a secret check'], ...(!namesNothing && { mixed: underB(ctx, input) }) }
    },
  }
}

/** An open pull request of a repository of A (PRQ-4) with the page that it showed last, so that no Git host has to be asked. */
async function aPullRequest(ctx: TwoOrgContext): Promise<{ repositoryId: string; url: string; ids: string[] }> {
  const repo = await aInstallation(ctx)
  const id = Bun.randomUUIDv7()
  const now = new Date(ctx.world.clock.now)
  const url = `https://github.com/${repo.fullName}/pull/7`
  const title = `Secret pull request ${n}`
  const path = `secret/file-${n}.ts`
  const request = {
    number: 7, title, state: 'open', url, headRef: `secret-branch-${n}`, baseRef: 'main', headSha: HEAD_7, baseSha: 'b'.repeat(40), author: null, isByProgram: false, openedAt: null, changedAt: null, body: 'What only A knows.', checks: [],
    summary: { checks: 'none', review: 'none' }, reviewers: [], approvalsMissing: null, additions: 1, deletions: 0, files: 1, commits: 1, mergedAt: null,
  }
  const file = { path, previousPath: null, status: 'added', additions: 1, deletions: 0, without: null, quiet: null, isMoved: false, isPicture: false, digest: 'x' }
  await ctx.world.t.admin`
    insert into pull_requests (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, head_sha, read_at) values (${id}, ${ctx.orgA.id}, ${repo.repoId}, 7, ${title}, ${url}, 'open', ${request.headRef}, 'main', ${HEAD_7}, ${now})`
  await ctx.world.t.admin`
    insert into pull_request_pages (org_id, pull_request_id, head_sha, page, files, read_at)
    values (${ctx.orgA.id}, ${id}, ${HEAD_7}, ${{ request, commits: { head: HEAD_7, commits: [], isMore: false } }}::jsonb, ${{ version: 2, head: HEAD_7, files: [file], isMore: false, groups: [{ kind: 'code', folder: 'secret', files: [0] }] }}::jsonb, ${now})`
  await ctx.world.t.admin`insert into pull_request_repositories (org_id, repository_id, wanted_at, looked_at) values (${ctx.orgA.id}, ${repo.repoId}, ${now}, ${now})`
  return { repositoryId: repo.repoId, url, ids: [repo.repoId, repo.fullName, id, title, path, request.headRef] }
}
const HEAD_7 = '7'.repeat(40)
const SOME_ID = '01a2273d-97a2-7000-9e62-918f72541c84'
/** A route of that pull request; asked with B's own organisation it is not there. */
const pullRequestFixture = ({ params: more, ...rest }: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown } = {}): IsolationFixture => ({
  setup: async (ctx) => {
    const { repositoryId, ids } = await aPullRequest(ctx)
    const params = { repositoryId, number: '7', ...more }
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})

/** The numbers of A that show whether it helps (CTL-11): a repository in which agents had something merged, and a group that is large enough to have numbers. */
async function someBenefit(ctx: TwoOrgContext): Promise<{ groupId: string; repositoryId: string; ids: string[] }> {
  const repo = await aInstallation(ctx)
  const { admin } = ctx.world.t
  const org = ctx.orgA.id
  const [groupId, day] = [Bun.randomUUIDv7(), new Date(ctx.world.clock.now - 86_400_000).toISOString().slice(0, 10)]
  const name = `Secret group ${n}`
  await admin`insert into spend_groups (org_id, id, name, from_directory) values (${org}, ${groupId}, ${name}, false)`
  await admin`insert into benefit_orgs (org_id, began_on, counted_until, counted_at) values (${org}, ${`${day.slice(0, 7)}-01`}, ${day}, now()) on conflict (org_id) do update set began_on = excluded.began_on, counted_until = excluded.counted_until, counted_at = excluded.counted_at`
  await admin`insert into benefit_sums (org_id, day, made_by, work, repository_id, place, opened, merged, merge_minutes) values (${org}, ${day}, 'agent', 'thread', ${repo.repoId}, ${groupId}, 1, 1, '{60}')`
  await admin`insert into benefit_people (org_id, span, starts_on, place, used, of_people) values (${org}, 'month', ${`${day.slice(0, 7)}-01`}, ${groupId}, 6, 9)`
  return { groupId, repositoryId: repo.repoId, ids: [repo.repoId, repo.fullName, groupId, name] }
}
/** The wiki of a repository of A (WIS-3), with one page and a part that somebody wrote by hand. */
async function aWiki(ctx: TwoOrgContext): Promise<{ repositoryId: string; page: string; section: string; ids: string[] }> {
  const repo = await aInstallation(ctx)
  const [pageId, section] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const page = `secret-page-${n}`
  const now = new Date(ctx.world.clock.now)
  const commit = 'a'.repeat(40)
  await ctx.world.t.admin`insert into repository_wikis (org_id, repository_id, commit_sha, checked_at, created_by) values (${ctx.orgA.id}, ${repo.repoId}, ${commit}, ${now}, ${ctx.members.A.admin.userId})`
  await ctx.world.t.admin`
    insert into repository_wiki_pages (id, org_id, repository_id, slug, kind, title, position, commit_sha, checked_at, written_at, written_for)
    values (${pageId}, ${ctx.orgA.id}, ${repo.repoId}, ${page}, 'overview', ${`Secret page ${n}`}, 0, ${commit}, ${now}, ${now}, 'x')`
  await ctx.world.t.admin`
    insert into repository_wiki_sections (id, org_id, page_id, position, heading, body, by_hand, written_by, written_at)
    values (${section}, ${ctx.orgA.id}, ${pageId}, 0, ${`Secret part ${n}`}, 'What only A knows.', true, ${ctx.members.A.admin.userId}, ${now})`
  return { repositoryId: repo.repoId, page, section, ids: [repo.repoId, repo.fullName, page, section] }
}
/** A database of A that a chat can ask (WIS-4), with a table and a question in its record. Its secret is never opened here: B's calls are refused before. */
async function aDatabase(ctx: TwoOrgContext) {
  const [id, question, note] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const [name, table] = [`secret-sales-${++n}`, `secret_table_${n}`]
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into data_connections (org_id, id, name, system, way, settings, secret_encrypted, secret_set_at, seen, max_seconds, max_rows, max_bytes, person_day_bytes, proof, proven_at, created_by, created_at, updated_at)
    values (${ctx.orgA.id}, ${id}, ${name}, 'postgresql', 'password', ${`{"host": "secret-${n}.example.com", "database": "sales", "user": "reader"}`}::text::jsonb, ${crypto.getRandomValues(new Uint8Array(48))}, ${now}, ${'{"schemas": ["public"], "tables": []}'}::text::jsonb, 60, 1000, 1000000000, 1000000000,
      ${`{"at": "${now.toISOString()}", "onlyReads": true, "steps": [], "version": null, "warnings": []}`}::text::jsonb, ${now}, ${ctx.members.A.admin.userId}, ${now}, ${now})`
  await ctx.world.t.admin`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${ctx.orgA.id}, ${id}, 'public', ${table}, 'table', '[]'::jsonb, 'seen')`
  await ctx.world.t.admin`
    insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, asked_at, seen_at)
    values (${ctx.orgA.id}, ${question}, ${id}, ${name}, ${ctx.members.A.admin.userId}, ${`Secret question ${n}`}, ${`select 1 from ${table}`}, 'ok', ${now}, ${now})`
  await ctx.world.t.admin`
    insert into data_notes (org_id, id, connection_id, schema_name, table_name, note, state, person_id, created_at, updated_at)
    values (${ctx.orgA.id}, ${note}, ${id}, 'public', ${table}, ${`Secret note ${n}`}, 'kept', ${ctx.members.A.admin.userId}, ${now}, ${now})`
  const admin = ctx.members.A.admin.userId
  await ctx.world.t.admin`insert into data_people (org_id, user_id, fields, updated_by, updated_at) values (${ctx.orgA.id}, ${admin}, ${`{"region": ["Secret region ${n}"]}`}::text::jsonb, ${admin}, ${now}) on conflict (org_id, user_id) do nothing`
  await ctx.world.t.admin`
    insert into data_person_accounts (org_id, connection_id, user_id, id, account, secret_encrypted, set_at) values (${ctx.orgA.id}, ${id}, ${admin}, ${Bun.randomUUIDv7()}, ${`secret_account_${n}`}, ${crypto.getRandomValues(new Uint8Array(48))}, ${now})`
  const [page, schedule] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await ctx.world.t.admin`
    insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
    values (${ctx.orgA.id}, ${page}, ${id}, ${`Secret page ${n}`}, ${`select 1 from ${table}`}, ${JSON.stringify(DATA_LOOK)}::text::jsonb, 'again', '{}'::jsonb, ${'0'.repeat(64)}, ${now}, ${ctx.members.A.admin.userId}, ${now}, ${now})`
  await ctx.world.t.admin`
    insert into data_schedules (org_id, id, page_id, person_id, days, minute, time_zone, goes_to, when_away, next_at, created_at, updated_at)
    values (${ctx.orgA.id}, ${schedule}, ${page}, ${ctx.members.A.admin.userId}, ${'{1}'}::smallint[], 480, 'UTC', 'me', 'later', ${new Date(now.getTime() + 86_400_000)}, ${now}, ${now})`
  await ctx.world.t.admin`
    insert into data_schedule_runs (org_id, id, schedule_id, due_at, state, ended_at, created_at) values (${ctx.orgA.id}, ${Bun.randomUUIDv7()}, ${schedule}, ${now}, 'sent', ${now}, ${now})`
  // ACR-9: a question of A that waits for its turn there, and how the source is
  await ctx.world.t.admin`insert into data_turns (org_id, id, connection_id, user_id, is_program, asked_at, seen_at, limit_ms) values (${ctx.orgA.id}, ${Bun.randomUUIDv7()}, ${id}, ${admin}, false, ${now}, ${now}, 60000)`
  await ctx.world.t.admin`insert into data_source_load (org_id, connection_id, work, away_since, tried_at) values (${ctx.orgA.id}, ${id}, '{}'::jsonb, ${now}, ${now})`
  return { id, question, note, table, page, schedule, ids: [id, name, question, note, table, page, `Secret page ${n}`, schedule] }
}
/** What A's admin asked the company map (USE-10), counted in a database of A. */
async function aMapQuestion(ctx: TwoOrgContext) {
  const database = await aDatabase(ctx)
  const [id, now] = [Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
  await ctx.world.t.admin`
    insert into company_map_asked (org_id, id, person_id, question, question_key, state, connection_id, plan, plan_notes, created_at, ended_at)
    values (${ctx.orgA.id}, ${id}, ${ctx.members.A.admin.userId}, ${`Secret words ${n}`}, ${'0'.repeat(64)}, 'card', ${database.id}, ${JSON.stringify({ statement: `select 1 from ${database.table}`, checkStatement: null, look: DATA_LOOK, noteIds: [] })}::text::jsonb, ${'0'.repeat(64)}, ${now}, ${now})`
  return { id, ids: [...database.ids, id, `Secret words ${n}`] }
}
/** What a word means for A's admin (USE-1). */
async function aChosenWord(ctx: TwoOrgContext) {
  const [id, word] = [Bun.randomUUIDv7(), `Secret word ${++n}`]
  await ctx.world.t.admin`
    insert into company_map_word_choices (org_id, id, person_id, word, said, means, chosen_at)
    values (${ctx.orgA.id}, ${id}, ${ctx.members.A.admin.userId}, ${word.toLowerCase()}, ${word}, 'number/turnover', ${new Date(ctx.world.clock.now)})`
  return { input: { params: { orgId: A(ctx) } }, ids: [id, word] }
}
/** A question of A with its known answer, what came out of it, and a measurement that goes on (PRV-2). */
async function aKnownQuestion(ctx: TwoOrgContext) {
  const database = await aDatabase(ctx)
  const source = await aCompanySource(ctx)
  const [id, done, waiting, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
  const words = `Secret question ${++n}`
  const [org, by, admin] = [ctx.orgA.id, ctx.members.A.admin.userId, ctx.world.t.admin]
  const plan = JSON.stringify({ statement: `select 1 from ${database.table}`, checkStatement: null, look: DATA_LOOK, noteIds: [] })
  await admin`insert into company_map_questions (org_id, id, question, known, needs, added_by, added_at, changed_at) values (${org}, ${id}, ${words}, '{"kind":"number","is":"4711.0815","also":[]}', ${`{${source.key}}`}::text[], ${by}, ${now}, ${now})`
  await admin`delete from company_map_measures where org_id = ${org} and state = 'waiting'`
  await admin`insert into company_map_measures (org_id, id, why, person_id, state, time_zone, created_at, ended_at) values (${org}, ${done}, 'person', ${by}, 'done', 'UTC', ${now}, ${now})`
  await admin`insert into company_map_measures (org_id, id, why, person_id, state, time_zone, created_at, next_try_at) values (${org}, ${waiting}, 'person', ${by}, 'waiting', 'UTC', ${now}, ${now})`
  await admin`
    insert into company_map_measured (org_id, measure_id, question_id, question_revision, ask_id, verdict, connection_id, plan, measured_at)
    values (${org}, ${done}, ${id}, 1, ${Bun.randomUUIDv7()}, 'right', ${database.id}, ${plan}::text::jsonb, ${now}), (${org}, ${waiting}, ${id}, 1, ${Bun.randomUUIDv7()}, null, null, null, null)`
  const model = `secret-model-${n}`
  await admin`insert into company_map_gates (org_id, state, counts_version, model, person_id, measure_id, since, touched_at) values (${org}, 'worse', 0, ${model}, ${by}, ${done}, ${now}, ${now}) on conflict (org_id) do update set state = 'worse', counts_version = 0, model = excluded.model, measure_id = excluded.measure_id, since = excluded.since, touched_at = excluded.touched_at`
  return { id, waiting, source: source.key, ids: [...database.ids, ...source.ids, id, done, waiting, words, model, '4711.0815'] }
}
/** An answer that a person of A called wrong, and the change that the agent proposes for it (DRF-5). */
async function aWrongAnswer(ctx: TwoOrgContext) {
  const question = await aMapQuestion(ctx)
  const source = await aCompanySource(ctx)
  const [id, said, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
  const [org, by, admin] = [ctx.orgA.id, ctx.members.A.admin.userId, ctx.world.t.admin]
  const words = `Secret complaint ${++n}`
  const plan = JSON.stringify({ statement: 'select 1', checkStatement: null, look: DATA_LOOK, noteIds: [], isMap: true })
  const change = JSON.stringify({ entries: [{ kind: 'number', id: `secret-number-${n}`, set: { formula: 'count_different(no)' } }], fits: true, isOfWords: false, better: [], worse: [] })
  await admin`
    insert into company_wrong_answers (org_id, id, question, question_key, plan, needs, state, cause, entry, change, change_key, time_zone, looker_id, created_at)
    values (${org}, ${id}, ${`${words} question`}, ${String(n).padStart(64, '0')}, ${plan}::text::jsonb, ${`{${source.key}}`}::text[], 'found', 'meaning', ${JSON.stringify({ kind: 'number', id: `secret-number-${n}` })}::text::jsonb, ${change}::text::jsonb, ${String(n).padStart(64, '0')}, 'UTC', ${by}, ${now})`
  await admin`insert into company_wrong_said (org_id, id, wrong_id, person_id, about_kind, about_id, question, said, right_is, at) values (${org}, ${said}, ${id}, ${by}, 'asked', ${question.id}, ${`${words} question`}, ${words}, '4711.0815', ${now})`
  return { id, said, asked: question.id, ids: [...question.ids, ...source.ids, id, said, words, `secret-number-${n}`, '4711.0815'] }
}
const wrongAnswerFixture = (request: (one: Awaited<ReturnType<typeof aWrongAnswer>>) => { of?: Record<string, string>; query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const one = await aWrongAnswer(ctx)
    const { of, ...rest } = request(one)
    const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...of }, ...rest })
    return { input: make(A(ctx)), ids: one.ids, ...(of && { mixed: make(B(ctx)) }) }
  },
})
type KnownQuestion = Awaited<ReturnType<typeof aKnownQuestion>>
/** `of`: what stands in the address beside the organisation. */
const knownQuestionFixture = (request: (one: KnownQuestion) => { of?: Record<string, string>; query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const one = await aKnownQuestion(ctx)
    const { of, ...rest } = request(one)
    const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...of }, ...rest })
    return { input: make(A(ctx)), ids: one.ids, ...(of && { mixed: make(B(ctx)) }) }
  },
})
const DATA_LOOK = { question: 'How many?', unit: null, period: null, dataUntil: null, why: null, valueColumn: 'n', labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: null }
/** A route of a kept page, or of an answer that is asked again: the database is not in its address. */
const dataPageFixture = (input: (database: Awaited<ReturnType<typeof aDatabase>>) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture => ({
  setup: async (ctx) => {
    const database = await aDatabase(ctx)
    const { params, ...rest } = input(database)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: database.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})
const dataFixture = (input: (database: Awaited<ReturnType<typeof aDatabase>>) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const database = await aDatabase(ctx)
    const { params: more, ...rest } = input(database)
    const params = { connectionId: database.id, ...more }
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: database.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})
/** A question of A over several sources (ACR-3), asked in a workspace of A, and its one part at a database. */
async function aQuestionAcross(ctx: TwoOrgContext) {
  const [database, ws] = [await aDatabase(ctx), await aWorkspace(ctx)]
  await aAccess(ctx, ws.id, ctx.members.A.viewer.userId, 'viewer')
  const id = Bun.randomUUIDv7()
  const now = new Date(ctx.world.clock.now)
  const part = { id: 'p0', connectionId: database.id, name: `Secret source ${n}`, title: `Secret thing ${n}`, waitsFor: null, by: null, isAddedUp: false, isFirstLines: false, state: 'ok', reason: null, message: null, rows: 4711, keys: null, questions: 1, statedBytes: null, readBytes: null, usd: null, calls: null, ms: 5, ownRows: false }
  await ctx.world.t.admin`
    insert into data_questions_across (org_id, id, user_id, workspace_id, title, question, state, uses, parts, row_count, ms, asked_at, seen_at)
    values (${ctx.orgA.id}, ${id}, ${ctx.members.A.admin.userId}, ${ws.id}, ${`Secret question over ${n}`}, ${`select secret_field_${n} from secret_entry_${n}`}, 'ok', '[]'::json, ${JSON.stringify([part])}::text::json, 1, 5, ${now}, ${now})`
  await ctx.world.t.admin`update data_questions set across_id = ${id}, part = 'p0' where id = ${database.question}`
  return { id, workspaceId: ws.id, ids: [...database.ids, ws.id, id, part.name, part.title, `Secret question over ${n}`, `secret_field_${n}`, `secret_entry_${n}`] }
}
const acrossFixture = (more: Record<string, string> = {}): IsolationFixture => ({
  setup: async (ctx) => {
    const { id, ids } = await aQuestionAcross(ctx)
    const params = { questionId: id, ...more }
    return { input: { params: { orgId: A(ctx), ...params } }, ids, mixed: { params: { orgId: B(ctx), ...params } } }
  },
})
/** A source of A's company map (CMP-3) that a Runtime reaches, with one of its tables, and a second database of that Runtime that is in no source yet. */
async function aCompanySource(ctx: TwoOrgContext) {
  const [id, way, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const [key, other, table] = [`secret-source-${++n}`, `secret-db-${n}`, `secret_table_${n}`]
  const { admin } = ctx.world.t
  const org = ctx.orgA.id
  const now = new Date(ctx.world.clock.now)
  await admin`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${org}, ${`a-secret-studio-runtime-${n}`}, ${'A'.repeat(43)}, ${now}, '1.0.0', ${now})`
  await admin`insert into studio_runtime_source_areas (org_id, runtime_id, area, told_at) values (${org}, ${runtimeId}, 'finance', ${now})`
  for (const name of [key, other]) await admin`insert into studio_runtime_sources (org_id, runtime_id, area, name, system, state, state_at, contents_at, contents_digest) values (${org}, ${runtimeId}, 'finance', ${name}, 'postgresql', 'ready', ${now}, ${now}, 'x')`
  await admin`insert into studio_runtime_source_tables (org_id, runtime_id, area, connection, contents, schema_name, name, kind, columns) values (${org}, ${runtimeId}, 'finance', ${key}, 'x', 'public', ${table}, 'table', '[]'::jsonb)`
  await admin`insert into company_sources (org_id, id, root_id, name, system, audience, created_at, updated_at) values (${org}, ${id}, ${id}, ${`Secret source ${n}`}, 'postgresql', 'everyone', ${now}, ${now})`
  await admin`insert into company_source_keys (org_id, key, source_id) values (${org}, ${key}, ${id})`
  await admin`insert into company_source_ways (org_id, id, source_id, kind, runtime_id, area, connection, name, created_at) values (${org}, ${way}, ${id}, 'runtime', ${runtimeId}, 'finance', ${key}, ${key}, ${now})`
  return { key, way, table, free: { kind: 'runtime', runtimeId, area: 'finance', connection: other }, ids: [id, key, way, runtimeId, other, table, `Secret source ${n}`] }
}
type CompanySource = Awaited<ReturnType<typeof aCompanySource>>
const companySourceFixture = (input: (source: CompanySource) => { query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const source = await aCompanySource(ctx)
    const rest = input(source)
    return { input: { params: { orgId: A(ctx), source: source.key }, ...rest }, ids: source.ids, mixed: { params: { orgId: B(ctx), source: source.key }, ...rest } }
  },
})
/** A route of the whole list. */
const companySourcesFixture = (body?: (source: CompanySource) => unknown): IsolationFixture => ({
  setup: async (ctx) => {
    const source = await aCompanySource(ctx)
    return { input: { params: { orgId: A(ctx) }, ...(body ? { body: body(source) } : {}) }, ids: source.ids }
  },
})
/** The code index of a repository of A on the platform (WIS-1). */
async function aHostedIndex(ctx: TwoOrgContext): Promise<{ repositoryId: string; ids: string[] }> {
  const repo = await aInstallation(ctx)
  const now = new Date(ctx.world.clock.now)
  const [commit, object] = [`${'b'.repeat(30)}${String(++n).padStart(10, '0')}`, Bun.randomUUIDv7()]
  await ctx.world.t.admin`insert into hosted_code_indexes (org_id, repository_id, state, changed_at) values (${ctx.orgA.id}, ${repo.repoId}, 'ready', ${now})`
  await ctx.world.t.admin`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, created_at, ready_at)
    values (${object}, ${ctx.orgA.id}, 'code_index', 'objects', ${`org/${ctx.orgA.id}/code_index/${object}`}, 'code-index', 'application/octet-stream', 100, 'ready', ${now}, ${now})`
  await ctx.world.t.admin`
    insert into hosted_code_files (org_id, repository_id, kind, object_id, key_encrypted, commit_sha, version, files, files_total, bytes, built_at)
    values (${ctx.orgA.id}, ${repo.repoId}, 'index', ${object}, ${crypto.getRandomValues(new Uint8Array(65))}, ${commit}, 1, 3, 3, 100, ${now})`
  return { repositoryId: repo.repoId, ids: [repo.repoId, repo.fullName, commit, object] }
}
const hostedIndexFixture = (): IsolationFixture => ({
  setup: async (ctx) => {
    const { repositoryId, ids } = await aHostedIndex(ctx)
    return { input: { params: { orgId: A(ctx), repositoryId } }, ids, mixed: { params: { orgId: B(ctx), repositoryId } } }
  },
})

/** A route of that wiki; asked with B's own organisation the repository is not there. */
const wikiFixture = (input: (wiki: Awaited<ReturnType<typeof aWiki>>) => { page?: true; query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const wiki = await aWiki(ctx)
    const { page, ...rest } = input(wiki)
    const params = { repositoryId: wiki.repositoryId, ...(page ? { page: wiki.page } : {}) }
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: wiki.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})

/**
 * A generic token connection of A (PLT-06) with one repository: the rows the create route writes, with ciphertext that
 * is never decrypted here (B's calls are refused before the token is read).
 */
async function aConnection(ctx: TwoOrgContext): Promise<{ id: string; host: string; repoId: string; fullName: string }> {
  const id = Bun.randomUUIDv7()
  const repoId = Bun.randomUUIDv7()
  const host = `git-a-iso-${++n}-${Date.now().toString(36)}.example.com`
  const fullName = `team-a/secret-repo-${n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${id}, ${ctx.orgA.id}, 'generic', ${id}, ${host}, 'server', 'selected', ${'{}'}::jsonb, ${ctx.members.A.admin.userId}, ${now}, ${now})`
  await ctx.world.t.admin`
    insert into git_token_credentials (installation_id, org_id, base_url, host, username, label, token_encrypted, scopes, can_push, state, validated_at, created_at)
    values (${id}, ${ctx.orgA.id}, ${`https://${host}`}, ${host}, 'a-bot', 'A connection', ${crypto.getRandomValues(new Uint8Array(48))}, ${'{read_repository}'}::text[], false, 'valid', ${now}, ${now})`
  await ctx.world.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at, can_push)
    values (${repoId}, ${ctx.orgA.id}, ${id}, 'generic', ${createHash('sha256').update(`${id}\n${fullName}`).digest('hex')}, ${fullName}, 'main', true,
      ${`https://${host}/${fullName}`}, ${`https://${host}/${fullName}.git`}, null, ${now}, false)`
  return { id, host, repoId, fullName }
}

/** A verified domain of A (PLT-18); its token is random bytes here, because no call of B ever reads it. */
async function aDomain(ctx: TwoOrgContext): Promise<{ id: string; domain: string }> {
  const id = Bun.randomUUIDv7()
  const domain = `sso-a-iso-${++n}-${Date.now().toString(36)}.a.test`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at, last_checked_at, created_by, created_at)
    values (${id}, ${ctx.orgA.id}, ${domain}, ${createHash('sha256').update(id).digest()}, ${crypto.getRandomValues(new Uint8Array(64))}, 'verified', ${now}, ${now},
      ${ctx.members.A.owner.userId}, ${now})`
  return { id, domain }
}

/** An OIDC identity provider of A (PLT-18), tested; its secret is random bytes here, because no call of B reads it. */
async function aProvider(ctx: TwoOrgContext): Promise<{ id: string; name: string }> {
  const id = Bun.randomUUIDv7()
  const name = `Acme iso provider ${++n}`
  await ctx.world.t.admin`
    insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, created_by, created_at)
    values (${id}, ${ctx.orgA.id}, 'oidc', ${name}, 'tested', ${`https://idp-${n}.a.test`}, ${`client-a-${n}`}, ${crypto.getRandomValues(new Uint8Array(64))},
      ${ctx.members.A.owner.userId}, ${new Date(ctx.world.clock.now)})`
  return { id, name }
}

/** Somebody of A's directory, and a group they are in. */
async function aDirectory(ctx: TwoOrgContext): Promise<{ person: string; group: string; ids: string[] }> {
  const [person, group, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
  const [name, groupName] = [`iso-directory-${++n}@a.test`, `iso directory group ${n}`]
  const { admin } = ctx.world.t
  await admin`insert into org_directory_people (id, org_id, user_name, email, active, active_at, created_at, updated_at) values (${person}, ${ctx.orgA.id}, ${name}, ${name}, true, ${at}, ${at}, ${at})`
  await admin`insert into org_directory_groups (id, org_id, display_name, created_at, updated_at) values (${group}, ${ctx.orgA.id}, ${groupName}, ${at}, ${at})`
  await admin`insert into org_directory_members (org_id, group_id, person_id) values (${ctx.orgA.id}, ${group}, ${person})`
  return { person, group, ids: [person, group, name, groupName] }
}

/** A route of the directory's own (SCIM): one person or group of A, or none. */
function directoryFixture(of: 'person' | 'group' | null, body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const made = await aDirectory(ctx)
      const params: Record<string, string> = of ? { orgId: A(ctx), id: made[of] } : { orgId: A(ctx) }
      return { input: { params, ...(body === undefined ? {} : { body }) }, ids: made.ids }
    },
  }
}

/** A route on A's provider, and the same with B's organisation (the mixed-ids pass). */
function providerFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aProvider(ctx)
      return { input: { params: { orgId: A(ctx), providerId: p.id } }, ids: [p.id, p.name], mixed: { params: { orgId: B(ctx), providerId: p.id } } }
    },
  }
}

/** PRQ-6: an account of A's owner at a Git server, for commits in their name; its id. */
async function aGitAccount(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  await ctx.world.t.admin`
    insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
    values (${A(ctx)}, ${id}, ${ctx.members.A.owner.userId}, 'github', ${`https://github-${++n}.test`}, ${String(910_000_000 + n)}, ${`iso-a-person-${n}`}, 'A secret name', ${`iso-a-${n}@acme.test`}, 'identity', now(), now())`
  return id
}

/** PRQ-6: the application with which A's people sign in at a Git server; its id. */
async function aGitSignIn(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  await ctx.world.t.admin`
    insert into git_person_apps (org_id, id, provider, base_url, client_id, client_secret_encrypted, created_at, updated_at)
    values (${A(ctx)}, ${id}, 'gitlab', ${`https://gitlab-${++n}.test`}, ${`iso-a-app-${n}`}, ${Buffer.from('not one')}, now(), now())`
  return id
}

/** PRQ-7: the key that signs A's commits (`isOwn`: the own key of A's owner); its id and its account. */
async function aSigningKey(ctx: TwoOrgContext, isOwn = false): Promise<{ id: string; publicKey: string; email: string }> {
  const [id, publicKey, email] = [Bun.randomUUIDv7(), makeSshKey().publicKey, `iso-a-signer-${++n}@acme.test`]
  await ctx.world.t.admin`
    insert into commit_signing_keys (org_id, id, user_id, public_key, fingerprint, origin, signer_name, signer_email, private_key_encrypted, signs_from, created_at, updated_at)
    values (${A(ctx)}, ${id}, ${isOwn ? ctx.members.A.owner.userId : null}, ${publicKey}, ${fingerprintOf(publicKey)}, 'made', ${isOwn ? null : 'A secret signer'}, ${isOwn ? null : email}, ${Buffer.from('not one')}, now(), now(), now())`
  return { id, publicKey, email }
}

/** An open install attempt of A's admin; returns its state (only its hash is stored). */
/** BRN-4: a GitHub account A's owner linked (a row, as the link's callback writes it); its login. */
async function aGitIdentity(ctx: TwoOrgContext): Promise<string> {
  const login = `iso-a-gh-${++n}`
  await ctx.world.t.admin`
    insert into user_git_identities (user_id, provider, host_user_id, login, linked_at, updated_at)
    values (${ctx.members.A.owner.userId}, 'github', ${900_000_000 + n}, ${login}, now(), now())
    on conflict (user_id, provider) do update set login = excluded.login, host_user_id = excluded.host_user_id`
  return login
}

async function aInstallAttempt(ctx: TwoOrgContext): Promise<string> {
  const state = `iso-state-${++n}-${Date.now().toString(36)}-${Bun.randomUUIDv7()}`
  const hash = createHash('sha256').update(state).digest()
  const now = ctx.world.clock.now
  await ctx.world.t.admin`
    insert into git_install_attempts (state_hash, org_id, user_id, created_at, expires_at)
    values (${hash}, ${ctx.orgA.id}, ${ctx.members.A.admin.userId}, ${new Date(now)}, ${new Date(now + 15 * 60_000)})`
  return state
}

/**
 * A stopped workspace of A owned by A's owner, with one repository of A (rows written directly, as the create route
 * and the reconciler would), so B's calls name A's workspace id, name and repository.
 */
/** WEB-17: a shared AI connection of A (for every workspace), made through the service with A's owner. */
async function aAiConnection(ctx: TwoOrgContext, models: string[] = [], provider: { presetId: string; providerType: 'pi' | 'pi_compat'; baseUrl?: string } = { presetId: 'deepseek', providerType: 'pi' }): Promise<{ id: string; slug: string }> {
  const owner = ctx.members.A.owner.userId
  const slug = `iso-a-${++n}`
  const actor = { userId: owner, requestId: `iso-${n}`, ip: '127.0.0.1', userAgent: null }
  const service = new AiSettingsService({ keys: ctx.world.deps.keys, audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now, env: 'test' })
  const connection = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => service.create(tx, actor, { slug, name: `ISO A ${n}`, ...provider, apiKey: guardedValue(), workspaceScope: 'all', ...(models.length > 0 ? { models, defaultModel: models[0] } : {}) }),
    { userId: owner },
  )
  return { id: connection.id, slug }
}

async function aWorkspace(ctx: TwoOrgContext): Promise<{ id: string; name: string; repoId: string; fullName: string }> {
  const inst = await aInstallation(ctx)
  const id = Bun.randomUUIDv7()
  const name = `a-secret-workspace-${++n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${ctx.orgA.id}, ${name}, ${ctx.members.A.owner.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
  await ctx.world.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${ctx.orgA.id}, ${inst.repoId}, 0)`
  await ctx.world.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${ctx.orgA.id}, ${ctx.members.A.owner.userId}, 'owner', ${ctx.members.A.owner.userId}, ${now})`
  await ctx.world.t.admin`
    insert into workspace_events (id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id)
    values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${id}, ${now}, 'stopping', 'stopped', 'api_stop', 'system', 'runner.reconcile')`
  return { id, name, repoId: inst.repoId, fullName: inst.fullName }
}

/** A machine that A connected (MCH-9), and a key that nobody used yet. */
async function aMachine(ctx: TwoOrgContext): Promise<{ id: string; name: string; keyId: string }> {
  const [id, keyId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const name = `a-secret-machine-${++n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`insert into own_machines (id, org_id, name, system, version, paired_at) values (${id}, ${ctx.orgA.id}, ${name}, 'linux', '1.0.0', ${now})`
  await ctx.world.t.admin`
    insert into own_machine_keys (id, org_id, machine_id, key_hash, created_at, expires_at)
    values (${keyId}, ${ctx.orgA.id}, ${id}, ${createHash('sha256').update(keyId).digest()}, ${now}, ${new Date(now.getTime() + 3_600_000)})`
  return { id, name, keyId }
}

/** A pool of A's machines (MCH-10) that has the workspaces of one repository for itself. */
async function aPool(ctx: TwoOrgContext): Promise<{ id: string; name: string; repositoryId: string }> {
  const repo = await aInstallation(ctx)
  const p = { id: Bun.randomUUIDv7(), name: `secret-pool-${n}`, repositoryId: repo.repoId }
  await ctx.world.t.admin`insert into own_machine_pools (id, org_id, name, used_by, only_here, made_by) values (${p.id}, ${ctx.orgA.id}, ${p.name}, 'listed', true, ${ctx.members.A.admin.userId})`
  await ctx.world.t.admin`insert into own_machine_pool_repositories (org_id, pool_id, repository_id) values (${ctx.orgA.id}, ${p.id}, ${p.repositoryId})`
  return p
}

/** SHW-1: an address of an app that runs in a workspace of A, whose chat has a secret name. */
async function aPreview(ctx: TwoOrgContext): Promise<{ workspaceId: string; previewId: string; name: string; ids: string[] }> {
  const ws = await aWorkspace(ctx)
  const previewId = Bun.randomUUIDv7()
  const name = `secret-otter-${1_000 + ++n}`
  const title = `a-secret-app-${n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into previews (id, org_id, workspace_id, name, port, app_owner, title, audience, created_by, created_at, expires_at)
    values (${previewId}, ${A(ctx)}, ${ws.id}, ${name}, 5173, ${`workspace:${ws.id}`}, ${title}, 'org', ${ctx.members.A.owner.userId}, ${now}, ${new Date(now.getTime() + 86_400_000)})`
  return { workspaceId: ws.id, previewId, name, ids: [ws.id, ws.name, previewId, name, title] }
}

/** SHW-3: a creation of a workspace of A that is published for its people, with a secret name and a row that a visitor wrote. */
async function aPublication(ctx: TwoOrgContext, audience: 'org' | 'link' = 'org'): Promise<{ workspaceId: string; publicationId: string; creationId: string; name: string; ids: string[] }> {
  const ws = await aWorkspace(ctx)
  const [publicationId, objectId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const [creationId, title, note, name] = [`a-secret-creation-${++n}`, `A secret page ${n}`, `a-secret-note-${n}`, randomBytes(16).toString('base64url')]
  const now = new Date(ctx.world.clock.now)
  const owner = ctx.members.A.owner.userId
  const hash = createHash('sha256').update(name).digest()
  const { admin } = ctx.world.t
  await admin`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, owner_ref, created_at, ready_at)
    values (${objectId}, ${A(ctx)}, 'published_page', 'objects', ${`org/${A(ctx)}/published_page/${objectId}`}, 'page.html', 'application/vnd.nexgile.page', 10, 'ready', ${publicationId}, ${now}, ${now})`
  await admin`
    insert into publications (org_id, id, workspace_id, creation_id, title, type, address_hash, address_encrypted, audience, visitors_write, version, rows_rev, created_by, created_at, published_at, expires_at)
    values (${A(ctx)}, ${publicationId}, ${ws.id}, ${creationId}, ${title}, 'html', ${hash}, ${new Uint8Array([1])}, ${audience}, true, 1, 1, ${owner}, ${now}, ${now}, ${new Date(now.getTime() + 86_400_000)})`
  await admin`
    insert into publication_versions (org_id, publication_id, n, object_id, size_bytes, sha256, declares, published_by, published_at)
    values (${A(ctx)}, ${publicationId}, 1, ${objectId}, 10, ${hash.toString('hex')}, '{db}', ${owner}, ${now})`
  await admin`
    insert into publication_rows (org_id, publication_id, collection, id, n, data, bytes, is_visitors, updated_at, written_by, user_id)
    values (${A(ctx)}, ${publicationId}, 'notes', 'one', 1, ${{ note }}, 40, true, ${now}, 'user', ${owner})`
  return { workspaceId: ws.id, publicationId, creationId, name, ids: [ws.id, ws.name, publicationId, objectId, creationId, title, note, name] }
}

/** The routes under a published page. */
const ofPublication = (body?: Record<string, unknown>) => ({
  setup: async (ctx: TwoOrgContext) => {
    const { publicationId, ids } = await aPublication(ctx)
    return { input: { params: { orgId: A(ctx), publicationId }, ...(body && { body }) }, ids, mixed: { params: { orgId: B(ctx), publicationId }, ...(body && { body }) } }
  },
})
/** The routes of who opens it. The name is all that B's member has: the answer is that of a name that never was. */
const ofVisitor = (body: Record<string, unknown> = {}) => ({
  setup: async (ctx: TwoOrgContext) => {
    const { name, ids } = await aPublication(ctx)
    return { input: { body: { name, ...body } }, ids, expect: 404 as const }
  },
})
const OWN_INSTALLATION = 'of an installation for one organisation alone: 404 for everybody in this suite; who may there, and somebody of another organisation, in installation.integration.ts'
const WITH_THE_LINK = { exempt: 'public: a page that is for everybody with the link opens for whoever has it; every other name gets one answer (publications.integration.ts)' }
/** CLI-7: a computer of A's owner whose folders their chats may use. */
async function aComputer(ctx: TwoOrgContext) {
  const [computerId, name] = [Bun.randomUUIDv7(), `A secret computer ${++n}`]
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into computers (org_id, id, user_id, device_id, name, system, may_write, may_run, secret_hash, token_id, created_at, shared_at, until)
    values (${A(ctx)}, ${computerId}, ${ctx.members.A.owner.userId}, ${Bun.randomUUIDv7()}, ${name}, 'macos', true, false, ${randomBytes(32)}, ${Bun.randomUUIDv7()}, ${now}, ${now}, ${new Date(now.getTime() + 86_400_000)})`
  return { computerId, ids: [computerId, name] }
}
/** SHW-4: a chat of a workspace of A that A's owner shared with A's editor, for writing. */
async function aSharedChat(ctx: TwoOrgContext) {
  const ws = await aWorkspace(ctx)
  const [sharedChatId, personId, chatId, title] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `261231-secret-otter-${++n}`, `A secret chat ${n}`]
  const now = new Date(ctx.world.clock.now)
  const [{ admin }, { owner, editor }] = [ctx.world.t, ctx.members.A]
  await admin`
    insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
    values (${sharedChatId}, ${A(ctx)}, ${ws.id}, ${chatId}, ${title}, ${'{"files":false,"until":null,"steps":[],"shown":[]}'}::text::jsonb, ${owner.userId}, ${now}, ${now})`
  await admin`
    insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) values (${personId}, ${A(ctx)}, ${sharedChatId}, ${editor.userId}, 'write', ${owner.userId}, ${now})`
  return { workspaceId: ws.id, sharedChatId, personId, chatId, ids: [ws.id, ws.name, sharedChatId, personId, chatId, title] }
}
type SharedChatRowOfA = Awaited<ReturnType<typeof aSharedChat>>
/** A route of a shared chat, by the chat in its workspace or by the number of what is shared. */
const sharedChat = (more: (c: SharedChatRowOfA) => { params: Record<string, string>; query?: Record<string, string>; body?: object }): IsolationFixture => ({
  setup: async (ctx) => {
    const c = await aSharedChat(ctx)
    const { params, ...rest } = more(c)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: c.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})
const NOTHING_LEFT_OUT = { files: false, until: null, steps: [], shown: [] }

/** A chat that A's owner is sending into a workspace of A. */
async function aChatMove(ctx: TwoOrgContext): Promise<{ workspaceId: string; moveId: string; ids: string[] }> {
  const ws = await aWorkspace(ctx)
  const moveId = Bun.randomUUIDv7()
  const at = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into chat_moves (org_id, id, workspace_id, created_by, way, state, size_bytes, arrived, upload_object_id, upload_id, created_at)
    values (${A(ctx)}, ${moveId}, ${ws.id}, ${ctx.members.A.owner.userId}, 'to_cloud', 'uploading', 10, '{1}', ${Bun.randomUUIDv7()}, 'a-secret-upload', ${at})`
  return { workspaceId: ws.id, moveId, ids: [ws.id, ws.name, moveId] }
}

async function ofChatMove(ctx: TwoOrgContext) {
  const m = await aChatMove(ctx)
  const params = { workspaceId: m.workspaceId, moveId: m.moveId }
  return { input: { params: { orgId: A(ctx), ...params } }, ids: m.ids, mixed: { params: { orgId: B(ctx), ...params } } }
}

/** CLI-8: what a chat of a workspace of A is now, as its runner said, with a secret question. */
async function aWorkEntry(ctx: TwoOrgContext): Promise<{ workspaceId: string; id: string; askId: string; ids: string[] }> {
  const ws = await aWorkspace(ctx)
  const [id, title, text] = [`secret-chat-${++n}`, `a-secret-title-${n}`, `a-secret-question-${n}`]
  const askId = `question:secret-${n}`
  const list = Bun.randomUUIDv7()
  const at = new Date(ctx.world.clock.now)
  const entry = {
    kind: 'chat', id, project: null, title, state: 'waits', isWaiting: true, isInTurn: false, ask: { id: askId, kind: 'question', text, choices: [] }, doing: null, result: null,
    repository: ws.fullName, folder: null, branch: null, costUsd: 0, pullRequest: null, isClosed: false, startedAt: at.toISOString(), changedAt: at.toISOString(),
  }
  await ctx.world.t.admin`insert into work_lists (org_id, workspace_id, runner_instance_id, list, n, is_complete, told_at) values (${A(ctx)}, ${ws.id}, ${Bun.randomUUIDv7()}, ${list}, 1, true, ${at})`
  await ctx.world.t.admin`
    insert into work_entries (org_id, workspace_id, kind, id, list, entry, words, is_waiting, is_running, is_in_turn, changed_at, told_at)
    values (${A(ctx)}, ${ws.id}, 'chat', ${id}, ${list}, ${JSON.stringify(entry)}::text::jsonb, ${`${title} ${text}`}, true, false, false, ${at}, ${at})`
  return { workspaceId: ws.id, id, askId, ids: [ws.id, ws.name, id, title, text] }
}

/** An environment that A builds ahead (MCH-3), with a build that is over and what it printed. */
async function anEnvironment(ctx: TwoOrgContext): Promise<{ id: string; name: string; repositoryId: string; line: string }> {
  const { repoId: repositoryId } = await aInstallation(ctx)
  const [id, buildId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const [name, line] = [`a-secret-environment-${++n}`, `a-secret-line-${n}`]
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`insert into environments (org_id, id, name, next_number, created_by, created_at, changed_at) values (${ctx.orgA.id}, ${id}, ${name}, 2, ${ctx.members.A.owner.userId}, ${now}, ${now})`
  await ctx.world.t.admin`insert into environment_repositories (org_id, environment_id, repository_id, position) values (${ctx.orgA.id}, ${id}, ${repositoryId}, 0)`
  await ctx.world.t.admin`
    insert into environment_builds (org_id, id, environment_id, number, state, cause, asked_at, resource_class, look_at, ended_at, error_code, error_message, log_seq)
    values (${ctx.orgA.id}, ${buildId}, ${id}, 1, 'failed', 'added', ${now}, 'medium', ${now}, ${now}, 'step_failed', ${line}, 1)`
  await ctx.world.t.admin`
    insert into environment_build_log (org_id, build_id, from_seq, to_seq, lines) values (${ctx.orgA.id}, ${buildId}, 1, 1, ${JSON.stringify([{ seq: 1, step: null, at: now.toISOString(), text: line }])}::text::jsonb)`
  return { id, name, repositoryId, line }
}

/** The routes of one environment, or of its build. */
const environmentCase = (more: { params?: Record<string, unknown>; body?: Record<string, unknown>; query?: Record<string, string> }) => async (ctx: TwoOrgContext) => {
  const e = await anEnvironment(ctx)
  const { params, ...rest } = more
  return {
    input: { params: { orgId: A(ctx), environmentId: e.id, ...params }, ...rest },
    ids: [e.id, e.name, e.line],
    mixed: { params: { orgId: B(ctx), environmentId: e.id, ...params }, ...rest },
  }
}

/** A proposal of A (MCH-4), which went well or, for the routes that change it, is still written. */
const proposalCase = (state: 'writing' | 'failed') => async (ctx: TwoOrgContext) => {
  const { repoId } = await aInstallation(ctx)
  const [id, words] = [Bun.randomUUIDv7(), `a-secret-description-${++n}`]
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into environment_proposals (org_id, id, repository_id, resource_class, time_zone, state, text, error_code, error_message, asked_by, asked_at, ended_at, look_at)
    values (${ctx.orgA.id}, ${id}, ${repoId}, 'medium', 'UTC', ${state}, ${words}, ${state === 'failed' ? 'tries' : null}, ${words}, ${ctx.members.A.owner.userId}, ${now}, ${state === 'failed' ? now : null}, null)`
  return { input: { params: { orgId: A(ctx), proposalId: id } }, ids: [id, words], mixed: { params: { orgId: B(ctx), proposalId: id } } }
}

/** A machine of a thread of A's workspace (MCH-1): asleep, started by A's owner. */
async function aThreadMachine(ctx: TwoOrgContext): Promise<{ wsId: string; name: string; id: string; threadId: string }> {
  const ws = await aWorkspace(ctx)
  const id = Bun.randomUUIDv7()
  const threadId = `a-secret-thread-${++n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${ctx.orgA.id}, ${ws.name}, ${ctx.members.A.owner.userId}, 'thread', ${ws.id}, 'stopped', 'stopped', ${now}, 'fake', ${now})`
  await ctx.world.t.admin`
    insert into thread_machines (workspace_id, org_id, parent_id, thread_id, started_by, created_at)
    values (${id}, ${ctx.orgA.id}, ${ws.id}, ${threadId}, ${ctx.members.A.owner.userId}, ${now})`
  return { wsId: ws.id, name: ws.name, id, threadId }
}

/** A workspace of organisation A whose Docker ran, with a machine that cannot have it any more. */
async function aUsedContainers(ctx: TwoOrgContext): Promise<string> {
  const { id } = await aWorkspace(ctx)
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`insert into workspace_containers (workspace_id, org_id, can, reason, told_at) values (${id}, ${ctx.orgA.id}, false, 'Only this organisation has this reason.', ${now})`
  await ctx.world.t.admin`
    insert into workspace_container_days (org_id, workspace_id, day, seconds, memory_bytes, disk_bytes, packages, packages_bytes)
    values (${ctx.orgA.id}, ${id}, ${now.toISOString().slice(0, 10)}::date, 600, 1000, 2000, 1, 3000)`
  return id
}

/** That organisation A's owner accepted the licence of the Android tools, at a moment that no other row has. */
async function anAndroidLicence(ctx: TwoOrgContext): Promise<void> {
  await ctx.world.t.admin`insert into org_phone_licences (org_id, licence, accepted_by, accepted_at) values (${ctx.orgA.id}, '2019-01-16', ${ctx.members.A.owner.userId}, ${new Date('2026-01-02T03:04:05.678Z')}) on conflict (org_id) do nothing`
}

/** The fixture of a route of one such machine. */
const threadMachine = (body?: object): IsolationFixture => ({
  setup: async (ctx) => {
    const m = await aThreadMachine(ctx)
    const params = { orgId: A(ctx), workspaceId: m.wsId, machineId: m.id }
    return { input: { params, ...(body && { body }) }, ids: [m.id, m.wsId, m.threadId, m.name], mixed: { params: { ...params, orgId: B(ctx) }, ...(body && { body }) } }
  },
})

/** An access row of A's workspace for one of A's members, as the owner's `PUT …/access/:userId` would write it. */
async function aAccess(ctx: TwoOrgContext, workspaceId: string, userId: string, role: 'editor' | 'viewer'): Promise<void> {
  await ctx.world.t.admin`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${workspaceId}, ${ctx.orgA.id}, ${userId}, ${role}, ${ctx.members.A.owner.userId}, ${new Date(ctx.world.clock.now)})`
}

/** CTL-5: A shows each person what they may read at the Git host, and somebody's place in a workspace is closed. */
async function aClosedPlace(ctx: TwoOrgContext, workspaceId: string, userId: string): Promise<void> {
  const at = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`insert into org_git_settings (org_id, repositories_by) values (${ctx.orgA.id}, 'person') on conflict (org_id) do update set repositories_by = 'person'`
  await ctx.world.t.admin`delete from workspace_access where workspace_id = ${workspaceId} and user_id = ${userId}`
  await ctx.world.t.admin`
    insert into workspace_access_held (org_id, workspace_id, user_id, role, added_by, created_at, held_at, why, provider, base_url)
    values (${ctx.orgA.id}, ${workspaceId}, ${userId}, 'editor', ${ctx.members.A.owner.userId}, ${at}, ${at}, 'no_access', 'github', 'https://github.com')`
  // the others in A, who have no account at the Git host either, lose their places now and not with the call that is looked at
  await ctx.world.deps.rights.settle(ctx.orgA.id)
}

/** AUT-1: a scheduled task of one of A's workspaces, its address with a secret for signatures, and a message that waits. */
let taskOfA: Promise<{ ids: string[]; workspaceId: string; taskId: string; messageId: string; askedId: string; madeAt: string; triggerId: string; repositoryId: string }> | undefined
const aStartableTask = (ctx: TwoOrgContext) =>
  (taskOfA ??= (async () => {
    const ws = await aWorkspace(ctx)
    await aAccess(ctx, ws.id, ctx.members.A.viewer.userId, 'viewer')
    const taskId = `a-secret-task-${++n}`
    const project = { id: 'a-secret-cowork-project', slug: 'a-secret-cowork-slug', name: 'A secret Cowork project' }
    const env = taskStartsEnvOf(ctx.world.deps)
    const now = new Date(ctx.world.clock.now)
    const key = { workspaceId: ws.id, taskId }
    const actor = { userId: ctx.members.A.owner.userId, tokenId: null, requestId: `iso-${n}`, ip: null, userAgent: null }
    // AUT-2: a trigger that listens to a repository of A
    const { repoId: repositoryId, fullName } = await aInstallation(ctx)
    const { secret, messageId, askedId, madeAt, triggerId } = await ctx.world.t.db.withOrg(
      ctx.orgA.id,
      async (tx) => {
        await putTasks(tx, ws.id, [{ id: taskId, name: 'A secret task', project, enabled: true, runs: 'thread', uses: ['a_secret_field'] }], now)
        const { secret, address } = await makeAddress(tx, env, actor, key, null)
        const { taken } = await addMessages(tx, key, [{ kind: 'address', title: 'A secret title', content: { kind: 'json', value: { a_secret_field: 'a secret value of a message' } }, bytes: 60, keyHash: null, inNameOf: actor.userId }], now)
        const triggerId = await insertTrigger(tx, key, { type: 'code_push', repositoryId, branches: ['a-secret-branch'] }, actor.userId, now)
        // AUT-4: a check, and a message that it asks a person about
        const { taken: asked } = await addMessages(tx, key, [{ kind: 'address', title: 'A secret title', content: { kind: 'json', value: { a_secret_field: 'a secret value of a message' } }, bytes: 60, keyHash: null, inNameOf: actor.userId }], now)
        return { secret, messageId: (taken[0] as { id: string }).id, askedId: (asked[0] as { id: string }).id, madeAt: address.madeAt.toISOString(), triggerId }
      },
      { userId: actor.userId },
    )
    await ctx.world.t.admin`insert into cowork_task_checks (org_id, workspace_id, task_id, kind, sentence, not_sure, failed, made_by, made_at, since) values (${ctx.orgA.id}, ${ws.id}, ${taskId}, 'sentence', 'A secret question', 'ask', 'ask', ${actor.userId}, ${now}, ${now})`
    await ctx.world.t.admin`update cowork_task_messages set state = 'asking', check_answer = 'unsure', check_reason = 'A secret reason', checked_at = ${now} where id = ${askedId}`
    return { ids: [secret, messageId, askedId, taskId, ws.id, 'A secret task', 'A secret question', 'A secret reason', project.id, project.slug, project.name, 'a_secret_field', 'A secret title', 'a secret value of a message', triggerId, 'a-secret-branch', fullName, repositoryId], workspaceId: ws.id, taskId, messageId, askedId, madeAt, triggerId, repositoryId }
  })())
type StartableTaskOfA = Awaited<ReturnType<typeof aStartableTask>>
const taskFixture = (of: (t: StartableTaskOfA) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture => ({
  setup: async (ctx) => {
    const t = await aStartableTask(ctx)
    const { params, ...rest } = of(t)
    return { input: { params: { orgId: A(ctx), workspaceId: t.workspaceId, ...params }, ...rest }, ids: t.ids, mixed: { params: { orgId: B(ctx), workspaceId: t.workspaceId, ...params }, ...rest } }
  },
})

/** DOR-2: a thread of A that started outside the app, with the address that hears of it, a call there, and a service token that has its workspace. */
let outsideThreadOfA: Promise<{ ids: string[]; workspaceId: string; threadId: string; tokenId: string; hostId: string }> | undefined
const anOutsideThread = (ctx: TwoOrgContext) =>
  (outsideThreadOfA ??= (async () => {
    const ws = await aWorkspace(ctx)
    const token = await aToken(ctx, 'service')
    const [threadId, hostId, callId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const [org, owner, at] = [ctx.orgA.id, ctx.members.A.owner.userId, new Date(ctx.world.clock.now)]
    const { admin } = ctx.world.t
    await admin`
      insert into cowork_threads (id, org_id, workspace_id, acts_for, door, door_key, title, workspace_choice, budget_usd, state, report, created_at, ended_at)
      values (${threadId}, ${org}, ${ws.id}, ${owner}, 'api', 'a-secret-key', 'A secret thread', 'named', 5, 'finished', 'A secret report', ${at}, ${at})`
    await admin`insert into cowork_callback_hosts (id, org_id, host, secret_encrypted, secret_ends, added_by, created_at) values (${hostId}, ${org}, 'a-secret-host.example', ${new Uint8Array([1])}, 'zq9X', ${owner}, ${at})`
    await admin`insert into cowork_thread_callbacks (org_id, thread_id, host_id, host, url_encrypted, created_at) values (${org}, ${threadId}, ${hostId}, 'a-secret-host.example', ${new Uint8Array([1])}, ${at})`
    await admin`
      insert into cowork_thread_calls (id, org_id, thread_id, n, from_state, to_state, changed, version, state, created_at, ended_at)
      values (${callId}, ${org}, ${threadId}, 1, 'working', 'finished', '{state}', 2, 'taken', ${at}, ${at})`
    await admin`insert into api_token_workspaces (org_id, token_id, workspace_id, named_by, named_at) values (${org}, ${token.id}, ${ws.id}, ${owner}, ${at})`
    return { ids: [threadId, ws.id, token.id, hostId, callId, 'A secret thread', 'A secret report', 'a-secret-key', 'a-secret-host.example', 'zq9X'], workspaceId: ws.id, threadId, tokenId: token.id, hostId }
  })())
type OutsideThreadOfA = Awaited<ReturnType<typeof anOutsideThread>>
const outsideThreadFixture = (of: (t: OutsideThreadOfA) => { params?: Record<string, string>; body?: unknown }): IsolationFixture => ({
  setup: async (ctx) => {
    const t = await anOutsideThread(ctx)
    const { params, ...rest } = of(t)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: t.ids, ...(params && { mixed: { params: { orgId: B(ctx), ...params }, ...rest } }) }
  },
})

/** Project keys of this run: `I`, two random letters, then a counter (unique across the suite's fixtures). */
const KEY_PREFIX = `I${Math.random().toString(36).slice(2, 4).toUpperCase().replace(/[^A-Z]/g, 'Q')}`
const nextKey = () => `${KEY_PREFIX}${(++n % 46_656).toString(36).toUpperCase().padStart(3, '0')}`

interface ASpecProject {
  projectId: string
  key: string
  name: string
  specId: string
  slug: string
  documentIds: string[]
  /** The connected repository (its connection id) and the organisation's repository it names. */
  connectionId: string | null
  repoId: string | null
  ids: string[]
}

/**
 * A spec project of A (SPC-01) made through the specs service, as the routes make it: visible to the whole
 * organisation and owned by A's owner, with a feature spec (its three documents), and, when asked, a connected
 * repository and A's viewer as a commenter. A's admin acts as the project's admin and A's editor and viewer as
 * viewers, so the role matrix sees their refusals (403). The fixture context has no project limit (the suite makes
 * thousands of projects in A), and its projects have copies of the built-in skills only when
 * asked: 43 documents each, the same in every organisation, which the suite reads before and after each call.
 */
async function aSpecProject(ctx: TwoOrgContext, opts: { repository?: boolean; member?: boolean; archived?: boolean; deletedSpec?: boolean; builtinSkills?: boolean } = {}): Promise<ASpecProject> {
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => ctx.world.clock.now }
  const actor = { userId: owner, source: 'person' as const }
  const key = nextKey()
  const name = `A secret project ${key}`
  const inst = opts.repository ? await aInstallation(ctx) : null
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name, key, description: 'Only for A', visibility: 'organisation' }, { builtinSkills: opts.builtinSkills === true })
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: `A secret spec ${key}`, type: 'feature', description: 'A secret' })
      const connection = inst ? await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId: inst.repoId }) : null
      if (opts.member) await putMember(tx, sctx, actor, project.id, ctx.members.A.viewer.userId, 'commenter')
      if (opts.archived) await archiveProject(tx, sctx, actor, project.id)
      if (opts.deletedSpec) await deleteSpec(tx, sctx, actor, spec.id)
      const documentIds = documents.map((d) => d.id)
      const ids = [project.id, name, spec.id, spec.slug, spec.title, ...documentIds, ...documents.map((d) => d.markdownSha256)]
      if (connection && inst) ids.push(connection.id, inst.repoId, inst.fullName)
      return { projectId: project.id, key, name, specId: spec.id, slug: spec.slug, documentIds, connectionId: connection?.id ?? null, repoId: inst?.repoId ?? null, ids }
    },
    { userId: owner },
  )
}

/** The same request with B's organisation (the mixed-ids pass): A's project, spec or document ids under B. */
const underB = (ctx: TwoOrgContext, req: { params: Record<string, string>; query?: Record<string, string>; body?: unknown }) => ({ ...req, params: { ...req.params, orgId: ctx.orgB.id } })

/** A fixture of a route that names A's project (or its spec or document) in its path. */
function specFixture(make: (p: ASpecProject, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { repository?: boolean; member?: boolean; archived?: boolean; deletedSpec?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, opts)
      const input = make(p, ctx)
      return { input, ids: p.ids, mixed: underB(ctx, input) }
    },
  }
}

/** EDT-7: A's first document of a new project, shared with A's viewer as Commenter. */
async function aSharedDocument(ctx: TwoOrgContext): Promise<ASpecProject> {
  const p = await aSpecProject(ctx)
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const owner = ctx.members.A.owner.userId
  await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => putShare(tx, sctx, { userId: owner, source: 'person' }, p.documentIds[0] as string, ctx.members.A.viewer.userId, 'commenter'), { userId: owner })
  return p
}

/**
 * DSI-2: a fixture of a route of the standards. A's organisation has a standards file of its owner with one rule, and a
 * request for an exception from it for A's project; a file of the organisation that is not a standard waits beside it.
 */
function standardsFixture(
  make: (s: { projectId: string; documentId: string; standardId: string; ruleId: string; exceptionId: string; fileId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const orgId = ctx.orgA.id
      const owner = ctx.members.A.owner.userId
      const admin = ctx.world.t.admin
      const at = new Date(ctx.world.clock.now)
      const [standardId, ruleId, exceptionId, markedId, fileId] = Array.from({ length: 5 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string]
      const documentId = ((await admin`select id from spec_documents where spec_id = ${p.specId} and kind = 'design'`) as [{ id: string }])[0].id
      for (const id of [markedId, fileId]) {
        await admin`insert into knowledge_files (id, org_id, name, kind, current_version, status, created_by, created_at) values (${id}, ${orgId}, ${`a-secret-standard-${id}.md`}, 'file', 1, 'processing', ${owner}, ${at})`
      }
      // one organisation keeps ten: the ones of the requests before make room
      await admin`delete from design_standards where org_id = ${orgId}`
      await admin`insert into design_standards (id, org_id, file_id, owner_id, status, created_by, created_at) values (${standardId}, ${orgId}, ${markedId}, ${owner}, 'ready', ${owner}, ${at})`
      await admin`insert into design_standard_rules (id, org_id, standard_id, number, position, text, level, changed_at, created_at) values (${ruleId}, ${orgId}, ${standardId}, '1', 0, 'A secret rule', 'must', ${at}, ${at})`
      await admin`insert into design_standard_exceptions (id, org_id, project_id, rule_id, reason, until, requested_by, requested_at) values (${exceptionId}, ${orgId}, ${p.projectId}, ${ruleId}, 'A secret reason', '2999-01-01', ${owner}, ${at})`
      const input = make({ projectId: p.projectId, documentId, standardId, ruleId, exceptionId, fileId }, ctx)
      // the page, its settings and the file to mark name the organisation only: B's own answer to B
      const named = Object.keys(input.params).length > 1
      return { input, ids: [...p.ids, standardId, ruleId, exceptionId, markedId, fileId, 'A secret rule', 'A secret reason'], ...(named ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** A fixture of a route that names A's shared document (EDT-7). */
function sharedFixture(make: (p: ASpecProject, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { mixed?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSharedDocument(ctx)
      const input = make(p, ctx)
      return { input, ids: p.ids, ...(opts.mixed === false ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}

/** IMP-10: a fixture of a route that names a security finding of A's project, reported for A's owner. */
function findingFixture(make: (f: { id: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const [{ key }] = (await ctx.world.t.admin`select key from spec_projects where id = ${p.projectId}`) as [{ key: string }]
      const out = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) =>
          reportFinding(
            tx,
            findingsEnv(ctx.world.deps),
            { userId: owner, source: 'agent' },
            { id: p.projectId, key },
            { title: 'A secret finding', description: 'What only its people read.', kind: 'access_check', severity: 'high', evidence: [{ repository: null, path: `src/${crypto.randomUUID()}.ts`, startLine: 1, endLine: 2, place: null }] },
            null,
          ),
        { userId: owner },
      )
      if (out.kind === 'refused') throw new Error('isolation: the finding was refused')
      const input = make({ id: out.findingId, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, out.findingId], mixed: underB(ctx, input) }
    },
  }
}

/** SPC-04: a suggestion A's owner registered on A's document (its id), with the project's ids. */
async function aSuggestion(ctx: TwoOrgContext): Promise<{ id: string; projectId: string; documentId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const noop = { inc() {} }
  const env: SuggestionsEnv = {
    db: ctx.world.t.db,
    events: { audit: ctx.world.deps.auditSink },
    now: () => ctx.world.clock.now,
    metrics: { created: noop, decided: noop, outdated: noop, anchorFailures: noop, applyFailures: noop, paused: noop },
    logger: ctx.world.deps.logger,
  }
  const row = await registerSuggestion(env, { userId: ctx.members.A.owner.userId, source: 'person' }, ctx.orgA.id, p.documentIds[0] as string, {
    id: crypto.randomUUID(),
    kind: 'insert',
    anchor: { quote: { exact: 'A secret suggestion' } },
  })
  return { id: row.id, projectId: p.projectId, documentId: p.documentIds[0] as string, ids: [...p.ids, row.id, 'A secret suggestion'] }
}

/** A fixture of a route that names A's suggestion in its path. */
function suggestionFixture(make: (suggestionId: string, ctx: TwoOrgContext, documentId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aSuggestion(ctx)
      const input = make(s.id, ctx, s.documentId)
      return { input, ids: s.ids, mixed: underB(ctx, input) }
    },
  }
}

/** TRC-1: a statement A's owner attached to a heading of A's document (its id and words), and a version that lists it. */
async function aSource(ctx: TwoOrgContext): Promise<{ id: string; projectId: string; documentId: string; versionId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const documentId = p.documentIds[0] as string
  const quote = `A secret decision ${p.key}`
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const checked = await checkSourceTarget(tx, { userId: owner }, p.projectId, { kind: 'statement', statement: quote })
      const anchor = { id: '#a-secret-place', kind: 'heading' as const, text: 'A secret place', line: 1, endLine: 1 }
      const [made] = await insertSources(tx, { userId: owner, source: 'person' }, { id: documentId, projectId: p.projectId }, [{ anchor, checked, suggestionId: null }], new Date(ctx.world.clock.now))
      const id = (made as { id: string }).id
      const v = await writeDocumentVersion(tx, documentId, { kind: 'named', name: `With a source ${p.key}`, createdBy: owner }, { audit: ctx.world.deps.auditSink, maxDocumentBytes: 524_288 })
      return { id, projectId: p.projectId, documentId, versionId: v.versionId, ids: [...p.ids, id, v.versionId, quote] }
    },
    { userId: owner },
  )
}

/** A fixture of a route about A's source. */
function sourceFixture(make: (source: { id: string; projectId: string; documentId: string; versionId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aSource(ctx)
      const input = make(s, ctx)
      return { input, ids: s.ids, mixed: underB(ctx, input) }
    },
  }
}

/** TRC-2: a source of A's requirement that quotes a file whose words changed. */
const changedSourceFixture: IsolationFixture = {
  setup: async (ctx) => {
    const f = await aKnowledgeFile(ctx)
    const id = Bun.randomUUIDv7()
    const was = `A secret of 14 days ${++n}`
    const now = `A secret of 7 days ${n}`
    await ctx.world.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, quote, quote_sha256, origin, source, activated_at)
      values (${id}, ${A(ctx)}, ${f.projectId}, ${f.documentId}, '1.1', 'A secret place', 'knowledge', ${f.fileId}, 1, ${was}, ${'a'.repeat(64)}, 'named', 'person', now())`
    await ctx.world.t.admin`insert into requirement_source_files (source_id, org_id, project_id, file_id, state, was, now_file_id, now_version, now_heading_path, now_passage, now_key, now_quote, changed_at)
      values (${id}, ${A(ctx)}, ${f.projectId}, ${f.fileId}, 'changed', ${was}, ${f.fileId}, 2, '{}', ${now}, ${'b'.repeat(64)}, ${now}, now())`
    const input = { params: { orgId: A(ctx), projectId: f.projectId } }
    return { input, ids: [...f.ids, id, was, now], mixed: underB(ctx, input) }
  },
}

/** REG-1: an open point of A's project with a statement on each side, a comment, and A's spec as what it concerns. */
async function anOpenPoint(ctx: TwoOrgContext): Promise<{ projectId: string; number: string; linkId: string; updatedAt: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const reader = { userId: ctx.members.A.owner.userId }
  const actor = { ...reader, source: 'person' as const }
  const env: OpenPointsEnv = { db: ctx.world.t.db, events: { audit: ctx.world.deps.auditSink }, now: () => ctx.world.clock.now }
  const title = `A secret point ${p.key}`
  const { point } = await addPoint(env, reader, actor, ctx.orgA.id, p.projectId, {
    kind: 'contradiction',
    title,
    sides: ['five', 'two'].map((n) => ({ target: { kind: 'statement' as const, statement: `A secret side of ${n} days ${p.key}` } })),
    links: [{ specId: p.specId }],
  })
  return { projectId: p.projectId, number: String(point.number), linkId: point.links[0]!.id, updatedAt: point.updatedAt, ids: [...p.ids, point.id, title, point.links[0]!.id] }
}

/** SCP-3: a change request of A's owner, not sent yet, waiting for its decision, or accepted. */
async function aChangeRequest(ctx: TwoOrgContext, state: 'draft' | 'sent' | 'accepted'): Promise<{ projectId: string; specId: string; number: string; version: number; id: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const actor = { userId: ctx.members.A.owner.userId, source: 'person' as const }
  const env: ChangeRequestsEnv = { db: ctx.world.t.db, events: { audit: ctx.world.deps.auditSink }, now: () => ctx.world.clock.now }
  const inOrg = <T>(run: (tx: OrgTx) => Promise<T>) => ctx.world.t.db.withOrg(ctx.orgA.id, run, { userId: actor.userId })
  const title = `A secret change ${p.key}`
  const places = [{ documentId: p.documentIds[0] as string, anchor: null, change: 'changed' as const, words: null }]
  let { request } = await inOrg((tx) => createRequest(tx, env, actor, p.projectId, { title, askedBy: `A secret customer ${p.key}`, why: 'A secret law', what: 'A secret term', places, effortDays: 3, dateStays: true }))
  if (state !== 'draft') ({ request } = await sendRequest(env, actor, ctx.orgA.id, p.projectId, request.number, { version: request.version, outsideUserId: null }))
  if (state === 'accepted') ({ request } = await inOrg((tx) => decideRequest(tx, env, actor, p.projectId, request.number, { decision: 'accepted', reason: 'A secret reason', version: request.version })))
  return { projectId: p.projectId, specId: p.specId, number: String(request.number), version: request.version, id: request.id, ids: [...p.ids, request.id, title, 'A secret law', 'A secret term'] }
}

/** A fixture of a route about A's change request. */
function changeRequestFixture(state: 'draft' | 'sent' | 'accepted', make: (request: Awaited<ReturnType<typeof aChangeRequest>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aChangeRequest(ctx, state)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** A fixture of a route about A's open point. */
function openPointFixture(make: (point: { projectId: string; number: string; linkId: string; updatedAt: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await anOpenPoint(ctx)
      const input = make(p, ctx)
      return { input, ids: p.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-08: a steering document A's owner made in A's project (its id), with the project's ids and the document's name. */
async function aProjectDoc(ctx: TwoOrgContext, isDeleted = false): Promise<{ id: string; projectId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const doc = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => createProjectDoc(tx, sctx, { userId: owner, source: 'person' }, p.projectId, { kind: 'steering', name: `a-secret-${p.key.toLowerCase()}`, title: 'A secret steering' }), { userId: owner })
  if (isDeleted) await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => deleteProjectDoc(tx, sctx, { userId: owner, source: 'person' }, doc.id), { userId: owner })
  return { id: doc.id, projectId: p.projectId, ids: [...p.ids, doc.id, doc.name as string, doc.markdownSha256] }
}

/** SSK-1: a skill of A's project (its id and its project's id). */
async function aSkill(ctx: TwoOrgContext): Promise<{ id: string; projectId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const doc = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => createProjectDoc(tx, sctx, { userId: owner, source: 'person' }, p.projectId, { kind: 'skill', name: `a-secret-skill-${p.key.toLowerCase()}`, title: 'A secret skill', description: 'A secret description' }),
    { userId: owner },
  )
  return { id: doc.id, projectId: p.projectId, ids: [...p.ids, doc.id, doc.name as string, doc.markdownSha256, 'A secret description'] }
}

function skillFixture(make: (skill: { id: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const d = await aSkill(ctx)
      const input = make(d, ctx)
      return { input, ids: d.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SSK-3.1: A's project's copy of a built-in skill (the Design writing rules every project has). */
function builtinCopyFixture(make: (skill: { id: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { builtinSkills: true })
      const [row] = (await ctx.world.t.admin`select id from spec_documents where project_id = ${p.projectId} and skill_source = 'writing-rules/design'`) as Array<{ id: string }>
      const input = make({ id: row!.id, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, row!.id], mixed: underB(ctx, input) }
    },
  }
}

/** DOC-1: a feature document of A's project that A's spec changes (their ids), with the feature's name. */
async function aFeature(ctx: TwoOrgContext): Promise<{ id: string; name: string; specId: string; projectId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const doc = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const d = await createProjectDoc(tx, sctx, { userId: owner, source: 'person' }, p.projectId, { kind: 'feature', name: `a-secret-feature-${p.key.toLowerCase()}`, title: 'A secret feature' })
      await setSpecFeatures(tx, sctx, { userId: owner, source: 'person' }, p.specId, [d.id])
      return d
    },
    { userId: owner },
  )
  return { id: doc.id, name: doc.name as string, specId: p.specId, projectId: p.projectId, ids: [...p.ids, doc.id, doc.name as string, doc.markdownSha256] }
}

/** SGN-7: A's `viewer` sees one feature of A's project, and what belongs to it, as a Viewer. */
function areaFixture(make: (a: { projectId: string; featureId: string; userId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeature(ctx)
      const { userId } = ctx.members.A.viewer
      await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => {
        await tx.named('test.area')`update spec_projects set visibility = 'private' where id = ${f.projectId}`
        await writeAreaMember(tx, { projectId: f.projectId, userId, role: 'viewer', documentIds: [f.id], by: ctx.members.A.owner.userId, at: new Date(ctx.world.clock.now) })
      })
      const input = make({ projectId: f.projectId, featureId: f.id, userId }, ctx)
      return { input, ids: f.ids, mixed: underB(ctx, input) }
    },
  }
}

function featureFixture(make: (feature: { id: string; name: string; specId: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeature(ctx)
      const input = make(f, ctx)
      return { input, ids: f.ids, mixed: underB(ctx, input) }
    },
  }
}

/** IMP-3: A's feature with a rule that a criterion of A's spec changes, both with words only A knows. */
function ruleChangeFixture(make: (c: { featureId: string; specId: string; ruleId: string; changeId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeature(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const words = { rule: 'The system shall keep the first secret rule of A.', criterion: 'The system shall keep the next secret rule of A.' }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const [requirements] = await tx.named('tests.requirements_of')<{ id: string }>`select id from spec_documents where org_id = ${ctx.orgA.id} and spec_id = ${f.specId} and kind = 'requirements'`
          return aRuleChange(tx, sctx, { userId: owner, source: 'person' }, { featureId: f.id, specId: f.specId, requirementsId: requirements!.id }, words)
        },
        { userId: owner },
      )
      const input = make({ featureId: f.id, specId: f.specId, ...made }, ctx)
      return { input, ids: [...f.ids, made.ruleId, made.changeId, words.rule, words.criterion], mixed: underB(ctx, input) }
    },
  }
}

/** IMP-11: a plan of A to retire a feature, which waits for its approver; or the feature is retired. */
function retirementFixture(make: (p: { featureId: string; specId: string; version: number; userId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }, opts: { retired?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeature(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const telling = retirementTelling(ctx.world.deps)
      const secret = { reason: 'A secret reason to end it', touched: 'A secret customer', told: 'A secret letter' }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const [doc] = await tx.named('tests.project_of')<{ projectId: string }>`select project_id as "projectId" from spec_documents where org_id = ${ctx.orgA.id} and id = ${f.id}`
          const approver = (await approversOf(tx, doc!.projectId)).find((p) => p.userId !== owner)?.userId ?? owner
          const env = { ...telling, impactOn: false, queue: { enqueue: () => Promise.reject(new Error('no job')) } }
          await planRetirement(tx, sctx, env, { userId: owner, source: 'person' }, f.id, { ...secret, retireOn: dayOf(ctx.world.clock.now), replacedById: null, approverId: approver })
          if (opts.retired) await decideRetirement(tx, sctx, telling, { userId: approver, source: 'person' }, f.id, { version: 1, decision: 'approve' })
          const plan = (await currentPlan(tx, f.id))!
          return { specId: plan.specId!, version: plan.version, planId: plan.id }
        },
        { userId: owner },
      )
      const input = make({ featureId: f.id, userId: owner, ...made }, ctx)
      return { input, ids: [...f.ids, made.planId, made.specId, ...Object.values(secret)], mixed: underB(ctx, input) }
    },
  }
}

/** RUL-3: the secret rule of A's feature waits for A's owner. */
function ruleCheckFixture(make: (c: { projectId: string; featureId: string; checkId: string; userId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const rule = ruleChangeFixture((c) => ({ params: { orgId: ctx.orgA.id, ...c } }))
      const { input: made, ids } = await rule.setup!(ctx)
      const { featureId, ruleId } = made.params as { featureId: string; ruleId: string }
      const checkId = Bun.randomUUIDv7()
      const userId = ctx.members.A.owner.userId
      const [row] = (await ctx.world.t.admin`
        insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_by, sent_at)
        select ${checkId}, org_id, project_id, document_id, id, ${userId}, text, ${'a'.repeat(64)}, ${'0'.repeat(32)}, ${userId}, now() from feature_rules where id = ${ruleId}
        returning project_id as "projectId"`) as [{ projectId: string }]
      const input = make({ projectId: row.projectId, featureId, checkId, userId }, ctx)
      return { input, ids: [...ids, checkId], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-5: a sample of the rules of A's old system, with a rule that its owner has before them. */
function ruleSampleFixture(make: (c: { projectId: string; systemId: string; sampleId: string; ruleId: string; userId: string; fileId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const userId = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const system = { id: Bun.randomUUIDv7(), projectId: p.projectId, name: 'A secret old system with a sample' }
      const [sampleId, fileId, text] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), 'A secret rule that was drawn by chance']
      const ruleId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertSystem(tx, { ...system, createdBy: userId, at })
          await setSystemRepositories(tx, system, [p.connectionId!], at)
          const drawn = { title: 'A secret feature', ref: 'REQ-SEC-001', heading: null, text, textKey: 'a'.repeat(64), codeKey: 'b'.repeat(64) }
          await insertSample(
            tx,
            { id: sampleId, projectId: p.projectId, repositoryIds: [p.connectionId!], seed: 'c'.repeat(32), goal: { share: 0.97, within: 0.03 }, population: 2, drawn: 2, first: 2, size: 2, createdBy: userId, createdAt: at },
            [{ nth: 1, documentId: null, title: 'A secret feature', money: false, size: 2 }],
            [1, 2].map((place) => ({ ...drawn, place, layer: 0, isDouble: false, ruleId: null, documentId: null })),
          )
          await setGraders(tx, { id: sampleId, projectId: p.projectId }, [userId], userId, at)
          const { id } = (await drawnPlacesOf(tx, sampleId))[0]!
          await hold(tx, sampleId, userId, { ruleId: id, until: at })
          // EAS-6: what an expert without an account said of it, in a file
          const file = { id: fileId, projectId: p.projectId, sampleId, name: 'secret-verdicts.xlsx', expert: 'A secret expert', doubled: 0 }
          await insertVerdictFile(tx, { ...file, sha256: 'd'.repeat(64), by: userId, at })
          await insertVerdictRows(tx, file, [{ sheet: 'Verdicts', row: 2, sampleRuleId: id, expert: null, said: 'Right', words: null, answer: 'right', right: null, sure: null, remark: 'A secret remark', problem: null }])
          return id
        },
        { userId },
      )
      const input = make({ projectId: p.projectId, systemId: system.id, sampleId, ruleId, userId, fileId }, ctx)
      return { input, ids: [...p.ids, system.id, sampleId, ruleId, fileId, text, 'secret-verdicts.xlsx', 'A secret expert', 'A secret remark'], mixed: underB(ctx, input) }
    },
  }
}

/** KNW-4: a meeting of A that was read, with one decision for a page of the project. */
function meetingFixture(make: (m: { projectId: string; fileId: string; pointId: string; questionId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aKnowledgeFile(ctx)
      const [readingId, pointId, criterionId, questionId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const words = `We keep the higher number of ${crypto.randomUUID()}.`
      // SOU-4: a criterion that the decision needs, and a question that nobody answered
      const [needs, asks] = [`The basket says so of ${crypto.randomUUID()}.`, `Who hears of ${crypto.randomUUID()}?`]
      const by = ctx.members.A.owner.userId
      await ctx.world.t.admin`
        insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, started_by, started_at, updated_at)
        values (${readingId}, ${A(ctx)}, ${f.projectId}, ${f.fileId}, 1, ${'a'.repeat(64)}, 1, 1, ${by}, now(), now())`
      await ctx.world.t.admin`
        insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, text, short, quote, speaker)
        values (${pointId}, ${A(ctx)}, ${f.projectId}, ${readingId}, ${f.fileId}, 1, 1, 'add', ${f.documentId}, ${words}, ${words}, ${words}, 'A secret speaker')`
      await ctx.world.t.admin`
        insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, text, short, quote, decision_id)
        values (${criterionId}, ${A(ctx)}, ${f.projectId}, ${readingId}, ${f.fileId}, 1, 1, 'add', ${needs}, ${words}, ${words}, ${pointId})`
      await ctx.world.t.admin`
        insert into spec_meeting_questions (id, org_id, project_id, reading_id, file_id, decision_id, position, text, answers)
        values (${questionId}, ${A(ctx)}, ${f.projectId}, ${readingId}, ${f.fileId}, ${pointId}, 1, ${asks}, ${[{ answer: 'Nobody', text: 'Nobody hears.' }, { answer: 'Everybody', text: 'Everybody hears.' }]}::jsonb)`
      const input = make({ projectId: f.projectId, fileId: f.fileId, pointId, questionId }, ctx)
      return { input, ids: [...f.ids, readingId, pointId, criterionId, questionId, words, needs, asks, 'A secret speaker'], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-6: a change of words in A's project, with a rule and a name whose new words are made. */
function wordChangeFixture(make: (c: { projectId: string; changeId: string; textId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'trial' | 'ready' | 'done' | 'stopped' = 'ready'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const userId = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const [changeId, textId, nameId, secret] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), `secret${crypto.randomUUID().slice(0, 8)}`]
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertChange(tx, { id: changeId, projectId: p.projectId, way: 'exchange', words: [{ from: secret, to: 'price', meaning: '', language: 'en' }], writing: '', grammar: false, keep: false, terms: 'not_asked', createdBy: userId, at })
          const text = { documentId: null, ruleId: null, caseId: null, title: `The ${secret}`, heading: null, isConfirmed: false, sameMeaning: true, beforeKey: 'a'.repeat(64), afterKey: 'b'.repeat(64), madeBy: 'words' as const, step: null, reason: null, why: null, tries: 0, parts: null, suggestionId: null }
          const rule = state === 'done' ? ('changed' as const) : ('made' as const)
          await insertTexts(tx, { id: changeId, projectId: p.projectId }, [
            { ...text, id: textId, place: 1, isTrial: true, kind: 'rule', ref: 'REQ-SEC-001', before: `The ${secret} is due.`, after: 'The price is due.', state: rule },
            { ...text, id: nameId, place: 2, isTrial: false, kind: 'name', ref: null, before: `The ${secret}`, after: 'The price', state: 'made' },
          ], at)
          await writeChange(tx, { ...(await readChange(tx, changeId))!, state }, at)
        },
        { userId },
      )
      const input = make({ projectId: p.projectId, changeId, textId }, ctx)
      return { input, ids: [...p.ids, changeId, textId, nameId, secret], mixed: underB(ctx, input) }
    },
  }
}

/** SOU-3: a value that changed on a page of A's project, with a place that says the old one still; `written`: with one that says the new one. */
function valueChangeFixture(make: (c: { projectId: string; changeId: string; placeId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'open' | 'changed' = 'open'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const documentId = p.documentIds[0]!
      const userId = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const [changeId, secret] = [Bun.randomUUIDv7(), `secret${crypto.randomUUID().slice(0, 8)}`]
      const change = { id: changeId, projectId: p.projectId }
      const mark = { before: 'more than ', after: ' a day', written: secret, nth: 0 }
      const place = {
        foundOn: 'page' as const, documentId, specId: null, objectId: null, pageKind: 'requirements', name: `Limits of ${secret}`, field: null, ref: 'REQ-1.1', heading: null, path: null, line: 3,
        sentence: `Not more than ${secret} a day.`, at: 14, written: secret, mark, nowText: 'price', isGrammar: false, fit: 'same' as const, stays: null,
      }
      const code = { ...place, foundOn: 'code' as const, documentId: null, name: `acme/${secret}`, path: `src/${secret}.ts`, nowText: null }
      const [open, line] = placeRows(change, [place, code])
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertValueChange(tx, {
            ...change, kind: 'name', was: secret, now: 'price', changeKey: `${secret} price`, facts: { kind: 'name', was: secret, now: 'price', language: 'en' }, documentId, origins: [{ documentId, ref: null, was: secret, now: 'price' }],
            how: 'typed', decidedBy: userId, decidedAt: at, suggestionId: null, fileId: null, second: null, state, meaning: 'said', meaningError: null, tries: 0, agentJobId: null, costUsd: 0, codeLooked: true, more: 0, error: null, itemId: null,
            putBy: null, putAt: null, backBy: null, backAt: null, createdAt: at,
          })
          await insertPlaces(tx, [{ ...open!, means: 'same', ...(state === 'changed' ? { state: 'changed' as const, parts: { mark: { ...mark, written: 'price' }, line: null } } : {}) }, { ...line!, means: 'same' }], at)
        },
        { userId },
      )
      const input = make({ projectId: p.projectId, changeId, placeId: open!.id }, ctx)
      return { input, ids: [...p.ids, changeId, open!.id, line!.id, secret], mixed: underB(ctx, input) }
    },
  }
}

/** NXT-1: a list of A's project of what to do in a connected tracker, with an entry that waits, or was not done, and the owner's account there. */
function outsideActionsFixture(
  make: (o: { projectId: string; listId: string; entryId: string; connectionId: string }) => { params?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: true },
  state: 'waiting' | 'failed' = 'waiting',
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const t = await aTracker(ctx)
      const [listId, entryId, accountId, secret, by] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), `secret${crypto.randomUUID().slice(0, 8)}`, ctx.members.A.owner.userId]
      const { admin } = ctx.world.t
      await admin`
        insert into outside_action_lists (id, org_id, project_id, made_from, title, ask, state, asked_by) values (${listId}, ${A(ctx)}, ${t.projectId}, 'question', ${`What follows from ${secret}?`}, ${`What follows from ${secret}?`}, 'ready', ${by})`
      await admin`
        insert into outside_actions (id, org_id, project_id, list_id, position, kind, connection_id, system, target, content, short, why, quote, source, state, reason, words, approved_by, approved_at, approved_version, approved_digest)
        values (${entryId}, ${A(ctx)}, ${t.projectId}, ${listId}, 1, 'ticket_create', ${t.connectionId}, 'Jira', ${{ what: 'project', key: secret, name: `The ${secret}`, trackerId: t.id, typeId: '1', type: 'Bug' }}::jsonb,
          ${{ title: `Repair ${secret}`, text: `${secret} is broken.`, status: null, was: null, after: null }}::jsonb, ${`Repair ${secret}`}, ${`Somebody said ${secret}.`}, ${`${secret} is broken`}, ${{ from: 'question', name: 'What you asked' }}::jsonb,
          ${state}, ${state === 'failed' ? 'refused_there' : null}, ${state === 'failed' ? `No ${secret} here` : null}, null, null, null, null)`
      await admin`
        insert into outside_action_accounts (org_id, id, connection_id, user_id, credential_encrypted, account_id, account_name, added_at)
        values (${A(ctx)}, ${Bun.randomUUIDv7()}, ${t.connectionId}, ${by}, ${new Uint8Array([1, 2, 3])}, ${accountId}, ${`Olivia ${secret}`}, now()) on conflict do nothing`
      const { params, namesNothing, ...rest } = make({ projectId: t.projectId, listId, entryId, connectionId: t.connectionId })
      const input = (orgId: string) => ({ params: { orgId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...t.ids, listId, entryId, accountId, secret], ...(!namesNothing && { mixed: input(B(ctx)) }) }
    },
  }
}

/** RUL-5: a question to A's owner in an interview of this state, and a sentence made of their answer to another. */
function expertFixture(
  make: (c: { projectId: string; featureId: string; interviewId: string; questionId: string; statementId: string; expertId: string; otherId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown },
  as: { state?: 'draft' | 'sent'; question?: 'waiting' | 'unknown'; statement?: 'proposed' | 'confirmed' } = {},
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const rule = ruleChangeFixture((c) => ({ params: { orgId: ctx.orgA.id, ...c } }))
      const { input: made, ids } = await rule.setup!(ctx)
      const { featureId } = made.params as { featureId: string }
      const [interviewId, questionId, answeredId, statementId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [expertId, otherId] = [ctx.members.A.owner.userId, ctx.members.A.admin.userId]
      const words = `What happens to invoice ${crypto.randomUUID()}?`
      const [state, question, statement] = [as.state ?? 'sent', as.question ?? 'waiting', as.statement ?? 'proposed']
      const sql = ctx.world.t.admin
      const [row] = (await sql`
        insert into expert_interviews (id, org_id, project_id, expert_user_id, created_by, state, sent_at)
        select ${interviewId}, org_id, project_id, ${expertId}, ${otherId}, ${state}, case when ${state} = 'sent' then now() end from spec_documents where id = ${featureId}
        returning project_id as "projectId"`) as [{ projectId: string }]
      await sql`
        insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question, document_id, state, answered_at, read_at)
        values (${questionId}, ${ctx.orgA.id}, ${row.projectId}, ${interviewId}, 10, 'own', ${words}, ${featureId}, ${question}, ${question === 'waiting' ? null : new Date()}, ${question === 'waiting' ? null : new Date()})`
      if (state === 'sent') {
        await sql`
          insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question, state, answer, answered_at, read_at)
          values (${answeredId}, ${ctx.orgA.id}, ${row.projectId}, ${interviewId}, 20, 'own', ${words}, 'answered', ${words}, now(), now())`
        await sql`
          insert into expert_statements (id, org_id, project_id, interview_id, question_id, position, what, document_id, section, text, state, decided_at, problem)
          values (${statementId}, ${ctx.orgA.id}, ${row.projectId}, ${interviewId}, ${answeredId}, 0, 'new', ${featureId}, 'requirements', ${words}, ${statement}, ${statement === 'proposed' ? null : new Date()}, ${statement === 'proposed' ? null : 'no_feature'})`
      }
      const input = make({ projectId: row.projectId, featureId, interviewId, questionId, statementId, expertId, otherId }, ctx)
      return { input, ids: [...ids, interviewId, questionId, statementId, words], mixed: underB(ctx, input) }
    },
  }
}

/** DBR-1.2: an imported database of A's project, with names only A knows. */
function codeImportFixture(make: (i: { importId: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const secret = `ledger_of_a_${crypto.randomUUID().slice(0, 8)}`
      const text = exportText('postgresql', [{ kind: 'procedure', schema: 'sales', name: secret, text: `create procedure sales.${secret}() language sql as $$ select 1 $$;` }], { name: secret })
      const { importId, versionId } = await importExport(ctx.world.deps, { orgId: ctx.orgA.id, projectId: p.projectId, userId: ctx.members.A.owner.userId, text })
      const input = make({ importId, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, importId, versionId, secret], mixed: underB(ctx, input) }
    },
  }
}

/** RPO-17: code that A is uploading, by a name only A knows. */
function codeUploadFixture(make: (i: { importId: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { mixed?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const secret = `ledger_of_a_${crypto.randomUUID().slice(0, 8)}`
      const { importId, versionId } = await sendCode(ctx.world.deps, { orgId: ctx.orgA.id, projectId: p.projectId, userId: ctx.members.A.owner.userId, name: secret, bytes: new TextEncoder().encode('PK') })
      const input = make({ importId, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, importId, versionId, secret], ...(opts.mixed === false ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}
const A_VERSION_OF_CODE = { named: 'By B', dated: '2026-03-01', fileName: 'b.zip', sizeBytes: 5 }

/** IMP-1: the impact report of a spec of A, which starts from a table only A knows. */
function impactFixture(body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const askedBy = ctx.members.A.owner.userId
      const name = `payroll_${crypto.randomUUID()}`
      const id = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => anImpactReport(tx, { projectId: p.projectId, specId: p.specId, askedBy, name, now: ctx.world.clock.now, groups: { rules: [anEntry(name)] } }), { userId: askedBy })
      const input = { params: { orgId: A(ctx), specId: p.specId }, ...(body ? { body: typeof body === 'function' ? body(id, anEntry(name).key) : body } : {}) }
      return { input, ids: [...p.ids, id, name], mixed: underB(ctx, input) }
    },
  }
}

/** IMP-6: two open specs of A on one feature, with an agreement only A knows. */
function overlapFixture(body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeature(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const how = `Agreed ${crypto.randomUUID()}`
      const { overlapId, otherId } = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => anOverlap(tx, sctx, { userId: owner, source: 'person' }, { projectId: f.projectId, specId: f.specId, featureId: f.id, agreedHow: how }),
        { userId: owner },
      )
      const input = { params: { orgId: A(ctx), specId: f.specId, ...(body === null ? {} : { overlapId }) }, ...(body ? { body } : {}) }
      return { input, ids: [...f.ids, otherId, overlapId, how], mixed: underB(ctx, input) }
    },
  }
}

const AN_EXPORT = { fileName: 'by-b.txt', contentType: 'text/plain', sizeBytes: 10, sha256: 'a'.repeat(64) }

/** SGN-5: a request from one project of A to another, with words only A knows; `side` is the project in the path. */
function projectRequestFixture(side: 'asked' | 'received', body?: (toProjectId: string) => unknown, query?: Record<string, string>, own = true): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [from, to] = [await aSpecProject(ctx), await aSpecProject(ctx)]
      const owner = ctx.members.A.owner.userId
      const [id, words] = [Bun.randomUUIDv7(), crypto.randomUUID()]
      const at = new Date(ctx.world.clock.now)
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('tests.project_request')`
          insert into project_requests (id, org_id, project_id, number, spec_id, to_project_id, to_project_name, title, need, needed_by, created_by, sent_at, updated_at)
          values (${id}, ${tx.orgId}, ${from.projectId}, 1, ${from.specId}, ${to.projectId}, ${to.name}, ${`Title ${words}`}, ${`Need ${words}`}, '2099-01-01', ${owner}, ${at}, ${at})`,
        { userId: owner },
      )
      const input = { params: { orgId: A(ctx), projectId: (side === 'asked' ? from : to).projectId, ...(own ? { requestId: id } : {}) }, ...(query ? { query } : {}), ...(body ? { body: body(to.projectId) } : {}) }
      return { input, ids: [...from.ids, ...to.ids, id, words], mixed: underB(ctx, input) }
    },
  }
}

/** SGN-4: a programme of A with one project of A in it, that publishes its numbers; `add`: with one that is not in it yet. */
function programmeFixture(make: (f: { programmeId: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }, opts: { add?: boolean; mixed?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const [programmeId, key] = [Bun.randomUUIDv7(), nextKey()]
      const name = `A secret programme ${key}`
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('tests.programme')`
            insert into spec_projects (id, org_id, key, name, description, visibility, created_by, kind) values (${programmeId}, ${tx.orgId}, ${key}, ${name}, 'Only for A', 'organisation', ${owner}, 'programme')`
          await tx.named('tests.programme_owner')`insert into spec_project_members (org_id, project_id, user_id, role) values (${tx.orgId}, ${programmeId}, ${owner}, 'owner')`
          if (!opts.add) await tx.named('tests.programme_project')`insert into programme_projects (org_id, programme_id, project_id, publishes, added_by) values (${tx.orgId}, ${programmeId}, ${p.projectId}, true, ${owner})`
        },
        { userId: owner },
      )
      const input = make({ programmeId, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, programmeId, name], ...(opts.mixed === false ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}

/**
 * SGN-4.2: a planned release of a programme of A that names the release of a project of A, and a weekly page that waits to
 * be sent.
 */
function programmeReleaseFixture(make: (f: { programmeId: string; projectId: string; releaseId: string; ownReleaseId: string; weekId: string }) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const [programmeId, releaseId, ownReleaseId, weekId, key] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), nextKey()]
      const [name, release, own] = [`A secret programme ${key}`, `A secret joint release ${key}`, `A secret release ${key}`]
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('tests.programme')`
            insert into spec_projects (id, org_id, key, name, description, visibility, created_by, kind) values (${programmeId}, ${tx.orgId}, ${key}, ${name}, 'Only for A', 'organisation', ${owner}, 'programme')`
          await tx.named('tests.programme_owner')`insert into spec_project_members (org_id, project_id, user_id, role) values (${tx.orgId}, ${programmeId}, ${owner}, 'owner')`
          await tx.named('tests.programme_project')`insert into programme_projects (org_id, programme_id, project_id, publishes, added_by) values (${tx.orgId}, ${programmeId}, ${p.projectId}, true, ${owner})`
          await tx.named('tests.own_release')`insert into spec_releases (id, org_id, project_id, kind, name, created_by) values (${ownReleaseId}, ${tx.orgId}, ${p.projectId}, 'release', ${own}, ${owner})`
          await tx.named('tests.programme_release')`insert into programme_releases (id, org_id, programme_id, name, created_by) values (${releaseId}, ${tx.orgId}, ${programmeId}, ${release}, ${owner})`
          await tx.named('tests.programme_release_project')`
            insert into programme_release_projects (id, org_id, release_id, project_id, project_release_id) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${releaseId}, ${p.projectId}, ${ownReleaseId})`
          await tx.named('tests.programme_week')`
            insert into programme_weeks (id, org_id, programme_id, day, numbers, markdown, written_by) values (${weekId}, ${tx.orgId}, ${programmeId}, current_date, ${{ projects: [], silent: 0, releases: [] }}::jsonb, ${`1 secret of ${key}`}, 'numbers')`
        },
        { userId: owner },
      )
      const { params, body } = make({ programmeId, projectId: p.projectId, releaseId, ownReleaseId, weekId })
      const input = { params: { orgId: ctx.orgA.id, ...params }, ...(body === undefined ? {} : { body }) }
      return { input, ids: [...p.ids, programmeId, releaseId, ownReleaseId, weekId, name, release, own], mixed: underB(ctx, input) }
    },
  }
}

/**
 * SGN-9: a work item of A nobody looks after since somebody left, and a connection the caller of A was asked to look
 * after. No mixed ids for the two lists that name nothing of A, nor for passing on in the organisation: for a person B
 * has nothing of, it does nothing and answers zeros, as for a second click (handover.integration.ts).
 */
function handoverFixture(make: (f: { projectId: string; from: string; requestId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { mixed?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [item, connection] = [await aWorkItem(ctx), await aDocumentConnection(ctx)]
      const { owner, editor: member } = ctx.members.A
      const [leftId, requestId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const name = `A secret person ${crypto.randomUUID()}`
      const at = new Date(ctx.world.clock.now)
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('tests.handover')`
          insert into handover_things (id, org_id, project_id, kind, object_id, state, from_user_id, from_name, asked_user_id, changed_by, created_at, updated_at) values
            (${leftId}, ${tx.orgId}, ${item.projectId}, 'work_item', ${item.ids[item.ids.indexOf(item.key) - 2]!}, 'left', ${member.userId}, ${name}, null, null, ${at}, ${at}),
            (${requestId}, ${tx.orgId}, null, 'connection', ${`knowledge:${connection.id}`}, 'asked', ${member.userId}, ${name}, ${owner.userId}, ${owner.userId}, ${at}, ${at})`,
        { userId: owner.userId },
      )
      const input = make({ projectId: item.projectId, from: member.userId, requestId }, ctx)
      return { input, ids: [...item.ids, ...connection.ids, leftId, requestId, member.userId, name], ...(opts.mixed === false ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}

/**
 * SGN-8: somebody of A who stands in for A's member, in one project of A. No mixed ids where a deputy is set: people of
 * another organisation have no role here, which is refused as for anyone without one (deputies.integration.ts).
 */
function deputyFixture(make: (d: { projectId: string; deputyId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { mixed?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const { owner, editor: member, admin } = ctx.members.A
      const deputyId = Bun.randomUUIDv7()
      const [from, until] = [new Date(ctx.world.clock.now - 86_400_000), new Date(ctx.world.clock.now + 7 * 86_400_000)]
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('tests.deputy')`
          insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at, project_ids, set_by)
          values (${deputyId}, ${tx.orgId}, ${member.userId}, ${owner.userId}, ${from.toISOString().slice(0, 10)}, ${until.toISOString().slice(0, 10)}, 'UTC', ${from}, ${until}, array[${p.projectId}]::uuid[], ${admin.userId})`,
        { userId: owner.userId },
      )
      const input = make({ projectId: p.projectId, deputyId }, ctx)
      return { input, ids: [...p.ids, deputyId], ...(opts.mixed === false ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}

/** RPO-8: a folder of new code of A's project, named by a word only A knows. */
function newCodeFixture(make: (f: ASpecProject & { folderId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }, leftOut = false): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const folder = `src/${crypto.randomUUID()}`
      const folderId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => newCodeFolder(tx, { projectId: p.projectId, repositoryId: p.connectionId as string, folder, files: [`${folder}/a.ts`], now: ctx.world.clock.now, ...(leftOut ? { leftOut: { by: owner, reason: 'Of A alone' } } : {}) }),
        { userId: owner },
      )
      const input = make({ ...p, folderId }, ctx)
      return { input, ids: [...p.ids, folderId, folder], mixed: underB(ctx, input) }
    },
  }
}

/** RPO-14: a fix on a release branch of A's project, in a file only A knows. */
function releaseFixFixture(make: (f: { projectId: string; fixId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }, notNeeded = false): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const path = `src/${crypto.randomUUID()}.ts`
      const fixId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => aReleaseFix(tx, { projectId: p.projectId, repositoryId: p.connectionId as string, path, now: ctx.world.clock.now, ...(notNeeded ? { notNeeded: { by: owner, reason: 'Of A alone' } } : {}) }),
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, fixId }, ctx)
      return { input, ids: [...p.ids, fixId, path], mixed: underB(ctx, input) }
    },
  }
}

/** DFT-1: a difference between code and a document of A's project, with words only A knows. */
function differenceFixture(make: (f: { projectId: string; documentId: string; number: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'open' | 'code_wrong' = 'open'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const mark = crypto.randomUUID()
      const words = { question: `How long does A keep ${mark}?`, says: `A keeps ${mark} for 90 days`, path: `jobs/${mark}.ts`, text: `const KEEP_DAYS_${mark.slice(0, 8)} = 60` }
      const documentId = p.documentIds[0] as string
      const difference = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => aDifference(tx, { projectId: p.projectId, documentId, now: ctx.world.clock.now, question: words.question, says: words.says, code: { repositoryId: p.repoId as string, path: words.path, text: words.text }, responsible: owner, state, by: owner }),
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, documentId, number: String(difference.number) }, ctx)
      return { input, ids: [...p.ids, difference.id, ...Object.values(words)], mixed: underB(ctx, input) }
    },
  }
}

/** IMP-5: an urgent fix of A's project, whose pull request is merged, with words only A knows. */
function urgentFixFixture(make: (f: { id: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'open' | 'done' = 'open'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const text = `Cards of A no longer fail ${crypto.randomUUID()}`
      const id = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => anUrgentFix(tx, { projectId: p.projectId, ownerId: owner, text, now: ctx.world.clock.now, merged: true, state }), { userId: owner })
      const input = make({ id, projectId: p.projectId }, ctx)
      return { input, ids: [...p.ids, id, text], mixed: underB(ctx, input) }
    },
  }
}

/** SGN-2: a guest of A and an open invitation, both for the design of a new spec, with ids and words only A knows. */
function guestFixture(
  make: (g: ASpecProject & { documentId: string; guestId: string; grantId: string; invitationId: string; token: string }, ctx: TwoOrgContext) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown },
  opts: { mixed?: boolean; expect?: number } = {},
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const documentId = p.documentIds[1] as string
      const [guest, invited] = [uniqueEmail('guest', 'guests.test'), uniqueEmail('invited-guest', 'guests.test')]
      const row = { orgId: ctx.orgA.id, projectId: p.projectId, by: ctx.members.A.owner.userId, documentId, role: 'approver' as const, now: ctx.world.clock.now }
      const { userId, guestId, grantId } = await guestRows(ctx.world.t.admin, { ...row, email: guest })
      const { invitationId, token } = await guestInvitationRows(ctx.world.t.admin, { ...row, email: invited })
      const input = make({ ...p, documentId, guestId, grantId, invitationId, token }, ctx)
      const ids = [...p.ids, userId, guestId, grantId, invitationId, guest, invited]
      return { input, ids, ...(opts.expect ? { expect: opts.expect } : {}), ...(input.params && opts.mixed !== false ? { mixed: underB(ctx, { ...input, params: input.params }) } : {}) }
    },
  }
}

/**
 * SGN-11: a fixture of a route of signatures. A's owner signed the requirements of a spec of A, and is about to sign them once
 * more. Written as rows: a signature through the routes needs a second sign-in, which the walks do not make.
 */
function signatureFixture(
  make: (s: { specId: string; documentId: string; requestId: string; signatureId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const { admin } = ctx.world.t
      const [orgId, owner, documentId] = [ctx.orgA.id, ctx.members.A.owner.userId, p.documentIds[0] as string]
      const [requestId, signatureId, approvalId, versionId] = Array.from({ length: 4 }, () => Bun.randomUUIDv7()) as [string, string, string, string]
      const at = new Date(ctx.world.clock.now)
      const printed = `Signed by A ${signatureId.slice(-8)}`
      await admin`insert into spec_document_versions (id, org_id, project_id, document_id, kind, revision, markdown, markdown_sha256)
        select ${versionId}, org_id, project_id, id, 'approval', revision, markdown, markdown_sha256 from spec_documents where id = ${documentId}`
      await admin`insert into spec_phase_approvals (id, org_id, project_id, spec_id, phase, user_id, source, version_id, revision, signed_name, created_at)
        select ${approvalId}, ${orgId}, ${p.projectId}, ${p.specId}, 'requirements', ${owner}, 'person', id, revision, ${printed}, ${at} from spec_document_versions where id = ${versionId}`
      await admin`insert into approval_signatures (id, org_id, project_id, spec_id, phase, approval_id, user_id, printed_name, meaning, signed_at, signed_local, time_zone, method, proved_at, session_id, document_id, version_id, revision, text_sha256, contracts, seal, seal_key)
        select ${signatureId}, ${orgId}, ${p.projectId}, ${p.specId}, 'requirements', ${approvalId}, ${owner}, ${printed}, 'Approver of A', ${at}, '2026-12-23T10:00:00+01:00', 'Europe/Berlin', 'account', ${at}, ${Bun.randomUUIDv7()}, ${documentId}, id, revision, markdown_sha256, '[]'::jsonb, ${Buffer.alloc(32)}, ${'0'.repeat(16)}
        from spec_document_versions where id = ${versionId}`
      await admin`insert into approval_signing_requests (id, org_id, project_id, spec_id, phase, user_id, as_guest, meaning, input, time_zone, return_to, created_at, expires_at)
        values (${requestId}, ${orgId}, ${p.projectId}, ${p.specId}, 'requirements', ${owner}, false, 'Approver of A', ${{ revision: 1 }}::jsonb, 'Europe/Berlin', '/', ${at}, ${new Date(at.getTime() + 900_000)})`
      const input = make({ specId: p.specId, documentId, requestId, signatureId }, ctx)
      return { input, ids: [...p.ids, requestId, signatureId, approvalId, versionId, printed], mixed: underB(ctx, input) }
    },
  }
}
const SIGNING_BY_B = { revision: 1, meaning: 'Approver of A', timeZone: 'Europe/Berlin', returnTo: '/' }

/** TRC-9: a text that waits for A's owner, and a document of A that rests on a file which is gone and that only some could read. */
function restrictedFixture(make: (r: { projectId: string; documentId: string; textId: string; mark: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const [owner, documentId, textId] = [ctx.members.A.owner.userId, p.documentIds[0] as string, Bun.randomUUIDv7()]
      const secret = `A restricted words ${textId.slice(-8)}`
      const mark = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const now = new Date(ctx.world.clock.now)
          await tx.named('tests.held_text')`insert into spec_held_texts (id, org_id, project_id, person_id, origin, caller, client, tool, document_id, content, file_ids, created_at, expires_at)
            values (${textId}, ${tx.orgId}, ${p.projectId}, ${owner}, 'program', 'a-program', ${JSON.stringify({ name: 'A program' })}::text::jsonb, 'comment_on_document', ${documentId}, ${JSON.stringify({ arguments: { body: secret } })}::text::jsonb,
              array[gen_random_uuid()], ${now}, ${new Date(now.getTime() + 86_400_000)})`
          await noteSources(tx, documentId, null, [{ id: 'kept:', labelId: null, readers: [] }], now)
          return (await marksOf(tx, [documentId])).get(documentId)!.mark
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, documentId, textId, mark }, ctx)
      return { input, ids: [...p.ids, textId, secret, mark], mixed: underB(ctx, input) }
    },
  }
}

function projectDocFixture(make: (documentId: string, ctx: TwoOrgContext, projectId: string) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { isDeleted?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const d = await aProjectDoc(ctx, opts.isDeleted)
      const input = make(d.id, ctx, d.projectId)
      return { input, ids: d.ids, mixed: underB(ctx, input) }
    },
  }
}

/** DSI-1: an API contract A's owner added to A's spec (its id), with the project's ids, its file name and its text. */
async function aContract(ctx: TwoOrgContext): Promise<{ id: string; name: string; projectId: string; specId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const name = `secret-api-${p.key.toLowerCase()}.yaml`
  const contract = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => createContract(tx, sctx, { userId: owner, source: 'person' }, p.specId, { name, from: 'starter' }), { userId: owner })
  return { id: contract.id, name, projectId: p.projectId, specId: p.specId, ids: [...p.ids, contract.id, name, 'openapi: 3.1.0'] }
}

/** IMP-4: a contract of A with a caller in a log, a caller by hand and a plan, whose names only A knows. */
function apiCallerFixture(
  make: (c: { documentId: string; specId: string; logId: string; callerId: string }) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aContract(ctx)
      const owner = ctx.members.A.owner.userId
      const name = crypto.randomUUID()
      const made = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => someCallers(tx, { projectId: c.projectId, documentId: c.id, name: c.name }, { by: owner, name, now: ctx.world.clock.now }), { userId: owner })
      const { params, ...rest } = make({ documentId: c.id, specId: c.specId, ...made })
      const input = { params: { orgId: A(ctx), ...params }, ...rest }
      return { input, ids: [...c.ids, made.logId, made.callerId, name], mixed: underB(ctx, input) }
    },
  }
}
const A_CALLER = { name: 'Added by B', contact: 'B', routes: [] }

function contractFixture(make: (documentId: string, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aContract(ctx)
      const input = make(c.id, ctx)
      return { input, ids: c.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SGN-1: an approval template of organisation A (its id), with its name. */
async function anApprovalTemplate(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const name = `A's approvers ${crypto.randomUUID()}`
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const { id } = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => createApprovalTemplate(tx, sctx, { userId: owner, source: 'person' }, { name, policy: DEFAULT_APPROVAL_POLICY }), { userId: owner })
  return { id, ids: [id, name] }
}

/** `mixed` only where the request names the template: B's own list and a template B makes are B's. */
function approvalTemplateFixture(make: (templateId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const t = await anApprovalTemplate(ctx)
      const input = make(t.id, ctx)
      return { input, ids: t.ids, ...(input.params.templateId ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** DOC-3: a design category A's owner added to A's project (its id), with the project's ids, its name and its text. */
async function aDesignCategory(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
  const name = `A secret category ${p.key}`
  const startingText = 'A secret starting text'
  const c = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => createCategory(tx, sctx, { userId: owner, source: 'person' }, p.projectId, { name, startingText }), { userId: owner })
  return { id: c.id, ids: [...p.ids, c.id, name, startingText] }
}

function designCategoryFixture(make: (categoryId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aDesignCategory(ctx)
      const input = make(c.id, ctx)
      return { input, ids: c.ids, mixed: underB(ctx, input) }
    },
  }
}

const TERM_OF_B = { term: 'client', meaning: 'Written by B', allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en', state: 'agreed', ownerUserId: null, revision: 1 }

/** DSI-4: a term of A's project, or of A's list (`projectId` null). */
async function aTerm(ctx: TwoOrgContext, projectId: string | null): Promise<string> {
  const id = crypto.randomUUID()
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => tx.named('test.spec_term')`
      insert into spec_terms (id, org_id, project_id, term, term_key, language, meaning, state, source)
      values (${id}, ${tx.orgId}, ${projectId}, ${`word ${id}`}, ${`word ${id}`}, 'en', 'A secret meaning', 'agreed', 'person')`,
    { userId: ctx.members.A.owner.userId },
  )
  return id
}

/** A fixture of a route that names a term of A's project in its path. */
function termFixture(make: (termId: string, p: Awaited<ReturnType<typeof aSpecProject>>, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const id = await aTerm(ctx, p.projectId)
      const input = make(id, p, ctx)
      return { input, ids: [...p.ids, id, 'A secret meaning'], mixed: underB(ctx, input) }
    },
  }
}

/** A fixture of a route about the new parts of Studio in A's organisation (RDY-1). */
function studioPartFixture({ part, body }: { part?: string; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [orgId, userId, reason, wish] = [ctx.orgA.id, ctx.members.A.owner.userId, 'a-secret-reason', 'a-secret-wish']
      await ctx.world.t.admin`insert into org_studio_parts (org_id, part, is_on, number, reason, turned_by, turned_at) values (${orgId}, 'cnx', false, 1, ${reason}, ${userId}, now()) on conflict do nothing`
      await ctx.world.t.admin`insert into org_studio_parts (org_id, part, asked_for, asked_by, asked_at) values (${orgId}, 'hst', ${wish}, ${userId}, now()) on conflict do nothing`
      const input = { params: { ...(part && { part }) }, ...(body !== undefined && { body }) }
      return { input: { ...input, params: { orgId, ...input.params } }, ids: [reason, wish] }
    },
  }
}

/** A fixture of a route that names a term of A's organisation in its path. */
function orgTermFixture(make: (termId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = await aTerm(ctx, null)
      const input = make(id, ctx)
      return { input, ids: [id, 'A secret meaning'], mixed: underB(ctx, input) }
    },
  }
}

const QUALITY_ENTRY_OF_B = {
  topic: 'cost',
  name: { en: 'Written by B' },
  systems: ['web_shop'],
  question: 'What may it cost?',
  sentence: { en: 'THE {system} SHALL cost at most {cost} EUR per month' },
  blanks: [{ id: 'cost', label: 'Euros a month', kind: 'number', example: '200' }],
  usual: [],
  proof: 'The invoice.',
}

type DemandIds = Record<'listId' | 'sectionId' | 'demandId' | 'linkId' | 'fileId', string>
/** SCP-1: a list of demands of A's project with one section, one demand and a requirement proposed for it, and B's request with its ids. */
function demandFixture(make: (at: DemandIds, p: Awaited<ReturnType<typeof aSpecProject>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const [listId, sectionId, demandId, linkId, fileId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
      const hash = 'a'.repeat(64)
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.demand_list')`insert into demand_lists (id, org_id, project_id, name, kind) values (${listId}, ${tx.orgId}, ${p.projectId}, 'A secret tender', 'tender')`
          await tx.named('test.demand_section')`
            insert into demand_sections (id, org_id, list_id, edition, position, file_version, title, text_hash, chars, places)
            values (${sectionId}, ${tx.orgId}, ${listId}, 1, 0, 1, 'A secret chapter', ${hash}, 20, 1)`
          await tx.named('test.demand')`
            insert into demands (id, org_id, list_id, section_id, edition, position, body, text_key, kind, status, pending, source)
            values (${demandId}, ${tx.orgId}, ${listId}, ${sectionId}, 1, 0, 'A secret demand', ${hash}, 'must', 'found', 'add', 'agent')`
          await tx.named('test.demand_link')`
            insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, reason, source)
            values (${linkId}, ${tx.orgId}, ${p.projectId}, ${demandId}, ${p.documentIds[0]!}, '1.1', 'A secret criterion', 'proposed', 'A secret reason', 'agent')`
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ listId, sectionId, demandId, linkId, fileId }, p, ctx)
      return { input, ids: [...p.ids, listId, sectionId, demandId, linkId, 'A secret tender', 'A secret chapter', 'A secret demand', 'A secret criterion', 'A secret reason'], mixed: underB(ctx, input) }
    },
  }
}

type ControlIds = Record<'listId' | 'demandId' | 'proofId', string>
/** SCP-7: a list of controls of A with one control, in A's project or (`isOrganisations`) in A's knowledge project and used by A's project, and a proof of the project. */
async function aControl(ctx: TwoOrgContext, projectId: string, isOrganisations: boolean): Promise<ControlIds> {
  const [listId, demandId, proofId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const owner = isOrganisations ? (await ensureOrgKnowledgeProject(tx)).id : projectId
      await tx.named('test.control_list')`insert into demand_lists (id, org_id, project_id, name, kind) values (${listId}, ${tx.orgId}, ${owner}, ${isOrganisations ? ORG_LIST : 'A secret policy'}, 'regulation')`
      if (isOrganisations) await tx.named('test.control_use')`insert into demand_list_projects (org_id, list_id, project_id) values (${tx.orgId}, ${listId}, ${projectId})`
      await tx.named('test.control')`
        insert into demands (id, org_id, list_id, edition, position, title, body, text_key, kind, status, source)
        values (${demandId}, ${tx.orgId}, ${listId}, 1, 0, 'A secret title', 'A secret control', ${'b'.repeat(64)}, 'must', 'listed', 'person')`
      await tx.named('test.control_proof')`
        insert into control_proofs (id, org_id, project_id, demand_id, kind, title, url, good_until) values (${proofId}, ${tx.orgId}, ${projectId}, ${demandId}, 'link', 'A secret proof', 'https://proof.example.com/a', '2099-01-01')`
    },
    { userId: ctx.members.A.owner.userId },
  )
  return { listId, demandId, proofId }
}
const CONTROL_WORDS = ['A secret title', 'A secret control', 'A secret proof']
/** Not the name of a project's list: every member may read the organisation's, somebody with a role on a part of a project too. */
const ORG_LIST = 'A house rule of A'

function controlFixture(isOrganisations: boolean, make: (at: ControlIds, p: Awaited<ReturnType<typeof aSpecProject>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const at = await aControl(ctx, p.projectId, isOrganisations)
      const input = make(at, p, ctx)
      return { input, ids: [...p.ids, ...Object.values(at), ...CONTROL_WORDS, isOrganisations ? ORG_LIST : 'A secret policy'], ...(Object.keys(input.params).length > 1 ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** SCP-5: an entry of A's own in its quality targets. */
function qualityFixture(make: (entryId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = crypto.randomUUID()
      const content = { ...QUALITY_ENTRY_OF_B, name: { en: 'A secret target' } }
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('test.quality_entry')`insert into quality_entries (org_id, entry_id, content) values (${tx.orgId}, ${id}, ${content}::jsonb)`,
        { userId: ctx.members.A.owner.userId },
      )
      const input = make(id, ctx)
      return { input, ids: [id, 'A secret target'], ...(input.params.entryId ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

const TOPIC_OF_B = { name: 'Written by B', question: 'Written by B?', examples: ['One.', 'Two.'], systems: ['web_shop'], words: ['written'] }

/** SCP-12: a topic of A's own, and what A's project says of it. */
function topicFixture(make: (at: { topicId: string; projectId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const topicId = crypto.randomUUID()
      const content = { ...TOPIC_OF_B, name: 'A secret topic' }
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.own_topic')`insert into organization_topics (id, org_id, content) values (${topicId}, ${tx.orgId}, ${content}::jsonb)`
          await tx.named('test.topic_check')`insert into project_topic_checks (org_id, project_id, systems, checked_at) values (${tx.orgId}, ${p.projectId}, '{web_shop}', now())`
          await tx.named('test.project_topic')`insert into project_topics (org_id, project_id, topic, finding, note, checked_at) values (${tx.orgId}, ${p.projectId}, ${topicId}, 'missing', 'A secret note', now())`
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ topicId, projectId: p.projectId }, ctx)
      return { input, ids: [topicId, p.projectId, 'A secret topic', 'A secret note'], ...(input.params.topicId || input.params.projectId ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** SCP-11: what A said about a requirement of its own, and the plan it stands in. */
function scopeFixture(make: (p: ASpecProject & { documentId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const id = crypto.randomUUID()
      const documentId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const [row] = await tx.named('test.scope')<{ documentId: string }>`
            insert into requirement_scope (id, org_id, project_id, document_id, anchor, anchor_text, importance, value, effort_days, said_by, decided_by)
            select ${id}, d.org_id, d.project_id, d.id, '1', 'A secret requirement', 'must', 5, 3, 'A secret department', ${ctx.members.A.owner.userId} from spec_documents d
            where d.org_id = ${tx.orgId} and d.spec_id = ${p.specId} and d.kind = 'requirements' returning document_id as "documentId"`
          await tx.named('test.scope_plan')`insert into scope_plans (id, org_id, project_id, spec_id, capacity_days) values (${crypto.randomUUID()}, ${tx.orgId}, ${p.projectId}, ${p.specId}, 777)`
          return row!.documentId
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ ...p, documentId }, ctx)
      return { input, ids: [...p.ids, 'A secret requirement', 'A secret department'], mixed: underB(ctx, input) }
    },
  }
}

/** DPH-3: A's list of cases, its project's, and what A said about a requirement of its own. */
function caseFixture(make: (p: ASpecProject & { documentId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const documentId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const cases = (name: string) => JSON.stringify([{ id: crypto.randomUUID(), on: true, name, question: 'A secret question' }])
          await tx.named('test.cases')`
            insert into requirement_case_lists (id, org_id, project_id, entries)
            values (${crypto.randomUUID()}, ${tx.orgId}, null, ${cases('A secret case of the organisation')}::text::jsonb), (${crypto.randomUUID()}, ${tx.orgId}, ${p.projectId}, ${cases('A secret case')}::text::jsonb)
            on conflict (org_id) where project_id is null do nothing`
          const [row] = await tx.named('test.case_state')<{ documentId: string }>`
            insert into requirement_case_states (id, org_id, project_id, document_id, anchor, anchor_text, case_id, state, reason, source, decided_by)
            select ${crypto.randomUUID()}, d.org_id, d.project_id, d.id, '1', 'A secret requirement', 'limits', 'not_needed', 'A secret reason', 'person', ${ctx.members.A.owner.userId} from spec_documents d
            where d.org_id = ${tx.orgId} and d.spec_id = ${p.specId} and d.kind = 'requirements' returning document_id as "documentId"`
          return row!.documentId
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ ...p, documentId }, ctx)
      return { input, ids: [...p.ids, 'A secret case', 'A secret question', 'A secret requirement', 'A secret reason'], ...(input.params.projectId || input.params.documentId ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** DPH-5: a check of a page of A, with a question that it leaves to A's people. */
function depthCheckFixture(make: (p: ASpecProject & { documentId: string; checkId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const checkId = Bun.randomUUIDv7()
      const userId = ctx.members.A.owner.userId
      const documentId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const [page] = await tx.named('test.depth_page')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${p.specId} and kind = 'requirements'`
          const question = { question: 'What of the secret voucher?', why: 'A secret reason', answers: [{ title: 'A secret answer', text: 'THE SYSTEM SHALL keep the secret voucher.' }], who: userId, key: 'limits', reasons: null }
          const pages = JSON.stringify([{ key: page!.id, documentId: page!.id, title: 'A secret page', look: null }])
          await tx.named('test.depth_check')`
            insert into depth_checks (id, org_id, project_id, document_id, began, requested_by, state, pages, max_cost_usd, ended_at)
            values (${checkId}, ${tx.orgId}, ${p.projectId}, ${page!.id}, 'person', ${userId}, 'done', ${pages}::text::jsonb, 0.3, now())`
          await tx.named('test.depth_check_requirement')`
            insert into depth_check_requirements (id, org_id, project_id, check_id, document_id, page_key, position, anchor, title, text_sha, course, is_done)
            values (${crypto.randomUUID()}, ${tx.orgId}, ${p.projectId}, ${checkId}, ${page!.id}, ${page!.id}, 0, '1', 'A secret requirement', ${'0'.repeat(64)}, ${JSON.stringify({ step: 'done', rounds: 1, tries: 0, cases: { limits: { is: 'question', at: null, why: '', source: null, wrote: [], said: '', doubt: false, question } }, findings: [] })}::text::jsonb, true)`
          return page!.id
        },
        { userId },
      )
      const input = make({ ...p, documentId, checkId }, ctx)
      return { input, ids: [...p.ids, checkId, 'What of the secret voucher?', 'A secret page', 'A secret answer'], mixed: underB(ctx, input) }
    },
  }
}

/** SCP-14: a goal of A's project, why it changed, and the requirement of A that serves it. */
function goalFixture(make: (p: ASpecProject & { documentId: string; goalId: string; changeId: string; linkId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const [goalId, changeId, linkId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
      const documentId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.goal')`insert into project_goals (id, org_id, project_id, number, words) values (${goalId}, ${tx.orgId}, ${p.projectId}, 3, 'A secret goal')`
          await tx.named('test.goal_change')`
            insert into goal_changes (id, org_id, project_id, goal_id, was, now, changed_by, reason, reason_by, reason_at)
            values (${changeId}, ${tx.orgId}, ${p.projectId}, ${goalId}, 'An older secret goal', 'A secret goal', ${ctx.members.A.owner.userId}, 'A secret reason', ${ctx.members.A.owner.userId}, now())`
          const [row] = await tx.named('test.goal_link')<{ documentId: string }>`
            insert into requirement_goals (id, org_id, project_id, document_id, anchor, anchor_text, goal_id, status, source, goal_words, created_by, decided_by, decided_at)
            select ${linkId}, d.org_id, d.project_id, d.id, '1', 'A secret requirement', ${goalId}, 'accepted', 'person', 'An older secret goal', ${ctx.members.A.owner.userId}, ${ctx.members.A.owner.userId}, now() from spec_documents d
            where d.org_id = ${tx.orgId} and d.spec_id = ${p.specId} and d.kind = 'requirements' returning document_id as "documentId"`
          return row!.documentId
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ ...p, documentId, goalId, changeId, linkId }, ctx)
      return { input, ids: [...p.ids, goalId, changeId, linkId, 'A secret goal', 'An older secret goal', 'A secret reason', 'A secret requirement'], mixed: underB(ctx, input) }
    },
  }
}

/** SCP-10: the variants of A's project: names that can be A's customers. */
function variantFixture(make: (p: ASpecProject, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const dimensions = [{ name: 'A secret dimension', variants: [{ code: 'SECRET', name: 'A secret customer' }] }]
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('test.variants')`insert into spec_project_variants (org_id, project_id, dimensions) values (${tx.orgId}, ${p.projectId}, (${{ v: dimensions }}::jsonb) -> 'v')`,
        { userId: ctx.members.A.owner.userId },
      )
      const input = make(p, ctx)
      return { input, ids: [...p.ids, 'A secret dimension', 'A secret customer'], mixed: underB(ctx, input) }
    },
  }
}

/** SCP-6: a question set of A's project with its editor and somebody outside, not sent yet or sent. */
function questionSetFixture(
  state: 'draft' | 'open',
  make: (s: ASpecProject & { setId: string; updatedAt: string; personId: string; askId: string; documentId: string; key: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const actor = { userId: ctx.members.A.owner.userId, source: 'person' as const }
      // each route makes a set in each pass: more people outside than an organisation invites in an hour or has as guests
      const base = questionSetsEnv(ctx.world.deps)
      const enforce = async () => ({ allowed: true, limit: null, used: 0, remaining: null, resetsAt: null })
      const env = { ...base, countInvitation: async () => {}, guests: { ...base.guests, quotas: { enforce } } }
      const documentId = p.documentIds[0] as string
      const [title, question, outsider] = [`Secret questions ${p.key}`, `A secret question ${p.key}?`, uniqueEmail('asked', 'guests.test')]
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const set = await createSet(tx, env, actor, p.projectId, {
            title,
            intro: 'A secret introduction',
            forRole: 'A secret role',
            dueOn: new Date(ctx.world.clock.now + 7 * 86_400_000).toISOString().slice(0, 10),
            questions: [{ kind: 'text', text: question, documentId }],
            people: [{ userId: ctx.members.A.editor.userId }, { email: outsider }],
          })
          if (state === 'open') await sendSets(tx, env, actor, p.projectId, { sets: [{ id: set.id, updatedAt: set.updatedAt }] })
          const [row] = await tx.named('test.question_set')<{ askId: string | null; key: string }>`
            select (select a.id from question_asks a join question_set_people w on w.id = a.person_id where a.set_id = q.set_id and not w.outside) as "askId", q.same_key as key
            from question_set_questions q where q.set_id = ${set.id}`
          return { setId: set.id, updatedAt: set.updatedAt, personId: set.asks.find((x) => !x.outside)!.id, askId: row!.askId ?? crypto.randomUUID(), key: row!.key }
        },
        { userId: actor.userId },
      )
      const input = make({ ...p, ...made, documentId }, ctx)
      return { input, ids: [...p.ids, made.setId, title, question, outsider, 'A secret introduction', 'A secret role'], mixed: underB(ctx, input) }
    },
  }
}

/** RPL-1: a parity plan of A's project between two of its features, each with a rule only A knows, paired; the rule waits to be dropped, and a proposal of the agent for an answer. */
function parityFixture(make: (p: { planId: string; projectId: string; stepId: string; recordId: string; featureItem: string; ruleItem: string; oldId: string; newId: string; version: number; batchId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const words = { old: `The old secret rule of A ${crypto.randomUUID()}`, now: `The new secret rule of A ${crypto.randomUUID()}`, plan: `The secret plan of A ${crypto.randomUUID()}` }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const feature = async (name: string, rule: string) => {
            const d = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `${name}-${p.key.toLowerCase()}`, title: `A secret ${name}` })
            await writeMarkdown(tx, d.id, `# ${name}\n\n## Requirements\n\n- ${rule}\n`)
            return d
          }
          const before = await feature('old-feature', words.old)
          const after = await feature('new-feature', words.now)
          const plan = await createPlan(tx, sctx, actor, p.projectId, { name: words.plan, old: { projectId: p.projectId, folderId: before.id }, new: { folderId: after.id } })
          const items = await tx.named('test.parity_items')<{ id: string; level: string; version: number }>`select id, level, version from parity_items where plan_id = ${plan.id} and old_name is not null`
          const item = (level: string) => items.find((i) => i.level === level)!
          await pairItem(tx, sctx, actor, p.projectId, plan.id, item('feature').id, { version: item('feature').version, with: [after.id] })
          const asked = await decideItems(tx, sctx, actor, p.projectId, plan.id, { items: [{ id: item('rule').id, version: item('rule').version }], decision: 'dropped', reason: 'A secret reason' }, createSpecsNotifier(ctx.world.deps.notifier))
          await writeProposals(tx, { id: plan.id, projectId: p.projectId }, [{ itemId: item('feature').id, features: [{ id: after.id, name: 'A secret new-feature' }], rules: [], note: 'A secret sentence' }], owner, new Date(ctx.world.clock.now))
          await addStep(tx, sctx, actor, p.projectId, plan.id, { name: 'A secret step', plannedOn: '2027-01-04', wayBack: 'A secret way back' })
          await addRecord(tx, sctx, actor, p.projectId, plan.id, { name: 'A secret kind of record', features: [item('feature').id] })
          const { steps: [step], records: [record] } = await transitionOf(tx, plan, { enabled: true, mayEdit: true, mayMakeSpec: true, places: { enabled: true, named: true } })
          return { stepId: step!.id, recordId: record!.id, batchId: asked.batchId!, planId: plan.id, featureItem: item('feature').id, ruleItem: item('rule').id, oldId: before.id, newId: after.id, version: asked.items[0]!.version }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, made.planId, made.stepId, made.recordId, 'A secret step', 'A secret way back', 'A secret kind of record', made.featureItem, made.ruleItem, made.oldId, made.newId, words.old, words.now, words.plan, 'A secret reason', 'A secret sentence'], mixed: underB(ctx, input) }
    },
  }
}

/** RPO-7: a long recovery run in A's project with two areas of its repository, one with two places. */
function recoveryFixture(make: (p: { projectId: string; runId: string; areaId: string; otherId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const run = await createRecoveryRun(ctx.world.t.db, tx, sctx, { userId: owner, source: 'person' }, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: true }, p.projectId, { budgetUsd: 7 })
          const area = { repositoryId: p.connectionId!, repositoryName: 'a-secret/repository', files: 2, state: 'waiting' as const, reason: null, commitSha: 'a'.repeat(40) }
          const [areaId, otherId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
          await insertRecoveryAreas(tx, run, [
            { ...area, id: areaId, position: 1, name: 'A secret area', paths: [{ path: 'a-secret-folder/', files: 1 }, { path: 'b/', files: 1 }] },
            { ...area, id: otherId, position: 2, name: 'Another secret area', paths: [{ path: 'c/', files: 2 }] },
          ], new Date(sctx.now()))
          await writeRecoveryRun(tx, { ...run, state: 'planned' }, new Date(sctx.now()))
          return { runId: run.id, areaId, otherId }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'a-secret/repository', 'a-secret-folder/', 'A secret area', 'Another secret area'], mixed: underB(ctx, input) }
    },
  }
}

/** WHL-2: the tree of a long recovery run in A's project: one feature with a part, the place it is made of, and what was read. */
function recoveryTreeFixture(make: (p: { projectId: string; runId: string; featureId: string; repositoryId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const at = new Date(sctx.now())
          const run = await createRecoveryRun(ctx.world.t.db, tx, sctx, { userId: owner, source: 'person' }, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: true }, p.projectId, { budgetUsd: 7 })
          const place = { repositoryId: p.connectionId!, repository: 'a-secret/repository', path: 'a-secret-folder/', files: 2 }
          const features = treeOfDraft(
            [{ name: 'A secret feature', sentence: 'A secret sentence', code: 'SECRET', files: 2, places: [place], sources: [{ kind: 'document', fileId: null, title: 'A secret handbook', at: 'a secret page' }], differences: [{ kind: 'differs', short: 'a secret difference', text: 'A secret text' }], parts: [{ name: 'A secret part' }] }],
            { newId: () => Bun.randomUUIDv7(), limits: RECOVERY_TREE_SIZES },
          )
          await writeRecoveryRun(tx, { ...run, state: 'planned' }, at)
          await writeRecoveryTree(tx, run, { features, read: [{ kind: 'documents', id: null, name: 'A secret handbook', files: 1, read: 1, why: null }], leftOut: [{ why: 'tools', text: 'A secret tool', files: 1, places: [] }], shared: [] }, at)
          return { runId: run.id, featureId: features[0]!.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, repositoryId: p.connectionId!, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'a-secret/repository', 'a-secret-folder/', 'A secret feature', 'A secret sentence', 'A secret part', 'A secret handbook', 'a secret page', 'a secret difference', 'A secret text', 'A secret tool'], mixed: underB(ctx, input) }
    },
  }
}

/** WHL-3: a page that a run with a tree wrote in A's project, which everybody there may read. */
function recoveryPageFixture(): IsolationFixture {
  const fixture = pageToTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, messageId: r.messageId, proposalId: 'p2' } }))
  return {
    setup: async (ctx) => {
      const made = await fixture.setup!(ctx)
      const params = made.input.params as { orgId: string; projectId: string; messageId: string; proposalId: string }
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const { repoId } = await aInstallation(ctx)
      const [featureId, areaId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const run = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await connectRepository(tx, sctx, { userId: owner, source: 'person' }, params.projectId, { gitRepositoryId: repoId })
          const run = await createRecoveryRun(ctx.world.t.db, tx, sctx, { userId: owner, source: 'person' }, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: true }, params.projectId, { budgetUsd: 7 })
          await insertRecoveryAreas(tx, run, [{ id: areaId, position: 1, name: 'A secret branch', repositoryId: null, repositoryName: 'a-secret/repository', paths: [{ path: 'a-secret-folder/', files: 1 }], files: 1, state: 'waiting', reason: null, commitSha: null, branch: { features: [featureId], neighbours: [], others: [] } }], new Date(sctx.now()))
          return run
        },
        { userId: owner },
      )
      const sql = ctx.world.t.admin
      await sql`update recovery_runs set tree_version = 1, state = 'running', started_at = now() where id = ${run.id}`
      await sql`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id, created_at)
        values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${run.id}, ${areaId}, 'feature', 'a-secret-page', 'A secret page', 'a secret page', ${params.messageId}, 'p2', now())`
      const input = { params: { ...params, runId: run.id } }
      return { input, ids: [...made.ids, run.id, areaId, 'A secret branch', 'A secret page'], mixed: underB(ctx, input) }
    },
  }
}

/** SOU-1: what the run read of A's files, and what these promise that no code does. */
function recoverySourcesFixture(): IsolationFixture {
  const fixture = recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } }))
  return {
    setup: async (ctx) => {
      const made = await fixture.setup!(ctx)
      const { projectId, runId } = made.input.params as { projectId: string; runId: string }
      const sql = ctx.world.t.admin
      const words = { file: 'A secret handbook.md', text: 'A secret refund takes nine days.', says: 'A secret promise of the handbook', order: 'A secret order to every agent.' }
      const fileId = await addKnowledgeFile(sql, { orgId: A(ctx), projectId, name: words.file, createdBy: ctx.members.A.owner.userId, chunks: [{ path: [], text: words.text }] })
      await sql`update recovery_runs set with_sources = true where id = ${runId}`
      await sql`insert into recovery_promises (id, org_id, run_id, message_id, says, file_id, file_version, label, quote, quote_key, created_at)
        values (${Bun.randomUUIDv7()}, ${A(ctx)}, ${runId}, ${Bun.randomUUIDv7()}, ${words.says}, ${fileId}, 1, ${words.file}, ${words.text}, ${'a'.repeat(64)}, now())`
      await sql`insert into recovery_orders (id, org_id, run_id, file_id, label, quote, quote_key, created_at) values (${Bun.randomUUIDv7()}, ${A(ctx)}, ${runId}, ${fileId}, ${words.file}, ${words.order}, ${'a'.repeat(64)}, now())`
      return { ...made, ids: [...made.ids, fileId, ...Object.values(words)] }
    },
  }
}

/** WHL-5: the report of a run of A's project that ended, with one line: a promise that no code keeps, and what somebody decided of it. */
function recoveryReportFixture(make: (p: { projectId: string; runId: string; line: string; userId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  const fixture = recoverySourcesFixture()
  return {
    setup: async (ctx) => {
      const made = await fixture.setup!(ctx)
      const { projectId, runId } = made.input.params as { projectId: string; runId: string }
      const sql = ctx.world.t.admin
      const userId = ctx.members.A.owner.userId
      const [promise] = (await sql`update recovery_promises set quote_key = ${'b'.repeat(64)} where run_id = ${runId} returning id`) as Array<{ id: string }>
      const words = ['A secret reason why it costs', 'A secret decision about it']
      await sql`update recovery_runs set state = 'stopped', started_at = now(), ended_at = now() where id = ${runId}`
      await sql`insert into recovery_report_lines (id, org_id, project_id, same_key, score, costs, reason, weighed_by, choice, decision, decided_by, decided_at, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${A(ctx)}, ${projectId}, ${'b'.repeat(64)}, 9, array['money'], ${words[0]!}, 'agent', 'paper', ${words[1]!}, ${userId}, now(), now(), now())`
      const input = make({ projectId, runId, line: `promise:${promise!.id}`, userId }, ctx)
      return { input, ids: [...made.ids, promise!.id, ...words], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-3: a rule of A's project that a run checked against the code, and that a person decides. */
function ruleVerdictFixture(make: (p: { projectId: string; runId: string; verdictId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const words = { text: 'A secret rule beside its code', now: 'A secret rule, written again', says: 'A secret line of code', why: 'A secret reason why it is wrong' }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const at = new Date(sctx.now())
          const doc = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `a-secret-checked-${p.key.toLowerCase()}`, title: 'A secret feature that was checked' })
          const run = { id: Bun.randomUUIDv7(), projectId: p.projectId }
          await insertRecoveryRun(tx, { ...run, kind: 'check', state: 'planned', filesPerArea: 60, withCovered: false, withTests: false, withUnused: false, repositoryIds: null, budgetUsd: 5, createdBy: owner, createdAt: at })
          const id = Bun.randomUUIDv7()
          const code = [{ repositoryId: p.connectionId!, repository: 'a-secret/checked', path: 'a-secret-checked.ts', from: 1, to: 2, commit: 'a'.repeat(40) }]
          await insertVerdicts(tx, run, [{ id, recoveryDocumentId: null, documentId: doc.id, ruleId: null, position: 1, anchor: 'SECRET-R3', under: 'A secret feature that was checked', text: words.text, beforeKey: 'a'.repeat(64), code, codeKey: 'b'.repeat(64), state: 'check', reason: null }], at)
          const [row] = await verdictsByIds(tx, [id])
          const read = { needs: null, at: at.toISOString() }
          await writeVerdicts(tx, [{ ...row!, state: 'person', reason: 'rounds', verdict: 'wrong', checkedAt: at, versions: [{ text: words.text, verdict: 'wrong', says: words.says, why: words.why, ...read }, { text: words.now, verdict: 'wrong', says: words.says, why: words.why, ...read }] }], at)
          return { runId: run.id, verdictId: id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'a-secret/checked', 'a-secret-checked.ts', 'SECRET-R3', ...Object.values(words)], mixed: underB(ctx, input) }
    },
  }
}

/** RUL-7: a look at what changed in A's code: one feature, with what the agent found of its rules. */
function recheckFixture(make: (p: { projectId: string; recheckId: string; documentId: string }, ctx: TwoOrgContext) => { params: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const doc = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `a-secret-change-${p.key.toLowerCase()}`, title: 'A secret feature that changed' })
          const recheck = await createRecheck(tx, sctx, actor, p.projectId)
          const at = new Date(sctx.now())
          const commits = [{ repositoryId: p.connectionId!, repository: 'a-secret/changed', from: 'a'.repeat(40), to: 'b'.repeat(40) }]
          await insertRecheckItems(tx, recheck, [{ documentId: doc.id, position: 1, verdict: 'changed', reason: null, commits, filesMoved: 0, filesChanged: 1, filesGone: 0, evidenceFound: 1, evidenceLost: 0, pairs: [{ repositoryId: p.connectionId!, path: 'a-secret-changed.ts', previousPath: 'a-secret-changed.ts' }], settled: false }], at)
          const [item] = await readRecheckItems(tx, recheck.id)
          await writeRecheckItem(tx, { ...item!, state: 'failed', error: 'no_verdict', findings: [{ verdict: 'changed', ref: 'SECRET-R1', before: 'A secret rule before', after: 'A secret rule after', why: 'A secret reason for the change', suggestionId: null, asked: [owner], sources: [] }] }, at)
          await writeRecheck(tx, { ...recheck, state: 'ready', lookedAt: at }, at)
          return { recheckId: recheck.id, documentId: doc.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'a-secret/changed', 'a-secret-changed.ts', 'A secret feature that changed', 'SECRET-R1', 'A secret rule before', 'A secret rule after', 'A secret reason for the change'], mixed: underB(ctx, input) }
    },
  }
}

/** RUL-9, OLD-4: the old specs of a folder of A, compared with today's documents: one file that says otherwise, something no document says, a rule that no file has, and what a person decided. */
function oldSpecsFixture(make: (p: { projectId: string; folderId: string; planId: string; fileId: string; differenceId: string; ruleId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const [folderId, words] = [crypto.randomUUID(), { quote: 'A secret statement of an old spec', only: 'A secret that only an old spec has', today: 'A secret passage of today', title: 'Which secret holds?', rule: 'The system shall keep a secret that no old spec has.', reason: 'A secret reason of a decision' }]
      const fileId = await addKnowledgeFile(ctx.world.t.admin, { orgId: ctx.orgA.id, projectId: p.projectId, name: 'a-secret-old-spec.md', createdBy: owner, chunks: [{ path: ['Old'], text: words.quote }] })
      await ctx.world.t.admin`insert into knowledge_folders (id, org_id, project_id, name) values (${folderId}, ${ctx.orgA.id}, ${p.projectId}, 'A secret folder of old specs')`
      await ctx.world.t.admin`update knowledge_files set folder_id = ${folderId} where id = ${fileId}`
      const { planId, ruleId, differenceId } = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const plan = await createOldSpecPlan(tx, sctx, actor, p.projectId, { place: { kind: 'folder', id: folderId } })
          const at = new Date(sctx.now())
          const [file] = await readOldSpecFiles(tx, plan.id)
          await writeOldSpecFiles(tx, plan, [{ ...file!, state: 'done', version: 1, covered: true, run: 1, comparedAt: at }], at)
          const finding = { difference: null, silent: null, page: null, amount: null, oldKeys: [], nowKeys: [], planFileId: file!.id, headingPath: ['Old'], documentId: null, ruleId: null, documentHeading: null, pointId: null, pointError: null, agentJobId: null }
          const [one, two] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
          await insertOldSpecFindings(
            tx,
            plan,
            [
              { ...finding, id: one, sameId: one, kind: 'differs', title: words.title, quote: words.quote, documentQuote: words.today, pointState: 'waiting', codeState: null, code: [] },
              { ...finding, id: two, sameId: two, kind: 'only_old', title: null, quote: words.only, documentQuote: null, pointState: null, codeState: 'found', code: [{ repository: 'a-secret/old', path: 'a-secret-old.ts', from: 1, to: 2, commit: 'a'.repeat(40) }] },
            ],
            at,
          )
          const feature = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `a-secret-old-${p.key.toLowerCase()}`, title: 'A secret feature of old specs' })
          await writeMarkdown(tx, feature.id, RULE_FEATURE(words.rule))
          await syncProjectRules(tx, p.projectId, at)
          const [rule] = (await rulesWithCode(tx, p.projectId, [feature.id])) as [RuleWithCode]
          await writeOldSpecRules(tx, plan, [{ id: null, ruleId: rule.id, textKey: rule.textKey, state: 'only_code', planFileId: null, version: null, tries: 0, error: null, run: 2, lookedAt: at }], at)
          await tx.named('test.old_spec_decision')`
            insert into old_spec_decisions (id, org_id, project_id, kind, outcome, reason, old_keys, now_side, now_text, decided_by, decided_at)
            values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${p.projectId}, 'only_handbook', 'code', ${words.reason}, ${[new Bun.CryptoHasher('sha256').update(words.quote).digest('hex')]}::text[], 'none', ${words.today}, ${owner}, ${at})`
          return { planId: plan.id, ruleId: rule.id, differenceId: one }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, folderId, planId, fileId, ruleId, differenceId }, ctx)
      return { input, ids: [...p.ids, folderId, fileId, planId, ruleId, differenceId, 'a-secret-old-spec.md', 'A secret folder of old specs', 'a-secret/old', 'a-secret-old.ts', ...Object.values(words)], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-2: the code of A's project, sorted into business and technical: one piece that a person has to look at. */
function codeSortFixture(make: (p: { projectId: string; sortId: string; pieceId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'paused' | 'running' = 'paused'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const file = { id: Bun.randomUUIDv7(), path: 'a-secret/SECRETFE.cbl', blobSha: 'a'.repeat(40), commitSha: 'c'.repeat(40), reason: null, language: 'COBOL', unit: 'program' as const, codeLines: 2 }
      const sort = { id: Bun.randomUUIDv7(), projectId: p.projectId }
      const pieceId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertSort(tx, { ...sort, createdBy: owner, at })
          const [id] = await insertSortRepositories(tx, sort, [p.connectionId!], at)
          await writeSortRepository(tx, { ...(await readSortRepository(tx, id!))!, state: 'read', commitSha: file.commitSha, files: 1, readAt: at })
          await writeSortFiles(tx, { id: id!, projectId: p.projectId }, [file], at)
          const [piece] = newPieces(file, id!, '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. SECRETFE.\n       PROCEDURE DIVISION.\n       1000-A-SECRET-FEE.\n           ADD 5 TO FEE.\n')
          const why = 'A secret reason why'
          await writePieces(tx, { sortId: sort.id, projectId: p.projectId }, [{ ...piece!, name: 'A-SECRET-FEE', state: 'person', first: { kind: 'business', why }, second: { kind: 'technical', why }, third: { kind: 'mixed', why, sure: false } }], at)
          await writeSort(tx, { ...(await readSort(tx, sort.id))!, state, pause: state === 'paused' ? 'budget' : null, budgetUsd: 5, startedBy: owner, startedAt: at }, at)
          return piece!.id
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, sortId: sort.id, pieceId }, ctx)
      return { input, ids: [...p.ids, sort.id, pieceId, file.path, 'A-SECRET-FEE', 'A secret reason why'], mixed: underB(ctx, input) }
    },
  }
}

/** PAS-1: the past of A's project, read: a phase with one finished item, and one piece of work that is not told. */
function pastWorkFixture(make: (p: { projectId: string; itemId: string; ruleId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'paused' | 'collecting' = 'paused'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const past = { id: Bun.randomUUIDv7(), projectId: p.projectId }
      const [itemId, phaseId, sourceId, secondId, featureId, ruleId, coveredId] = Array.from({ length: 7 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string, string, string]
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertPastWork(tx, { ...past, since: null, budgetUsd: 3, startedBy: owner, at })
          await addPastWorkRepositories(tx, past, at)
          const [repository] = await pastWorkRepositoriesOf(tx, past.id)
          const source = { kind: 'commit' as const, repositoryRow: repository!.id, trackerItemId: null, at, note: '', raw: null, requestNumber: null, url: null, tickets: [], files: ['a-secret/basket.ts'] }
          await insertPastWorkSources(tx, past, [
            { ...source, id: sourceId, sha: 'a'.repeat(40), place: 0, title: 'A secret basket', name: 'a5ec2e7', leftOut: null },
            { ...source, id: secondId, sha: 'b'.repeat(40), place: 1, title: 'A secret typo', name: 'b5ec2e7', leftOut: 'typo' },
          ], at)
          await insertPastWorkItems(tx, past, [{ id: itemId, title: 'Keep a secret basket', featureId: null, featureName: 'Secret baskets', from: at, to: at, gathered: false }], at)
          await writePastWorkJoined(tx, [{ id: sourceId, title: 'A secret basket', note: '', tickets: [], requestNumber: null, bundle: sourceId, leftOut: null, itemId }])
          await insertPastWorkPhases(tx, past, [{ id: phaseId, name: 'A secret foundation', from: at, to: at }], at)
          await putPastWorkIntoPhases(tx, [{ itemId, phaseId }])
          // PAS-2: a feature whose second criterion has no code behind it
          const place = { org_id: ctx.orgA.id, project_id: p.projectId, document_id: featureId }
          const rule = { ...place, text_key: 'a'.repeat(64), section: 'requirements' }
          await tx.named('test.past_feature')`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${featureId}, ${place.org_id}, ${place.project_id}, 'feature', 'secret-baskets', 'Secret baskets', '# Secret baskets', ${'0'.repeat(64)}, 016)`
          for (const [n, id] of [ruleId, coveredId].entries())
            await tx.named('test.past_rule')`insert into feature_rules (id, org_id, project_id, document_id, ref, text, text_key, section, position, kind) values (${id}, ${place.org_id}, ${place.project_id}, ${featureId}, ${`REQ-SEC-00${n + 1}`}, ${`A secret rule ${n + 1}`}, ${rule.text_key}, ${rule.section}, ${n}, 'requirement')`
          await tx.named('test.past_rule_code')`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at) values (${Bun.randomUUIDv7()}, ${place.org_id}, ${place.project_id}, ${featureId}, 'REQ-SEC-002', 'A secret rule 2', 'code', ${rule.text_key}, 'agent', ${at}, ${at})`
          if (state === 'paused') await writePastWork(tx, { ...(await readPastWork(tx, past.id))!, state, pause: 'budget' }, at)
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, itemId, ruleId }, ctx)
      return { input, ids: [...p.ids, past.id, itemId, phaseId, featureId, ruleId, 'Keep a secret basket', 'Secret baskets', 'A secret foundation', 'A secret typo', 'A secret rule', 'a5ec2e7'], mixed: underB(ctx, input) }
    },
  }
}

/** SOU-5: a rule of A's project with an entry of a list of change requests as its reason, and one that fits none; compared, or while it is read. */
function ruleReasonsFixture(make: (p: { projectId: string; ruleId: string; wishId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, state: 'done' | 'reading' = 'done'): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const at = new Date(ctx.world.clock.now)
      const fileId = await addKnowledgeFile(ctx.world.t.admin, { orgId: ctx.orgA.id, projectId: p.projectId, name: 'secret-change-requests.md', createdBy: owner, chunks: [{ path: ['SEC-1'], text: 'A secret wish of a customer' }] })
      const [wishId, alone, checkId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const ruleId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const feature = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `a-secret-reason-${p.key.toLowerCase()}`, title: 'A secret feature with reasons' })
          await writeMarkdown(tx, feature.id, RULE_FEATURE('The system shall keep the reason of a secret.'))
          await syncProjectRules(tx, p.projectId, at)
          const [rule] = (await rulesWithCode(tx, p.projectId, [feature.id])) as [RuleWithCode]
          await insertReasonCheck(tx, { id: checkId, projectId: p.projectId, budgetUsd: 3, follows: false, startedBy: owner }, at)
          const wish = { kind: 'request' as const, trackerItemId: null, fileId, repositoryId: null, section: null, outcome: 'done' as const, askedOn: '2026-01-02', doneOn: null, digest: 'a'.repeat(32), requestNumber: null, url: null, named: [], files: [] }
          await putReasonRequests(tx, p.projectId, [
            { ...wish, id: wishId, key: 'SEC-1', name: 'SEC-1', title: 'A secret wish', body: 'A secret wish of a customer' },
            { ...wish, id: alone, key: 'SEC-2', name: 'SEC-2', title: 'A secret wish that fits nothing', body: 'A secret wish that fits nothing' },
          ], at)
          await writeReasonRules(tx, p.projectId, [{ ruleId: rule.id, documentId: feature.id, textKey: rule.textKey, evidenceKey: null, commits: null, since: null, tries: 0, rankedAt: at, lookedAt: at }])
          await putReasonPairs(tx, p.projectId, [{ ruleId: rule.id, wishId, score: 0.9, words: ['secret'], files: [], lines: false, days: null, ruleKey: rule.textKey, wishDigest: wish.digest }], at)
          const [pair] = await reasonPairsOf(tx, p.projectId)
          await answerReasonPairs(tx, [{ id: pair!.id, fit: 90, words: ['secret'], quote: 'A secret wish of a customer', ruleKey: rule.textKey, wishDigest: wish.digest }], at)
          if (state === 'done') await writeReasonCheck(tx, { ...(await readReasonCheck(tx, { id: checkId }))!, state, turn: 'over', endedAt: at }, at)
          return rule.id
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ruleId, wishId }, ctx)
      return { input, ids: [...p.ids, checkId, ruleId, wishId, alone, fileId, 'secret-change-requests.md', 'A secret wish', 'A secret feature with reasons', 'The system shall keep the reason of a secret'], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-1: an old system of A's project, whose steps go on by themselves. */
function oldSystemFixture(make: (p: { projectId: string; systemId: string; connectionId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const owner = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const system = { id: Bun.randomUUIDv7(), projectId: p.projectId, name: 'A secret old system' }
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertSystem(tx, { ...system, createdBy: owner, at })
          await setSystemRepositories(tx, system, [p.connectionId!], at)
          await writeSystem(tx, { ...(await readSystem(tx, system.id))!, autoBudgetUsd: 7, autoBy: owner, autoAt: at }, at)
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, systemId: system.id, connectionId: p.connectionId! }, ctx)
      return { input, ids: [...p.ids, system.id, system.name], mixed: underB(ctx, input) }
    },
  }
}

/** OLD-7: an old system of A's project that was published, with a file. */
function oldSystemFileFixture(make: (p: { projectId: string; systemId: string; publicationId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const requestedBy = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const system = { id: Bun.randomUUIDv7(), projectId: p.projectId, name: 'A secret old system' }
      const publicationId = Bun.randomUUIDv7()
      const file = { id: Bun.randomUUIDv7(), form: 'json' as const, name: 'a-secret-old-system.json', bytes: 5, sha256: createHash('sha256').update('hello').digest('hex') }
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await insertSystem(tx, { ...system, createdBy: requestedBy, at })
          await setSystemRepositories(tx, system, [p.connectionId!], at)
          const { id: objectId } = await ctx.world.deps.objects.putFromServer({ orgId: ctx.orgA.id, class: 'old_system_file', fileName: file.name, contentType: 'application/json', body: new Response('hello').body!, createdBy: requestedBy, ownerRef: `old_system_publication_file:${file.id}` })
          const row = await insertPublication(tx, { id: publicationId, projectId: p.projectId, systemId: system.id, rules: 'all', areas: null, forms: ['json'], isWhole: true, requestedBy, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) })
          await takePublication(tx, publicationId)
          const holds = { rules: 1, all: 1, confirmed: 0, areas: 1, differences: 0, hidden: 0, toAccept: 0, figure: null }
          await writeReady(tx, row, { isWhole: true, documentIds: [], fileIds: [], check: 'a'.repeat(64), madeAt: at, holds, changes: null, snapshot: [] }, [{ ...file, objectId }], null, at)
        },
        { userId: requestedBy },
      )
      const input = make({ projectId: p.projectId, systemId: system.id, publicationId }, ctx)
      return { input, ids: [...p.ids, system.id, system.name, publicationId, file.name, file.sha256], mixed: underB(ctx, input) }
    },
  }
}

/** RPO-15: a repository of A's project that is a fork of another one, compared, with what the agent found. */
function forkFixture(make: (p: { projectId: string; baseId: string; forkId: string; comparisonId: string; cellId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { repository: true })
      const other = await aInstallation(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const words = { name: `A secret customer ${p.key}`, title: 'A secret difference', base: 'A secret thing the base does', fork: 'A secret thing the fork does' }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const doc = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `a-secret-forked-${p.key.toLowerCase()}`, title: 'A secret feature of a fork' })
          const fork = await connectRepository(tx, sctx, actor, p.projectId, { gitRepositoryId: other.repoId })
          await setForks(tx, sctx, actor, p.projectId, { baseId: p.connectionId!, forks: [{ repositoryId: fork.id, name: words.name }] })
          const at = new Date(sctx.now())
          await insertComparison(tx, { projectId: p.projectId, repositoryId: fork.id, createdBy: owner, at })
          const [comparison] = await readComparisons(tx, p.projectId)
          const code = { path: 'a-secret-forked.ts', from: 1, to: 2 }
          const files = { same: 0, changed: 1, missing: 0, only: 0 }
          await insertCells(tx, comparison!, [{ position: 1, documentId: doc.id, area: null, verdict: 'different', cause: 'fork', reason: null, files, pairs: [{ base: code.path, fork: code.path, cause: 'fork' }], places: [{ kind: 'different', cause: 'fork', base: code, fork: code }], morePlaces: 0, digest: '0'.repeat(64), costBeforeUsd: 0, state: 'waiting', error: null, findings: [] }], at)
          const [cell] = await readCells(tx, [comparison!.id])
          await writeCell(tx, { ...cell!, state: 'failed', error: 'no_answer', findings: [{ kind: 'different', cause: 'fork', title: words.title, ref: null, rule: null, ruleText: null, valueName: null, suggestionId: null, base: { says: words.base, code }, fork: { says: words.fork, code } }] }, at)
          await writeComparison(tx, { ...comparison!, state: 'reading', baseCommit: 'a'.repeat(40), forkCommit: 'b'.repeat(40), history: 'none', files, lookedAt: at }, at)
          return { baseId: p.connectionId!, forkId: fork.id, comparisonId: comparison!.id, cellId: cell!.id, documentId: doc.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), other.fullName, ...Object.values(words), 'A secret feature of a fork', 'a-secret-forked.ts'], mixed: underB(ctx, input) }
    },
  }
}

/** RPO-16: two features of two of A's projects that are compared with a row of the agent, and a third one that somebody said is not the same. */
function comparisonFixture(make: (p: { projects: string; projectIds: [string, string]; comparisonId: string; features: [string, string] }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, q] = [await aSpecProject(ctx), await aSpecProject(ctx)]
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const words = { rule: `A secret rule that is compared ${crypto.randomUUID()}`, about: `A secret subject ${crypto.randomUUID()}`, note: `A secret difference ${crypto.randomUUID()}` }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const feature = async (of: ASpecProject, name: string) => {
            const doc = await createProjectDoc(tx, sctx, actor, of.projectId, { kind: 'feature', name: `${name}-${of.key.toLowerCase()}`, title: `A secret ${name}` })
            await writeMarkdown(tx, doc.id, `# ${name}\n\n## Requirements\n\n- ${words.rule}\n`)
            return doc.id
          }
          const [a, b, other] = [await feature(p, 'compared-feature'), await feature(q, 'compared-feature'), await feature(q, 'refused-feature')]
          await answerFeaturePair(tx, sctx, actor, { features: [a, other], answer: 'different' })
          const { comparisonId } = await answerFeaturePair(tx, sctx, actor, { features: [a, b], answer: 'same' })
          const open = await openFeatureComparison(tx, owner, comparisonId!)
          const rules = [...(await rulesOfComparison(tx, open.members, new Date(sctx.now()))).values()].flat()
          await replaceComparisonRows(tx, comparisonId!, [{ about: words.about, result: 'different', note: words.note, rules: rules.map(({ id, textKey }) => ({ id, textKey })) }], owner, new Date(sctx.now()))
          return { comparisonId: comparisonId!, features: [a, b] as [string, string], other }
        },
        { userId: owner },
      )
      const input = make({ projects: `${p.projectId},${q.projectId}`, projectIds: [p.projectId, q.projectId], ...made }, ctx)
      const isList = Object.keys(input.params).length === 1 && !input.query && !input.body
      return { input, ids: [p.projectId, p.name, q.projectId, q.name, made.comparisonId, ...made.features, made.other, ...Object.values(words), 'A secret compared-feature', 'A secret refused-feature'], ...(isList ? {} : { mixed: underB(ctx, input) }) }
    },
  }
}

/** RPL-5: a plan for a switch-over in A's project, with a step, what the agent proposes, and a rehearsal that is going on with a note. */
function cutoverFixture(make: (p: { projectId: string; planId: string; stepId: string; runId: string; proposalId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const plan = await createCutoverPlan(tx, sctx, actor, p.projectId, { name: 'A secret switch-over', timeZone: 'Europe/Berlin', startsAt: '2027-03-27T22:00', endsAt: '2027-03-28T06:00', contacts: 'A secret contact' })
          await addCutoverStep(tx, sctx, actor, p.projectId, plan.id, { kind: 'work', name: 'A secret step of the night', minutes: 30, owner: { name: 'A secret person' }, undo: 'A secret way back of the night' })
          const { proposal } = (await proposeCutover(tx, sctx, actor, p.projectId, plan.id, [{ name: 'A secret proposed step', kind: 'work', minutes: 5, waitsFor: [], conditions: [] }]))
          const runId = await startCutoverRun(tx, sctx, actor, p.projectId, plan.id, 'rehearsal')
          await actInCutover(tx, sctx, actor, true, p.projectId, plan.id, runId, { action: 'note', text: 'A secret note of the night' })
          return { planId: plan.id, runId, proposalId: proposal!.id, stepId: (await readCutoverSteps(tx, plan.id))[0]!.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return {
        input,
        ids: [...p.ids, ...Object.values(made), 'A secret switch-over', 'A secret contact', 'A secret step of the night', 'A secret person', 'A secret way back of the night', 'A secret proposed step', 'A secret note of the night'],
        mixed: underB(ctx, input),
      }
    },
  }
}

/** RPL-9: the list for closing the old system of a plan of A's, with a point, a later date and what the agent proposed; `closed`: closed too. */
function closingFixture(make: (p: { projectId: string; planId: string; pointId: string; dateId: string; proposalId: string; version: number }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, opts: { closed?: boolean } = {}): IsolationFixture {
  const base = parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } }))
  return {
    setup: async (ctx) => {
      const plan = await base.setup!(ctx)
      const { projectId, planId } = plan.input.params as { projectId: string; planId: string }
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const list = async () => (await closingJson(tx, { userId: owner }, projectId, planId, { enabled: true, now: ctx.world.clock.now })).list!
          await startClosing(tx, sctx, actor, projectId, planId, { sheets: false, jobs: false })
          await addClosingPoint(tx, sctx, actor, projectId, planId, { kind: 'data_keep', name: 'A secret archive', details: { where: 'A secret cellar', keepYears: 10 } })
          await addClosingDate(tx, sctx, actor, projectId, planId, { kind: 'other', name: 'A secret date', dueOn: '2030-01-01', role: 'owner' })
          await proposeClosing(tx, sctx, actor, projectId, planId, [{ kind: 'job', name: 'A secret job', unknown: 'A secret question', sources: [] }])
          const open = await list()
          if (opts.closed) await closeSystem(tx, sctx, actor, projectId, planId, { version: open.version, on: '2026-12-01', reason: 'A secret reason to close it' })
          return { pointId: open.points.find((x) => x.name === 'A secret archive')!.id, dateId: open.dates[0]!.id, proposalId: open.proposal!.id, version: (await list()).version }
        },
        { userId: owner },
      )
      const input = make({ projectId, planId, ...made }, ctx)
      return { input, ids: [...plan.ids, made.pointId, made.dateId, made.proposalId, 'A secret archive', 'A secret cellar', 'A secret date', 'A secret job', 'A secret question', 'A secret reason to close it'], mixed: underB(ctx, input) }
    },
  }
}

/** RPL-8: two products of A's (features of one project) that become one below a third feature, with a choice, a proposal of the agent and a row nobody chose for. */
function productMergeFixture(
  make: (p: { projectId: string; mergeId: string; version: number; chosen: string; described: string; same: string; feature: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const rule = `The secret rule of a product of A ${crypto.randomUUID()}`
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const feature = async (name: string, parentId?: string) => {
            const d = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: `${name}-${p.key.toLowerCase()}`, title: `A secret ${name.replace(/-\d$/, '')}` })
            await writeMarkdown(tx, d.id, `# ${name}\n\n## Requirements\n\n- ${rule}\n`)
            if (parentId) await moveFeature(tx, sctx, actor, d.id, { parentId })
            return d.id
          }
          const [left, right, target] = [await feature('left'), await feature('right'), await feature('joined')]
          await feature('till-1', left)
          await feature('till-2', right)
          const mergeId = await createMerge(tx, sctx, actor, p.projectId, {
            name: 'A secret merger',
            sides: [
              { projectId: p.projectId, folderId: left },
              { projectId: p.projectId, folderId: right },
            ],
            targetFolderId: target,
          })
          const load = () => loadMerge(tx, actor, p.projectId, mergeId, { enabled: true, now: ctx.world.clock.now })
          const titled = async (title: string) => (await load()).rows.find((r) => r.features[0]!.title === title)!
          const till = await titled('A secret till')
          await chooseRows(tx, sctx, actor, p.projectId, mergeId, { rows: [till], choice: 'side', side: 'a', reason: 'A secret reason to take it' })
          const [a, b] = [await titled('A secret left'), await titled('A secret right')]
          await proposeForRows(tx, sctx, actor, p.projectId, mergeId, [{ row: a.id, same: b.id }])
          return { mergeId, version: (await load()).merge.version, chosen: till.id, described: a.id, same: b.id, feature: till.features[0]!.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, made.mergeId, made.chosen, made.described, made.same, made.feature, 'A secret merger', 'A secret till', 'A secret left', 'A secret reason to take it', rule], mixed: underB(ctx, input) }
    },
  }
}

/** RPL-6: a compared run of a parity plan of A's with an expected difference and one that nobody decided on. */
function parityRunFixture(make: (p: { projectId: string; planId: string; runId: string; ruleId: string; groupId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  const base = parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } }))
  return {
    setup: async (ctx) => {
      const plan = await base.setup!(ctx)
      const { projectId, planId } = plan.input.params as { projectId: string; planId: string }
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await addParityRunRule(tx, sctx, actor, projectId, planId, { field: 'A secret field', when: { kind: 'below', amount: '0.05' }, groups: null, reason: 'A secret reason to expect it', itemId: null, until: null })
          const row = { case: 'SECRET-1', field: 'A secret field', old: '1.00', new: '1.01', group: 'A secret country' }
          const { run } = await importParityRun(tx, sctx, actor, projectId, planId, { day: '2026-12-01', cases: 10, rows: [row, { ...row, case: 'SECRET-2', new: '77.77' }], digest: 'a'.repeat(64), replace: false })
          const { rules, open } = await parityRunsOf(tx, planId, { enabled: true, mayEdit: true, mayFile: true })
          return { runId: run.id, ruleId: rules[0]!.id, groupId: open[0]!.id }
        },
        { userId: owner },
      )
      const input = make({ projectId, planId, ...made }, ctx)
      return { input, ids: [...plan.ids, ...Object.values(made), 'A secret field', 'A secret reason to expect it', 'SECRET-1', 'SECRET-2', '77.77', 'A secret country'], mixed: underB(ctx, input) }
    },
  }
}

/** SGN-6: a requirement that one project of A shares, and a place in another one that has the text of an earlier version. */
function sharedRequirementFixture(make: (p: { publisher: ASpecProject; user: ASpecProject; sharedId: string; sourceId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [publisher, user] = [await aSpecProject(ctx), await aSpecProject(ctx)]
      const owner = ctx.members.A.owner.userId
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const documentOf = async (specId: string) => ((await tx.sql`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'requirements'`) as [{ id: string }])[0].id
          const [from, to] = [await documentOf(publisher.specId), await documentOf(user.specId)]
          const text = { id: '1', title: 'A secret limit', level: 3, markdown: '### Requirement 1: A secret limit\n\nTHE system SHALL keep a secret number of tries\n' }
          const at = new Date(ctx.world.clock.now)
          const sharedId = await insertShared(tx, { projectId: publisher.projectId, documentId: from, anchor: '1', anchorText: 'A secret limit' }, { text, note: 'A secret note of the version', by: owner, at })
          const used = { sharedId, version: 1, named: { key: publisher.key, name: publisher.name, requirementId: '1', title: 'A secret limit' } }
          const [source] = await insertSources(tx, { userId: owner, source: 'person' }, { id: to, projectId: user.projectId }, [{ anchor: { id: '1', kind: 'requirement', text: 'A secret limit', line: 1, endLine: 3 }, checked: sharedSource(used), suggestionId: null }], at)
          return { sharedId, sourceId: (source as { id: string }).id, from, to, changedAt: (await readShared(tx, sharedId))!.changedAt.toISOString() }
        },
        { userId: owner },
      )
      const input = make({ publisher: { ...publisher, documentIds: [made.from] }, user: { ...user, documentIds: [made.to] }, ...made }, ctx)
      return { input, ids: [...publisher.ids, ...user.ids, made.sharedId, made.sourceId, 'A secret limit', 'A secret note of the version', 'a secret number of tries'], mixed: underB(ctx, input) }
    },
  }
}

/** IMP-8: what was measured of A's system, and a requirements document of the same project. */
function measurementFixture(make: (p: { projectId: string; documentId: string; importId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const importId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const file = await readMeasurementFile(new TextEncoder().encode('name,value,unit,period,source\nA secret run: end,05:25,time,2026-11-30,A secret scheduler\n'), { decimal: 'point', today: '2026-12-01' })
          return (await importMeasurements(tx, sctx, undefined, actor, p.projectId, file, false)).importId!
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, documentId: p.documentIds[0]!, importId }, ctx)
      return { input, ids: [...p.ids, importId, 'A secret run', 'A secret scheduler'], mixed: underB(ctx, input) }
    },
  }
}

/** IMP-9: a component of A's Salesforce project, the vendor's notes for an upgrade, and what they and a person said of it. */
function platformFixture(make: (p: { projectId: string; upgradeId: string; objectId: string; fileId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { projectId, ids } = await aSpecProject(ctx)
      const [org, owner, sql, at] = [ctx.orgA.id, ctx.members.A.owner.userId, ctx.world.t.admin, new Date(ctx.world.clock.now)]
      const [inventoryId, objectId, upgradeId, fileId, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await sql`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${fileId}, ${org}, ${projectId}, 'A secret release note.pdf', 'file', 1, 'ready', ${owner})`
      await sql`insert into vendor_inventories (id, org_id, project_id, state, asked_by, asked_at, taken_at, object_count, repositories, summary)
        values (${inventoryId}, ${org}, ${projectId}, 'ready', ${owner}, ${at}, ${at}, 1, ${[{ repositoryId: repository, gitRepositoryId: repository, fullName: 'a-secret-org/crm', commitSha: 'a'.repeat(40), files: 1, others: 0, note: null, listed: true }]}::jsonb, ${{ ways: { salesforce: { apex: 1 } }, calls: {}, saved: {} }}::jsonb)`
      await sql`insert into vendor_objects (id, org_id, project_id, inventory_id, repository_id, key, platform, type, name, class, way, files, file_count, print)
        values (${objectId}, ${org}, ${projectId}, ${inventoryId}, ${repository}, 'k', 'salesforce', 'ApexClass', 'A_secret_component', 'custom', 'apex', '{secret/A_secret_component.cls}', 1, 'x')`
      await sql`insert into vendor_files (org_id, project_id, repository_id, blob_sha, kind, version, facts) values (${org}, ${projectId}, ${repository}, ${'b'.repeat(40)}, 'cls', 1, '{}')`
      await sql`insert into vendor_risks (org_id, project_id, platform, way, risk, reason, changed_by, changed_at) values (${org}, ${projectId}, 'salesforce', 'trigger', 'high', 'A secret reason for the risk', ${owner}, ${at})`
      await sql`insert into vendor_upgrades (id, org_id, project_id, platform, name, state, inventory_id, asked_by, asked_at, compared_at, created_by, created_at, updated_at)
        values (${upgradeId}, ${org}, ${projectId}, 'salesforce', 'A secret upgrade', 'ready', ${inventoryId}, ${owner}, ${at}, ${at}, ${owner}, ${at}, ${at})`
      await sql`insert into vendor_upgrade_notes (org_id, project_id, upgrade_id, file_id, place, state, version, passages) values (${org}, ${projectId}, ${upgradeId}, ${fileId}, 0, 'read', 1, 1)`
      await sql`insert into vendor_upgrade_findings (org_id, project_id, upgrade_id, repository_id, object_key, verdict, found, names, said, reason, said_by, said_at, said_about)
        values (${org}, ${projectId}, ${upgradeId}, ${repository}, 'k', 'touched', 'touched', ${[{ name: 'A.secret.method', goes: true, file: fileId, passage: 1 }]}::jsonb, 'touched', 'A secret reason to look at it', ${owner}, ${at}, 'x')`
      const input = make({ projectId, upgradeId, objectId, fileId }, ctx)
      const secrets = [inventoryId, objectId, upgradeId, fileId, 'A_secret_component', 'A secret upgrade', 'A.secret.method', 'A secret release note', 'A secret reason', 'a-secret-org/crm']
      return { input, ids: [...ids, ...secrets], mixed: underB(ctx, input) }
    },
  }
}

/** DOC-7: a folder of A's project with a steering document in it. */
function contentsFixture(make: (p: { projectId: string; documentId: string; folderId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const document = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'steering', name: 'a-secret-part', title: 'A secret part of the specification' })
          const { folderId } = await addFolder(tx, sctx, actor, p.projectId, { name: 'A secret chapter', description: 'What the secret chapter is for', parentId: null, entries: [{ kind: 'document', id: document.id }] })
          return { documentId: document.id, folderId }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'A secret part of the specification', 'A secret chapter', 'What the secret chapter is for'], mixed: underB(ctx, input) }
    },
  }
}

/** RPL-7: two places of A's project in a group, a feature that is live in one of them, and the change that set it. */
function placesFixture(make: (p: { projectId: string; documentId: string; placeId: string; changeId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const actor = { userId: owner, source: 'person' as const }
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const document = await createProjectDoc(tx, sctx, actor, p.projectId, { kind: 'feature', name: 'a-secret-feature-of-places', title: 'A secret feature of the places' })
          await addPlaces(tx, sctx, actor, p.projectId, { names: ['A secret customer', 'A secret site'], group: 'A secret wave', word: 'secret customers' })
          const viewer = { enabled: true, mayEdit: true, named: true }
          const placeId = (await placesOf(tx, p.projectId, viewer)).places[0]!.id
          await setStates(tx, sctx, actor, p.projectId, { features: [document.id], places: [placeId], state: 'live', since: '2026-12-01' })
          return { documentId: document.id, placeId, changeId: (await placesOf(tx, p.projectId, viewer)).changes[0]!.id }
        },
        { userId: owner },
      )
      const input = make({ projectId: p.projectId, ...made }, ctx)
      return { input, ids: [...p.ids, ...Object.values(made), 'A secret feature of the places', 'A secret customer', 'A secret site', 'A secret wave', 'secret customers'], mixed: underB(ctx, input) }
    },
  }
}

/** SCP-9: a repository template of A on a GitHub installation of A, with a repository of A's project started from it. */
function repositoryTemplateFixture(make: (r: { templateId: string; installationId: string; login: string; projectId: string; creationId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const inst = await aInstallation(ctx)
      const templateId = crypto.randomUUID()
      const creationId = crypto.randomUUID()
      const made = `${inst.login}/secret-new-${creationId}`
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.repository_template')`
            insert into repository_templates (id, org_id, installation_id, full_name, purpose, usable_by) values (${templateId}, ${tx.orgId}, ${inst.id}, ${inst.fullName}, 'A secret purpose', 'project_admins')`
          await tx.named('test.repository_creation')`
            insert into repository_creations (id, org_id, project_id, template_id, template_name, installation_id, full_name) values (${creationId}, ${tx.orgId}, ${p.projectId}, ${templateId}, ${inst.fullName}, ${inst.id}, ${made})`
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ templateId, installationId: inst.id, login: inst.login, projectId: p.projectId, creationId }, ctx)
      return { input, ids: [...p.ids, templateId, creationId, inst.id, inst.fullName, made, 'A secret purpose'], ...(Object.keys(input.params).length > 1 ? { mixed: underB(ctx, input) } : {}) }
    },
  }
}

/** SAG-01: an agent job A's owner asked for on A's requirements document (inserted as the dispatcher would find it). */
async function anAgentJob(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const id = crypto.randomUUID()
  const instruction = 'A secret instruction for the agent'
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => tx.named('test.agent_job')`
      insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, target, source, requested_by, status, instruction, base_versions, max_cost_usd)
      values (${id}, ${tx.orgId}, ${p.projectId}, ${p.specId}, ${p.documentIds[0] as string}, 'draft', 'requirements', 'person', ${ctx.members.A.owner.userId}, 'queued', ${instruction},
              ${[{ documentId: p.documentIds[0], revision: 1 }]}::jsonb, 1)`,
    { userId: ctx.members.A.owner.userId },
  )
  return { id, ids: [...p.ids, id, instruction] }
}

/** A fixture of a route that names A's agent job in its path. */
function agentJobFixture(make: (jobId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const j = await anAgentJob(ctx)
      const input = make(j.id, ctx)
      return { input, ids: j.ids, mixed: underB(ctx, input) }
    },
  }
}

/**
 * SAG-09: an Ask the agent chat of A's owner on A's requirements document, with a question and a finished answer that
 * cites the document and proposes a change (inserted as `finishTurn` stores them).
 */
async function anAgentChat(ctx: TwoOrgContext): Promise<{ projectId: string; chatId: string; messageId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const chatId = crypto.randomUUID()
  const questionId = crypto.randomUUID()
  const messageId = crypto.randomUUID()
  const documentId = p.documentIds[0] as string
  const question = 'A secret question for the agent'
  const answer = `A secret answer [doc:${documentId}]`
  const citations = [{ kind: 'doc', marker: `[doc:${documentId}]`, documentId, blockId: null, specId: p.specId, specName: 'A secret spec', documentKind: 'requirements', title: 'A secret title' }]
  const proposals = [{ id: 'p1', kind: 'suggestion', documentId, documentTitle: 'A secret title', summary: 'A secret summary', changes: [{ find: 'A secret find', replace: 'A secret replace' }], applied: null }]
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      await tx.named('test.agent_chat')`
        insert into spec_agent_chats (id, org_id, project_id, user_id, title, context)
        values (${chatId}, ${tx.orgId}, ${p.projectId}, ${ctx.members.A.owner.userId}, ${question}, ${JSON.stringify({ documentId })}::text::jsonb)`
      await tx.named('test.agent_chat_question')`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status) values (${questionId}, ${tx.orgId}, ${chatId}, 'person', ${question}, 'done')`
      await tx.named('test.agent_chat_answer')`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, citations, proposals, max_cost_usd, cost_usd, finished_at)
        values (${messageId}, ${tx.orgId}, ${chatId}, 'agent', ${answer}, 'done', ${JSON.stringify(citations)}::text::jsonb, ${JSON.stringify(proposals)}::text::jsonb, 0.5, 0.01, now())`
    },
    { userId: ctx.members.A.owner.userId },
  )
  return { projectId: p.projectId, chatId, messageId, ids: [...p.ids, chatId, questionId, messageId, question, 'A secret answer', 'A secret summary', 'A secret find', 'A secret replace'] }
}

/** A fixture of a route that names A's chat (and its answer) in its path. */
function agentChatFixture(make: (r: { projectId: string; chatId: string; messageId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await anAgentChat(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** BIG-2: a route that names A's chat, whose answer holds a page that the agent wrote and that nobody took over. */
function pageToTakeFixture(make: (r: { projectId: string; chatId: string; messageId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await anAgentChat(ctx)
      const title = `A's written page ${++n}`
      const page = { id: 'p2', kind: 'document', documentType: 'product', title, summary: `what A's page holds ${n}`, markdown: `# ${title}\n\n## A secret chapter\n\nA secret line ${n}.`, applied: null }
      await ctx.world.t.admin`update spec_agent_chat_messages set proposals = proposals || ${JSON.stringify([page])}::text::jsonb where org_id = ${ctx.orgA.id} and id = ${r.messageId}`
      const input = make(r, ctx)
      return { input, ids: [...r.ids, title, page.summary, 'A secret chapter', `A secret line ${n}`], mixed: underB(ctx, input) }
    },
  }
}

/** BIG-3: pages of an answer in A's chat that one press took over, one made and one that could not be; and a page that A's owner sent to A's member. */
function pageTakeFixture(make: (r: { projectId: string; chatId: string; messageId: string; takeId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await anAgentChat(ctx)
      const { owner, editor } = ctx.members.A
      const titles = [`A's page that was taken ${++n}`, `A's page that was sent ${n}`]
      const page = (id: string, title: string) => ({ id, kind: 'document', documentType: 'product', title, summary: `what it holds ${title}`, markdown: `# ${title}\n\nA secret line ${n}.`, applied: null })
      await ctx.world.t.admin`update spec_agent_chat_messages set proposals = proposals || ${JSON.stringify([page('p2', titles[0]!), page('p3', titles[1]!)])}::text::jsonb where org_id = ${ctx.orgA.id} and id = ${r.messageId}`
      const takeId = Bun.randomUUIDv7()
      await ctx.world.t.admin`
        insert into page_takes (id, org_id, project_id, taken_by, chat_id, message_id, state, done_at)
        values (${takeId}, ${ctx.orgA.id}, ${r.projectId}, ${owner.userId}, ${r.chatId}, ${r.messageId}, 'done', now())`
      await ctx.world.t.admin`
        insert into page_take_pages (id, org_id, project_id, take_id, position, message_id, proposal_id, document_type, title, state, problem)
        values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${r.projectId}, ${takeId}, 0, ${r.messageId}, 'p2', 'product', ${titles[0]!}, 'failed', '{"code":"unavailable","details":{}}')`
      await ctx.world.t.admin`
        insert into page_sends (id, org_id, project_id, message_id, proposal_id, sent_by, sent_to)
        values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${r.projectId}, ${r.messageId}, 'p3', ${owner.userId}, ${editor.userId})`
      const input = make({ ...r, takeId }, ctx)
      return { input, ids: [...r.ids, takeId, ...titles, `A secret line ${n}`], mixed: underB(ctx, input) }
    },
  }
}

/** LIV-3: a route that names a helper of an answer in A's chat, with what the helper looks into and told the agent. */
function agentChatHelperFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await anAgentChat(ctx)
      const title = `A's helper ${++n}`
      const result = `what A's helper found ${n}`
      await ctx.world.t.admin`
        insert into spec_agent_chat_helpers (org_id, message_id, position, title, state, result, seq, started_at, ended_at)
        values (${ctx.orgA.id}, ${r.messageId}, 1, ${title}, 'done', ${result}, 1, now(), now())`
      await ctx.world.t.admin`update spec_agent_chat_messages set helpers_seq = 1 where org_id = ${ctx.orgA.id} and id = ${r.messageId}`
      const input = { params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId, helperId: 'h1' } }
      return { input, ids: [...r.ids, title, result], mixed: underB(ctx, input) }
    },
  }
}

/** NXT-2: a question in A's chat that several models answered, with what each of them said. */
function severalAnswersFixture(make: (r: { projectId: string; severalId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await anAgentChat(ctx)
      const severalId = Bun.randomUUIDv7()
      const said = (n: number) => ({ said: { headline: `A secret headline ${n}`, points: [], text: `A secret opinion ${n}` }, reason: null, costUsd: 0.1 })
      const judged = { said: { places: { A: 1, B: 2 }, why: 'A secret judgement', wrong: [], nobody: [] }, reason: null, costUsd: 0.05 }
      const course = {
        answers: { A: said(1), B: said(2) }, judgements: { A: judged, B: judged },
        result: { said: { recommendation: 'A secret recommendation', agree: [], differ: [], nobody: [], risks: [], lines: {} }, reason: null, costUsd: 0.05 },
      }
      const models = ['A', 'B'].map((key) => ({ key, connection: 'a-secret-connection', connectionName: 'A secret connection', model: `a-secret-model-${key}` }))
      await ctx.world.t.admin`
        insert into several_answers (id, org_id, project_id, message_id, question_id, requested_by, state, models, max_cost_usd, sources, course, ended_at)
        select ${severalId}, m.org_id, ${r.projectId}, m.id, q.id, ${ctx.members.A.owner.userId}, 'done', ${JSON.stringify(models)}::text::jsonb, 1,
               ${JSON.stringify({ list: [{ key: 'S1', name: 'A secret source', marker: null }], leftOut: 0 })}::text::jsonb, ${JSON.stringify(course)}::text::jsonb, now()
        from spec_agent_chat_messages m join spec_agent_chat_messages q on q.org_id = m.org_id and q.chat_id = m.chat_id and q.role = 'person'
        where m.org_id = ${ctx.orgA.id} and m.id = ${r.messageId}`
      const input = make({ projectId: r.projectId, severalId }, ctx)
      return { input, ids: [...r.ids, severalId, 'A secret headline 1', 'A secret opinion 2', 'A secret judgement', 'A secret recommendation', 'A secret source', 'a-secret-model-A'], mixed: underB(ctx, input) }
    },
  }
}

/**
 * AGT-4.2: a ready file that A's owner attached to their chat and has not sent yet (its object and row, with a name of
 * A's), with the chat's ids.
 */
async function anAgentChatAttachment(ctx: TwoOrgContext): Promise<{ chatId: string; attachmentId: string; ids: string[] }> {
  const r = await anAgentChat(ctx)
  const owner = ctx.members.A.owner.userId
  const objectId = Bun.randomUUIDv7()
  const attachmentId = Bun.randomUUIDv7()
  const name = `a-secret-attachment-${++n}.png`
  const sha = createHash('sha256').update(name).digest('hex')
  await ctx.world.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
    values (${objectId}, ${ctx.orgA.id}, 'agent_chat_attachment', 'objects', ${`orgs/${ctx.orgA.id}/agent_chat_attachment/${objectId}`}, ${`agent_chat:${r.chatId}`},
            ${name}, 'image/png', 1024, decode(${sha}, 'hex'), 'ready', ${owner}, now())`
  await ctx.world.t.admin`
    insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, object_id, name, content_type, size_bytes, sha256, status, width, height, ready_at)
    values (${attachmentId}, ${ctx.orgA.id}, ${r.chatId}, ${owner}, ${objectId}, ${name}, 'image/png', 1024, ${sha}, 'ready', 10, 10, now())`
  return { chatId: r.chatId, attachmentId, ids: [...r.ids, objectId, attachmentId, name] }
}

/** A fixture of a route that names a file of A's chat in its path. */
function agentChatAttachmentFixture(more: Record<string, unknown> = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAgentChatAttachment(ctx)
      const input = { params: { orgId: A(ctx), chatId: a.chatId, attachmentId: a.attachmentId, ...more } }
      return { input, ids: a.ids, mixed: underB(ctx, input) }
    },
  }
}

/**
 * SAG-05: feedback of A's project: an item from an outsider (with a name and an email of A's), a theme linked to a work
 * item, and the project's form, on.
 */
async function aFeedback(ctx: TwoOrgContext): Promise<{ projectId: string; itemId: string; themeId: string; linkId: string; workItemId: string; quoteId: string; senderId: string; senderKey: string; liveId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const env: FeedbackEnv = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const intake = formIntake(null, { name: 'A secret submitter', email: 'a-secret-submitter@a.test', agreed: true }, ctx.world.clock.now)
      const item = await createFeedbackItem(tx, env, intake, p.projectId, { title: 'A secret feedback', body: 'A secret feedback body' })
      const theme = await createTheme(tx, env, { userId: owner }, p.projectId, { title: 'A secret theme', description: 'A secret theme description' })
      const made = await createWorkItem(tx, wctx, { userId: owner, source: 'person' }, p.projectId, { title: 'A secret themed item' })
      const { row: link } = await insertLink(tx, { projectId: p.projectId, fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: made.id, createdBy: owner, now: new Date(ctx.world.clock.now) })
      const form = await updateForm(tx, env, { userId: owner }, p.projectId, { enabled: true, intro: 'A secret intro' })
      // FB-1: words of A's item quoted in A's theme
      const { row: quote } = await addQuote(tx, env, { userId: owner }, theme, { itemId: item.id, text: 'secret feedback body', start: 2, end: 22 })
      // FDB-1: what A's theme was found to be
      const verdictId = Bun.randomUUIDv7()
      await tx.named('test.theme_verdict')`
        insert into feedback_theme_verdicts (id, org_id, project_id, theme_id, verdict, sentence, answer, rests_on, facts, links, rests, source, asked_by)
        values (${verdictId}, ${tx.orgId}, ${p.projectId}, ${theme.id}, 'known_gap', 'A secret verdict sentence', 'raise', ${{ rests: [{ kind: 'work_item', id: made.id }] }}::jsonb -> 'rests',
          ${'a'.repeat(64)}, ${'b'.repeat(64)}, ${'c'.repeat(64)}, 'agent', ${owner})`
      // FDB-2: what somebody decided about A's theme
      const answerId = Bun.randomUUIDv7()
      await tx.named('test.theme_answer')`
        insert into feedback_theme_answers (id, org_id, project_id, theme_id, answer, reason, look_again_on, decided_by)
        values (${answerId}, ${tx.orgId}, ${p.projectId}, ${theme.id}, 'not_now', 'A secret reason to wait', '2099-01-01', ${owner})`
      // FDB-3: A's theme is live, and the outsider was told
      const [liveId, toldId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await tx.named('test.theme_life')`
        insert into feedback_theme_lives (id, org_id, project_id, theme_id, live_at, source, version, marked_by, subject, words, told_by, told_at)
        values (${liveId}, ${tx.orgId}, ${p.projectId}, ${theme.id}, now(), 'person', 'a-secret-version 1', ${owner}, 'A secret subject', 'A secret message', ${owner}, now())`
      await tx.named('test.told')`
        insert into feedback_told (id, org_id, project_id, live_id, channel, state) values (${toldId}, ${tx.orgId}, ${p.projectId}, ${liveId}, 'email', 'sent')`
      await tx.named('test.told_item')`
        insert into feedback_told_items (told_id, item_id, org_id, project_id, theme_id, whole) values (${toldId}, ${item.id}, ${tx.orgId}, ${p.projectId}, ${theme.id}, true)`
      // NXT-1: what the team answered
      await tx.named('test.reply')`
        insert into feedback_replies (id, org_id, project_id, item_id, text, replied_by, replied_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${p.projectId}, ${item.id}, 'A secret answer to a message', ${owner}, now())`
      // BTN-1: a sender with its public and its secret key
      const sender = await createSender(tx, env, { userId: owner }, p.projectId, { name: 'A secret sender', addresses: ['https://a-secret-shop.example'] })
      await makeSenderSecret(tx, { ...env, encryptForOrg: (t, c, v) => ctx.world.deps.keys.encryptForOrg(t, c, v) }, { userId: owner }, sender.id, null)
      // BTN-3: a test message of its button, and an address for forwarded emails
      await keepTest(tx, sender, { messageId: null, words: 'A secret test message', kind: null, metadata: {}, errors: null, from: null }, new Date(ctx.world.clock.now))
      const { localPart } = await makeFeedbackAddress(tx, env.audit, { userId: owner }, p.projectId, { domain: 'in.example.com' })
      // BTN-4: an address for alarms, and an alarm that came through it
      const { secret } = await makeAlarmAddress(tx, env, { userId: owner }, p.projectId, null)
      const alarm = readAlarms({ name: 'A secret alarm', service: 'a-secret-service', text: 'A secret text of an alarm' })
      if (alarm.ok) await countAlarms(tx, env, p.projectId, [{ tool: alarm.tool, alarm: alarm.alarms[0]! }], ctx.world.clock.now)
      const ids = [
        secret, 'A secret alarm', 'a-secret-service', 'A secret test message', localPart,
        sender.id, sender.publicKey, 'A secret sender', 'https://a-secret-shop.example',
        ...p.ids, item.id, theme.id, link.id, made.id, quote.id, verdictId, form.token, 'A secret feedback', 'A secret submitter', 'a-secret-submitter@a.test', 'A secret theme', 'A secret intro',
        answerId, 'A secret reason to wait',
        liveId, toldId, 'a-secret-version', 'A secret subject', 'A secret message',
        'A secret verdict sentence', 'A secret answer to a message',
      ]
      return { projectId: p.projectId, itemId: item.id, themeId: theme.id, linkId: link.id, workItemId: made.id, quoteId: quote.id, senderId: sender.id, senderKey: sender.publicKey, liveId, ids }
    },
    { userId: owner },
  )
}

/** A fixture of a route that names A's feedback (its project, an item, a theme or a link). */
function feedbackFixture(
  make: (f: Awaited<ReturnType<typeof aFeedback>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aFeedback(ctx)
      const input = make(f, ctx)
      return { input, ids: f.ids, mixed: underB(ctx, input) }
    },
  }
}

/** TST-1: a test case of A's project (linked to a work item and a criterion of A's spec) with a comment, made by A's owner. */
async function aTestCase(ctx: TwoOrgContext): Promise<{ projectId: string; caseId: string; specId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const env: TestsEnv = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const made = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const item = await createWorkItem(tx, wctx, { userId: owner, source: 'person' }, p.projectId, { title: 'A secret tested item' })
      const row = await createTestCase(tx, env, { userId: owner, source: 'person' }, p.projectId, {
        title: 'A secret test case',
        description: 'A secret description',
        preconditions: 'A secret precondition',
        steps: [{ action: 'A secret action', expected: 'A secret result' }],
        status: 'active',
        labels: ['a-secret-label'],
        workItems: [item.id],
        criteria: [`${p.slug}:1.1`],
      })
      const comment = await addTestCaseComment(tx, env, { userId: owner, source: 'person' }, row.id, { body: 'A secret test comment' })
      const ids = [...p.ids, row.id, item.id, comment.id, 'A secret test case', 'A secret description', 'A secret precondition', 'A secret action', 'A secret result', 'a-secret-label', 'A secret test comment']
      return { projectId: p.projectId, caseId: row.id, specId: p.specId, ids }
    },
    { userId: owner },
  )
  // a ready file of the case (TST-1.2; its row only, as anAttachment's)
  const attachmentId = Bun.randomUUIDv7()
  const name = `a-secret-case-file-${++n}.txt`
  await ctx.world.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
    values (${attachmentId}, ${ctx.orgA.id}, ${p.projectId}, 'test_case', ${made.caseId}, null, ${name}, 'text/plain', 64, ${createHash('sha256').update(name).digest('hex')},
            'ready', ${owner}, now())`
  return { ...made, ids: [...made.ids, attachmentId, name] }
}

/** A fixture of a route that names A's test case or its project. */
function testCaseFixture(
  make: (c: Awaited<ReturnType<typeof aTestCase>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aTestCase(ctx)
      const input = make(c, ctx)
      return { input, ids: c.ids, mixed: underB(ctx, input) }
    },
  }
}

/** OLD-8: a set of made-up test data of A's project, which A's test case uses. */
function testDataFixture(
  make: (d: { projectId: string; setId: string; caseId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aTestCase(ctx)
      const env = testDataEnv(ctx.world.deps)
      const actor = { userId: ctx.members.A.owner.userId, source: 'person' as const }
      const setId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const plan = { day: '2026-12-28', tables: [{ name: 'a secret table', columns: [{ name: 'number', type: 'id' as const, shape: 'A-000' }, { name: 'a secret column', type: 'choice' as const, values: ['A secret value'] }], rows: 2 }], rules: [] }
          const { set } = await createTestData(tx, env, actor, c.projectId, { way: 'made_up', name: 'A secret set of test data', plan, usedBy: 'project' })
          // as it is when somebody kept it, but for its rows in the object storage
          await tx.named('test.keep')`update test_data_sets set state = 'ready' where org_id = ${ctx.orgA.id} and id = ${set.id}`
          await setDataOfCase(tx, env, actor, { projectId: c.projectId, caseId: c.caseId }, { items: [{ setId: set.id, table: 0, rows: [0] }] })
          return set.id
        },
        { userId: actor.userId },
      )
      const input = make({ projectId: c.projectId, setId, caseId: c.caseId }, ctx)
      return { input, ids: [...c.ids, setId, 'A secret set of test data', 'a secret table', 'a secret column', 'A secret value'], mixed: underB(ctx, input) }
    },
  }
}

/** KNW-5: a clickable design of A's requirements with a version that everybody sees, a draft of A's owner and a comment. */
function drawingFixture(make: (d: { projectId: string; documentId: string; drawingId: string; commentId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const [drawingId, commentId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
      const documentId = p.documentIds[0]!
      const admin = ctx.world.t.admin
      const title = `A secret design ${drawingId}`
      const html = (words: string) => `<!doctype html><title>x</title><p>${words}</p>`
      await admin`insert into spec_drawings (id, org_id, project_id, kind, title, document_id, created_by, created_at, updated_at) values (${drawingId}, ${A(ctx)}, ${p.projectId}, 'clickable', ${title}, ${documentId}, ${owner}, ${at}, ${at})`
      await admin`insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, note, made_by, made_at, kept_by, kept_at)
        values (${A(ctx)}, ${drawingId}, 1, ${html('A secret page')}, false, 'A secret change', ${owner}, ${at}, ${owner}, ${at}), (${A(ctx)}, ${drawingId}, 2, ${html('A secret draft')}, true, 'A secret note', ${owner}, ${at}, null, null)`
      await admin`insert into spec_drawing_comments (id, org_id, drawing_id, version, body, author_id, created_at) values (${commentId}, ${A(ctx)}, ${drawingId}, 1, 'A secret comment', ${owner}, ${at})`
      const input = make({ projectId: p.projectId, documentId, drawingId, commentId }, ctx)
      return { input, ids: [...p.ids, drawingId, commentId, title, 'A secret page', 'A secret draft', 'A secret change', 'A secret note', 'A secret comment'], mixed: underB(ctx, input) }
    },
  }
}

/** PGE-7: a one-page summary of A's product, that A's owner called right. */
function summaryFixture(make: (s: { projectId: string; documentId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const owner = ctx.members.A.owner.userId
      const at = new Date(ctx.world.clock.now)
      const sctx: SpecsContext = { audit: ctx.world.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => ctx.world.clock.now }
      const { id: documentId } = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => createProjectDoc(tx, sctx, { userId: owner, source: 'person' }, p.projectId, { kind: 'product', name: `a-secret-summary-${p.key.toLowerCase()}`, title: 'A secret summary' }),
        { userId: owner },
      )
      await ctx.world.t.admin`insert into document_summaries (document_id, org_id, project_id, of_kind, sources, made_by, made_at, compared_at) values (${documentId}, ${A(ctx)}, ${p.projectId}, 'product', '[]'::jsonb, ${owner}, ${at}, ${at})`
      const input = make({ projectId: p.projectId, documentId }, ctx)
      return { input, ids: [...p.ids, documentId, 'A secret summary'], mixed: underB(ctx, input) }
    },
  }
}

/** DSI-7: a test set of A with one run. */
function aiTestSetFixture(make: (s: { projectId: string; setId: string; resultId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aTestCase(ctx)
      const [setId, resultId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
      await ctx.world.deps.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.ai_sets')`insert into ai_test_sets (id, org_id, project_id, name, version, created_at, updated_at) values (${setId}, ${ctx.orgA.id}, ${c.projectId}, ${`Secret questions of A ${setId}`}, 1, ${at}, ${at})`
          await tx.named('test.ai_sets')`insert into ai_test_set_versions (set_id, version, org_id, cases, imported_by, imported_at) values (${setId}, 1, ${ctx.orgA.id}, 1, ${ctx.members.A.owner.userId}, ${at})`
          await tx.named('test.ai_sets')`insert into ai_test_set_cases (set_id, version, position, org_id, input, expected) values (${setId}, 1, 1, ${ctx.orgA.id}, 'A secret question of A', 'A secret answer of A')`
          await tx.named('test.ai_sets')`insert into ai_test_results (id, org_id, set_id, version, model, ran_on, cases, correct, groups, outcomes, created_by, created_at)
            values (${resultId}, ${ctx.orgA.id}, ${setId}, 1, 'secret-model-of-a', '2026-12-01', 1, 1, ${JSON.stringify([{ group: '', cases: 1, right: 1, dangerous: null, handedOver: null }])}::text::jsonb, 'r', ${ctx.members.A.owner.userId}, ${at})`
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = make({ projectId: c.projectId, setId, resultId }, ctx)
      return { input, ids: [...c.ids, setId, resultId, 'A secret question of A', 'secret-model-of-a'], mixed: underB(ctx, input) }
    },
  }
}

/** DBR-7: a test case of A for which the agent proposed the secret rule of A's feature. */
function testCaseRuleFixture(
  make: (l: { projectId: string; caseId: string; ruleId: string; linkId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const rule = ruleChangeFixture((c) => ({ params: { orgId: ctx.orgA.id, ...c } }))
      const { input: of, ids } = await rule.setup!(ctx)
      const { ruleId } = of.params as { ruleId: string }
      const owner = ctx.members.A.owner.userId
      const env: TestsEnv = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
      const linkId = Bun.randomUUIDv7()
      const reason = 'A secret reason of the agent'
      const made = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const [{ projectId }] = (await tx.named('test.rule_project')<{ projectId: string }>`select project_id as "projectId" from feature_rules where org_id = ${ctx.orgA.id} and id = ${ruleId}`) as [{ projectId: string }]
          const row = await createTestCase(tx, env, { userId: owner, source: 'person' }, projectId, { title: 'A secret case of a rule', steps: [{ action: 'A secret action', expected: 'A secret result' }] })
          await tx.named('test.rule_link')`
            insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, reason, source, created_by, created_at)
            values (${linkId}, ${ctx.orgA.id}, ${projectId}, ${row.id}, ${ruleId}, 'proposed', ${reason}, 'agent', ${owner}, now())`
          return { projectId, caseId: row.id }
        },
        { userId: owner },
      )
      const input = make({ ...made, ruleId, linkId }, ctx)
      return { input, ids: [...ids, made.caseId, linkId, reason, 'A secret case of a rule'], mixed: underB(ctx, input) }
    },
  }
}

/**
 * TST-3: a run of A's test case (its name and environment A's), started by a Fail with A's comment, and a ready
 * evidence file of the execution (its row only).
 */
async function aTestRun(ctx: TwoOrgContext): Promise<{ projectId: string; caseId: string; runId: string; executionId: string; ids: string[] }> {
  const c = await aTestCase(ctx)
  const owner = ctx.members.A.owner.userId
  const env: TestsEnv = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const made = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const { run } = await createTestRun(tx, env, { userId: owner, source: 'person' }, c.projectId, { name: 'A secret run', environment: 'A secret environment', caseIds: [c.caseId], testerId: owner })
      const [execution] = await tx.named('test.run_execution')<{ id: string }>`select id from test_executions where org_id = ${ctx.orgA.id} and run_id = ${run.id}`
      if (!execution) throw new Error('isolation: the run has no execution')
      await updateTestExecution(tx, env, { userId: owner, source: 'person' }, execution.id, { version: 1, result: 'fail', comment: 'A secret result comment' }, { manage: true })
      return { runId: run.id, executionId: execution.id }
    },
    { userId: owner },
  )
  const attachmentId = Bun.randomUUIDv7()
  const name = `a-secret-evidence-${++n}.txt`
  await ctx.world.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
    values (${attachmentId}, ${ctx.orgA.id}, ${c.projectId}, 'test_execution', ${made.executionId}, null, ${name}, 'text/plain', 64, ${createHash('sha256').update(name).digest('hex')},
            'ready', ${owner}, now())`
  return { projectId: c.projectId, caseId: c.caseId, ...made, ids: [...c.ids, made.runId, made.executionId, 'A secret run', 'A secret environment', 'A secret result comment', attachmentId, name] }
}

/** A fixture of a route that names A's test run, its execution, its case or its project. */
function testRunFixture(
  make: (r: Awaited<ReturnType<typeof aTestRun>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aTestRun(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SCP-4: a frozen baseline and a planned release of A's project (its spec's documents, its test case, its work item and its list of controls in the record). */
async function aRelease(ctx: TwoOrgContext): Promise<{ projectId: string; releaseId: string; plannedId: string; documentId: string; listId: string; ids: string[] }> {
  const c = await aTestCase(ctx)
  const control = await aControl(ctx, c.projectId, false)
  const actor = { userId: ctx.members.A.owner.userId, source: 'person' as const }
  const env = freezeEnv(ctx.world.deps)
  const frozen = await createFrozenRelease(env, actor, ctx.orgA.id, c.projectId, { name: `A secret baseline ${++n}`, kind: 'baseline', note: 'A secret release note' })
  const planned = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => createRelease(tx, env, actor, c.projectId, { name: `A secret plan ${++n}`, kind: 'release' }, { freezing: false }), { userId: actor.userId })
  const [held] = (await ctx.world.t.admin`select document_id as id from spec_release_documents where release_id = ${frozen.id} order by document_id limit 1`) as Array<{ id: string }>
  return { projectId: c.projectId, releaseId: frozen.id, plannedId: planned.id, documentId: held!.id, listId: control.listId, ids: [...c.ids, frozen.id, planned.id, control.listId, control.demandId, 'A secret baseline', 'A secret plan', 'A secret release note', ...CONTROL_WORDS] }
}

/** A fixture of a route that names A's release or its project. */
function releaseFixture(make: (r: Awaited<ReturnType<typeof aRelease>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aRelease(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** #793: A's project with an approval of its agent workspace's file and one test account value (its row only). */
function testAccountsFixture(
  make: (projectId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aTestCase(ctx)
      const owner = ctx.members.A.owner.userId
      const digest = createHash('sha256').update(`a secret file ${++n}`).digest('hex')
      const key = `a-secret-account-${n}`
      await ctx.world.t.admin`
        insert into spec_test_account_approvals (org_id, project_id, digest, approved_by, approved_at) values (${ctx.orgA.id}, ${c.projectId}, ${digest}, ${owner}, now())`
      await ctx.world.t.admin`
        insert into spec_test_account_secrets (id, org_id, project_id, key, ciphertext, iv, tag, key_version, set_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${c.projectId}, ${key}, ${new Uint8Array(16).fill(7)}, ${new Uint8Array(12).fill(1)}, ${new Uint8Array(16).fill(2)}, 1, ${owner}, now(), now())`
      const input = make(c.projectId, ctx)
      return { input, ids: [...c.ids, digest, key], mixed: underB(ctx, input) }
    },
  }
}

/** TST-5: a bug of A's, filed from the execution of A's run, with a work item made from it. */
async function aTestBug(ctx: TwoOrgContext): Promise<{ projectId: string; bugId: string; workItemId: string; executionId: string; ids: string[] }> {
  const r = await aTestRun(ctx)
  const owner = ctx.members.A.owner.userId
  const env: TestsEnv = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const actor = { userId: owner, source: 'person' as const }
  const made = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const bug = await createTestBug(tx, env, actor, r.projectId, { title: 'A secret bug', description: 'A secret bug description', executionId: r.executionId })
      const linked = await linkBugWorkItem(tx, env, actor, bug.id, { create: true }, true)
      const [link] = await tx.named('test.bug_link')<{ id: string }>`select work_item_id as id from test_bug_work_items where org_id = ${ctx.orgA.id} and bug_id = ${linked.id}`
      if (!link) throw new Error('isolation: the bug has no work item')
      return { bugId: bug.id, workItemId: link.id }
    },
    { userId: owner },
  )
  return { projectId: r.projectId, executionId: r.executionId, ...made, ids: [...r.ids, made.bugId, made.workItemId, 'A secret bug', 'A secret bug description'] }
}

/** A fixture of a route that names A's bug, its work item, its execution or its project. */
function testBugFixture(
  make: (b: Awaited<ReturnType<typeof aTestBug>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const b = await aTestBug(ctx)
      const input = make(b, ctx)
      return { input, ids: b.ids, mixed: underB(ctx, input) }
    },
  }
}

/**
 * SAG-04: an automation of A's project (a webhook to a host of A's with a secret header reference and a body template
 * of A's) and one run of it, made by A's owner.
 */
async function anAutomation(ctx: TwoOrgContext): Promise<{ projectId: string; automationId: string; runId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const env: AutomationsEnv = {
    audit: ctx.world.deps.auditSink,
    notifier: ctx.world.deps.notifier,
    now: () => ctx.world.clock.now,
    log: ctx.world.deps.logger,
    limits: { projectMax: 100, orgRunsPerHour: 120, disabled: false, jobMaxCostUsd: 1, cloudRunMaxCostUsd: 50 },
    featureEnabled: () => true,
  }
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const automation = await createAutomation(tx, env, owner, p.projectId, {
        name: 'A secret automation',
        enabled: true,
        trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' },
        action: { type: 'webhook', url: 'https://a-secret-hooks.a.test/hook', method: 'POST', headers: { 'X-A-Secret': { secretRef: 'A_SECRET_REF' } }, bodyTemplate: '{"a":"A secret body {{event.projectId}}"}' },
        restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: ['a-secret-hooks.a.test'], allowedSourceSlugs: [] },
      })
      const run = await runNow(tx, env, owner, automation.id)
      const ids = [...p.ids, automation.id, run.id, 'A secret automation', 'a-secret-hooks.a.test', 'A_SECRET_REF', 'A secret body']
      return { projectId: p.projectId, automationId: automation.id, runId: run.id, ids }
    },
    { userId: owner },
  )
}

/** A fixture of a route that names A's automation (its project, the automation or a run). */
function automationFixture(
  make: (a: Awaited<ReturnType<typeof anAutomation>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown },
): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAutomation(ctx)
      const input = make(a, ctx)
      return { input, ids: a.ids, mixed: underB(ctx, input) }
    },
  }
}

/** LRN-3: a fixture of a route that names A's automation, with a note of A's owner. */
function noteFixture(make: (a: Awaited<ReturnType<typeof anAutomation>>, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAutomation(ctx)
      const owner = ctx.members.A.owner.userId
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => changeNotes(tx, await lockedAutomation(tx, a.automationId), owner, { changes: [{ op: 'add', part: 'decided', text: 'A secret note' }] }, new Date(ctx.world.clock.now)),
        { userId: owner },
      )
      const input = make(a, ctx)
      return { input, ids: [...a.ids, 'A secret note'], mixed: underB(ctx, input) }
    },
  }
}

/** LRN-4: a proposal of **Improve our skills** in A's project, with the run of A's automation that made it. */
function proposalFixture(make: (a: Awaited<ReturnType<typeof anAutomation>> & { proposalId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAutomation(ctx)
      const proposalId = Bun.randomUUIDv7()
      const at = new Date(ctx.world.clock.now)
      await ctx.world.t.admin`
        insert into skill_learning_runs (org_id, run_id, project_id, stage, read_from, read_to, counts)
        values (${ctx.orgA.id}, ${a.runId}, ${a.projectId}, 'proposing', ${at}, ${at}, '{}'::jsonb)`
      await ctx.world.t.admin`
        insert into skill_proposals (id, org_id, project_id, kind, run_id, name, saw, seen, change, evidence, places, people, days, created_at)
        values (${proposalId}, ${ctx.orgA.id}, ${a.projectId}, 'new_skill', ${a.runId}, 'A secret skill', 'A secret sentence.', '{}'::jsonb, '{"name":"secret","title":"A secret skill","markdown":"# A secret skill"}'::jsonb, '[]'::jsonb, 3, 2, 2, ${at})`
      await ctx.world.t.admin`insert into skill_proposal_recommendations (org_id, proposal_id, user_id, project_id) values (${ctx.orgA.id}, ${proposalId}, ${ctx.members.A.editor.userId}, ${a.projectId})`
      const input = make({ ...a, proposalId }, ctx)
      return { input, ids: [...a.ids, proposalId, 'A secret skill', 'A secret sentence.'], mixed: underB(ctx, input) }
    },
  }
}

/** AUTO-1.2: a fixture of a route that names a pending call of A's run (kept with arguments of A's). */
function pendingCallFixture(make: (a: Awaited<ReturnType<typeof anAutomation>> & { callId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAutomation(ctx)
      const callId = Bun.randomUUIDv7()
      const chatId = Bun.randomUUIDv7()
      const messageId = Bun.randomUUIDv7()
      await ctx.world.t.admin`
        insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, reason, status, expires_at)
        values (${callId}, ${ctx.orgA.id}, ${a.runId}, ${chatId}, ${messageId}, 'comment_on_document', ${JSON.stringify({ body: 'A secret pending comment' })}::text::jsonb,
          'A secret reason', 'pending', now() + interval '7 days')`
      const input = make({ ...a, callId }, ctx)
      return { input, ids: [...a.ids, callId, 'A secret pending comment', 'A secret reason'], mixed: underB(ctx, input) }
    },
  }
}

/** SAG-05 M2: a ready file of A's feedback item (its object and row, with a name of A's), with the feedback's ids. */
async function aFeedbackAttachment(ctx: TwoOrgContext): Promise<{ itemId: string; attachmentId: string; ids: string[] }> {
  const f = await aFeedback(ctx)
  const owner = ctx.members.A.owner.userId
  const objectId = Bun.randomUUIDv7()
  const attachmentId = Bun.randomUUIDv7()
  const name = `a-secret-screenshot-${++n}.png`
  const sha = createHash('sha256').update(name).digest('hex')
  await ctx.world.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
    values (${objectId}, ${ctx.orgA.id}, 'feedback_attachment', 'objects', ${`orgs/${ctx.orgA.id}/feedback_attachment/${objectId}`}, ${`feedback_item:${f.itemId}`},
            ${name}, 'image/png', 1024, decode(${sha}, 'hex'), 'ready', ${owner}, now())`
  await ctx.world.t.admin`
    insert into feedback_attachments (id, org_id, item_id, name, content_type, size_bytes, sha256, object_id, status, width, height, created_by, ready_at)
    values (${attachmentId}, ${ctx.orgA.id}, ${f.itemId}, ${name}, 'image/png', 1024, ${sha}, ${objectId}, 'ready', 10, 10, ${owner}, now())`
  return { itemId: f.itemId, attachmentId, ids: [...f.ids, objectId, attachmentId, name] }
}

/** A fixture of a route that names A's feedback file in its path. */
function feedbackAttachmentFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await aFeedbackAttachment(ctx)
      const input = { params: { orgId: A(ctx), itemId: a.itemId, attachmentId: a.attachmentId } }
      return { input, ids: a.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SAG-05 M3: a Suggest themes job of A's project with one open proposal (a new theme named with a secret of A's). */
async function aThemeProposal(ctx: TwoOrgContext): Promise<{ projectId: string; jobId: string; proposalId: string; ids: string[] }> {
  const f = await aFeedback(ctx)
  const owner = ctx.members.A.owner.userId
  const jobId = Bun.randomUUIDv7()
  const proposalId = Bun.randomUUIDv7()
  const title = 'A secret proposed theme'
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      await tx.named('test.group_feedback_job')`
        insert into agent_jobs (id, org_id, project_id, kind, source, requested_by, status, base_versions, max_cost_usd, finished_at)
        values (${jobId}, ${tx.orgId}, ${f.projectId}, 'group_feedback', 'person', ${owner}, 'succeeded', '[]'::jsonb, 1, now())`
      await tx.named('test.theme_proposal')`
        insert into theme_proposals (id, org_id, job_id, item_id, new_theme, state)
        values (${proposalId}, ${tx.orgId}, ${jobId}, ${f.itemId}, ${{ ref: 'new:1', title, description: 'A secret proposed description' }}::jsonb, 'open')`
    },
    { userId: owner },
  )
  return { projectId: f.projectId, jobId, proposalId, ids: [...f.ids, jobId, proposalId, title] }
}

/** A fixture of a route that names A's Suggest themes job or its proposal in its path. */
function themeProposalFixture(make: (r: { jobId: string; proposalId: string }, ctx: TwoOrgContext) => { params: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aThemeProposal(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

const PUBLIC_FEEDBACK_FORM = 'public form, found by an unguessable token; the token must belong to :orgId or the route answers 404 (feedback.integration.ts)'
const PUBLIC_FEEDBACK_ALARMS = "BTN-4: public, opened by the secret in a project's address for alarms, which holds its organisation's id and can only send; a wrong one and another organisation's are in src/feedback/alarms/__tests__/alarms.integration.ts"
const PUBLIC_FEEDBACK_SENDER = "BTN-1: public, opened by a sender's key, which holds its organisation's id, stands in a page and can only send; a wrong key, another address and another organisation are in src/feedback/__tests__/send.integration.ts"

/** SAG-06: a drift check of A's project whose GitHub writes failed (`stale`, so Retry would act), on A's connected repository. */
async function aDriftCheck(ctx: TwoOrgContext): Promise<{ projectId: string; id: string; ids: string[] }> {
  const p = await aSpecProject(ctx, { repository: true })
  const id = crypto.randomUUID()
  const headSha = 'd'.repeat(40)
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => tx.named('test.drift_check')`
      insert into drift_checks (id, org_id, project_id, repository_id, pr_number, head_sha, base_ref, status, stale_from, github_error, repository_private, delivery_id)
      values (${id}, ${tx.orgId}, ${p.projectId}, ${p.repoId}, 7, ${headSha}, 'main', 'stale', 'queued', 'github_unavailable', true, 'delivery-a')`,
    { userId: ctx.members.A.owner.userId },
  )
  return { projectId: p.projectId, id, ids: [...p.ids, id, headSha] }
}

/** A fixture of a route that names A's drift check (or its project). */
function driftCheckFixture(make: (d: { projectId: string; id: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const d = await aDriftCheck(ctx)
      const input = make(d, ctx)
      return { input, ids: d.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SAG-08: a check against code of A's spec with one status proposal (its evidence a secret of A's). */
async function aStatusProposal(ctx: TwoOrgContext): Promise<{ jobId: string; proposalId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const jobId = crypto.randomUUID()
  const proposalId = crypto.randomUUID()
  const evidence = 'A secret evidence line about the code'
  const item = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const made = await createWorkItem(tx, wctx, { userId: owner, source: 'person' }, p.projectId, { title: 'A secret checked item', specId: p.specId })
      await tx.named('test.check_job')`
        insert into agent_jobs (id, org_id, project_id, spec_id, kind, source, requested_by, status, base_versions, max_cost_usd, base_commit, finished_at)
        values (${jobId}, ${tx.orgId}, ${p.projectId}, ${p.specId}, 'check_against_code', 'person', ${owner}, 'succeeded', '[]'::jsonb, 1, ${'a'.repeat(40)}, now())`
      await tx.named('test.status_proposal')`
        insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit)
        values (${proposalId}, ${tx.orgId}, ${jobId}, ${made.id}, ${made.version}, 'done', 'done', ${evidence}, ${'a'.repeat(40)})`
      return made
    },
    { userId: owner },
  )
  return { jobId, proposalId, ids: [...p.ids, jobId, proposalId, item.id, evidence, 'A secret checked item'] }
}

/** A fixture of a route that names A's status proposal (or its job) in its path. */
function statusProposalFixture(make: (r: { jobId: string; proposalId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aStatusProposal(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-10: two work items of A's project (the second waits for the first) and a thread link on the first. */
async function aWorkItem(ctx: TwoOrgContext): Promise<{ key: string; otherKey: string; linkId: string; projectId: string; documentId: string; contextLinkId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const actor = { userId: owner, source: 'person' as const }
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const first = await createWorkItem(tx, wctx, actor, p.projectId, { title: 'A secret work item', specId: p.specId, description: { purpose: 'A secret purpose' } })
      const second = await createWorkItem(tx, wctx, actor, p.projectId, { title: 'A secret second item' })
      await addDependency(tx, wctx, actor, second.id, first.id)
      const { link } = await addLink(tx, wctx, actor, first.id, { kind: 'thread', workspaceId: crypto.randomUUID(), threadId: crypto.randomUUID() })
      // WI-3: a Context link to A's document
      const documentId = p.documentIds[0] as string
      const context = await addContext(tx, wctx, { audit: ctx.world.deps.auditSink }, actor, first.id, { kind: 'document', targetId: documentId }, { knowledgeEnabled: true })
      const key = `${p.key}-${first.number}`
      const otherKey = `${p.key}-${second.number}`
      return {
        key,
        otherKey,
        linkId: link.id,
        projectId: p.projectId,
        documentId,
        contextLinkId: context.link.id,
        ids: [...p.ids, first.id, second.id, key, otherKey, link.id, context.link.id, 'A secret work item', 'A secret purpose'],
      }
    },
    { userId: owner },
  )
}

/** A fixture of a route that names A's work item (by key) in its path. */
/** #1865: what a coding agent changed on an item of A, and the line of A's history about it. */
function programWorkFixture(body?: Record<string, unknown>): ReturnType<typeof workItemFixture> {
  return {
    setup: async (ctx) => {
      const i = await aWorkItem(ctx)
      const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
      const agent = { userId: ctx.members.A.owner.userId, source: 'mcp' as const, clientName: 'A secret client' }
      const entryId = await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          const made = await createWorkItem(tx, wctx, agent, i.projectId, { title: 'A secret item of an agent' })
          const [line] = await tx.named('test.program_line')<{ id: string }>`select id::text as id from spec_activity where org_id = ${tx.orgId} and object_id = ${made.id}`
          return line!.id
        },
        { userId: ctx.members.A.owner.userId },
      )
      const input = { params: { orgId: A(ctx), projectId: i.projectId, entryId }, ...(body ? { body } : {}) }
      return { input, ids: [...i.ids, 'A secret item of an agent', 'A secret client'], mixed: underB(ctx, input) }
    },
  }
}

function workItemFixture(make: (i: { key: string; otherKey: string; linkId: string; projectId: string; documentId: string; contextLinkId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const i = await aWorkItem(ctx)
      const input = make(i, ctx)
      return { input, ids: i.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-11: a phase and a shared view of A's project, and a "My work" view of A's owner. */
async function aViewAndPhase(ctx: TwoOrgContext): Promise<{ projectId: string; phaseId: string; viewId: string; myWorkViewId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  const actor = { userId: owner, source: 'person' as const }
  return ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const phase = await createPhase(tx, wctx, actor, p.projectId, { name: 'A secret phase' })
      const view = await createView(tx, wctx, actor, p.projectId, { name: 'A secret view', kind: 'board', query: { label: ['a-secret-label'] }, shared: true })
      const mine = await createView(tx, wctx, actor, null, { name: 'A secret my work view', kind: 'table', query: {} })
      return { projectId: p.projectId, phaseId: phase.id, viewId: view.id, myWorkViewId: mine.id, ids: [...p.ids, phase.id, view.id, mine.id, 'A secret phase', 'A secret view', 'a-secret-label', 'A secret my work view'] }
    },
    { userId: owner },
  )
}

/** A fixture of a route that names A's phase or view in its path. */
function viewFixture(make: (v: { projectId: string; phaseId: string; viewId: string; myWorkViewId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const v = await aViewAndPhase(ctx)
      const input = make(v, ctx)
      return { input, ids: v.ids, mixed: underB(ctx, input) }
    },
  }
}

/**
 * HND-02: a cloud run of A's work item in A's workspace (the row written as `createCloudRun` would, `running` with a
 * thread), so B's calls name A's run, item, workspace and thread.
 */
async function aCloudRun(ctx: TwoOrgContext): Promise<{ id: string; filmId: string; key: string; workspaceId: string; repoId: string; ids: string[] }> {
  const i = await aWorkItem(ctx)
  const ws = await aWorkspace(ctx)
  const id = Bun.randomUUIDv7()
  const threadId = `a-secret-thread-${++n}`
  const rows = await ctx.world.t.admin<{ id: string; projectId: string }[]>`
    select w.id, w.project_id as "projectId" from work_items w join spec_projects p on p.id = w.project_id
    where w.org_id = ${ctx.orgA.id} and p.key || '-' || w.number = ${i.key}`
  const item = rows[0] as { id: string; projectId: string }
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, thread_id, runner_project_id, created_at, started_at, updated_at)
    values (${id}, ${ctx.orgA.id}, ${item.projectId}, ${item.id}, ${ws.id}, ${ws.repoId}, ${ctx.members.A.owner.userId}, 5, 'running', ${threadId}, 'a-secret-runner-project', ${now}, ${now}, ${now})`
  // CWK-2: a second round, so that its steps and what was asked for are read too
  const asked = `a-secret-change-${n}`
  const did = `a-secret-summary-${n}`
  await ctx.world.t.admin`update work_item_runs set round = 2 where id = ${id}`
  await ctx.world.t.admin`insert into work_item_run_steps (org_id, run_id, round, step, state, summary) values (${ctx.orgA.id}, ${id}, 1, 'build', 'done', ${did}), (${ctx.orgA.id}, ${id}, 2, 'build', 'running', null)`
  const saw = `a-secret-sentence-${n}`
  await ctx.world.t.admin`insert into work_item_run_tries (org_id, run_id, round, time, state, kind, lines, tried_at) values (${ctx.orgA.id}, ${id}, 1, 1, 'tried', 'web', ${[{ line: 1, text: 'It works', result: 'holds', sentence: saw }]}::jsonb, ${now})`
  const found = `a-secret-finding-${n}`
  await ctx.world.t.admin`insert into work_item_run_steps (org_id, run_id, round, step, state, left_over) values (${ctx.orgA.id}, ${id}, 2, 'check', 'failed', ${{ at: now.toISOString(), lines: [{ weight: 'stops', text: found }] }}::jsonb)`
  await ctx.world.t.admin`insert into work_item_run_changes (org_id, run_id, round, text, asked_by, created_at) values (${ctx.orgA.id}, ${id}, 2, ${asked}, ${ctx.members.A.owner.userId}, ${now})`
  // CWK-5: the film of the try, with a picture
  const [filmId, video, picture] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const pressed = `a-secret-button-${n}`
  for (const [object, cls, type] of [[video, 'run_film', 'video/webm'], [picture, 'run_film_picture', 'image/jpeg']] as const) await ctx.world.t.admin`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, owner_ref, created_at, ready_at)
    values (${object}, ${ctx.orgA.id}, ${cls}, 'objects', ${`orgs/${ctx.orgA.id}/${cls}/${object}`}, 'a-secret-file', ${type}, 10, 'ready', ${`run_film:${filmId}`}, ${now}, ${now})`
  await ctx.world.t.admin`insert into work_item_run_films (id, org_id, run_id, round, time, tried_at, width, height, seconds, video_bytes, video_sha256, video_id, steps, picture_token, created_at, arrived_at)
    values (${filmId}, ${ctx.orgA.id}, ${id}, 1, 1, ${now}, 1280, 720, 60, 10, ${'0'.repeat(64)}, ${video}, ${[{ second: 1, did: 'click', what: pressed }]}::jsonb, ${`a-secret-token-${id}`}, ${now}, ${now})`
  await ctx.world.t.admin`insert into work_item_run_film_pictures (org_id, film_id, place, line, picture_id) values (${ctx.orgA.id}, ${filmId}, 0, 1, ${picture})`
  return { id, filmId, key: i.key, workspaceId: ws.id, repoId: ws.repoId, ids: [...i.ids, id, ws.id, ws.name, ws.fullName, threadId, asked, did, saw, found, filmId, video, picture, pressed] }
}

/** A fixture of a route that names A's cloud run (or its item) in its path. */
function cloudRunFixture(make: (r: { id: string; filmId: string; key: string; workspaceId: string; repoId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aCloudRun(ctx)
      const input = make(r, ctx)
      return { input, ids: r.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-05: a thread on A's document (on the whole document, so no live document is needed) with its first comment. */
async function aCommentThread(ctx: TwoOrgContext): Promise<{ documentId: string; threadId: string; commentId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const noop = { inc() {} }
  const env: CommentsEnv = {
    db: ctx.world.t.db,
    events: { audit: ctx.world.deps.auditSink },
    now: () => ctx.world.clock.now,
    metrics: { created: noop, orphaned: noop, refused: noop },
    logger: ctx.world.deps.logger,
  }
  const view = await createThread(env, { userId: ctx.members.A.owner.userId, source: 'person' }, ctx.orgA.id, p.documentIds[0] as string, {
    anchor: { type: 'document' },
    body: 'A secret comment',
  })
  const commentId = view.comments[0]!.id
  return { documentId: p.documentIds[0] as string, threadId: view.id, commentId, ids: [...p.ids, view.id, commentId, 'A secret comment'] }
}

/** SPC-17: a ready image of A's document (its row only; the file is not needed to be refused), with the project's ids. */
async function anAttachment(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const id = Bun.randomUUIDv7()
  const name = `a-secret-image-${++n}.png`
  const documentId = p.documentIds[0] as string
  await ctx.world.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, width, height, created_by, ready_at)
    values (${id}, ${ctx.orgA.id}, ${p.projectId}, 'document', ${documentId}, ${documentId}, ${name}, 'image/png', 1024, ${createHash('sha256').update(name).digest('hex')},
            'ready', 10, 10, ${ctx.members.A.owner.userId}, now())`
  return { id, ids: [...p.ids, id, name] }
}

/** A fixture of a route that names A's attachment in its path. */
function attachmentFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const a = await anAttachment(ctx)
      return { input: { params: { orgId: A(ctx), attachmentId: a.id } }, ids: a.ids, mixed: { params: { orgId: B(ctx), attachmentId: a.id } } }
    },
  }
}

/** SGN-3: a Word file A's owner asked for, with its name (the title of A's document). */
function documentFileFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const id = Bun.randomUUIDv7()
      const name = `a-secret-file-${++n}.docx`
      await ctx.world.t.admin`
        insert into spec_document_files (id, org_id, project_id, document_id, request, status, object_id, file_name, size_bytes, documents, requested_by, expires_at)
        values (${id}, ${ctx.orgA.id}, ${p.projectId}, ${p.documentIds[0] as string}, ${{ format: 'docx', include: [], timeZone: 'UTC', of: { documentId: p.documentIds[0] } }}::jsonb, 'ready', ${Bun.randomUUIDv7()}, ${name}, 10, 1,
                ${ctx.members.A.owner.userId}, now() + interval '7 days')`
      return { input: { params: { orgId: A(ctx), fileId: id } }, ids: [...p.ids, id, name], mixed: { params: { orgId: B(ctx), fileId: id } } }
    },
  }
}

/** SGN-3: A's Word template, by its name. */
function wordTemplateFixture(input: { query?: Record<string, string> } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const name = `a-secret-template-${++n}.dotx`
      await ctx.world.t.admin`
        insert into org_word_templates (org_id, object_id, name, found, updated_by) values (${ctx.orgA.id}, ${Bun.randomUUIDv7()}, ${name}, ${{ styles: 1, missingStyles: [], header: false, footer: false, pictures: 0 }}::jsonb, ${ctx.members.A.owner.userId})
        on conflict (org_id) do update set name = excluded.name`
      return { input: { params: { orgId: A(ctx) }, ...input }, ids: [name] }
    },
  }
}

/** A fixture of a route that names A's comment thread, or one of its comments, in its path. */
function commentFixture(make: (c: { documentId: string; threadId: string; commentId: string }, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aCommentThread(ctx)
      const input = make(c, ctx)
      return { input, ids: c.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-06: a named version of A's document (its id, its name and the hash of its Markdown), with the project's ids. */
async function aVersion(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const name = `A secret version ${p.key}`
  const v = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) => writeDocumentVersion(tx, p.documentIds[0] as string, { kind: 'named', name, createdBy: owner }, { audit: ctx.world.deps.auditSink, maxDocumentBytes: 524_288 }),
    { userId: owner },
  )
  return { id: v.versionId, ids: [...p.ids, v.versionId, name] }
}

function versionFixture(make: (versionId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const v = await aVersion(ctx)
      const input = make(v.id, ctx)
      return { input, ids: v.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-13: an export A's owner made of A's project to its connected repository (failed, so it holds no lock), with the ids. */
async function aSpecExport(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx, { repository: true })
  const owner = ctx.members.A.owner.userId
  const id = crypto.randomUUID()
  const branch = `nexgile/specs/${p.key.toLowerCase()}-a-secret-branch`
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      await insertExport(tx, { id, projectId: p.projectId, repositoryId: p.connectionId as string, specIds: [p.specId], includeProjectDocuments: false, includeKnowledge: false, overwriteRepositoryChanges: false, title: null, baseBranch: 'main', createdBy: owner, at: new Date(ctx.world.clock.now) })
      await updateExport(tx, id, { status: 'failed', branch, error: 'repository_changed', errorDetails: { paths: [`.nexgile/specs/${p.slug}/requirements.md`] } })
    },
    { userId: owner },
  )
  return { id, ids: [...p.ids, id, branch] }
}

function exportFixture(make: (exportId: string, ctx: TwoOrgContext) => { params: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const e = await aSpecExport(ctx)
      const input = make(e.id, ctx)
      return { input, ids: e.ids, mixed: underB(ctx, input) }
    },
  }
}

/** SPC-13: an import preview A's owner made from A's connected repository (a conflicting file), with the ids. */
async function aSpecImport(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const p = await aSpecProject(ctx, { repository: true })
  const owner = ctx.members.A.owner.userId
  const id = crypto.randomUUID()
  const path = `.nexgile/specs/${p.slug}/requirements.md`
  await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    (tx) =>
      insertImport(tx, {
        id,
        projectId: p.projectId,
        repositoryId: p.connectionId as string,
        ref: 'main',
        commitSha: 'a'.repeat(40),
        plan: [{ path, status: 'conflict', reason: null, spec: p.slug, kind: 'requirements', documentId: null, revision: 1, blobSha: 'b'.repeat(40), chunks: [{ kind: 'conflict', mine: 'A secret line here\n', theirs: 'A secret line there\n', base: null }], approvals: [] }],
        createdBy: owner,
        at: new Date(ctx.world.clock.now),
      }),
    { userId: owner },
  )
  return { id, ids: [...p.ids, id, 'A secret line there'] }
}

function importFixture(make: (importId: string, ctx: TwoOrgContext) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const i = await aSpecImport(ctx)
      const input = make(i.id, ctx)
      return { input, ids: i.ids, mixed: underB(ctx, input) }
    },
  }
}

const A = (ctx: TwoOrgContext) => ctx.orgA.id
const B = (ctx: TwoOrgContext) => ctx.orgB.id

/** PLT-17: an upload A's owner started (a `dev_demo` object, still `pending`), through the world's ObjectsService. */
async function aObject(ctx: TwoOrgContext): Promise<string> {
  const owner = ctx.members.A.owner
  const r = await ctx.world.t.db.withOrg(A(ctx), (tx) =>
    ctx.world.deps.objects.createUpload(tx, {
      orgId: A(ctx),
      class: 'dev_demo',
      fileName: 'a-only.txt',
      contentType: 'text/plain',
      sizeBytes: 5,
      sha256: createHash('sha256').update('hello').digest('hex'),
      createdBy: owner.userId,
    }),
  )
  return r.object.id
}

/**
 * WEB-14: a running workspace of A (rows as aWorkspace writes them, then `running`) with an upload transfer of A's owner
 * (row written directly, as the create route would after `createUpload`), and their ids.
 */
async function aTransfer(ctx: TwoOrgContext): Promise<{ workspaceId: string; transferId: string; fileName: string }> {
  const ws = await aWorkspace(ctx)
  await ctx.world.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws.id}`
  const transferId = Bun.randomUUIDv7()
  const fileName = `a-only-dataset-${++n}.csv`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into file_transfers (id, org_id, workspace_id, direction, object_id, requested_by, file_name, size_bytes, sha256, state, created_at, expires_at)
    values (${transferId}, ${A(ctx)}, ${ws.id}, 'upload', null, ${ctx.members.A.owner.userId}, ${fileName}, 94371840,
      decode(${createHash('sha256').update(fileName).digest('hex')}, 'hex'), 'awaiting_upload', ${now}, ${new Date(now.getTime() + 86_400_000)})`
  return { workspaceId: ws.id, transferId, fileName }
}

/**
 * WEB-16: a sign-in A's owner started for a source of an A workspace (as the runner records it), and its state. Each
 * call of the callback consumes one, so `setup` makes a new one every time.
 */
async function aSourceSignIn(ctx: TwoOrgContext): Promise<{ workspaceId: string; state: string; slug: string }> {
  const ws = await aWorkspace(ctx)
  const state = `iso-state-${++n}-${Math.random().toString(36).slice(2)}`
  const slug = `a-private-source-${n}`
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.admin`
    insert into source_sign_ins (state_hash, org_id, workspace_id, user_id, flow_id, source_slug, created_at, expires_at)
    values (${createHash('sha256').update(state).digest()}, ${A(ctx)}, ${ws.id}, ${ctx.members.A.owner.userId}, ${`iso-flow-${n}`}, ${slug}, ${now}, ${new Date(now.getTime() + 300_000)})`
  return { workspaceId: ws.id, state, slug }
}

/** PLT-12: an in-app notification of A's owner in A (a new member joined), and its id. */
/** A day near the world's clock, YYYY-MM-DD. */
function usageDay(ctx: TwoOrgContext, offsetDays: number): string {
  return new Date(ctx.world.clock.now + offsetDays * 86_400_000).toISOString().slice(0, 10)
}

/** A usage rollup of A for one of A's workspaces (PLT-11); its workspace id, which must never reach B. */
async function aUsageRow(ctx: TwoOrgContext): Promise<string> {
  const ws = Bun.randomUUIDv7()
  const day = usageDay(ctx, 0)
  await ctx.world.t.admin`insert into usage_daily (org_id, day, meter, dimension_key, quantity) values
    (${A(ctx)}, ${day}::date, 'runner.seconds', '', 60), (${A(ctx)}, ${day}::date, 'runner.seconds', ${`workspaceId=${ws}`}, 60)
    on conflict (org_id, day, meter, dimension_key, slot) do update set quantity = usage_daily.quantity + 60`
  return ws
}

/** CTL-1: an exception from the budgets of A, for A's viewer. */
async function aBudget(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  await ctx.world.t.admin`delete from spend_budgets where org_id = ${A(ctx)}`
  await ctx.world.t.admin`insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd) values (${A(ctx)}, ${id}, 'person', ${ctx.members.A.viewer.userId}, 'all', 'month', 5000000)`
  return id
}

/** CTL-2: a budget that a group of A shares, whose owner is A's owner, a person of it who is in a second group too, and what they used. */
async function aGroupBudget(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const [org, userId] = [A(ctx), ctx.members.A.viewer.userId]
  await admin`delete from spend_group_budgets where org_id = ${org}`
  const [groupId, otherId, budgetId, name, other] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), `A secret group ${++n}`, `Another secret group ${++n}`]
  await admin`insert into org_groups (id, org_id, name, description, created_by) values (${groupId}, ${org}, ${name}, '', ${userId}), (${otherId}, ${org}, ${other}, '', ${userId})`
  await admin`insert into org_group_members (org_id, group_id, user_id, added_by) values (${org}, ${groupId}, ${userId}, ${userId}), (${org}, ${otherId}, ${userId}, ${userId})`
  await admin`insert into spend_group_budgets (org_id, id, group_id, share, work, period, amount_microusd, owner_user_id) values (${org}, ${budgetId}, ${groupId}, 'shared', 'all', 'month', 5000000, ${ctx.members.A.owner.userId})`
  await admin`insert into spend_groups (org_id, id, name, from_directory) values (${org}, ${groupId}, ${name}, false) on conflict do nothing`
  await admin`insert into spend_entries (org_id, key, at, user_id, group_id, work, model, connection_kind, microusd)
    values (${org}, ${budgetId}, ${new Date(ctx.world.clock.now)}, ${userId}, ${groupId}, 'chat', 'a-model', 'byok', 1000000)`
  return { budgetId, groupId, otherId, userId, ids: [budgetId, groupId, otherId, name, other] }
}

/** CTL-2: A's viewer asks for more of what their group shares, and says why. */
async function aBudgetRequest(ctx: TwoOrgContext) {
  const { groupId, budgetId, userId, ids } = await aGroupBudget(ctx)
  const [requestId, reason, now] = [Bun.randomUUIDv7(), `a secret reason ${++n}`, new Date(ctx.world.clock.now)]
  const end = new Date(now.getTime() + 3_600_000)
  await ctx.world.t.admin`insert into spend_requests (org_id, id, user_id, scope, group_id, budget_id, work, period, period_start, period_end, amount_microusd, until_at, reason, created_at)
    values (${A(ctx)}, ${requestId}, ${userId}, 'group', ${groupId}, ${budgetId}, 'all', 'month', ${now}, ${end}, 1000000, ${end}, ${reason}, ${now})`
  return { requestId, ids: [...ids, requestId, reason] }
}

/** What A's owner used in a chat of a workspace of A, with the name of the chat (CTL-12). */
async function anOwnUse(ctx: TwoOrgContext) {
  const ws = await aWorkspace(ctx)
  const { userId } = ctx.members.A.owner
  const [sessionId, title, at] = [`session-of-a-${++n}`, `A secret chat ${n}`, new Date(ctx.world.clock.now)]
  await ctx.world.t.admin`insert into spend_entries (org_id, key, at, user_id, workspace_id, session_id, work, model, connection_kind, microusd)
    values (${A(ctx)}, ${sessionId}, ${at}, ${userId}, ${ws.id}, ${sessionId}, 'chat', ${`model-of-a-${n}`}, 'byok', 1000000)`
  await ctx.world.t.admin`insert into spend_places (org_id, user_id, workspace_id, session_id, title, at) values (${A(ctx)}, ${userId}, ${ws.id}, ${sessionId}, ${title}, ${at})`
  await ctx.world.t.admin`insert into spend_buckets (org_id, subject, at, work, slot, microusd) values (${A(ctx)}, ${`user:${userId}`}, ${new Date(Math.floor(at.getTime() / 900_000) * 900_000)}, 'chat', 0, 1000000)
    on conflict (org_id, subject, at, work, slot) do update set microusd = spend_buckets.microusd + 1000000`
  return { workspaceId: ws.id, sessionId, userId, ids: [ws.id, ws.name, sessionId, title, `model-of-a-${n}`] }
}

/** An own role of A (CTL-3) that its viewer has. */
async function anOwnRole(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const [roleId, grantId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `A secret role ${++n}`]
  await admin`delete from org_roles where org_id = ${A(ctx)}`
  await admin`insert into org_roles (org_id, id, name, description, rights, known) values (${A(ctx)}, ${roleId}, ${name}, 'what a secret role of A is for', '{audit.read}', '{audit.read}')`
  await admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A(ctx)}, ${grantId}, ${roleId}, ${ctx.members.A.viewer.userId})`
  return { roleId, grantId, ids: [roleId, grantId, name, 'what a secret role of A is for'] }
}

/** A set of rules of A with a name and rules that nobody else may read, given to a repository of A. */
async function aRuleSet(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const { repoId: repositoryId } = await aInstallation(ctx)
  const [setId, placeId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `A secret set ${++n}`]
  await admin`delete from org_rule_sets where org_id = ${A(ctx)}`
  await admin`insert into org_rule_sets (org_id, id, name, description, rules) values (${A(ctx)}, ${setId}, ${name}, 'what a secret set of A is for', '{"threadsAtOnce": 3}')`
  await admin`insert into org_rule_set_places (org_id, id, set_id, repository_id) values (${A(ctx)}, ${placeId}, ${setId}, ${repositoryId})`
  return { setId, placeId, repositoryId, ids: [setId, placeId, name, 'what a secret set of A is for'] }
}

/** A person's own secret in A, for one of its workspaces and that one's repository. */
async function aPersonalSecret(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const { id: workspaceId, repoId: repositoryId } = await aWorkspace(ctx)
  const [secretId, name, now] = [Bun.randomUUIDv7(), `ISO_OWN_${++n}`, new Date(ctx.world.clock.now)]
  await admin`delete from personal_secrets where org_id = ${A(ctx)}`
  await admin`insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, created_at, updated_at) values (${A(ctx)}, ${secretId}, ${ctx.members.A.owner.userId}, ${name}, '\\x01'::bytea, 1, false, ${now}, ${now})`
  await admin`insert into personal_secret_places (org_id, secret_id, workspace_id) values (${A(ctx)}, ${secretId}, ${workspaceId})`
  await admin`insert into personal_secret_places (org_id, secret_id, repository_id) values (${A(ctx)}, ${secretId}, ${repositoryId})`
  await admin`insert into personal_secret_rules (org_id, allowed, names, wins, updated_at) values (${A(ctx)}, true, '["ISO_OWN_*"]', 'person', ${now}) on conflict (org_id) do nothing`
  return { secretId, name, workspaceId, repositoryId, ids: [secretId, name, workspaceId, repositoryId, 'ISO_OWN_*'] }
}

/** The key of A in its own cloud account, which nothing lies under yet. */
async function aCustomerKey(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const settings = { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/a-secret-key-role', key: 'arn:aws:kms:eu-central-1:123456789012:key/0000feed-0000-4000-8000-00000000feed' }
  await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.customer_keys', '{"enabled": true, "percent": 100}'::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await admin`delete from org_customer_keys where org_id = ${A(ctx)}`
  await admin`insert into org_customer_keys (org_id, id, settings) values (${A(ctx)}, ${Bun.randomUUIDv7()}, ${settings}::jsonb)`
  return { settings, ids: [settings.role, settings.key] }
}

/** A sign-in of A to a cloud account, for one of its repositories. */
async function aCloudSignIn(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const { repoId: repositoryId } = await aInstallation(ctx)
  const [signInId, name, role] = [Bun.randomUUIDv7(), `a-secret-sign-in-${++n}`, 'arn:aws:iam::123456789012:role/a-secret-role']
  await admin`delete from cloud_sign_ins where org_id = ${A(ctx)}`
  await admin`insert into cloud_sign_ins (org_id, id, name, settings, audience) values (${A(ctx)}, ${signInId}, ${name}, ${{ cloud: 'aws', role, region: '' }}::jsonb, 'a-secret-audience')`
  await admin`insert into cloud_sign_in_places (org_id, sign_in_id, repository_id) values (${A(ctx)}, ${signInId}, ${repositoryId})`
  return { signInId, repositoryId, ids: [signInId, name, role, 'a-secret-audience'] }
}

/** CTL-14: a plugin of A that is used, out of a file, its bundle and a marketplace of A that waits. */
async function anOrgPlugin(ctx: TwoOrgContext) {
  const { admin, db } = ctx.world.t
  const owner = ctx.members.A.owner
  await admin`delete from org_plugins where org_id = ${A(ctx)}`
  await admin`delete from org_plugin_marketplaces where org_id = ${A(ctx)}`
  const [name, marketplaceId, market] = [`a-secret-plugin-${++n}`, Bun.randomUUIDv7(), `https://github.com/a-secret-company/plugins-${n}`]
  const tar = packPluginBundle(name, [
    { path: '.claude-plugin/plugin.json', bytes: new TextEncoder().encode(JSON.stringify({ name, description: 'A secret plugin of A', version: '1.0.0' })), executable: false },
    { path: 'commands/secret.md', bytes: new TextEncoder().encode('Only A knows this.\n'), executable: false },
  ])
  const env = orgPluginsEnv(ctx.world.deps)
  const actor = { userId: owner.userId, personId: owner.userId, ip: null, userAgent: null, requestId: null, allows: 'yes' as const }
  const { plugin: { id: pluginId } } = await addPluginFile(env, A(ctx), actor, tar, 'plugin.tar')
  await db.withOrg(A(ctx), (tx) => updateOrgPlugin(env, tx, actor, pluginId, { standing: 'everybody', use: 1, expectedVersion: 1 }), { name: 'test.take' })
  await admin`insert into org_plugin_marketplaces (org_id, id, address, place, name) values (${A(ctx)}, ${marketplaceId}, ${market}, ${market}, 'a-secret-marketplace')`
  return { pluginId, marketplaceId, name, ids: [pluginId, marketplaceId, name, market] }
}
/** One plugin, or the marketplace, of A, asked for in its own organisation and in B. */
const ofOrgPlugin = (more: Omit<FixtureRequest, 'params'> = {}, of: 'pluginId' | 'marketplaceId' = 'pluginId', expect?: number): IsolationFixture => ({
  setup: async (ctx) => {
    const made = await anOrgPlugin(ctx)
    return { input: { params: { orgId: A(ctx), [of]: made[of] }, ...more }, ids: made.ids, mixed: { params: { orgId: B(ctx), [of]: made[of] }, ...more }, ...(expect && { expect }) }
  },
})
const newOrgPlugin = (more: Omit<FixtureRequest, 'params'>): IsolationFixture => ({ setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, ...more }, ids: (await anOrgPlugin(ctx)).ids }) })

/** A rule for messages of A, decided by a service of its own, in a set of rules, and one thing that it found. */
async function aMessageRule(ctx: TwoOrgContext) {
  const { admin, db } = ctx.world.t
  const { setId } = await aRuleSet(ctx)
  const [ruleId, hitId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `A secret rule ${++n}`]
  const url = 'https://check.a-secret-host.test/'
  const secret = await db.withOrg(A(ctx), async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'message-rule-secret', id: ruleId }, 'whsec_c2VjcmV0')), { name: 'test.seal' })
  await admin`delete from org_message_rules where org_id = ${A(ctx)}`
  await admin`delete from org_message_rules_for_all where org_id = ${A(ctx)}`
  await admin`
    insert into org_message_rules (org_id, id, name, what, set_id, secret_encrypted, secret_ends)
    values (${A(ctx)}, ${ruleId}, ${name}, ${{ kind: 'service', url, seconds: 1, away: 'go_on', everywhere: false }}::jsonb, ${setId}, ${secret}, 'cret')`
  await admin`insert into message_rule_hits (org_id, id, at, rule_id, rule_name, kind, count, outcome, place) values (${A(ctx)}, ${hitId}, now(), ${ruleId}, ${name}, 'service', 1, 'refused', 'message')`
  return { ruleId, setId, hitId, ids: [ruleId, setId, name, url] }
}

/** A's billing customer (PLT-16): its reference must not reach B's members. */
async function aBillingCustomer(ctx: TwoOrgContext): Promise<string> {
  const ref = `fake_cus_iso_${A(ctx).slice(-12)}`
  await ctx.world.t.admin`insert into billing_customers (org_id, provider, customer_ref, billing_email) values (${A(ctx)}, 'fake', ${ref}, 'billing-a@acme.test') on conflict (org_id) do nothing`
  return ref
}

async function aNotification(ctx: TwoOrgContext): Promise<string> {
  const owner = ctx.members.A.owner
  const key = `iso-${crypto.randomUUID()}`
  await ctx.world.t.db.withOrg(A(ctx), (tx) =>
    ctx.world.deps.notifier.notify(tx, {
      type: 'member.joined',
      orgId: A(ctx),
      recipients: [owner.userId],
      payload: { memberId: ctx.members.A.editor.userId, memberName: 'A only', role: 'editor' },
      dedupeKey: key,
    }),
  )
  const rows = await ctx.world.t.admin`select id from notifications where user_id = ${owner.userId} and dedupe_key = ${key}`
  return rows[0]!.id as string
}

/** A device of A's owner that takes messages (EVR-1). */
async function aPushDevice(ctx: TwoOrgContext): Promise<string> {
  const id = Bun.randomUUIDv7()
  const { kid } = await ctx.world.deps.push.keys.current()
  await ctx.world.t.admin`
    insert into push_devices (id, user_id, kid, endpoint_hash, sealed, service, kind, system, browser)
    values (${id}, ${ctx.members.A.owner.userId}, ${kid}, ${new Uint8Array(crypto.getRandomValues(new Uint8Array(32)))}, ${new Uint8Array(64)}, 'test', 'phone', 'android', 'chrome')`
  return id
}

/** A fixture of a route that names A's object in its path. */
function objectFixture(make: (objectId: string, orgId: string) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = await aObject(ctx)
      return { input: make(id, A(ctx)), ids: [id], mixed: make(id, B(ctx)) }
    },
  }
}

/**
 * SAG-02: a knowledge file of A's project (through the upload service, so it is `uploading` with version 1), with the
 * project's ids, the file's id and its name.
 */
async function aKnowledgeFile(ctx: TwoOrgContext): Promise<{ projectId: string; documentId: string; fileId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const name = `a-secret-knowledge-${++n}.md`
  const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
  const out = await ctx.world.t.db.withOrg(
    A(ctx),
    (tx) => createUploads(tx, kctx, ctx.world.deps.objects, { userId: owner }, p.projectId, [{ name, contentType: 'text/markdown', sizeBytes: 5, sha256: createHash('sha256').update('hello').digest('hex') }]),
    { userId: owner },
  )
  const fileId = out.files[0]!.id
  return { projectId: p.projectId, documentId: p.documentIds[0] as string, fileId, ids: [...p.ids, fileId, name, out.uploads[0]!.objectId] }
}

/** A fixture of a route that names A's knowledge file in its path. */
function knowledgeFixture(make: (f: { projectId: string; documentId: string; fileId: string }, orgId: string) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aKnowledgeFile(ctx)
      return { input: make(f, A(ctx)), ids: f.ids, mixed: make(f, B(ctx)) }
    },
  }
}

/** SRC-15: a fixture of a route on A's confidentiality labels: one of A's own, on no file yet. */
function knowledgeLabelFixture(make: (l: { labelId: string; fileId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }, named = false): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aKnowledgeFile(ctx)
      const l = { labelId: Bun.randomUUIDv7(), fileId: f.fileId }
      // no word that a project's own row has too: somebody with a role on a part of a project may read the organisation's labels
      const name = `A secret confidentiality ${++n}`
      await ctx.world.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, added) values (${l.labelId}, ${A(ctx)}, ${name}, 'own', 'search_only', true)`
      // With B's organisation, a route that names no label and no file is B's own: only the others have a mixed request.
      return { input: make(l, A(ctx)), ids: [...f.ids, l.labelId, name], ...(named ? { mixed: make(l, B(ctx)) } : {}) }
    },
  }
}

/** SRC-19: a fixture of a route on what A removed: a file's row in the report, with a document of A that still quotes it. */
function removalFixture(make: (r: { removalId: string }, orgId: string) => { params: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const r = { removalId: Bun.randomUUIDv7(), fileId: Bun.randomUUIDv7() }
      await ctx.world.t.admin`insert into knowledge_removals (id, org_id, project_id, file_id, reason, asked_by, versions, bytes, state, removed_at, places_state)
        values (${r.removalId}, ${A(ctx)}, ${p.projectId}, ${r.fileId}, 'legal', ${ctx.members.A.owner.userId}, 1, 10, 'removed', now(), 'known')`
      await ctx.world.t.admin`insert into knowledge_removal_places (org_id, removal_id, kind, object_id, project_id, document_id, passages, chars, current_text)
        values (${A(ctx)}, ${r.removalId}, 'document', ${p.documentIds[0]!}, ${p.projectId}, ${p.documentIds[0]!}, 1, 60, true)`
      return { input: make(r, A(ctx)), ids: [...p.ids, r.removalId, r.fileId], mixed: make(r, B(ctx)) }
    },
  }
}

/** JSY-5: a fixture of a route on the history A's document had before Nexgile, with an entry taken over and one proposed. */
function pastVersionFixture(make: (v: { documentId: string; proposedId: string; takenId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const v = { documentId: p.documentIds[0] as string, proposedId: Bun.randomUUIDv7(), takenId: Bun.randomUUIDv7() }
      const name = `A secret approver ${++n}`
      for (const [id, state] of [[v.proposedId, 'proposed'], [v.takenId, 'taken_over']] as const) {
        await ctx.world.t.admin`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, version_label, dated_on, approved_by, taken_over_at)
          values (${id}, ${A(ctx)}, ${p.projectId}, ${v.documentId}, ${state}, 'person', '1.0', '2023-03-12', ${name}, ${state === 'proposed' ? null : new Date()})`
      }
      return { input: make(v, A(ctx)), ids: [...p.ids, v.proposedId, v.takenId, name], mixed: make(v, B(ctx)) }
    },
  }
}

/** KB-2: a folder of A's project knowledge holding A's file (the folder's name is a secret of A). */
async function aKnowledgeFolder(ctx: TwoOrgContext): Promise<{ projectId: string; folderId: string; fileId: string; ids: string[] }> {
  const f = await aKnowledgeFile(ctx)
  const owner = ctx.members.A.owner.userId
  const name = `a-secret-folder-${++n}`
  const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
  const folder = await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      const made = await createKnowledgeFolder(tx, kctx, { userId: owner }, f.projectId, { name })
      await updateKnowledgeFile(tx, kctx, { userId: owner }, f.fileId, { folderId: made.id })
      return made
    },
    { userId: owner },
  )
  return { projectId: f.projectId, folderId: folder.id, fileId: f.fileId, ids: [...f.ids, folder.id, name] }
}

/** KB-2: a folder of A's own knowledge (the organisation's), its id and secret name. */
async function anOrgKnowledgeFolder(ctx: TwoOrgContext): Promise<string[]> {
  const owner = ctx.members.A.owner.userId
  const name = `a-secret-org-folder-${++n}`
  const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
  const folder = await ctx.world.t.db.withOrg(A(ctx), (tx) => createKnowledgeFolder(tx, kctx, { userId: owner }, null, { name }), { userId: owner })
  return [folder.id, name]
}

/** A fixture of a route that names A's knowledge folder (or its project) in its path. */
function knowledgeFolderFixture(make: (f: { projectId: string; folderId: string; fileId: string }, orgId: string) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aKnowledgeFolder(ctx)
      return { input: make(f, A(ctx)), ids: f.ids, mixed: make(f, B(ctx)) }
    },
  }
}

/** KNW-2: a folder of A's knowledge that was deleted with its file, and can be brought back. */
function knowledgeDeletionFixture(make: (d: { projectId: string; deletionId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const f = await aKnowledgeFolder(ctx)
      const owner = { userId: ctx.members.A.owner.userId }
      const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
      const deletion = await ctx.world.t.db.withOrg(
        A(ctx),
        async (tx) => {
          const item = { folderId: f.folderId }
          return deleteTogether(tx, kctx, owner, f.projectId, item, (await lookInside(tx, f.projectId, item)).counts, new Date(ctx.world.clock.now))
        },
        owner,
      )
      const d = { projectId: f.projectId, deletionId: deletion.id }
      return { input: make(d, A(ctx)), ids: [...f.ids, deletion.id], mixed: make(d, B(ctx)) }
    },
  }
}

/** SRC-1: a source of A's project (or of A's own files), its secret name, and a file it pushed with a secret id and address. */
async function aKnowledgeSource(ctx: TwoOrgContext, own = false): Promise<{ projectId: string; sourceId: string; fileId: string; externalId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = { userId: ctx.members.A.owner.userId }
  const place = own ? null : p.projectId
  const name = `a-secret-source-${++n}`
  const externalId = `a-secret-original-${n}`
  const url = `https://a-secret-site-${n}.test/original`
  const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
  // the calls before this one left their sources here, and the organisation's own place holds 50 of them
  if (own) await ctx.world.t.admin`delete from knowledge_sources where org_id = ${A(ctx)} and project_id is null`
  const { source, file } = await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      const made = await createKnowledgeSource(tx, kctx, owner, place, { name })
      const pushed = await pushKnowledgeFiles(tx, kctx, ctx.world.deps.objects, owner, place, [{ name: `${externalId}.md`, contentType: 'text/markdown', sizeBytes: 5, sha256: createHash('sha256').update('hello').digest('hex'), source: { sourceId: made.id, externalId, url } }], { now: Date.now() })
      return { source: made, file: pushed.files[0]! }
    },
    owner,
  )
  return { projectId: p.projectId, sourceId: source.id, fileId: file.id, externalId, ids: [...p.ids, source.id, name, file.id, externalId, url] }
}

/** A fixture of a route that names A's knowledge source (or its project, or its file) in its path. */
function knowledgeSourceFixture(make: (s: { projectId: string; sourceId: string; fileId: string; externalId: string }, orgId: string) => { params: Record<string, string>; query?: Record<string, string>; body?: unknown }, connected = false): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aKnowledgeSource(ctx)
      if (connected) await ctx.world.t.admin`update knowledge_sources set kind = 'memory', readers_rule = 'everyone', withdrawal_id = id, withdrawal_asked_at = now() where id = ${s.sourceId}`
      return { input: make(s, A(ctx)), ids: s.ids, mixed: make(s, B(ctx)) }
    },
  }
}

/** SRC-2: a connection of A to a made-up SharePoint, with a secret name, tenant, app, site and credential, and a source that reads through it. */
async function aDocumentConnection(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const s = await aKnowledgeSource(ctx)
  const id = Bun.randomUUIDv7()
  const made = { name: `a-secret-connection-${++n}`, tenant: `a-secret-tenant-${n}.test`, clientId: crypto.randomUUID(), site: `https://a-secret-tenant-${n}.sharepoint.com/sites/a-secret-site`, secret: `a-secret-app-secret-${n}` }
  await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      await insertDocumentConnection(tx, (t, c, plain) => ctx.world.deps.keys.encryptForOrg(t, c, plain), {
        id, kind: 'sharepoint', name: made.name, credential: { secret: made.secret }, expiresAt: null, problem: null, checkedAt: new Date(ctx.world.clock.now), createdBy: ctx.members.A.owner.userId,
        config: { tenant: made.tenant, clientId: made.clientId, credential: 'secret', places: [{ ref: made.site, id: null, name: 'A secret site', access: 'read', writable: false }] },
      })
      await tx.named('test.knowledge.connected')`update knowledge_sources set kind = 'sharepoint', connection_id = ${id} where id = ${s.sourceId} and org_id = ${tx.orgId}`
    },
    { userId: ctx.members.A.owner.userId },
  )
  return { id, ids: [...s.ids, id, ...Object.values(made)] }
}

/** A fixture of a route that names A's connection to a document system. */
function documentConnectionFixture(more: { query?: Record<string, string>; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aDocumentConnection(ctx)
      return { input: { params: { orgId: A(ctx), connectionId: c.id }, ...more }, ids: c.ids, mixed: { params: { orgId: B(ctx), connectionId: c.id }, ...more } }
    },
  }
}

/** A connected system where each of A's people signs in, and what its Owner began there; `state` is in the address that brings them back. */
async function aSystemSignIn(ctx: TwoOrgContext) {
  const { deps, clock, t } = ctx.world
  const [id, k] = [Bun.randomUUIDv7(), ++n]
  const made = { name: `a-secret-system-${k}`, address: `https://a-secret-system-${k}.test/mcp`, issuer: `https://a-secret-login-${k}.test`, clientId: `a-secret-client-${k}` }
  const state = `${A(ctx)}.${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`
  const signInId = Bun.randomUUIDv7()
  const [userId, encrypt] = [ctx.members.A.owner.userId, deps.knowledgeConnections.encryptForOrg]
  await t.db.withOrg(
    A(ctx),
    async (tx) => {
      const metadata = { issuer: made.issuer, authorization_endpoint: `${made.issuer}/authorize`, token_endpoint: `${made.issuer}/token`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] }
      await insertDocumentConnection(tx, encrypt, {
        id, kind: 'mcp', name: made.name, credential: { people: { clientId: made.clientId } }, expiresAt: null, problem: null, checkedAt: new Date(clock.now), createdBy: userId,
        config: { address: made.address, credential: 'people', places: [], signIn: { server: made.issuer, metadata, resource: made.address } },
      })
      await tx.sql`insert into connected_system_sign_ins (org_id, id, state_hash, connection_id, user_id, verifier_encrypted, expires_at) values (${A(ctx)}, ${signInId}, ${createHash('sha256').update(state).digest()},
        ${id}, ${userId}, ${packEncrypted(await encrypt(tx, { label: 'connected-system-sign-in', id: signInId }, 'a-verifier'))}, ${new Date(clock.now + 600_000)})`
    },
    { userId },
  )
  return { id, state, ids: [id, ...Object.values(made)] }
}

/** DOR-1: the page of a chat program that A's owner has open, before they come back from it. */
async function aChatInstall(ctx: TwoOrgContext) {
  const { deps, clock, t } = ctx.world
  const [id, programId, state] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `cc.${A(ctx)}.${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')}`]
  const userId = ctx.members.A.owner.userId
  await t.db.withOrg(
    A(ctx),
    async (tx) => tx.sql`insert into cowork_chat_installs (id, org_id, user_id, kind, way, program_id, state_hash, credential_encrypted, created_at, expires_at) values (${id}, ${A(ctx)}, ${userId}, 'made_up', 'install', ${programId},
      ${createHash('sha256').update(state).digest()}, ${packEncrypted(await deps.keys.encryptForOrg(tx, { label: 'cowork-chat-install', id }, '{}'))}, ${new Date(clock.now)}, ${new Date(clock.now + 600_000)})`,
    { userId },
  )
  return { programId, state }
}

/** KNW-6: a Zoom that A connected, where A's person is signed in, with what they chose for A's project and a meeting that waits for them. */
function arrivingMeetingFixture(build: (m: { projectId: string; connectionId: string; choiceId: string; meetingId: string }) => { params: Record<string, string>; body?: unknown; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { deps, clock, t } = ctx.world
      const p = await aSpecProject(ctx)
      const m = { projectId: p.projectId, connectionId: Bun.randomUUIDv7(), choiceId: Bun.randomUUIDv7(), meetingId: Bun.randomUUIDv7() }
      const [made, userId, now] = [{ place: `a-secret-zoom-${++n}`, words: `a secret word ${n}`, meeting: `A secret meeting ${n}`, stranger: `A Secret Guest ${n}` }, ctx.members.A.owner.userId, new Date(clock.now)]
      const encrypt = deps.knowledgeConnections.encryptForOrg
      await t.db.withOrg(
        A(ctx),
        (tx) =>
          insertDocumentConnection(tx, encrypt, {
            id: m.connectionId, kind: 'zoom_meetings', name: made.place, credential: { people: { clientId: 'a-client', clientSecret: 'a-secret-of-an-app' } }, expiresAt: null, problem: null, checkedAt: now, createdBy: userId, config: { credential: 'people', places: [] },
          }),
        { userId },
      )
      await t.admin`insert into meeting_choices (id, org_id, project_id, connection_id, user_id, kind, name, is_private, agreed_at, created_at) values (${m.choiceId}, ${A(ctx)}, ${m.projectId}, ${m.connectionId}, ${userId}, 'words', ${made.words}, false, ${now}, ${now})`
      await t.admin`insert into meeting_arrivals (id, org_id, project_id, connection_id, user_id, external_id, ref, name, started_at, ended_at, outside_count, outside_names, state, is_private, agreed_at, found_at, changed_at)
        values (${m.meetingId}, ${A(ctx)}, ${m.projectId}, ${m.connectionId}, ${userId}, ${`a-secret-id-${n}`}, '-', ${made.meeting}, ${now}, ${now}, 1, ${`{"${made.stranger}"}`}::text[], 'outside', false, ${now}, ${now}, ${now})`
      const { params, ...rest } = build(m)
      const input = (orgId: string) => ({ params: { orgId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, m.connectionId, m.choiceId, m.meetingId, ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** A system with an MCP server that A connected, with a tool, and A's project whose agent may ask there. */
function connectedSystemFixture(more: (c: { id: string }) => { params?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, id] = [await aSpecProject(ctx), Bun.randomUUIDv7()]
      const made = { name: `a-secret-system-${++n}`, address: `https://a-secret-system-${n}.test/mcp`, token: `a-secret-mcp-token-${n}`, tool: `a_secret_tool_${n}`, title: `A secret tool ${n}` }
      await ctx.world.t.db.withOrg(
        A(ctx),
        async (tx) => {
          await insertDocumentConnection(tx, (t, c, plain) => ctx.world.deps.keys.encryptForOrg(t, c, plain), {
            id, kind: 'mcp', name: made.name, credential: { token: made.token }, expiresAt: null, problem: null, checkedAt: new Date(ctx.world.clock.now), createdBy: ctx.members.A.owner.userId,
            config: { address: made.address, credential: 'token', places: [] },
          })
          await storeTools(tx, id, [{ name: made.tool, title: made.title, description: null, inputSchema: { type: 'object' }, does: 'reads' }], true)
          await setSystem(tx, p.projectId, id, true)
        },
        { userId: ctx.members.A.owner.userId },
      )
      const { params, ...rest } = more({ id })
      const input = (orgId: string) => ({ params: { orgId, projectId: p.projectId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, id, ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** SRC-3.2: a source of A's connection that is copied, with a chosen place, a filter and the numbers of another one, all secret. */
function startedSourceFixture(more: { body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aDocumentConnection(ctx)
      const [placeId, name, folder, runId] = [`a-secret-place-${++n}`, `A secret library ${n}`, `a-secret-folder-id-${n}`, Bun.randomUUIDv7()]
      const sourceId = ((await ctx.world.t.admin`
        update knowledge_sources set place = ${JSON.stringify({ id: placeId, names: [name], url: null })}::text::jsonb, filters = ${JSON.stringify({ leaveOut: [folder] })}::text::jsonb
        where connection_id = ${c.id} returning id`) as Array<{ id: string }>)[0]!.id
      await ctx.world.t.admin`insert into knowledge_sync_runs (id, org_id, source_id, kind, state, started_at, next_step_at, preview, filters, counted_at) values (${runId}, ${A(ctx)}, ${sourceId}, 'full', 'counted', now(), now(), true, '{}'::jsonb, now())`
      return { input: { params: { orgId: A(ctx), sourceId }, ...more }, ids: [...c.ids, placeId, name, folder, runId], mixed: { params: { orgId: B(ctx), sourceId }, ...more } }
    },
  }
}

/** JSY-1.1: a Jira project of A's private Specs project, with a ticket. */
/** DOR-4: a chat program of A with a channel and somebody's linked account. */
async function aChatProgram(ctx: TwoOrgContext): Promise<{ id: string; roomId: string; accountId: string; ids: string[] }> {
  const k = ++n
  const made = { workspace: `A secret chat workspace ${k}`, outside: `TASECRET${k}`, room: `a-secret-channel-${k}`, account: `UASECRET${k}`, name: `A secret colleague ${k}` }
  const at = new Date(ctx.world.clock.now)
  const [id, roomId, accountId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      await saveProgram(tx, (t, c, plain) => ctx.world.deps.keys.encryptForOrg(t, c, plain), {
        id, kind: 'made_up', outsideId: made.outside, name: made.workspace, botName: 'Nexgile', settings: {}, credential: { token: `a-secret-chat-token-${k}` }, by: ctx.members.A.owner.userId, at,
      })
      await tx.named('test.chat.room')`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${roomId}, ${tx.orgId}, ${id}, ${`C${k}`}, ${made.room}, ${at}, ${at})`
      await tx.named('test.chat.account')`
        insert into cowork_chat_accounts (id, org_id, program_id, outside_id, name, user_id, linked_at, created_at, updated_at) values (${accountId}, ${tx.orgId}, ${id}, ${made.account}, ${made.name}, ${ctx.members.A.owner.userId}, ${at}, ${at}, ${at})`
    },
    { userId: ctx.members.A.owner.userId },
  )
  return { id, roomId, accountId, ids: [id, roomId, accountId, ...Object.values(made)] }
}
const chatProgramFixture = (more: (c: Awaited<ReturnType<typeof aChatProgram>>) => Partial<FixtureRequest> = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const c = await aChatProgram(ctx)
    const { params, ...rest } = more(c)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: c.ids, ...(params && { mixed: { params: { orgId: B(ctx), ...params }, ...rest } }) }
  },
})

/** A workstream of A that lives in a channel (AUT-8). */
async function aChatHome(ctx: TwoOrgContext): Promise<{ id: string; roomId: string; workspaceId: string; ids: string[] }> {
  const [c, w] = [await aChatProgram(ctx), await aWorkspace(ctx)]
  const [id, at] = [Bun.randomUUIDv7(), new Date(ctx.world.clock.now)]
  const made = { projectId: `a-secret-workstream-${++n}`, name: `A secret workstream ${n}` }
  await ctx.world.t.db.withOrg(
    A(ctx),
    (tx) => insertHome(tx, { id, programId: c.id, roomId: c.roomId, workspaceId: w.id, ...made, every: 'week', day: 1, at: '09:00', timeZone: 'Europe/London', nextAt: at, wasPrivate: false }, ctx.members.A.owner.userId, at),
    { userId: ctx.members.A.owner.userId },
  )
  return { id, roomId: c.roomId, workspaceId: w.id, ids: [...c.ids, id, w.id, w.name, ...Object.values(made)] }
}
const chatHomeFixture = (more: (c: Awaited<ReturnType<typeof aChatHome>>) => Partial<FixtureRequest> = () => ({})): IsolationFixture => ({
  setup: async (ctx) => {
    const c = await aChatHome(ctx)
    const { params, ...rest } = more(c)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: c.ids, ...(params && { mixed: { params: { orgId: B(ctx), ...params }, ...rest } }) }
  },
})

async function aTracker(ctx: TwoOrgContext): Promise<{ id: string; projectId: string; connectionId: string; ids: string[] }> {
  const f = await aKnowledgeFile(ctx)
  const [id, connectionId, ticketId, k] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), ++n]
  const made = { address: `https://a-secret-jira-${k}.atlassian.net`, key: `ASECRET${k}`, name: `A secret Jira project ${k}`, connection: `a-secret-jira-connection-${k}`, field: `A secret own field ${k}` }
  const now = new Date(ctx.world.clock.now)
  await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      await insertDocumentConnection(tx, (t, c, plain) => ctx.world.deps.keys.encryptForOrg(t, c, plain), {
        id: connectionId, kind: 'jira_cloud', name: made.connection, credential: { token: `a-secret-jira-token-${k}` }, expiresAt: null, problem: null, checkedAt: now, createdBy: ctx.members.A.owner.userId,
        config: { address: made.address, credential: 'token', places: [] },
      })
      await insertTracker(tx, { id, projectId: f.projectId, connectionId, kind: 'jira_cloud', address: made.address, project: { externalId: String(10_000 + k), key: made.key, name: made.name }, createdBy: ctx.members.A.owner.userId, now })
      const shape = JSON.stringify({ types: [], statuses: [], fields: [{ id: 'customfield_1', name: made.field, kind: 'text' }], linkTypes: [], epicField: null, sprintField: null })
      await tx.named('test.trackers.shape')`update tracker_projects set shape = ${shape}::text::jsonb where id = ${id} and org_id = ${tx.orgId}`
      await tx.named('test.trackers.ticket')`
        insert into tracker_items (id, org_id, tracker_id, external_id, key, title, type_id, status_id, type, status, created_on, changed_on, digest, read_at)
        values (${ticketId}, ${tx.orgId}, ${id}, ${k}, ${`${made.key}-1`}, 'A secret ticket', '1', '1', 'Story', 'Open', ${now}, ${now}, decode(md5('x'), 'hex'), ${now})`
    },
    { userId: ctx.members.A.owner.userId },
  )
  return { id, projectId: f.projectId, connectionId, ids: [id, f.projectId, connectionId, ticketId, ...Object.values(made)] }
}

const trackerMapping = (type: string) => ({ types: [{ id: '1', name: type, to: 'story' }], statuses: [], resolutions: [], fields: { acceptance: null, estimate: null, requirement: null }, notChangedSince: null, groupBy: 'epic' })

/** JSY-1.2: a mapping that A keeps as a set. */
async function aMappingSet(ctx: TwoOrgContext): Promise<{ id: string; ids: string[] }> {
  const [id, name, type] = [Bun.randomUUIDv7(), `A secret set ${++n}`, `A secret type ${n}`]
  await ctx.world.t.db.withOrg(A(ctx), (tx) => tx.named('test.trackers.mapping_set')`
    insert into tracker_mappings (id, org_id, name, mapping, saved_by, saved_at)
    values (${id}, ${tx.orgId}, ${name}, ${JSON.stringify(trackerMapping(type))}::text::jsonb, ${ctx.members.A.owner.userId}, ${new Date(ctx.world.clock.now)})`)
  return { id, ids: [id, name, type] }
}

/** A fixture of a route that names A's Jira project. */
function trackerFixture(more: { query?: Record<string, string>; body?: unknown } = {}, make: (t: { id: string; projectId: string; connectionId: string }) => Record<string, string> = (t) => ({ trackerId: t.id })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const t = await aTracker(ctx)
      return { input: { params: { orgId: A(ctx), ...make(t) }, ...more }, ids: t.ids, mixed: { params: { orgId: B(ctx), ...make(t) }, ...more } }
    },
  }
}

/** DSI-5: a file in Figma that A's private Specs project reads, with a frame that was read. */
function figmaFixture(make: (f: { fileId: string; frameId: string; connectionId: string }) => { params?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, c, k] = [await aKnowledgeFile(ctx), await aDocumentConnection(ctx), ++n]
      const [fileId, frameId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const made = { key: `asecretfigmafile${k}`, file: `A secret Figma file ${k}`, frame: `A secret frame ${k}`, text: `a secret label ${k}` }
      await ctx.world.t.db.withOrg(A(ctx), async (tx) => {
        await tx.named('test.figma.file')`
          insert into figma_files (id, org_id, project_id, connection_id, file_key, name, file_version, asked_at) values (${fileId}, ${tx.orgId}, ${p.projectId}, ${c.id}, ${made.key}, ${made.file}, '1', now())`
        await tx.named('test.figma.frame')`
          insert into figma_frames (id, org_id, project_id, file_id, node_id, name, state, version, read_at) values (${frameId}, ${tx.orgId}, ${p.projectId}, ${fileId}, '1:2', ${made.frame}, 'here', 1, now())`
        await tx.named('test.figma.version')`
          insert into figma_frame_versions (frame_id, version, org_id, content, width, height, read_at)
          values (${frameId}, 1, ${tx.orgId}, ${JSON.stringify({ texts: [made.text] })}::text::jsonb, 375, 300, now())`
      })
      const { params, ...rest } = make({ fileId, frameId, connectionId: c.id })
      const input = (orgId: string) => ({ params: { orgId, projectId: p.projectId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, ...c.ids, fileId, frameId, ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** SRC-17: a place that A publishes to, with its credential, A's project that publishes there, and a spec whose page is there. */
function publishingFixture(make: (p: ASpecProject & { targetId: string }) => { params?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, k, at] = [await aSpecProject(ctx), ++n, new Date(ctx.world.clock.now)]
      const [targetId, pageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const owner = ctx.members.A.owner.userId
      const made = { name: `a-secret-place-${k}`, address: `https://a-secret-wiki-${k}.test`, space: `A secret space ${k}`, token: `a-secret-token-${k}`, title: `A secret page ${k}` }
      const place = { kind: 'space', id: '1', key: `SECRET${k}`, name: made.space, url: `${made.address}/display/SECRET${k}`, homepage: null } as const
      await ctx.world.t.db.withOrg(
        A(ctx),
        async (tx) => {
          const config = { address: made.address, credential: 'token', place } as const
          await insertPublishTarget(tx, (t, c, plain) => ctx.world.deps.keys.encryptForOrg(t, c, plain), { id: targetId, kind: 'confluence_datacenter', name: made.name, config, credential: { token: made.token }, expiresAt: null, checkedAt: at, createdBy: owner })
          await storePublishing(tx, p.projectId, { targetId, specs: 'all', timeZone: 'UTC', by: owner, at })
          await markDue(tx, { id: p.specId, projectId: p.projectId }, at)
          await tx.named('test.publishing.page')`
            insert into published_pages (id, org_id, system, external_id, target_id, spec_id, document_id, title, url, revision, approved_at, published_at)
            values (${pageId}, ${tx.orgId}, ${made.address}, ${`${k}`}, ${targetId}, ${p.specId}, ${p.documentIds[0]!}, ${made.title}, ${`${made.address}/pages/${k}`}, 1, ${at}, ${at})`
        },
        { userId: owner },
      )
      const { params, ...rest } = make({ ...p, targetId })
      const input = (orgId: string) => ({ params: { orgId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, targetId, pageId, ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** The export that the fixtures of configuration tables send. */
const CONFIG_FILE = { name: 'limits.csv', content: Buffer.from('CODE;VALUE\nA;1').toString('base64') }

/** DBR-2: a configuration table of A's private Specs project, with one row that was imported. */
function configTableFixture(make: (t: { tableId: string }) => { params?: Record<string, string>; body?: unknown; query?: Record<string, string> } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, k, tableId] = [await aKnowledgeFile(ctx), ++n, Bun.randomUUIDv7()]
      const made = { name: `A secret table ${k}`, system: `A secret system ${k}`, key: `a-secret-key-${k}`, value: `a-secret-limit-${k}` }
      await ctx.world.t.db.withOrg(A(ctx), async (tx) => {
        await tx.named('test.config_table')`insert into config_tables (id, org_id, project_id, name, system, key_columns, version, created_at, updated_at) values (${tableId}, ${tx.orgId}, ${p.projectId}, ${made.name}, ${made.system}, '{CODE}', 1, now(), now())`
        await tx.named('test.config_table.version')`insert into config_table_versions (table_id, version, org_id, taken_on, columns, row_count, imported_at) values (${tableId}, 1, ${tx.orgId}, '2026-01-01', '{CODE,VALUE}', 1, now())`
        await tx.named('test.config_table.row')`insert into config_table_rows (table_id, row_key, org_id, position, cells) values (${tableId}, ${'a'.repeat(64)}, ${tx.orgId}, 1, ${JSON.stringify([made.key, made.value])}::text::jsonb)`
      })
      const { params, ...rest } = make({ tableId })
      const input = (orgId: string) => ({ params: { orgId, projectId: p.projectId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, tableId, ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** DBR-5, DBR-6: a list of feature flags with one flag, or a plan of batch jobs with one job, of A's private Specs project, which has a repository. */
function configListFixture(kind: 'flags' | 'jobs', make: (p: ASpecProject) => { query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, k, tableId] = [await aSpecProject(ctx, { repository: true }), ++n, Bun.randomUUIDv7()]
      const made = { list: `A secret list ${k}`, name: `a-secret-name-${k}`, detail: `a-secret-remark-${k}` }
      const of =
        kind === 'flags'
          ? { live: ['production'], key: ['flag', 'environment'], columns: ['flag', 'environment', 'state', 'since', 'detail'], cells: [made.name, 'production', 'on', '', made.detail], sameSince: '2026-01-01' }
          : { live: [], key: ['job'], columns: ['job', 'starts', 'waits for jobs', 'usual duration (min)', 'remarks'], cells: [made.name, '22:00', '', '5', made.detail], sameSince: null }
      await ctx.world.t.db.withOrg(A(ctx), async (tx) => {
        await tx.named('test.config_list')`insert into config_tables (id, org_id, project_id, name, kind, live_environments, key_columns, version, created_at, updated_at) values (${tableId}, ${tx.orgId}, ${p.projectId}, ${made.list}, ${kind}, ${`{${of.live.map((v) => JSON.stringify(v)).join(',')}}`}::text[], ${`{${of.key.map((v) => JSON.stringify(v)).join(',')}}`}::text[], 1, now(), now())`
        await tx.named('test.config_list.version')`insert into config_table_versions (table_id, version, org_id, taken_on, columns, row_count, imported_at) values (${tableId}, 1, ${tx.orgId}, '2026-01-01', ${`{${of.columns.map((v) => JSON.stringify(v)).join(',')}}`}::text[], 1, now())`
        await tx.named('test.config_list.row')`insert into config_table_rows (table_id, row_key, org_id, position, cells, same_since) values (${tableId}, ${'b'.repeat(64)}, ${tx.orgId}, 1, ${JSON.stringify(of.cells)}::text::jsonb, ${of.sameSince}::date)`
      })
      const input = { params: { orgId: A(ctx), projectId: p.projectId, tableId }, ...make(p) }
      return { input, ids: [...p.ids, tableId, ...Object.values(made)], mixed: underB(ctx, input) }
    },
  }
}

const USAGE_FILE = { name: 'calls.csv', content: Buffer.from('PROGRAM;RUNS\nA;1').toString('base64') }

/** DBR-8: a repository of A's private Specs project that was looked at, with a program that nothing uses and a list that has not seen it. */
function unusedCodeFixture(make: (p: { connectionId: string; listId: string; file: string; name: string }) => { params?: Record<string, string>; body?: unknown; query?: Record<string, string> } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, k, listId] = [await aSpecProject(ctx, { repository: true }), ++n, Bun.randomUUIDv7()]
      const connectionId = p.connectionId as string
      const made = { list: `A secret scheduler ${k}`, name: `ASECRETPROGRAM${k}`, file: `cobol/a-secret-program-${k}.cbl` }
      const found = [{ name: made.name, what: 'program', sort: 'program', in: null, file: made.file, line: 1, lines: 9, why: 'nothing_uses', by: null, whole: true }]
      await ctx.world.t.db.withOrg(A(ctx), async (tx) => {
        await tx.named('test.usage_list')`insert into usage_lists (id, org_id, project_id, name, kind, format, first_day, last_day, entries, entry_count, seen_count, imported_at) values (${listId}, ${tx.orgId}, ${p.projectId}, ${made.list}, 'programs', 'table', '2025-01-01', '2026-02-28', ${JSON.stringify([[made.name, null, 0]])}::text::jsonb, 1, 0, now())`
        await tx.named('test.unused_code')`insert into unused_code_looks (connection_id, org_id, project_id, files, cut, found, found_total, startable, startable_total, named, named_total, said, looked_at) values (${connectionId}, ${tx.orgId}, ${p.projectId}, 1, false, ${JSON.stringify(found)}::text::jsonb, 1, '[]', 0, '[]', 0, ${JSON.stringify({ [listId]: { matched: 1, calls: [0] } })}::text::jsonb, now())`
      })
      const { params, ...rest } = make({ connectionId, listId, file: made.file, name: made.name })
      const input = { params: { orgId: A(ctx), projectId: p.projectId, ...params }, ...rest }
      return { input, ids: [...p.ids, listId, ...Object.values(made)], mixed: underB(ctx, input) }
    },
  }
}

/** DBR-10: a program without source of A's private Specs project, with a screen, a value that was tried and a note. */
function lostProgramFixture(make: (t: { programId: string; screenId: string; tryId: string; noteId: string }) => { params?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [p, k] = [await aKnowledgeFile(ctx), ++n]
      const t = { programId: Bun.randomUUIDv7(), screenId: Bun.randomUUIDv7(), tryId: Bun.randomUUIDv7(), noteId: Bun.randomUUIDv7() }
      const made = { program: `A secret program ${k}`, screen: `A secret screen ${k}`, field: `A secret field ${k}`, answer: `A secret answer ${k}`, note: `A secret note ${k}` }
      const entry = { fields: [{ name: made.field, kind: 'text', maxLength: null, options: [] }], buttons: [], messages: [] }
      await ctx.world.t.db.withOrg(A(ctx), async (tx) => {
        await tx.named('test.lost_program')`insert into lost_programs (id, org_id, project_id, name, kind, screen_number, created_at, updated_at) values (${t.programId}, ${tx.orgId}, ${p.projectId}, ${made.program}, 'pictures', 1, now(), now())`
        await tx.named('test.lost_program.screen')`insert into lost_program_screens (id, org_id, project_id, program_id, number, name, name_key, entry, waits, by_agent, created_at, updated_at) values (${t.screenId}, ${tx.orgId}, ${p.projectId}, ${t.programId}, 1, ${made.screen}, ${made.screen.toLowerCase()}, (${{ v: entry }}::jsonb) -> 'v', true, false, now(), now())`
        await tx.named('test.lost_program.try')`insert into lost_program_tries (id, org_id, project_id, screen_id, field, value, taken, answer, accepted, by_agent, created_at) values (${t.tryId}, ${tx.orgId}, ${p.projectId}, ${t.screenId}, ${made.field}, '1', false, ${made.answer}, true, false, now())`
        await tx.named('test.lost_program.note')`insert into lost_program_notes (id, org_id, project_id, program_id, kind, text, by_agent, created_at) values (${t.noteId}, ${tx.orgId}, ${p.projectId}, ${t.programId}, 'question', ${made.note}, false, now())`
      })
      const { params, ...rest } = make(t)
      const input = (orgId: string) => ({ params: { orgId, projectId: p.projectId, ...params }, ...rest })
      return { input: input(A(ctx)), ids: [...p.ids, ...Object.values(t), ...Object.values(made)], mixed: input(B(ctx)) }
    },
  }
}

/** SRC-4.2: a fixture of a route that names a source of A that was counted and not started, of a space with a secret name. */
function countedSourceFixture(more: { body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aKnowledgeSource(ctx)
      const c = await aDocumentConnection(ctx)
      const space = { id: '1', key: `ASECRET${++n}`, name: `a-secret-space-${n}` }
      await ctx.world.t.admin`update knowledge_sources set kind = 'confluence_cloud', state = 'preview', connection_id = ${c.id}, settings = ${{ space }}::jsonb where id = ${s.sourceId}`
      await ctx.world.t.admin`insert into knowledge_sync_runs (id, org_id, source_id, kind, state, next_step_at, started_at, preview, filters, found)
        values (${Bun.randomUUIDv7()}, ${A(ctx)}, ${s.sourceId}, 'full', 'counted', now(), now(), true, '{}'::jsonb, ${{ files: [], leftOut: [], sizeUnknown: 0, gone: 0, room: { files: 0, bytes: 0, newFiles: 0, newBytes: 0 } }}::jsonb)`
      return { input: { params: { orgId: A(ctx), sourceId: s.sourceId }, ...more }, ids: [...s.ids, ...c.ids, space.key, space.name], mixed: { params: { orgId: B(ctx), sourceId: s.sourceId }, ...more } }
    },
  }
}

/** SRC-8: a source of A's own files that is shared with a project of A, whose Admin asks for another one in words that are A's secret. */
function sharedSourceFixture(make: (s: { sourceId: string; projectId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aKnowledgeSource(ctx)
      const c = await aDocumentConnection(ctx)
      const note = `a-secret-ask-${++n}`
      await ctx.world.t.admin`update knowledge_files set project_id = null, folder_id = null where source_id = ${s.sourceId}`
      await ctx.world.t.admin`update knowledge_sources set project_id = null, kind = 'sharepoint', connection_id = ${c.id}, shared = true where id = ${s.sourceId}`
      await ctx.world.t.admin`insert into knowledge_source_projects (org_id, source_id, project_id, shared_by) values (${A(ctx)}, ${s.sourceId}, ${s.projectId}, ${ctx.members.A.owner.userId})`
      await ctx.world.t.admin`insert into knowledge_source_asks (org_id, project_id, note, asked_by) values (${A(ctx)}, ${s.projectId}, ${note}, ${ctx.members.A.owner.userId})`
      return { input: make(s, A(ctx)), ids: [...s.ids, ...c.ids, s.projectId, note], mixed: make(s, B(ctx)) }
    },
  }
}

/** SRC-13: a project of A with an address for forwarded emails. */
function mailAddressFixture(over: { body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aKnowledgeSource(ctx)
      const localPart = `sec-asecret${String(++n).padStart(6, '0')}`
      await ctx.world.t.admin`insert into knowledge_mail_addresses (org_id, project_id, local_part, created_by) values (${A(ctx)}, ${s.projectId}, ${localPart}, ${ctx.members.A.owner.userId})`
      const input = (orgId: string) => ({ params: { orgId, projectId: s.projectId }, ...over })
      return { input: input(A(ctx)), ids: [...s.ids, s.projectId, localPart], mixed: input(B(ctx)) }
    },
  }
}

/** KB-3: a note of A's project written in the editor (its document's title and text are secrets of A). */
async function aKnowledgeNote(ctx: TwoOrgContext): Promise<{ fileId: string; documentId: string; ids: string[] }> {
  const f = await aKnowledgeFile(ctx)
  const owner = ctx.members.A.owner.userId
  const doc = await ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      await tx.named('test.knowledge.as_note')`update knowledge_files set kind = 'note' where id = ${f.fileId} and org_id = ${tx.orgId}`
      return createNoteDocument(tx, undefined, { userId: owner }, { fileId: f.fileId, projectId: f.projectId, name: `a-secret-note-${++n}`, markdown: '# A secret note', createdBy: owner, versionKind: 'auto', now: new Date(ctx.world.clock.now) })
    },
    { userId: owner },
  )
  return { fileId: f.fileId, documentId: doc.documentId, ids: [...f.ids, doc.documentId] }
}

/** A fixture of a route that names A's note written in the editor. */
function knowledgeNoteFixture(make: (n: { fileId: string; documentId: string }, orgId: string) => { params: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const note = await aKnowledgeNote(ctx)
      return { input: make(note, A(ctx)), ids: note.ids, mixed: make(note, B(ctx)) }
    },
  }
}

/** SAG-02 step 8: a knowledge file of A's project linked to a work item and to a document of that project. */
async function aKnowledgeLink(ctx: TwoOrgContext): Promise<{ key: string; documentId: string; fileId: string; itemLinkId: string; documentLinkId: string; ids: string[] }> {
  const p = await aSpecProject(ctx)
  const owner = ctx.members.A.owner.userId
  const name = `a-secret-linked-${++n}.md`
  const kctx = { audit: ctx.world.deps.auditSink, config: { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 } }
  const wctx: WorkItemsContext = { audit: ctx.world.deps.auditSink, now: () => ctx.world.clock.now }
  return ctx.world.t.db.withOrg(
    A(ctx),
    async (tx) => {
      const out = await createUploads(tx, kctx, ctx.world.deps.objects, { userId: owner }, p.projectId, [{ name, contentType: 'text/markdown', sizeBytes: 5, sha256: createHash('sha256').update('hello').digest('hex') }])
      const fileId = out.files[0]!.id
      const item = await createWorkItem(tx, wctx, { userId: owner, source: 'person' }, p.projectId, { title: 'A secret linked item' })
      const documentId = p.documentIds[0] as string
      const itemLink = await createLink(tx, kctx, { userId: owner }, { type: 'work_item', id: item.id, projectId: p.projectId }, fileId)
      const documentLink = await createLink(tx, kctx, { userId: owner }, { type: 'document', id: documentId, projectId: p.projectId }, fileId)
      const key = `${p.key}-${item.number}`
      return { key, documentId, fileId, itemLinkId: itemLink.link.id, documentLinkId: documentLink.link.id, ids: [...p.ids, fileId, name, item.id, key, itemLink.link.id, documentLink.link.id] }
    },
    { userId: owner },
  )
}

/** A fixture of a link route: A's item, document, file and links. */
function knowledgeLinkFixture(make: (l: { key: string; documentId: string; fileId: string; itemLinkId: string; documentLinkId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const l = await aKnowledgeLink(ctx)
      return { input: make(l, A(ctx)), ids: l.ids, mixed: make(l, B(ctx)) }
    },
  }
}

/** SAG-03: a skill of A's Skills Library (version 1, pending), published by A's owner through the service. */
async function aLibrarySkill(ctx: TwoOrgContext): Promise<{ skillId: string; ids: string[] }> {
  const owner = ctx.members.A.owner
  const name = `a-secret-skill-${++n}`
  const tar = packLibraryBundle(name, [{ path: 'SKILL.md', bytes: new TextEncoder().encode(`---\nname: ${name}\ndescription: A secret skill of A\n---\nOnly A knows this.\n`) }])
  const deps = ctx.world.deps
  const env: LibraryEnv = {
    db: ctx.world.t.db,
    objects: deps.objects,
    audit: deps.auditSink,
    notifier: deps.notifier,
    metrics: { publish: deps.metrics.skillsLibraryPublish, bundleBytes: deps.metrics.skillsLibraryBundleBytes },
    log: deps.logger,
  }
  const actor = { userId: owner.userId, reviewer: true, auditActor: { type: 'user' as const, id: owner.userId }, meta: { requestId: null, ip: null, userAgent: null } }
  const out = await publishVersion(env, actor, { orgId: A(ctx), tar, from: { kind: 'desktop', source: 'workspace' } })
  return { skillId: out.skill.id, ids: [out.skill.id, name, out.version.sha256] }
}

/**
 * SSK-4: a Specs agent skill of A's Skills Library (version 1, pending) published from A's project, and that project's
 * copy of it (a skill whose source is the library skill): what B's calls of the project's library routes name.
 */
async function aLibraryCopy(ctx: TwoOrgContext): Promise<{ skillId: string; projectId: string; copyId: string; ids: string[] }> {
  const s = await aSkill(ctx)
  const owner = ctx.members.A.owner
  const name = `a-secret-specs-skill-${++n}`
  const tar = packLibraryBundle(name, [{ path: 'SKILL.md', bytes: new TextEncoder().encode(`---\nname: ${name}\ndescription: A secret Specs skill of A\n---\nOnly A knows this.\n`) }])
  const deps = ctx.world.deps
  const env: LibraryEnv = {
    db: ctx.world.t.db,
    objects: deps.objects,
    audit: deps.auditSink,
    notifier: deps.notifier,
    metrics: { publish: deps.metrics.skillsLibraryPublish, bundleBytes: deps.metrics.skillsLibraryBundleBytes },
    log: deps.logger,
  }
  const actor = { userId: owner.userId, reviewer: true, auditActor: { type: 'user' as const, id: owner.userId }, meta: { requestId: null, ip: null, userAgent: null } }
  const out = await publishVersion(env, actor, { orgId: A(ctx), tar, from: { kind: 'specs_project', specsProjectId: s.projectId, source: 'project' }, target: 'specs_agent' })
  await ctx.world.t.admin`update spec_documents set skill_source = ${`library/${out.skill.id}`}, skill_source_version = 1 where id = ${s.id}`
  return { skillId: out.skill.id, projectId: s.projectId, copyId: s.id, ids: [...s.ids, out.skill.id, name, out.version.sha256] }
}

/** A fixture of a route that names A's project and A's Specs agent library skill, or the project's copy of it. */
function libraryCopyFixture(make: (c: { skillId: string; projectId: string; copyId: string }, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const c = await aLibraryCopy(ctx)
      return { input: make(c, A(ctx)), ids: c.ids, mixed: make(c, B(ctx)) }
    },
  }
}

/** A fixture of a route that names A's library skill in its path. */
function librarySkillFixture(make: (skillId: string, orgId: string) => { params: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const s = await aLibrarySkill(ctx)
      return { input: make(s.skillId, A(ctx)), ids: s.ids, mixed: make(s.skillId, B(ctx)) }
    },
  }
}

/**
 * STU-2: a project of A in Studio with two versions. Without requests: one person may make 60 projects in a minute, and each route here
 * needs one for each role.
 */
async function aStudioProject(ctx: TwoOrgContext): Promise<{ projectId: string; ids: string[] }> {
  const title = `a-secret-studio-project-${++n}`
  const { userId } = ctx.members.A.editor
  const env = studioEnv(ctx.world.deps)
  const actor: StudioActor = { userId, audit: { type: 'user', id: userId }, meta: { requestId: 'isolation', ip: null, userAgent: null } }
  const file = (content: string) => [{ path: 'agents/secret-of-a.yaml', content }]
  // Every route makes one for each role and pass, which is more than an organisation may have: those of long ago go
  await ctx.world.t.admin`
    update studio_projects set deleted_at = now(), deleted_by = ${userId}
    where org_id = ${ctx.orgA.id} and deleted_at is null
      and id not in (select id from studio_projects where org_id = ${ctx.orgA.id} and deleted_at is null order by id desc limit 100)`
  const { id: projectId } = await ctx.world.t.db.withOrg(
    ctx.orgA.id,
    async (tx) => {
      const made = await createStudioProject(env, tx, actor, { title, description: '', files: file('id: secret-of-a\n'), message: '' })
      await saveStudioVersion(env, tx, actor, made.id, { base: 1, message: 'a secret sentence of A', files: file('id: secret-of-a # again\n'), deleted: [] })
      return made
    },
    { userId },
  )
  return { projectId, ids: [projectId, title, 'secret-of-a', 'a secret sentence of A'] }
}

/** A fixture of a route that names A's project of Studio in its path. */
function studioProjectFixture(request: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; deleted?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      if (request.deleted) await ctx.world.call(ctx.members.A.editor, 'DELETE', `/api/v1/orgs/${A(ctx)}/studio/projects/${p.projectId}`)
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...request.params },
        ...(request.query && { query: request.query }),
        ...(request.body !== undefined && { body: request.body }),
      })
      return { input: make(A(ctx)), ids: p.ids, mixed: make(B(ctx)) }
    },
  }
}

/** BLD-6: a skill of A's library, or one in a project of A, that is a copy of an older version of a ready skill, with words of A in it. */
function studioReadyFixture(of: 'library' | 'project', body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { before } = await contentOfReadySkill('meeting-minutes')
      const files = Object.entries(before['1.0']!.en).map(([path, content]) => ({ path, content: path === 'SKILL.md' ? `${content}\na secret sentence of A\n` : content }))
      if (of === 'project') {
        const p = await aStudioProject(ctx)
        const { userId } = ctx.members.A.editor
        const actor: StudioActor = { userId, audit: { type: 'user', id: userId }, meta: { requestId: 'isolation', ip: null, userAgent: null } }
        const sent = files.map(({ path, content }) => ({ path: `skills/meeting-minutes/${path}`, content }))
        await ctx.world.t.db.withOrg(A(ctx), (tx) => saveStudioVersion(studioEnv(ctx.world.deps), tx, actor, p.projectId, { base: 2, message: '', files: sent, deleted: [] }), { userId })
        const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, name: 'meeting-minutes' }, ...(body !== undefined && { body }) })
        return { input: make(A(ctx)), ids: p.ids, mixed: make(B(ctx)) }
      }
      const { input, ids, ...more } = await studioTextFixture({ ...(body !== undefined && { body: () => body }) }).setup!(ctx)
      await ctx.world.t.admin`update studio_text_versions set file = ${files.find(({ path }) => path === 'SKILL.md')!.content} where org_id = ${A(ctx)} and text_id = ${input.params!.textId!}`
      return { input, ids, ...more }
    },
  }
}

/** ORG-1: a project of A that only its maker and one group see. The group and what it is for are A's secrets too. */
async function aShutProject(ctx: TwoOrgContext): Promise<{ projectId: string; groupId: string; entryId: string; userId: string; ids: string[] }> {
  const p = await aStudioProject(ctx)
  const { userId } = ctx.members.A.editor
  const [groupId, entryId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-group-${++n}`]
  const { admin } = ctx.world.t
  await admin`delete from org_groups where org_id = ${A(ctx)} and id not in (select id from org_groups where org_id = ${A(ctx)} order by id desc limit 50)`
  await admin`insert into org_groups (id, org_id, name, description, created_by) values (${groupId}, ${A(ctx)}, ${name}, 'what a secret group of A does', ${userId})`
  await admin`insert into org_group_members (org_id, group_id, user_id, added_by) values (${A(ctx)}, ${groupId}, ${userId}, ${userId})`
  await admin`insert into studio_project_people (id, org_id, project_id, group_id, may, how, added_by) values (${entryId}, ${A(ctx)}, ${p.projectId}, ${groupId}, 'look', 'added', ${userId})`
  await admin`update studio_projects set access = 'people' where id = ${p.projectId}`
  return { projectId: p.projectId, groupId, entryId, userId: ctx.members.A.viewer.userId, ids: [...p.ids, groupId, entryId, name, 'what a secret group of A does'] }
}

/** ORG-1: a fixture of a route about who sees a project, or about a group. */
function studioAccessFixture(request: { of: 'project' | 'entry' | 'group' | 'person' | 'org' | 'maker'; body?: (shut: { groupId: string; userId: string }) => unknown; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const shut = await aShutProject(ctx)
      const { projectId, groupId, entryId, userId } = shut
      const ofOne: Record<string, string> = request.of === 'org' ? {} : request.of === 'project' ? { projectId } : request.of === 'entry' ? { projectId, entryId } : request.of === 'group' ? { groupId } : request.of === 'maker' ? { userId: ctx.members.A.editor.userId } : { groupId, userId }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...ofOne }, ...(request.query && { query: request.query }), ...(request.body && { body: request.body(shut) }) })
      return { input: make(A(ctx)), ids: shut.ids, ...(request.of !== 'org' && { mixed: make(B(ctx)) }) }
    },
  }
}

/** ORG-4: a fixture of a route about the locks of a project. A's project has one, whose reason and file only A knows, and somebody asks to unlock it. */
function studioLockFixture(request: { of: 'project' | 'lock'; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [lockId, reason, path, words] = [Bun.randomUUIDv7(), `a-secret-reason-${++n}`, `docs/a-secret-file-${n}.md`, 'what A needs it for']
      const { admin } = ctx.world.t
      await admin`insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by) values (${lockId}, ${A(ctx)}, ${p.projectId}, ${path}, ${reason}, 1, ${ctx.members.A.admin.userId})`
      await admin`insert into studio_unlock_asks (org_id, project_id, lock_id, user_id, words) values (${A(ctx)}, ${p.projectId}, ${lockId}, ${ctx.members.A.editor.userId}, ${words})`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(request.of === 'lock' && { lockId }) }, ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...p.ids, lockId, reason, path, words], mixed: make(B(ctx)) }
    },
  }
}

/** BLD-9: a fixture of a route about what goes from one branch into another. A's project has a second branch from which something waits, and something that is there. Only A knows what was written about them. */
function studioPromotionFixture(request: { of: 'project' | 'asked' | 'done'; body?: (p: { branchId: string }) => unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [branchId, askedId, doneId, name, message] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-branch-${++n}`, `a secret sentence about a branch ${n}`]
      const { admin } = ctx.world.t
      const { userId } = ctx.members.A.editor
      await admin`insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, branch_of, branch_name)
        select ${branchId}, org_id, title, description, 1, file_count, size_bytes, size_bytes, ${userId}, id, ${name} from studio_projects where id = ${p.projectId}`
      await admin`insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, message, based_on, joined, restored_from, file_count, size_bytes, changed_count)
        select org_id, ${branchId}, 1, 'person', ${userId}, now(), '', null, false, null, file_count, size_bytes, 0 from studio_versions where project_id = ${p.projectId} and version = 1`
      await admin`insert into studio_branches (org_id, project_id, made_from, made_from_name, made_from_version, main_version, own_version, made_by, made_at) values (${A(ctx)}, ${branchId}, ${p.projectId}, 'main', 1, 1, 1, ${userId}, now())`
      await admin`insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, way, state, message, asked_by, asked_at)
        values (${A(ctx)}, ${askedId}, ${p.projectId}, ${branchId}, ${name}, 1, ${p.projectId}, 'main', 'direct', 'asked', ${message}, ${userId}, now())`
      await admin`insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, target_before, target_version, way, state, message, asked_by, asked_at, ended_by, ended_at)
        values (${A(ctx)}, ${doneId}, ${p.projectId}, ${p.projectId}, 'main', 1, ${branchId}, ${name}, 1, 2, 'direct', 'done', ${message}, ${userId}, now(), ${userId}, now())`
      await admin`insert into studio_promotion_answers (org_id, promotion_id, project_id, user_id, said, note, at) values (${A(ctx)}, ${askedId}, ${p.projectId}, ${ctx.members.A.admin.userId}, 'no', ${message}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.of !== 'project' && { promotionId: request.of === 'asked' ? askedId : doneId }) }, ...(request.body && { body: request.body({ branchId }) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, branchId, askedId, doneId, name, message], mixed: make(B(ctx)) }
    },
  }
}

/** BLD-9: a fixture of a route about the ways of the organisation, or about the way of a project of A and the values of its steps. Only A knows the names of its way. */
function studioWayFixture(request: { of: 'ways' | 'way' | 'project' | 'value'; body?: (p: { projectId: string }) => unknown; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [wayId, valueId, name, live, first, second] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `A secret way ${++n}`, `A secret goal of the way ${n}`, Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const needs = { tests: false, second: false, people: [], title: null, judge: null }
      const steps = [{ id: first, name: 'Development', branch: { kind: 'others' }, needs, places: [] }, { id: second, name: live, branch: { kind: 'main' }, needs: { ...needs, people: [ctx.members.A.admin.userId] }, places: [] }]
      const { admin } = ctx.world.t
      const by = ctx.members.A.admin.userId
      // each request makes one, and an organisation has a few of them: that of the request before goes
      await admin`delete from studio_ways where org_id = ${A(ctx)} and name like 'A secret way %'`
      await admin`insert into studio_ways (org_id, id, name, steps, made_by, made_at, changed_by, changed_at) values (${A(ctx)}, ${wayId}, ${name}, ${steps}::jsonb, ${by}, now(), ${by}, now())`
      await admin`insert into studio_project_ways (org_id, project_id, way_id, set_by, set_at) values (${A(ctx)}, ${p.projectId}, ${wayId}, ${by}, now())`
      await admin`insert into studio_step_values (org_id, id, project_id, file, path, added_by, added_at) values (${A(ctx)}, ${valueId}, ${p.projectId}, 'agents/secret-of-a.yaml', '["id"]'::jsonb, ${by}, now())`
      const ofOrg = request.of === 'ways' || request.of === 'way'
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(!ofOrg && { projectId: p.projectId }), ...(request.of === 'way' && { wayId }), ...(request.of === 'value' && { valueId }) },
        ...(request.query && { query: request.query }), ...(request.body && { body: request.body(p) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, wayId, valueId, name, live, first, second], ...(request.of !== 'ways' && { mixed: make(B(ctx)) }) }
    },
  }
}
const TWO_STEPS = [
  { id: null, name: 'Development', branch: { kind: 'others' }, needs: { tests: false, second: false, people: [], title: null, judge: null }, places: [] },
  { id: null, name: 'Live', branch: { kind: 'main' }, needs: { tests: true, second: true, people: [], title: null, judge: null }, places: [] },
]

/** BLD-8: a fixture of a route about the branches of a project. A's project has a second one, whose name only A knows, and one that somebody deleted. */
function studioBranchFixture(request: { of: 'project' | 'branch' | 'deleted'; body?: (b: { branchId: string; name: string }) => unknown; query?: Record<string, string> }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [branchId, goneId, name, gone] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-branch-${++n}`, `a-secret-branch-gone-${n}`]
      const { admin } = ctx.world.t
      const { userId } = ctx.members.A.editor
      for (const [id, of, deleted] of [[branchId, name, false], [goneId, gone, true]] as const) {
        await admin`insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, branch_of, branch_name, deleted_at)
          select ${id}, org_id, title, description, 1, file_count, size_bytes, size_bytes, ${userId}, id, ${of}, case when ${deleted} then now() end from studio_projects where id = ${p.projectId}`
        await admin`insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, message, based_on, joined, restored_from, file_count, size_bytes, changed_count)
          select org_id, ${id}, 1, 'person', ${userId}, now(), '', null, false, null, file_count, size_bytes, 0 from studio_versions where project_id = ${p.projectId} and version = 1`
        await admin`insert into studio_branches (org_id, project_id, made_from, made_from_name, made_from_version, main_version, own_version, made_by, made_at) values (${A(ctx)}, ${id}, ${p.projectId}, 'main', 1, 1, 1, ${userId}, now())`
      }
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.of !== 'project' && { branchId: request.of === 'branch' ? branchId : goneId }) },
        ...(request.body && { body: request.body({ branchId, name }) }), ...(request.query && { query: request.query }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, branchId, goneId, name, gone], mixed: make(B(ctx)) }
    },
  }
}

/**
 * ORG-3: a fixture of a route about the units of A: one at the top that A's editor manages, with two below it. A project, a Runtime, a text and
 * an entry of the store belong to the first of those, in which somebody has a place.
 */
function studioUnitFixture(request: (u: { top: string; unitId: string; other: string; projectId: string; runtimeId: string; textId: string; entryId: string; placeId: string; userId: string; name: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: true }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const { admin } = ctx.world.t
      const orgId = A(ctx)
      const [top, unitId, other, runtimeId, textId, entryId, placeId] = Array.from({ length: 7 }, () => Bun.randomUUIDv7()) as [string, string, string, string, string, string, string]
      const names = [`a-secret-unit-${++n}`, `a-secret-unit-below-${n}`, `a-secret-unit-beside-${n}`]
      const { userId } = ctx.members.A.viewer
      // those of the test before go, with everything that was in them left where it is
      for (const table of ['studio_projects', 'studio_runtimes', 'studio_texts', 'studio_store_entries']) await admin`update ${admin(table)} set unit_id = null where org_id = ${orgId} and unit_id is not null`
      await admin`delete from org_units where org_id = ${orgId}`
      await admin`insert into org_units (id, org_id, parent_id, path, name) values (${top}, ${orgId}, null, ${`{${top}}`}::uuid[], ${names[0]}), (${unitId}, ${orgId}, ${top}, ${`{${top},${unitId}}`}::uuid[], ${names[1]}), (${other}, ${orgId}, ${top}, ${`{${top},${other}}`}::uuid[], ${names[2]})`
      await admin`insert into org_unit_people (id, org_id, unit_id, user_id, may) values (${Bun.randomUUIDv7()}, ${orgId}, ${top}, ${ctx.members.A.editor.userId}, 'manage'), (${placeId}, ${orgId}, ${unitId}, ${userId}, 'look')`
      await admin`update studio_projects set unit_id = ${unitId} where org_id = ${orgId} and id = ${p.projectId}`
      await admin`insert into studio_runtimes (id, org_id, name, unit_id) values (${runtimeId}, ${orgId}, ${`a-secret-studio-runtime-${n}`}, ${unitId})`
      await admin`insert into studio_texts (id, org_id, name, version, unit_id) values (${textId}, ${orgId}, ${`a-secret-text-${n}`}, 1, ${unitId})`
      await admin`insert into studio_store_entries (id, org_id, project_id, last_number, unit_id) values (${entryId}, ${orgId}, ${p.projectId}, 1, ${unitId})`
      const { params = {}, query, body, namesNothing } = request({ top, unitId, other, projectId: p.projectId, runtimeId, textId, entryId, placeId, userId, name: names[1]! })
      const make = (org: string): FixtureRequest => ({ params: { orgId: org, ...params }, ...(query && { query }), ...(body !== undefined && { body }) })
      return { input: make(orgId), ids: [...p.ids, top, unitId, other, ...names, runtimeId, textId, entryId, placeId], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** ONT-6: a fixture of a route of the business map of a project of A, with one entry whose words only A knows. */
function studioMapFixture(request: { entry?: true; query?: Record<string, string>; body?: (entry: { id: string; digest: string; revision: number }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const path = `/api/v1/orgs/${A(ctx)}/studio/projects/${p.projectId}`
      const words = [`a-secret-thing-${++n}`, 'a secret title of A', 'a_secret_table']
      const content = `id: ${words[0]}\ntitle: ${words[1]}\ntable: ${words[2]}\nkey: [id]\nfields: { id: { type: integer } }\nsource: { kind: database, ref: a-secret-database }\nowner: role:finance-head\nvalid: { from: 2027-01-01, until: null }\nstate: draft\n`
      await ctx.world.call(ctx.members.A.editor, 'POST', `${path}/versions`, { base: 2, files: [{ path: `ontology/objects/${words[0]}.yaml`, content }] })
      const entry = (await ctx.world.call(ctx.members.A.admin, 'GET', `${path}/map/entries/object/${words[0]}`)).body as { id: string; digest: string; revision: number }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(request.entry && { kind: 'object', entryId: words[0]! }) }, ...(request.query && { query: request.query }), ...(request.body && { body: request.body(entry) }) })
      return { input: make(A(ctx)), ids: [...p.ids, ...words, 'a-secret-database', entry.digest], mixed: make(B(ctx)) }
    },
  }
}

/**
 * CMP-1: a fixture of a route of A's company map, with one entry about a source of A, whose words only A knows. Each call has an entry and a source of its own. `namesNothing`: no id of the map
 * is in the address. An id in a body is a word that each organisation gives by itself, and the answer says it back (who-sees-what.integration.ts: the same answer as for what nobody has).
 * `makes`: the same for the id in the address, because this request makes the entry of that name (kept.integration.ts).
 */
function companyMapFixture(request: { entry?: true; makes?: true; namesNothing?: true; query?: Record<string, string>; body?: (entry: { id: string; digest: string; revision: number; source: string }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { key: source, ids: ofSource } = await aCompanySource(ctx)
      const words = [`a-secret-thing-${++n}`, `a secret title of A ${n}`, 'a_secret_table']
      const made = await ctx.world.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${A(ctx)}/company-map/entries`, {
        kind: 'object', content: { id: words[0], title: words[1], table: words[2], key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: source }, owner: 'role:finance-head' },
      })
      if (made.status !== 201) throw new Error(`an entry of the company map of A: ${made.status} ${made.text.slice(0, 300)}`)
      const { entry } = made.body as { entry: { digest: string; revision: number } }
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(request.entry && { kind: 'object', entryId: words[0]! }) }, ...(request.query && { query: request.query }), ...(request.body && { body: request.body({ id: words[0]!, source, digest: entry.digest, revision: entry.revision }) }),
      })
      return { input: make(A(ctx)), ids: [...ofSource, ...words, entry.digest], ...(!request.namesNothing && !request.makes && { mixed: make(B(ctx)) }) }
    },
  }
}

/** USE-9: the company map of A has its home in a repository of A. `isChosen`: the request names that repository. */
function companyMapHomeFixture({ isChosen = false }: { isChosen?: boolean }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { repoId, fullName } = await aInstallation(ctx)
      const [folder, commit, at] = [`a-secret-folder-${++n}`, n.toString(16).padStart(40, 'a'), new Date(ctx.world.clock.now)]
      const request = { state: 'open', branch: 'nexgile/company-map', commit, before: null, files: {}, number: 7, url: `https://github.com/${fullName}/pull/7`, wants: '', entries: 1, isTakenOver: false }
      await ctx.world.t.admin`delete from company_map_homes where org_id = ${A(ctx)}`
      await ctx.world.t.admin`
        insert into company_map_homes (org_id, repository_id, branch, folder, chosen_by, chosen_at, commit_id, next_at, asked_at, request) values (${A(ctx)}, ${repoId}, 'main', ${folder}, ${ctx.members.A.admin.userId}, ${at}, ${commit}, ${at}, ${at}, ${request}::json)`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId }, ...(isChosen && { body: { repositoryId: repoId, folder } }) })
      return { input: make(A(ctx)), ids: [repoId, fullName, folder, commit], ...(isChosen && { mixed: make(B(ctx)) }) }
    },
  }
}

/** CMP-6: a term of A that says something else than an entry of A's company map, with what became of it. */
function companyMapNoteFixture(request: { row?: true; query?: (word: string) => Record<string, string>; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [word, entry, term, row, secret] = [`a secret word of A ${++n}`, `a-secret-word-${n}`, Bun.randomUUIDv7(), Bun.randomUUIDv7(), `the secret meaning of A ${n}`]
      const { admin } = ctx.world.t
      const by = ctx.members.A.editor.userId
      const made = await ctx.world.call(ctx.members.A.admin, 'POST', `/api/v1/orgs/${A(ctx)}/company-map/entries`, { kind: 'word', content: { id: entry, title: word, description: `${secret}, as an entry`, source: { kind: 'person', ref: 'person:x' }, owner: 'role:finance-head' } })
      if (made.status !== 201) throw new Error(`a word of the company map of A: ${made.status} ${made.text.slice(0, 300)}`)
      await admin`insert into spec_terms (id, org_id, term, term_key, language, meaning, state, source, created_by) values (${term}, ${A(ctx)}, ${word}, ${word}, 'en', ${secret}, 'agreed', 'person', ${by})`
      await admin`insert into company_map_notes (org_id, id, term_id, became, kind, entry_id, place, differs_by, read_version, read_at) values (${A(ctx)}, ${row}, ${term}, 'differs', 'word', ${entry}, ${word}, 'secret', 1, now())`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...(request.row && { noteId: row }) }, ...(request.query && { query: request.query(word) }), ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [entry, term, row, secret, ...(request.query ? [] : [word])], ...(request.row && { mixed: make(B(ctx)) }) }
    },
  }
}

/** ONE-3: a fixture of a route of a match in A's company map: two tables of a source of A, whose words only A knows. With `back`, somebody of A has decided one of its pairs (ONE-4). */
function mapMatchFixture(request: { query?: Record<string, string>; body?: unknown; back?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { key: source, ids: ofSource } = await aCompanySource(ctx)
      const words = [`a-secret-list-${++n}`, `another-secret-list-${n}`, `a-secret-match-${n}`, `a secret title of A ${n}`, 'a_secret_table']
      const common = { source: { kind: 'database', ref: source }, owner: 'role:finance-head' }
      const list = { title: words[3], table: words[4], key: ['id'], fields: { id: { type: 'integer' }, name: { type: 'string', agents_may: ['join'] } }, ...common }
      for (const [kind, content] of [['object', { ...list, id: words[0] }], ['object', { ...list, id: words[1] }], ['match', { id: words[2], title: words[3], from: { object: words[0] }, to: { object: words[1] }, compare: [{ as: 'name', from: ['name'], to: ['name'] }], ...common }]] as const) {
        const made = await ctx.world.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${A(ctx)}/company-map/entries`, { kind, content })
        if (made.status !== 201) throw new Error(`a match of A: ${made.status} ${made.text.slice(0, 300)}`)
      }
      const answer = Bun.randomUUIDv7()
      if (request.back) {
        const { id } = await aDatabase(ctx)
        await ctx.world.t.admin`
          insert into company_match_answers (org_id, id, entry_id, lists, from_connection_id, to_connection_id, answer, was, sure, pattern, person_id, answered_at, keys_encrypted)
          values (${A(ctx)}, ${answer}, ${words[2]!}, ${'0'.repeat(64)}, ${id}, ${id}, 'same', 'look', 0.9, 1, ${ctx.members.A.admin.userId}, ${new Date(ctx.world.clock.now)}, ${crypto.getRandomValues(new Uint8Array(48))})`
        words.push(answer)
      }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, entryId: words[2]!, ...(request.back && { answerId: answer }) }, ...(request.query && { query: request.query }), ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...ofSource, ...words], mixed: make(B(ctx)) }
    },
  }
}

/** ONE-5: a thing of A in two systems, of which both have a name. */
function mapLeadsFixture(request: { body?: unknown; field?: string } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { key: source, ids: ofSource } = await aCompanySource(ctx)
      const words = [`a-secret-part-${++n}`, `another-secret-part-${n}`, `a-secret-thing-${n}`, `a secret title of A ${n}`, 'a_secret_table']
      const common = { source: { kind: 'database', ref: source }, owner: 'role:finance-head' }
      const object = { title: words[3], table: words[4], key: ['id'], fields: { id: { type: 'integer' }, name: { type: 'string', agents_may: ['join'] } }, ...common }
      const thing = { id: words[2], title: words[3], in: { one: { source, object: words[0], key: 'id' }, two: { source, object: words[1], key: 'id' } }, leading: 'one', ...common }
      for (const [kind, content] of [['object', { ...object, id: words[0] }], ['object', { ...object, id: words[1] }], ['thing', thing]] as const) {
        const made = await ctx.world.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${A(ctx)}/company-map/entries`, { kind, content })
        if (made.status !== 201) throw new Error(`a thing of A: ${made.status} ${made.text.slice(0, 300)}`)
      }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, entryId: words[2]!, ...(request.field && { field: request.field }) }, ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...ofSource, ...words], mixed: make(B(ctx)) }
    },
  }
}

/** DRF-1: a draft of the company map of A over a database that only A has, with a question whose words only A knows. */
function mapDraftFixture(make: (ids: { orgId: string; runId: string; questionId: string }) => FixtureRequest): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [{ id: connection, ids: ofDatabase }, { admin }, org, now] = [await aDatabase(ctx), ctx.world.t, A(ctx), new Date(ctx.world.clock.now)]
      const [source, runId, questionId, key, words] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), `secret-source-${++n}`, `a secret question of A ${n}`]
      await admin`insert into company_sources (org_id, id, root_id, name, system, audience, created_at, updated_at) values (${org}, ${source}, ${source}, ${`Secret source ${n}`}, 'postgresql', 'everyone', ${now}, ${now})`
      await admin`insert into company_source_keys (org_id, key, source_id) values (${org}, ${key}, ${source})`
      await admin`insert into company_source_ways (org_id, id, source_id, kind, connection_id, name, created_at) values (${org}, ${Bun.randomUUIDv7()}, ${source}, 'cowork', ${connection}, ${key}, ${now})`
      await admin`insert into company_draft_runs (org_id, id, person_id, about, most_usd, state, phase, created_at)
        values (${org}, ${runId}, ${ctx.members.A.editor.userId}, ${JSON.stringify({ sources: [key], areas: [], language: 'en' })}::text::jsonb, 1, 'asking', 'look', ${now})`
      await admin`insert into company_draft_sources (org_id, run_id, place, source_key, connection_id, is_open) values (${org}, ${runId}, 0, ${key}, ${connection}, true)`
      await admin`insert into company_draft_questions (org_id, run_id, id, place, asks, question, asked_at)
        values (${org}, ${runId}, ${questionId}, 0, 'agent', ${JSON.stringify({ text: words, because: words, options: [{ id: '1', text: 'yes' }, { id: '2', text: 'no' }] })}::text::jsonb, ${now})`
      const to = (orgId: string) => make({ orgId, runId, questionId })
      // the list names no draft: with B's organisation it is B's own list
      const hasId = 'runId' in (to(org).params ?? {})
      return { input: to(org), ids: [...ofDatabase, source, key, `Secret source ${n}`, runId, questionId, words], ...(hasId ? { mixed: to(B(ctx)) } : {}) }
    },
  }
}

/** DRF-3: a document of A says something else than the sentence on which an entry of A's company map rests. */
function mapPaperChangeFixture({ isAnswer = false }: { isAnswer?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [{ admin }, org, name] = [ctx.world.t, A(ctx), `a-secret-handbook-${++n}.md`]
      const [id, was, is, by] = [`a-secret-meaning-${n}`, `The secret rule ${n} holds for 24 months.`, `The secret rule ${n} holds for 12 months.`, ctx.members.A.admin]
      const file = await addKnowledgeFile(admin, { orgId: org, projectId: null, name, createdBy: ctx.members.A.owner.userId, chunks: [{ path: [], text: is }] })
      const made = await ctx.world.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${org}/company-map/entries`, { kind: 'word', content: { id, title: `A secret meaning ${n}`, description: 'What we mean.', source: { kind: 'document', ref: name, quote: was }, owner: 'role:finance-head' } })
      if (made.status !== 201) throw new Error(`a word of the company map of A: ${made.status} ${made.text.slice(0, 300)}`)
      const { digest, revision } = (made.body as { entry: { digest: string; revision: number } }).entry
      // whoever wrote an entry does not approve it
      const approved = await ctx.world.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${org}/company-map/entries/word/${id}`, { decision: 'approve', seen: digest, revision })
      if (approved.status !== 200) throw new Error(`a word of the company map of A, approved: ${approved.status} ${approved.text.slice(0, 300)}`)
      await admin`insert into company_map_papers (org_id, ref, file_id, read_version, stands) values (${org}, ${name}, ${file}, 1, 'version 1') on conflict do nothing`
      const change = { effect: 'maybe', code: 'words', place: 'x', text: 'x', fact: 'x', table: { schema: '', name: '' }, column: null, was: null, is, fits: [], isLikely: false }
      await admin`insert into company_map_watched (org_id, kind, entry_id, source, digest, state, seen, found_at, changes) values (${org}, 'word', ${id}, ${`paper ${file}`}, ${(approved.body as { entry: { digest: string } }).entry.digest}, 'asked', 'x', now(), ${JSON.stringify([change])}::text::json)`
      const [seen] = ((await ctx.world.call(by, 'GET', `/api/v1/orgs/${org}/company-map/paper-changes`)).body as { items: Array<{ paper: string; mark: string; changes: Array<{ id: string }> }> }).items
      if (!seen) throw new Error('the company map of A has no document that changed')
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...(isAnswer && { paper: seen.paper }) }, ...(isAnswer && { body: { mark: seen.mark, answers: [{ id: seen.changes[0]!.id, is: 'right' }] } }) })
      return { input: make(org), ids: [name, id, was, is, file, seen.paper, seen.mark], ...(isAnswer && { mixed: make(B(ctx)) }) }
    },
  }
}

/** CMP-7: a version of the company map of A, in which an entry of A began to count. */
function companyMapVersionFixture(request: { query?: (name: string, at: string) => Record<string, string>; body?: (at: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const entry = await companyMapFixture().setup!(ctx)
      const [id] = entry.ids.filter((word) => word.startsWith('a-secret-thing-'))
      const path = `/api/v1/orgs/${A(ctx)}/company-map/entries/object/${id}`
      const { digest, revision } = (await ctx.world.call(ctx.members.A.admin, 'GET', path)).body as { digest: string; revision: number }
      const approved = await ctx.world.call(ctx.members.A.admin, 'POST', path, { decision: 'approve', seen: digest, revision })
      if (approved.status !== 200) throw new Error(`a version of the company map of A: ${approved.status} ${approved.text.slice(0, 300)}`)
      const { at } = (approved.body as { version: { at: string } }).version
      const make = (orgId: string): FixtureRequest => ({ params: { orgId }, ...(request.query && { query: request.query(`object/${id}`, at) }), ...(request.body && { body: request.body(at) }) })
      // a moment says nothing of A, and neither does the name of an entry that the map of B does not have
      return { input: make(A(ctx)), ids: entry.ids }
    },
  }
}

/** USE-9: an approved number of A's company map, and a token of A that may ask it. */
function companyMapNumberFixture(request: { of: 'list' | 'number' | 'token'; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { admin, editor } = ctx.members.A
      const [thing, number, title] = [`a-secret-thing-${++n}`, `a-secret-number-${n}`, `a secret number of A ${n}`]
      const { key: source, ids: ofSource } = await aCompanySource(ctx)
      const entries = `/api/v1/orgs/${A(ctx)}/company-map/entries`
      const from = { kind: 'database', ref: source }
      for (const [kind, content] of [
        ['object', { id: thing, title: `${title}: its table`, table: 'a_secret_table', key: ['id'], questions: { connection: source, rows: [{ who: 'role:finance-head', all: true }] }, fields: { id: { type: 'integer' } }, source: from, owner: 'role:finance-head' }],
        ['number', { id: number, title, formula: 'count()', object: thing, source: from, owner: 'role:finance-head' }],
      ] as const) {
        const made = await ctx.world.call(editor, 'POST', entries, { kind, content })
        if (made.status !== 201) throw new Error(`a number of the company map of A: ${made.status} ${made.text.slice(0, 300)}`)
        const { digest, revision } = (made.body as { entry: { digest: string; revision: number } }).entry
        const approved = await ctx.world.call(admin, 'POST', `${entries}/${kind}/${content.id}`, { decision: 'approve', seen: digest, revision })
        if (approved.status !== 200) throw new Error(`a number of the company map of A: ${approved.status} ${approved.text.slice(0, 300)}`)
      }
      const { id: tokenId } = await aToken(ctx, 'service', ['company_map:ask'])
      await ctx.world.t.admin`insert into api_token_numbers (org_id, token_id, number_id, adds, named_by) values (${A(ctx)}, ${tokenId}, ${number}, array['count(*)'], ${admin.userId})`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...(request.of === 'number' && { numberId: number }), ...(request.of === 'token' && { tokenId }) }, ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...ofSource, thing, number, title, tokenId], ...(request.of !== 'list' && { mixed: make(B(ctx)) }) }
    },
  }
}

/** CMP-5: a project of A with a word of its own, beside an entry that counts in the company map of A. */
function studioCompanyMapFixture(request: { ofOrg?: true; query?: (entry: { kind: string; id: string }) => Record<string, string>; body?: (of: { entry: { kind: string; id: string }; own: { kind: string; id: string }; at: string; base: number }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const entry = { kind: 'object', id: '' }
      let at = ''
      const map = await companyMapVersionFixture({ query: (name, moment) => { entry.id = name.slice('object/'.length); at = moment; return {} } }).setup!(ctx)
      const p = await aStudioProject(ctx)
      const own = { kind: 'word', id: `a-secret-word-of-a-project-${++n}` }
      const content = `id: ${own.id}\ntitle: A secret word of a project ${n}\ndescription: a secret meaning of a project of A\nstate: draft\nsource: { kind: person, ref: "person:x" }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`
      const path = `/api/v1/orgs/${A(ctx)}/studio/projects/${p.projectId}/versions`
      const saved = await ctx.world.call(ctx.members.A.editor, 'POST', path, { base: 2, message: '', files: [{ path: `ontology/words/${own.id}.yaml`, content }], deleted: [] })
      if (saved.status >= 300) throw new Error(`a word of a project of A: ${saved.status} ${saved.text.slice(0, 300)}`)
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(!request.ofOrg && { projectId: p.projectId }) }, ...(request.query && { query: request.query(entry) }), ...(request.body && { body: request.body({ entry, own, at, base: 3 }) }),
      })
      return { input: make(A(ctx)), ids: [...map.ids, ...p.ids, own.id, `A secret word of a project ${n}`, 'a secret meaning of a project of A'], ...(!request.ofOrg && { mixed: make(B(ctx)) }) }
    },
  }
}

/** TOL-3: a call out of a service in the map of A, with a round of better texts whose one proposal is open. */
function studioToolTextsFixture(request: { round?: true; query?: (ref: string) => Record<string, string>; body?: (source: { kind: string; ref: string }, id: string, roundId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [roundId, id, ref, title, words] = [Bun.randomUUIDv7(), `a-secret-call-${++n}`, `a-secret-service-${n}.yaml`, 'a secret title of A', 'a secret text for a tool of A']
      const content = { title, source: { kind: 'service', ref, place: 'GET /secret' }, connection: 'secret', call: 'GET /secret', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } }
      await ctx.world.call(ctx.members.A.editor, 'POST', `/api/v1/orgs/${A(ctx)}/studio/projects/${p.projectId}/map/drafts`, { from: 'from-openapi', entries: [{ kind: 'read', content: { ...content, id } }] })
      const { userId } = ctx.members.A.editor
      const texts = { title, when: null, whenNot: null, words: [], fields: {} }
      const proposal = { title: words, when: words, whenNot: null, instead: null, words: [], fields: {}, from: ['place'], thrown: [] }
      const { admin } = ctx.world.t
      await admin`insert into studio_tool_text_rounds (id, org_id, project_id, source_kind, source_ref, language, work, started_by) values (${roundId}, ${A(ctx)}, ${p.projectId}, 'service', ${ref}, 'en', 'propose', ${userId})`
      await admin`
        insert into studio_tool_text_proposals (org_id, round_id, kind, entry_id, before, state, proposal)
        values (${A(ctx)}, ${roundId}, 'read', ${id}, ${JSON.stringify({ id, texts })}::text::json, 'open', ${JSON.stringify(proposal)}::text::json)`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.round && { roundId }) }, ...(request.query && { query: request.query(ref) }), ...(request.body && { body: request.body({ kind: 'service', ref }, id, roundId) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, roundId, id, ref, title, words], mixed: make(B(ctx)) }
    },
  }
}

/** #1775: a fixture of a route of something in the app store of A, and of a project of A that was made from it. */
function studioStoreFixture(request: { ofVersion?: true; ofProject?: true; waiting?: true; withdrawn?: true; query?: Record<string, string>; body?: (entryId: string, projectId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [entryId, title, words] = [Bun.randomUUIDv7(), `a-secret-in-the-store-${++n}`, 'a secret of the store of A']
      const { userId } = ctx.members.A.editor
      const files = [{ path: 'agents/secret-of-a.yaml', content: `id: secret-of-a # ${words}\n` }]
      const summary = { needs: { connections: [], models: [], roles: [] }, holds: { agents: 1, workflows: 0, rules: 0, actions: 0, documents: 0, tests: 0 }, flow: null }
      // Every route makes one for each role and pass, which is more than an organisation may have: those of long ago go
      await ctx.world.t.admin`delete from studio_store_entries where org_id = ${A(ctx)} and id not in (select id from studio_store_entries where org_id = ${A(ctx)} order by id desc limit 50)`
      await ctx.world.t.admin`insert into studio_store_entries (id, org_id, project_id, last_number, created_by, withdrawn_at) values (${entryId}, ${A(ctx)}, ${p.projectId}, 1, ${userId}, ${request.withdrawn ? new Date() : null})`
      await ctx.world.t.admin`
        insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, note, project_version, files, file_count, size_bytes, digest, summary, put_in_by, put_in_at, decided_at)
        values (${A(ctx)}, ${entryId}, 1, ${request.waiting ? 'waiting' : 'approved'}, ${title}, ${words}, 'finance', ${words}, 1, ${JSON.stringify(files)}::text::json, 1, 40, ${'5e'.repeat(32)}, ${summary}::jsonb, ${userId}, now(), ${request.waiting ? null : new Date()})`
      await ctx.world.t.admin`insert into studio_project_origins (org_id, project_id, entry_id, number) values (${A(ctx)}, ${p.projectId}, ${entryId}, 1)`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(request.ofProject ? { projectId: p.projectId } : { entryId }), ...(request.ofVersion && { number: '1' }) },
        ...(request.query && { query: request.query }),
        ...(request.body && { body: request.body(entryId, p.projectId) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, entryId, title, words], mixed: make(B(ctx)) }
    },
  }
}

/**
 * LIB-4: a fixture of a route of a project that A gave to other organisations. The one that a request names waits for the check by Nexgile, so nobody
 * else may know that it is there. Beside it stands one that everybody sees, which is no secret.
 */
function studioGivenFixture(request: { ofVersion?: true; ofAll?: true; ofEntry?: true; query?: Record<string, string>; body?: (entryId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { ids, input } = await studioStoreFixture().setup!(ctx)
      const { entryId } = input.params as { entryId: string }
      const { admin } = ctx.world.t
      const { userId } = ctx.members.A.editor
      const [givenId, title, words] = [Bun.randomUUIDv7(), `a-secret-given-${++n}`, 'a secret of what A gives']
      const files = JSON.stringify([{ path: 'agents/secret-of-a.yaml', content: `id: secret-of-a # ${words}\n` }])
      const summary = { needs: { connections: [], models: [], roles: [] }, holds: { agents: 1, workflows: 0, rules: 0, actions: 0, documents: 0, tests: 0 }, flow: null }
      await admin`delete from studio_given_projects where org_id = ${A(ctx)}`
      for (const orgId of [A(ctx), ...(request.ofEntry ? [B(ctx)] : [])]) await admin`insert into studio_giving (org_id, allowed_by, allowed_at) values (${orgId}, ${ctx.members.A.owner.userId}, now()) on conflict (org_id) do nothing`
      await admin`insert into studio_given_projects (id, org_id, entry_id, last_number, created_by, created_at) values (${givenId}, ${A(ctx)}, ${entryId}, 1, ${userId}, now())`
      await admin`
        insert into studio_given_versions (org_id, given_id, number, state, title, description, area, licence, note, store_number, files, file_count, size_bytes, digest, summary, sent_by, sent_at)
        values (${A(ctx)}, ${givenId}, 1, 'waiting', ${title}, ${words}, 'finance', 'MIT', ${words}, 1, ${files}::text::json, 1, 40, ${'6f'.repeat(32)}, ${summary}::jsonb, ${userId}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(!request.ofAll && { givenId }), ...(request.ofVersion && { number: '1' }) },
        ...(request.query && { query: request.query }),
        ...(request.body && { body: request.body(entryId) }),
      })
      return { input: make(A(ctx)), ids: [...ids, givenId, title, words], ...((!request.ofAll || request.ofEntry) && { mixed: make(B(ctx)) }) }
    },
  }
}

/** #1771: a fixture of a route of a shared text of A, which a project of A has. */
function studioTextFixture(request: { ofVersion?: true; ofProject?: true; query?: Record<string, string>; body?: (textId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [textId, name, title, words] = [Bun.randomUUIDv7(), `a-secret-text-${++n}`, `A secret text ${n}`, 'a secret text of A']
      const { userId } = ctx.members.A.editor
      // Every route makes one for each role and pass, which is more than an organisation may have: those of long ago go
      await ctx.world.t.admin`delete from studio_texts where org_id = ${A(ctx)} and id not in (select id from studio_texts where org_id = ${A(ctx)} order by id desc limit 20)`
      await ctx.world.t.admin`insert into studio_texts (id, org_id, name, version, created_by) values (${textId}, ${A(ctx)}, ${name}, 1, ${userId})`
      await ctx.world.t.admin`
        insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, note, written_by, written_at)
        values (${A(ctx)}, ${textId}, 1, ${title}, ${words}, ${`---\nname: ${name}\ndescription: ${words}\n---\n\n${words}\n`}, ${'5e'.repeat(32)}, 18, ${words}, ${userId}, now())`
      await ctx.world.t.admin`insert into studio_text_uses (org_id, project_id, text_id, version) values (${A(ctx)}, ${p.projectId}, ${textId}, 1)`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(request.ofProject ? { projectId: p.projectId } : { textId }), ...(request.ofVersion && { version: '1' }) },
        ...(request.query && { query: request.query }),
        ...(request.body && { body: request.body(textId) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, textId, name, title, words], mixed: make(B(ctx)) }
    },
  }
}

/** LIB-1: a fixture of a route of what A noted about its agents: one of a project in a folder with a tag and a role, and one of another platform. */
function studioRegistryFixture(request: (ids: { folderId: string; outsideId: string; projectId: string; folder: string; field: { id: string; name: string } }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: true } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [folderId, outsideId, folder] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-folder-${++n}`]
      const { userId } = ctx.members.A.editor
      const words = ['a secret tag of A', 'a secret role of A', `a-secret-platform-${n}`, 'a secret purpose of A', 'a secret choice of A', 'a secret note of A']
      const field = { id: Bun.randomUUIDv7(), name: `a-secret-field-${n}` }
      // Every route makes one for each role and pass, which is more than an organisation may have: those of long ago go
      await ctx.world.t.admin`delete from studio_registry_folders where org_id = ${A(ctx)} and id not in (select id from studio_registry_folders where org_id = ${A(ctx)} order by id desc limit 20)`
      await ctx.world.t.admin`delete from studio_registry_outside where org_id = ${A(ctx)} and id not in (select id from studio_registry_outside where org_id = ${A(ctx)} order by id desc limit 20)`
      await ctx.world.t.admin`insert into studio_registry_folders (id, org_id, name, name_key, created_by) values (${folderId}, ${A(ctx)}, ${folder}, ${folder}, ${userId})`
      await ctx.world.t.admin`
        insert into studio_registry_notes (org_id, project_id, agent, folder_id, owner_role, tags, changed_by, changed_at)
        values (${A(ctx)}, ${p.projectId}, 'secret-of-a', ${folderId}, ${words[1]!}, array[${words[0]!}], ${userId}, now())`
      await ctx.world.t.admin`
        insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, folder_id, tags, created_by, created_at, changed_by, changed_at)
        values (${outsideId}, ${A(ctx)}, ${`outside ${folder}`}, ${words[2]!}, ${words[3]!}, 'answers', 'nothing', ${folderId}, array[${words[0]!}], ${userId}, now(), ${userId}, now())`
      // BLD-3: a field of A that each agent has, and what A noted in it about both
      await ctx.world.t.admin`delete from studio_registry_fields where org_id = ${A(ctx)} and id not in (select id from studio_registry_fields where org_id = ${A(ctx)} order by id desc limit 20)`
      await ctx.world.t.admin`
        insert into studio_registry_fields (org_id, id, name, name_key, kind, choices, created_by, changed_at) values (${A(ctx)}, ${field.id}, ${field.name}, ${field.name}, 'choice', array[${words[4]!}, ${words[5]!}], ${userId}, now())`
      await ctx.world.t.admin`
        insert into studio_registry_values (org_id, id, project_id, agent, outside_id, name, name_key, vals, changed_by, changed_at) values
          (${A(ctx)}, ${Bun.randomUUIDv7()}, ${p.projectId}, 'secret-of-a', null, ${field.name}, ${field.name}, array[${words[4]!}], ${userId}, now()),
          (${A(ctx)}, ${Bun.randomUUIDv7()}, null, null, ${outsideId}, ${field.name}, ${field.name}, array[${words[5]!}], ${userId}, now())`
      const make = (orgId: string): FixtureRequest => {
        const { params, namesNothing: _, ...rest } = request({ folderId, outsideId, projectId: p.projectId, folder, field })
        return { params: { orgId, ...params }, ...rest }
      }
      const { namesNothing } = request({ folderId, outsideId, projectId: p.projectId, folder, field })
      return { input: make(A(ctx)), ids: [...p.ids, folderId, outsideId, folder, field.id, field.name, ...words], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** SCN-1: a fixture of a route of the security findings: one of A in a repository of A, with words that name it. */
function codeFindingFixture(request: (ids: { findingId: string; repositoryId: string }, ctx: TwoOrgContext) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: true } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const findingId = Bun.randomUUIDv7()
      const [title, path, scanner] = [`A secret weakness ${++n}`, `src/a-secret-file-${n}.ts`, `A secret scanner ${n}`]
      const at = new Date(ctx.world.clock.now)
      await ctx.world.t.admin`
        insert into security_findings (org_id, id, repository_id, area, kind, severity, confidence, title, told_by, path, start_line, end_line, group_key, state, state_at, first_seen_at, last_seen_at, opened_at, changed_at)
        values (${A(ctx)}, ${findingId}, ${r.repoId}, 'security', 'sql_injection', 'high', 'sure', ${title}, 'scanner:x', ${path}, 3, 3, 'security:sql_injection', 'new', ${at}, ${at}, ${at}, ${at}, ${at})`
      await ctx.world.t.admin`
        insert into security_finding_places (org_id, finding_id, source_kind, source_name, branch, severity, path, start_line, first_seen_at, last_seen_at)
        values (${A(ctx)}, ${findingId}, 'scanner', ${scanner}, 'main', 'high', ${path}, 3, ${at}, ${at})`
      const { namesNothing, params, ...rest } = request({ findingId, repositoryId: r.repoId }, ctx)
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [r.id, r.repoId, r.login, r.fullName, findingId, title, path, scanner], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** SCN-3: a fixture of a route of the other scanners: one of A with a project, an entry and a repair of a group, in a repository of A, with words that name it. */
function findingSourceFixture(request: (ids: { sourceId: string; projectId: string; batchId: string; repositoryId: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: boolean } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const [sourceId, projectId, findingId, batchId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, address, project, title] = [`A secret scanner ${++n}`, `https://a-secret-scanner-${n}.test`, `a-secret-project-${n}`, `a-secret-package-${n}`]
      const at = new Date(ctx.world.clock.now)
      const sql = ctx.world.t.admin
      await sql`
        insert into security_sources (org_id, id, kind, name, address, credential, writes_back, next_read_at, created_by, created_at, changed_at)
        values (${A(ctx)}, ${sourceId}, 'sonarqube', ${name}, ${address}, ${Buffer.from('not a key')}, true, ${at}, ${ctx.members.A.admin.userId}, ${at}, ${at})`
      await sql`insert into security_source_projects (org_id, id, source_id, key, name, repository_id, open) values (${A(ctx)}, ${projectId}, ${sourceId}, ${project}, ${project}, ${r.repoId}, 1)`
      await sql`
        insert into security_findings (org_id, id, repository_id, area, kind, severity, confidence, title, told_by, dependency, group_key, state, state_at, first_seen_at, last_seen_at, opened_at, changed_at)
        values (${A(ctx)}, ${findingId}, ${r.repoId}, 'security', 'vulnerable_dependency', 'high', 'sure', ${title}, 'scanner:x', ${{ ecosystem: 'npm', name: title, version: '1.0.0', fixedIn: '1.0.1' }}::jsonb, 'packages', 'new', ${at}, ${at}, ${at}, ${at}, ${at})`
      await sql`
        insert into security_finding_places (org_id, finding_id, source_kind, source_name, branch, severity, first_seen_at, last_seen_at) values (${A(ctx)}, ${findingId}, 'scanner', ${name}, 'main', 'high', ${at}, ${at})`
      await sql`insert into security_source_entries (org_id, project_id, key, finding_id, number, state, first_seen_at, last_seen_at) values (${A(ctx)}, ${projectId}, 'k', ${findingId}, ${project}, 'open', ${at}, ${at})`
      await sql`insert into security_batches (org_id, id, kind, group_key, asked_by, asked_at) values (${A(ctx)}, ${batchId}, 'packages', 'packages', ${ctx.members.A.editor.userId}, ${at})`
      await sql`
        insert into security_batch_pieces (org_id, batch_id, n, repository_id, packages, findings, changed_at)
        values (${A(ctx)}, ${batchId}, 1, ${r.repoId}, ${[{ ecosystem: 'npm', name: title, from: ['1.0.0'], to: '1.0.1', files: [], step: 'small' }]}::jsonb, array[${findingId}::uuid], ${at})`
      const { namesNothing, params, ...rest } = request({ sourceId, projectId, batchId, repositoryId: r.repoId })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [r.id, r.repoId, r.login, r.fullName, sourceId, projectId, findingId, batchId, name, address, project, title], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** SCN-4: a fixture of a route of the packages: a repository of A with a marked version, both read, whose package, file and owner have words that name it. */
function packageFixture(request: (ids: { placeId: string; markedId: string; repositoryId: string; name: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: boolean } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const [placeId, markedId, fileId, otherId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, path, team, version] = [`a-secret-package-${++n}`, `a-secret-folder-${n}/package-lock.json`, `@a-secret-team-${n}`, `a-secret-version-${n}`]
      const at = new Date(ctx.world.clock.now)
      const sql = ctx.world.t.admin
      await sql`
        insert into security_package_places (org_id, id, repository_id, kind, ref_type, ref_name, commit_sha, read_at, first_read_at, next_read_at, marked_by, created_at)
        values (${A(ctx)}, ${placeId}, ${r.repoId}, 'main', 'branch', 'main', ${'a'.repeat(40)}, ${at}, ${at}, ${at}, null, ${at}), (${A(ctx)}, ${markedId}, ${r.repoId}, 'marked', 'tag', ${version}, ${'b'.repeat(40)}, ${at}, ${at}, ${at}, ${ctx.members.A.editor.userId}, ${at})`
      for (const [id, place] of [[fileId, placeId], [otherId, markedId]] as const) {
        await sql`insert into security_package_files (org_id, id, place_id, path, ecosystem, signature, is_whole, packages, owners, read_at) values (${A(ctx)}, ${id}, ${place}, ${path}, 'npm', 's', true, 1, array[${team}], ${at})`
        await sql`insert into security_packages (org_id, file_id, ecosystem, name_key, name, version, is_direct, is_dev, since_at, is_since_least) values (${A(ctx)}, ${id}, 'npm', ${name}, ${name}, '1.0.0', true, false, ${at}, true)`
      }
      const { namesNothing, params, ...rest } = request({ placeId, markedId, repositoryId: r.repoId, name })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [r.id, r.repoId, r.login, r.fullName, placeId, markedId, fileId, otherId, ...(rest.query?.q || rest.body ? [] : [name]), path, team, version], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** AUT-6: a fixture of a route of the incidents: one of A with its alarm, a report, a message and a draft, and the agent that looked into it, with words that name them. */
function incidentFixture(request: (ids: { agentId: string; incidentId: string; projectId: string; repositoryId: string; itemId: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: boolean } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const f = await aFeedback(ctx)
      const ws = await aWorkspace(ctx)
      const [agentId, incidentId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, host, title, cause, draft] = [`A secret agent ${++n}`, `a-secret-webhook-${n}.test`, `A secret incident ${n}`, `A secret cause ${n}`, `A secret draft ${n}`]
      const at = new Date(ctx.world.clock.now)
      const { userId } = ctx.members.A.admin
      const db = ctx.world.t.admin
      await db`
        insert into incident_agents (org_id, id, name, on_since, project_ids, workspace_id, repository_ids, secrets, tell, tell_address, tell_host, budget_usd, per_day, time_zone, acts_for, created_by, created_at, changed_at)
        values (${A(ctx)}, ${agentId}, ${name}, ${at}, array[${f.projectId}::uuid], ${ws.id}, array[${r.repoId}::uuid], '{A_SECRET_NAME}', 'webhook', ${new Uint8Array([1])}, ${host}, 3, 20, 'UTC', ${userId}, ${userId}, ${at}, ${at})`
      const report = { title, found: true, summary: cause, causes: [{ what: cause, kind: 'code', speaksFor: [], speaksAgainst: [] }], doNow: 'A secret step', repair: 'A secret repair', notLooked: [], times: [], later: [] }
      await db`
        insert into incidents (org_id, id, number, agent_id, project_id, title, tool, repository_ids, state, began_at, first_alarm_at, last_alarm_at, round, report, report_at, reports, draft, draft_version, draft_at, draft_by, created_at, changed_at)
        select ${A(ctx)}, ${incidentId}, coalesce(max(number), 0) + 1, ${agentId}, ${f.projectId}, ${title}, 'grafana', array[${r.repoId}::uuid], 'reported', ${at}, ${at}, ${at}, 1, ${report}::jsonb, ${at}, 1, ${draft}, 1, ${at}, ${userId}, ${at}, ${at}
        from incidents where org_id = ${A(ctx)}`
      await db`insert into incident_alarms (org_id, item_id, incident_id, added_at, seen_times, seen_state, seen_began_at) values (${A(ctx)}, ${f.itemId}, ${incidentId}, ${at}, 1, 'firing', ${at}) on conflict do nothing`
      await db`insert into incident_events (org_id, id, incident_id, at, kind, data) values (${A(ctx)}, ${Bun.randomUUIDv7()}, ${incidentId}, ${at}, 'alarm', ${{ text: title }}::jsonb)`
      await db`insert into incident_messages (org_id, id, incident_id, kind, n, place, content, wanted_at) values (${A(ctx)}, ${Bun.randomUUIDv7()}, ${incidentId}, 'report', 1, ${host}, ${{ text: cause, links: [] }}::jsonb, ${at})`
      const { namesNothing, params, ...rest } = request({ agentId, incidentId, projectId: f.projectId, repositoryId: r.repoId, itemId: f.itemId })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [...f.ids, r.id, r.repoId, r.login, r.fullName, ws.id, agentId, incidentId, name, host, title, cause, draft, 'A_SECRET_NAME', 'A secret step', 'A secret repair'], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}

/** SCN-7: a check of a repository of A, with words that name it, and what A wants. */
function publicCodeFixture(request: (ids: { repositoryId: string }) => { query?: Record<string, string>; body?: unknown } = () => ({})): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const id = Bun.randomUUIDv7()
      const [branch, path, project, host] = [`a-copied-branch-${++n}`, `src/a-copied-file-${n}.ts`, `a-copied-package-${n}`, `codes-${n}.a.test`]
      const at = new Date(ctx.world.clock.now)
      const hit = { path, from: 1, to: 9, alike: 90, project: { name: project, version: '1.0.0', licence: 'GPL-3.0-only', url: null }, theirPath: 'index.js', theirFrom: 1, theirTo: 9, also: [], kind: 'strong', action: 'rewrite', isAllowed: false, foundBy: 'set', lines: [] }
      await ctx.world.t.admin`
        insert into public_code_checks (org_id, id, repository_id, branch, content_key, state, outcome, hits, lines, files, created_at, updated_at)
        values (${A(ctx)}, ${id}, ${r.repoId}, ${branch}, ${'a'.repeat(64)}, 'checked', 'rewrite', ${[hit]}::jsonb, 9, 1, ${at}, ${at})`
      await ctx.world.t.admin`
        insert into public_code_settings (org_id, is_on, rules, service_address, service_agreed_at, changed_at) values (${A(ctx)}, true, ${{ permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note' }}::jsonb, ${`https://${host}`}, ${at}, ${at})
        on conflict (org_id) do update set service_address = excluded.service_address, service_agreed_at = excluded.service_agreed_at`
      // No `mixed`: a route here takes no id of A in its place. The filter `repositoryId` finds nothing at B (routes.integration.ts)
      return { input: { params: { orgId: A(ctx) }, ...request({ repositoryId: r.repoId }) }, ids: [r.id, r.repoId, r.login, r.fullName, id, branch, path, project, host] }
    },
  }
}

/** SCN-2: a fixture of a route of the searches: one of A that a person stopped, in a repository of A, with words that name it. */
function codeSearchFixture(request: (ids: { searchId: string; repositoryId: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; /** So there is no id of A that B could send in its own organisation. */ namesNothing?: true } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const r = await aInstallation(ctx)
      const searchId = Bun.randomUUIDv7()
      const [branch, title, notes] = [`a-secret-branch-${++n}`, `src/a-secret-corner-${n}`, `A secret note ${n}`]
      const at = new Date(ctx.world.clock.now)
      await ctx.world.t.admin`
        insert into code_searches (org_id, id, repository_id, search, scope, trigger, requested_by, branch, status, reason, limit_usd, notes, not_read, created_at, updated_at)
        values (${A(ctx)}, ${searchId}, ${r.repoId}, 'weaknesses', 'all', 'person', ${ctx.members.A.editor.userId}, ${branch}, 'stopped', 'person_stopped', 5, ${notes}, ${[{ title, files: 1, why: 'timeout' }]}::jsonb, ${at}, ${at})`
      await ctx.world.t.admin`
        insert into code_search_settings (org_id, repository_id, search, limit_usd, night_limit_usd, notes, changed_by) values (${A(ctx)}, ${r.repoId}, 'weaknesses', 7, 3, ${notes}, ${ctx.members.A.admin.userId})`
      const { namesNothing, params, ...rest } = request({ searchId, repositoryId: r.repoId })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [r.id, r.repoId, r.login, r.fullName, searchId, branch, title, notes], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}
const SEARCH_BY_B = { atNight: true, eachMonth: true, beforeVersion: false, versionBranches: 'release/*', timeZone: 'UTC', limitUsd: 9, nightLimitUsd: 4, notes: 'By B', version: 1 }

/** SCN-6: a fixture of a route of an attack test of A, with a target that A owns, an agreement, and a run with the record of one request. */
function attackTestFixture(request: (ids: { targetId: string; runId: string; address: string; holeId: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; namesNothing?: true } = () => ({ namesNothing: true })): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [targetId, runId, holeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const address = `a-secret-shop-${++n}.test`
      const token = `nexgile-attack-test=secret${n}`
      const db = ctx.world.t.admin
      const sealed = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'attack-test-proof', id: targetId }, token)))
      const { repoId, fullName } = await aInstallation(ctx)
      await db`
        insert into attack_test_targets (org_id, id, address, proof, proof_at, token, ownership, repository_id, created_by, created_at, changed_at)
        values (${A(ctx)}, ${targetId}, ${address}, 'dns', ${`_nexgile-attack-test.${address} TXT`}, ${sealed}, 'proven', ${repoId}, ${ctx.members.A.editor.userId}, now(), now())`
      await db`
        insert into attack_test_agreements (org_id, target_id, addresses, window_days, window_from_hour, window_to_hour, window_time_zone, rate_per_second, accounts, contact, accepted_by, accepted_at, created_at, changed_at)
        values (${A(ctx)}, ${targetId}, ${[address]}, ${[1, 2, 3, 4, 5]}, 0, 23, 'UTC', 5, ${['owner@a-secret.test']}, 'A secret contact', ${ctx.members.A.owner.userId}, now(), now(), now())`
      await db`
        insert into attack_tests (org_id, id, target_id, status, checks, allowed_addresses, rate_per_second, window_days, window_from_hour, window_to_hour, window_time_zone, limit_usd, created_by, created_at, changed_at)
        values (${A(ctx)}, ${runId}, ${targetId}, 'stopped', ${['injection']}, ${[address]}, 5, ${[1, 2, 3, 4, 5]}, 0, 23, 'UTC', 10, ${ctx.members.A.editor.userId}, now(), now())`
      await db`
        insert into attack_test_requests (org_id, run_id, seq, at, method, host, path, purpose, allowed, refused, status)
        values (${A(ctx)}, ${runId}, 0, now(), 'GET', ${address}, '/a-secret-path', 'a secret purpose', true, null, 200)`
      await db`
        insert into attack_test_findings (org_id, run_id, id, check_kind, severity, title, detail, request_seq, created_at)
        values (${A(ctx)}, ${runId}, ${holeId}, 'injection', 'high', 'A secret hole', 'How to use a secret hole', 0, now())`
      const { namesNothing, params, ...rest } = request({ targetId, runId, address, holeId })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...params }, ...rest })
      return { input: make(A(ctx)), ids: [targetId, runId, address, 'a secret purpose', 'A secret contact', 'A secret hole', 'How to use a secret hole', fullName], ...(!namesNothing && { mixed: make(B(ctx)) }) }
    },
  }
}
const AGREEMENT_BY_B = { addresses: ['b-secret-shop.test'], window: { days: [1, 2, 3], fromHour: 9, toHour: 17, timeZone: 'UTC' }, ratePerSecond: 3, accounts: ['owner@b-secret.test'], contact: 'By B', version: 0 }

const OUTSIDE_BY_B = { name: 'By B', platform: 'p', purpose: 'x', does: 'answers', sees: 'nothing' }

/** FLW-6: a fixture of a route of the marked cases of a step of a project of A, with a case that somebody of A marked and a measurement that runs. `other`: another step, which can have this case. */
function studioClassFixture(request: { of?: 'project' | 'case' | 'measurement' | 'other'; body?: (caseId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [caseId, measurementId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const { userId } = ctx.members.A.editor
      const [workflow, step] = ['a-secret-mailbox', 'a-secret-step']
      const db = ctx.world.t.admin
      const seal = (label: string, id: string, value: unknown) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, JSON.stringify(value))))
      await db`
        insert into studio_class_cases (org_id, id, project_id, workflow, step, about_encrypted, content_encrypted, bytes, class, marked_by, marked_at, added_by)
        values (${A(ctx)}, ${caseId}, ${p.projectId}, ${workflow}, ${step}, ${await seal('studio-class-case-about', caseId, { excerpt: 'a secret order', characters: 14 })}, ${await seal('studio-class-case', caseId, 'a secret order')}, 14, 'a-secret-class', ${userId}, now(), ${userId})`
      // cases that a Runtime looks at stay where they are
      if (request.of !== 'other') await db`
        insert into studio_class_measurements (org_id, id, project_id, workflow, step, classes_digest, runtime, area, cases, created_by, created_at)
        values (${A(ctx)}, ${measurementId}, ${p.projectId}, ${workflow}, ${step}, ${`sha256:${'a'.repeat(64)}`}, 'a-secret-runtime', 'secret-area', 1, ${userId}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.of !== 'project' && { workflow, step: request.of === 'other' ? 'another-step' : step }), ...(request.of === 'case' && { caseId }), ...(request.of === 'measurement' && { id: measurementId }) },
        ...(request.body && { body: request.body(caseId) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, caseId, measurementId, workflow, step, 'a secret order', 'a-secret-class', 'a-secret-runtime', 'secret-area'], mixed: make(B(ctx)) }
    },
  }
}

/** QUA-1: a fixture of a route of a judge of A, which a project of A has, with an answer that somebody of A marked and a measurement that runs. */
function studioJudgeFixture(request: { of?: 'version' | 'answer' | 'project' | 'measure' | 'measurement'; body?: (name: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [judgeId, answerId, measurementId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, title, words] = [`a-secret-judge-${++n}`, `A secret judge ${n}`, 'a secret question of A']
      const { userId } = ctx.members.A.editor
      const db = ctx.world.t.admin
      // Every route makes one for each role and pass: those of long ago go
      await db`delete from studio_judges where org_id = ${A(ctx)} and id not in (select id from studio_judges where org_id = ${A(ctx)} order by id desc limit 20)`
      await db`insert into studio_judges (id, org_id, name, version, created_by) values (${judgeId}, ${A(ctx)}, ${name}, 1, ${userId})`
      await db`
        insert into studio_judge_versions (org_id, judge_id, version, title, about, file, counts_as, least, most, good_from, note, written_by, written_at)
        values (${A(ctx)}, ${judgeId}, 1, ${title}, ${words}, ${`id: ${name}\ntitle: ${title}\ndescription: ${words}\nversion: 1\nquestion: ${words}\nscale: yes_no\n`}, 'yes_no', 0, 1, 1, ${words}, ${userId}, now())`
      const seal = (label: string, id: string, value: unknown) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, JSON.stringify(value))))
      await db`
        insert into studio_judge_answers (org_id, id, judge_id, about_encrypted, content_encrypted, bytes, mark, marked_on, marked_by, marked_at, added_by)
        values (${A(ctx)}, ${answerId}, ${judgeId}, ${await seal('studio-judge-answer-about', answerId, { name: 'a secret letter', excerpt: 'a secret answer', characters: 15 })}, ${await seal('studio-judge-answer', answerId, { text: 'a secret answer' })}, 15, 1, 'yes_no', ${userId}, now(), ${userId})`
      await db`
        insert into studio_judge_measurements (org_id, id, judge_id, version, project_id, runtime, area, times, answers, created_by, created_at)
        values (${A(ctx)}, ${measurementId}, ${judgeId}, 1, ${p.projectId}, 'a-secret-runtime', 'secret-area', 1, 1, ${userId}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: {
          orgId, ...(request.of === 'project' || request.of?.startsWith('measure') ? { projectId: p.projectId } : {}), ...(request.of !== 'project' && { judgeId }),
          ...(request.of === 'version' && { version: '1' }), ...(request.of === 'answer' && { answerId }), ...(request.of === 'measurement' && { id: measurementId }),
        },
        ...(request.body && { body: request.body(name) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, judgeId, answerId, measurementId, name, title, words, 'a secret letter', 'a secret answer', 'a-secret-runtime', 'secret-area'], mixed: make(B(ctx)) }
    },
  }
}

/** EVA-5: a fixture of a route of a judge of A that is a program: a version waits in the library, the project has it, the last tests left what it can look at, and somebody tried it. */
function studioProgramJudgeFixture(request: { of: 'library' | 'project' | 'try'; body?: (name: string) => unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [judgeId, tryId, orderId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, title, code] = [`a-secret-program-${++n}`, `A secret program ${n}`, 'def judge(seen):\n    return "right"  # a secret line\n']
      const [{ userId }, admin, db] = [ctx.members.A.editor, ctx.members.A.admin.userId, ctx.world.t.admin]
      const actor: StudioActor = { userId, audit: { type: 'user', id: userId }, meta: { requestId: 'isolation', ip: null, userAgent: null } }
      const files = [{ path: `judges/${name}.yaml`, content: `id: ${name}\ntitle: ${title}\nversion: 1\ncode: { language: python, script: ${name} }\n` }, { path: `scripts/${name}.py`, content: `${code}# of the project\n` }]
      await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => saveStudioVersion(studioEnv(ctx.world.deps), tx, actor, p.projectId, { base: 2, message: '', files, deleted: [] }), { userId })
      await db`delete from studio_judges where org_id = ${A(ctx)} and id not in (select id from studio_judges where org_id = ${A(ctx)} order by id desc limit 20)`
      await db`insert into studio_judges (id, org_id, name, version, created_by) values (${judgeId}, ${A(ctx)}, ${name}, 1, ${userId})`
      await db`
        insert into studio_judge_versions (org_id, judge_id, version, title, about, file, counts_as, least, most, good_from, note, written_by, written_at, code, language, state)
        values (${A(ctx)}, ${judgeId}, 1, ${title}, '', ${files[0]!.content}, 'yes_no', 0, 1, 1, 'a secret note', ${userId}, now(), ${code}, 'python', 'waits')`
      const seal = (label: string, id: string, value: unknown) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, JSON.stringify(value))))
      const rows = { from: 'tests', runtime: 'a-secret-runtime', area: 'secret-area', scale: { least: 0, most: 1, goodFrom: 1 }, leftOut: 0, rows: [{ title: 'A secret test', test: 'secret-test', tryId: null, missing: null, seen: 'a secret answer' }] }
      await db`
        insert into studio_judge_tries (org_id, id, project_id, created_by, rows_encrypted, state, ended_at, results_encrypted) values (${A(ctx)}, ${tryId}, ${p.projectId}, ${admin}, ${await seal('studio-judge-try-rows', tryId, rows)}, 'done', now(),
          ${await seal('studio-judge-try-results', tryId, { 0: { mark: 1, reason: 'a secret reason', line: null, printed: '', ms: 1, aroundMs: 2 } })})`
      await db`
        insert into studio_judged_runs (org_id, project_id, order_id, version, runs, left_out, content_encrypted, at)
        values (${A(ctx)}, ${p.projectId}, ${orderId}, 2, 0, 0, ${await seal('studio-judged-runs', orderId, { runs: [], leftOut: 0 })}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(request.of === 'library' ? { judgeId, version: '1' } : { projectId: p.projectId }), ...(request.of === 'try' && { id: tryId }) },
        ...(request.body && { body: request.body(name) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, judgeId, tryId, orderId, name, title, 'a secret line', 'a secret note', 'a-secret-runtime', 'secret-area', 'A secret test', 'a secret answer', 'a secret reason'], mixed: make(B(ctx)) }
    },
  }
}

/** STP-3: a fixture of a route of a design for emails of A. Version 1 is in use, and there is a draft, or a version that waits for its signature. */
function studioMailDesignFixture(request: { of?: 'version'; waits?: true; body?: (of: { keyId: string }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [designId, keyId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, title, words, front] = [`a-secret-design-${++n}`, `A secret design ${n}`, `A secret line of A ${n}`, `https://a-secret-page-${n}.acme.test/`]
      const digest = createHash('sha256').update(designId).digest('hex')
      const [{ userId }, db] = [ctx.members.A.editor, ctx.world.t.admin]
      const design = JSON.stringify({ colours: { header: '#0f3d66', button: '#0f3d66' }, texts: { en: { header: words, footer: words } }, front })
      await db`delete from studio_mail_designs where org_id = ${A(ctx)}`
      await db`delete from studio_mail_fronts where org_id = ${A(ctx)}`
      await db`delete from studio_signing_keys where org_id = ${A(ctx)} and name = 'A secret key of A for designs'`
      await db`
        insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_by, created_at, replaced_at)
        values (${keyId}, ${A(ctx)}, 'A secret key of A for designs', 'a public key', ${digest}, ${userId}, now(), now())`
      await db`insert into studio_mail_fronts (org_id, address, reason, added_by, added_at) values (${A(ctx)}, ${front}, ${words}, ${userId}, now())`
      await db`
        insert into studio_mail_designs (org_id, id, name, title, header_colour, button_colour, front, draft, revision, changed_by, changed_at, created_by, created_at)
        values (${A(ctx)}, ${designId}, ${name}, ${title}, '#0f3d66', '#0f3d66', ${front}, ${request.waits ? null : design}::text::json, 1, ${userId}, now(), ${userId}, now())`
      await db`
        insert into studio_mail_design_versions (org_id, design_id, number, revision, title, front, design, file, taken_by, taken_at, signed_by, signed_at, signed_with, digest)
        values (${A(ctx)}, ${designId}, 1, 1, ${title}, ${front}, ${design}::text::json, ${Buffer.from(words)}, ${userId}, now(), ${userId}, now(), ${keyId}, ${digest})`
      if (request.waits) await db`
        insert into studio_mail_design_versions (org_id, design_id, number, revision, title, front, design, file, taken_by, taken_at) values (${A(ctx)}, ${designId}, 2, 1, ${title}, ${front}, ${design}::text::json, ${Buffer.from(words)}, ${userId}, now())`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, designId, ...(request.of === 'version' && { number: '1' }) }, ...(request.body && { body: request.body({ keyId }) }) })
      return { input: make(A(ctx)), ids: [designId, keyId, name, title, words, front, digest, 'A secret key of A for designs'], mixed: make(B(ctx)) }
    },
  }
}
/** The same for a route without a design in its address. */
const studioMailDesignsFixture = (body?: unknown): IsolationFixture => ({
  setup: async (ctx) => {
    const { ids } = await studioMailDesignFixture().setup!(ctx)
    return { input: { params: { orgId: A(ctx) }, ...(body !== undefined && { body }) }, ids }
  },
})

/** FLW-4: a fixture of a route of a decision table in the library of A, which a project of A has. */
function studioDecisionTableFixture(request: { of?: 'version' | 'project' | 'effect'; body?: (of: { name: string; projectId: string; tableId: string }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const tableId = Bun.randomUUIDv7()
      const [name, title, words] = [`a-secret-library-table-${++n}`, `A secret rule of the library ${n}`, 'a secret sentence of A']
      const { userId } = ctx.members.A.editor
      const db = ctx.world.t.admin
      const rule = {
        id: name, title, description: words, version: 1, input: { type: 'object', properties: { days: { type: 'integer' } }, required: ['days'] }, output: { type: 'object', properties: { say: { type: 'string' } }, required: ['say'] },
        table: { rows: [{ id: 'all', when: {}, then: { say: words } }] }, state: 'draft', source: { kind: 'person', ref: words }, owner: 'role:lead', valid: { from: '2026-01-01', until: null },
      }
      // Every route makes one for each role and pass: those of long ago go
      await db`delete from studio_decision_tables where org_id = ${A(ctx)} and id not in (select id from studio_decision_tables where org_id = ${A(ctx)} order by id desc limit 20)`
      await db`insert into studio_decision_tables (id, org_id, name, version, owner_id, created_by) values (${tableId}, ${A(ctx)}, ${name}, 1, ${userId}, ${userId})`
      await db`
        insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, note, written_by, written_at, decided_at)
        values (${A(ctx)}, ${tableId}, 1, ${title}, ${words}, 'one', 1, 1, 1, (${JSON.stringify(rule)}::text)::json, 'open', ${words}, ${userId}, now(), now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...((request.of === 'project' || request.of === 'effect') && { projectId: p.projectId }), ...(request.of !== 'project' && { tableId }), ...(request.of === 'version' && { version: '1' }) },
        ...(request.body && { body: request.body({ name, projectId: p.projectId, tableId }) }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, tableId, name, title, words], mixed: make(B(ctx)) }
    },
  }
}

const EXAMPLE_BY_B = { place: 'input', text: 'By B', then: 'pass', waits: false, hidden: [], note: '' }
const NOBODYS_ID = '00000000-0000-7000-8000-000000000000'

/** Today, for a report about a time. */
const today = (): { from: string; to: string } => {
  const day = new Date().toISOString().slice(0, 10)
  return { from: day, to: day }
}

/** SAF-1, SAF-2: a fixture of a route of the content rules of A. A has a signed version 1, version 2 is in `state`, and there is an example. */
function studioContentRulesFixture(request: { state?: 'draft' | 'asked' | 'approved'; number?: true; example?: true; set?: true; params?: Record<string, string>; query?: Record<string, string>; body?: (draft: { id: string; revision: number }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [signed, open, key] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [word, why, digest] = [`a-secret-word-${++n}`, `Why a secret rule of A is so ${n}`, createHash('sha256').update(signed).digest('hex')]
      const [state, { userId }, db] = [request.state ?? 'draft', ctx.members.A.editor, ctx.world.t.admin]
      const rules = { content: { own: [{ name: 'a-secret-list', words: [word] }] }, sets: { gdpr: { edition: 1, adds: {}, by: userId, lawyer: { name: `A secret lawyer ${n}`, on: '2026-12-01', by: userId } } } }
      const seal = (label: string, id: string, value: unknown) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, JSON.stringify(value))))
      await db`delete from studio_content_rules where org_id = ${A(ctx)}`
      // the page about signing shows a limited number of keys, and a run of all requests makes one here each time
      await db`delete from studio_signing_keys where org_id = ${A(ctx)} and name = 'A secret key of A for rules'`
      await db`
        insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_by, created_at, replaced_at)
        values (${key}, ${A(ctx)}, 'A secret key of A for rules', 'a public key', ${digest}, ${userId}, now(), now())`
      await db`
        insert into studio_content_rules (org_id, id, number, state, revision, rules_encrypted, written_by, changed_by, changed_at, asked_by, asked_at, asked_words, approved_by, approved_at, approved_words, file_encrypted, signed_by, signed_at, signed_with, digest, file_bytes)
        values (${A(ctx)}, ${signed}, 1, 'signed', 1, ${await seal('studio-content-rules', signed, rules)}, array[${userId}]::uuid[], ${userId}, now(), ${userId}, now(), ${why}, ${userId}, now(), ${why}, ${await seal('studio-content-rules-file', signed, { file: word })}, ${userId}, now(), ${key}, ${digest}, 9)`
      const [asked, approved] = [state !== 'draft', state === 'approved']
      await db`
        insert into studio_content_rules (org_id, id, number, state, revision, rules_encrypted, written_by, changed_by, changed_at, asked_by, asked_at, asked_words, approved_by, approved_at, approved_words, file_encrypted)
        values (${A(ctx)}, ${open}, 2, ${state}, 1, ${await seal('studio-content-rules', open, { ...rules, models: { names: ['a-secret-model'] } })}, array[${userId}]::uuid[], ${userId}, now(), ${asked ? userId : null}, ${asked ? new Date() : null}, ${asked ? why : null},
          ${approved ? userId : null}, ${approved ? new Date() : null}, ${approved ? why : null}, ${approved ? await seal('studio-content-rules-file', open, { file: word }) : null}::bytea)`
      const [exampleId, text] = [Bun.randomUUIDv7(), `A secret example ${n}`]
      await db`delete from studio_rule_examples where org_id = ${A(ctx)}`
      await db`
        insert into studio_rule_examples (org_id, id, revision, example_encrypted, chars, added_by, added_at, changed_by, changed_at)
        values (${A(ctx)}, ${exampleId}, 1, ${await seal('studio-rule-example', exampleId, { place: 'input', text, then: 'pass', waits: false, hidden: [], note: '' })}, ${text.length}, ${userId}, now(), ${userId}, now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, ...(request.number && { number: '1' }), ...(request.example && { exampleId }), ...(request.set && { set: 'gdpr' }), ...request.params }, ...(request.query && { query: request.query }),
        ...(request.body && { body: request.body({ id: open, revision: 1 }) }),
      })
      return { input: make(A(ctx)), ids: [signed, open, key, word, why, digest, exampleId, text, 'a-secret-list', 'a-secret-model', 'A secret lawyer', 'A secret key of A'], ...((request.number || request.example || request.set) && { mixed: make(B(ctx)) }) }
    },
  }
}

/** GRD-3: a fixture of a route of the papers for an assessor, with a control of A whose state somebody has said and a file of A. */
function studioRulePapersFixture(request: { file?: true; point?: true; query?: Record<string, string>; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { userId } = ctx.members.A.admin
      const [name, says, why] = [`a-secret-paper-${++n}.txt`, `what a secret paper of A says ${n}`, `Why a secret control of A is open ${n}`]
      const { id } = await ctx.world.deps.objects.putFromServer({ orgId: ctx.orgA.id, class: 'studio_rule_paper', fileName: name, contentType: 'application/octet-stream', body: new TextEncoder().encode(says), createdBy: userId, ownerRef: 'studio_rule_paper:irap' })
      await ctx.world.t.admin`insert into studio_paper_files (org_id, id, law, points, revision, added_by, added_at) values (${A(ctx)}, ${id}, 'irap', array['ism:ISM-0393', 'irap:Papers.1'], 1, ${userId}, now())`
      const reason = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-control-state', id: 'ism:ISM-0393' }, why)))
      await ctx.world.t.admin`
        insert into studio_control_states (org_id, law, point, state, evidence, reason_encrypted, edition, revision, changed_by, changed_at) values (${A(ctx)}, 'ism', 'ISM-0393', 'ineffective', 'poor', ${reason}, 'a secret edition of A', 1, ${userId}, now())
        on conflict (org_id, law, point) do update set reason_encrypted = excluded.reason_encrypted, revision = 1`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, set: 'irap', ...(request.file && { fileId: id }), ...(request.point && { point: 'ISM-0393' }) }, ...(request.query && { query: request.query }), ...(request.body !== undefined && { body: request.body }),
      })
      return { input: make(A(ctx)), ids: [id, name, says, why, 'a secret edition of A'], ...(request.file && { mixed: make(B(ctx)) }) }
    },
  }
}

/** EVL-4: a fixture of a route of a set of settled cases in a project of A. The one case in it is locked. `ofRuns`: it is a real run that somebody proposes for the project (EVA-6). */
function studioTestsFixture(request: { ofCase?: true; ofSet?: true; ofRuns?: true; query?: Record<string, string>; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const id = Bun.randomUUIDv7()
      const [title, caseId] = [`a-secret-set-${++n}`, createHash('sha1').update(id).digest('hex').slice(0, 16)]
      const { userId } = ctx.members.A.admin
      await ctx.world.t.admin`
        insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret, created_by, asked_for, asked_by, asked_at)
        values (${id}, ${A(ctx)}, ${p.projectId}, ${title}, ${request.ofRuns ? 'runs' : 'rule'}, 'a-secret-rule', ${userId}, ${'5e'.repeat(32)}, ${userId}, ${request.ofRuns ? 'rows' : null}, ${request.ofRuns ? userId : null}, ${request.ofRuns ? new Date() : null})`
      const run = request.ofRuns ? JSON.stringify({ test: { id: 'a-secret-run', title: 'A secret run', workflow: 'refund', expect: { result: 'booked' } }, says: 'open', version: '1.0.0', digest: '5e'.repeat(32), note: null, made: [] }) : null
      await ctx.world.t.admin`
        insert into studio_test_cases (org_id, project_id, set_id, case_id, state, locked, input, said, right_answer, added_by, run, waits)
        values (${A(ctx)}, ${p.projectId}, ${id}, ${caseId}, 'ready', true, '{"word":"a secret input of A"}', '[{"decision":{"allowed":true},"day":null,"times":1}]', '{"allowed":true}', ${userId}, ${run}::text::json, ${run !== null})`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...((request.ofSet || request.ofCase) && { setId: id }), ...(request.ofCase && { caseId }) },
        ...(request.query && { query: request.query }),
        ...(request.body !== undefined && { body: request.body }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, id, title, caseId, 'a-secret-rule', 'a secret input of A', '5e'.repeat(32)], mixed: make(B(ctx)) }
    },
  }
}

/** QUA-6: the numbers of a test report of a project of A. */
function studioTrendFixture({ ofOne, query }: { ofOne?: true; query?: Record<string, string> } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const id = Bun.randomUUIDv7()
      const title = `a-secret-test-${++n}`
      const numbers = JSON.stringify({ tests: 1, right: 0, runs: 1, rightRuns: 0, costUsd: 0.01, ms: 100, judges: [] })
      await ctx.world.t.admin`
        insert into studio_test_numbers (org_id, id, project_id, project_version, digest, source, added_at, test_set, result, tested_at, numbers, outcomes)
        values (${A(ctx)}, ${id}, ${p.projectId}, 1, ${'5e'.repeat(32)}, 'file', now(), ${'5f'.repeat(32)}, 'failed', now(), ${numbers}::text::jsonb, ${JSON.stringify({ right: [], wrong: [{ id: title, title }] })}::text::jsonb)`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(ofOne && { reportId: id }) }, ...(query && { query }) })
      return { input: make(A(ctx)), ids: [...p.ids, id, title, '5e'.repeat(32), '5f'.repeat(32)], mixed: make(B(ctx)) }
    },
  }
}

/** QUA-3: a test that a Runtime of A proposed for a project of A. */
function studioCaseTestFixture({ ofOne = true }: { ofOne?: boolean } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const id = Bun.randomUUIDv7()
      const title = `a-secret-case-${++n}`
      const test = `id: ${title}\ntitle: ${title}\nworkflow: refund\nexpect: { result: "a secret result of A" }\n`
      await ctx.world.t.admin`
        insert into studio_case_tests (org_id, id, project_id, runtime, package, version, digest, title, test, came_at)
        values (${A(ctx)}, ${id}, ${p.projectId}, 'A secret Runtime of A', 'a-secret-package', '1.0.0', ${'5e'.repeat(32)}, ${title}, ${test}, now())`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(ofOne && { proposalId: id }) } })
      return { input: make(A(ctx)), ids: [...p.ids, id, title, 'A secret Runtime of A', 'a-secret-package', 'a secret result of A'], mixed: make(B(ctx)) }
    },
  }
}

/** STU-3: a document that A's owner gave to the assistant and that waits for a message. */
function studioDocumentFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const documentId = crypto.randomUUID()
      const [name, content] = ['a-secret-procedure-of-a.txt', 'A secret sentence of a procedure']
      const owner = ctx.members.A.owner.userId
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        (tx) => tx.named('test.studio_document')`
          insert into studio_chat_documents (id, org_id, project_id, user_id, name, content, chars) values (${documentId}, ${tx.orgId}, ${p.projectId}, ${owner}, ${name}, ${content}, ${content.length})`,
        { userId: owner },
      )
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, documentId } })
      return { input: make(A(ctx)), ids: [...p.ids, documentId, name, content], mixed: make(B(ctx)) }
    },
  }
}

/** STU-8: a fixture of a route of the releases of a project of A: one that waits for a second person or for its signature, with its report, or one that was signed with A's key. */
function studioReleaseFixture(request: { state?: 'asked' | 'approved' | 'published'; ofRelease?: true; ofReport?: true; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const state = request.state ?? 'published'
      const [release, report, key] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [name, words, digest] = [`a-secret-package-${++n}`, `Why a secret package goes out ${n}`, createHash('sha256').update(release).digest('hex')]
      const { userId } = ctx.members.A.admin
      const db = ctx.world.t.admin
      const [reviewed, published] = [state !== 'asked', state === 'published']
      // the page about signing shows a limited number of keys, and only a signed release has one
      if (published) await db`
        insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_by, created_at, replaced_at)
        values (${key}, ${A(ctx)}, 'A secret key of A', 'a public key', ${digest}, ${userId}, now(), now())`
      await db`
        insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_by, added_at) values (${report}, ${A(ctx)}, ${p.projectId}, ${digest}, 'file', '{"a":"secret report"}', ${userId}, now())`
      await db`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, report_id, asked_by, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with, published_by, published_at, file_digest, file_bytes)
        values (${release}, ${A(ctx)}, ${p.projectId}, 2, ${name}, '1.0.0', ${digest}, ${state}, ${report}, ${userId}, now(), ${words},
          ${reviewed ? userId : null}, ${reviewed ? new Date() : null}, ${reviewed ? words : null}, ${reviewed ? '{"a":"secret statement"}' : null}::bytea,
          ${published ? key : null}, ${published ? userId : null}, ${published ? new Date() : null}, ${published ? digest : null}, ${published ? 16 : null})`
      if (published) await db`insert into studio_release_files (org_id, release_id, archive) values (${A(ctx)}, ${release}, 'the file of a secret package')`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.ofRelease && { releaseId: release }), ...(request.ofReport && { reportId: report }) },
        ...(request.body !== undefined && { body: request.body }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, release, report, key, name, words, digest, 'secret report', 'secret statement', 'the file of a secret package', 'A secret key of A'], mixed: make(B(ctx)) }
    },
  }
}

/** STU-8: a fixture of a route of the tests of a project of A in a connected Runtime of A, which run now. */
function studioTestRunFixture(request: { stop?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [run, runtimeId, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-test-runtime-${++n}`]
      const db = ctx.world.t.admin
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      await db`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at)
        values (${run}, ${A(ctx)}, ${runtimeId}, 'tests', 1, 'try-out', ${p.projectId}, 2, 'a sealed order', ${ctx.members.A.owner.userId}, now(), now() + interval '15 minutes')`
      const make = (orgId: string): FixtureRequest => (request.stop ? { params: { orgId, projectId: p.projectId, testRunId: run } } : { params: { orgId, projectId: p.projectId }, body: { version: 2, runtimeId, area: 'try-out' } })
      return { input: make(A(ctx)), ids: [...p.ids, run, runtimeId, name], mixed: make(B(ctx)) }
    },
  }
}

/** DAT-4: a fixture of a route that asks a test database of a connected Runtime of A for a project of A, with a list that is asked for now. */
function studioTablesFixture(request: { ofWork?: true; body?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [workId, runtimeId, name, connection] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-database-runtime-${++n}`, `secret-warehouse-${n}`]
      const db = ctx.world.t.admin
      const said = { takes: ['tables'], areas: [{ id: 'try-out', isTest: true, open: 0, active: [], databases: [connection] }] }
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, link, said, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', 3, ${said}, now())`
      const order = JSON.stringify({ do: 'tables', id: workId, link: 3, area: 'try-out', connection, work: { do: 'list' } })
      const sealed = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-order', id: workId }, order)))
      await db`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at)
        values (${workId}, ${A(ctx)}, ${runtimeId}, 'tables', 3, 'try-out', ${p.projectId}, 2, ${sealed}, ${ctx.members.A.owner.userId}, now(), now() + interval '15 minutes')`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.ofWork && { workId }) }, ...(request.body && { body: { do: 'list', runtimeId, area: 'try-out', connection } }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, workId, runtimeId, name, connection], mixed: make(B(ctx)) }
    },
  }
}

/** CNX-8: a fixture of a route that asks a system of the company through a connected Runtime of A for a project of A, with a question that is open now. */
function studioSystemsFixture(request: { ofWork?: true; body?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [workId, runtimeId, name, connection] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `a-secret-system-runtime-${++n}`, `secret-crm-${n}`]
      const db = ctx.world.t.admin
      const said = { takes: ['fields'], areas: [{ id: 'try-out', isTest: true, open: 0, active: [], systems: [{ connection, app: 'salesforce' }] }] }
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, link, said, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', 7, ${said}, now())`
      const order = JSON.stringify({ do: 'fields', id: workId, link: 10, area: 'try-out', connection, work: { do: 'kinds' } })
      const sealed = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-order', id: workId }, order)))
      await db`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at)
        values (${workId}, ${A(ctx)}, ${runtimeId}, 'fields', 7, 'try-out', ${p.projectId}, 2, ${sealed}, ${ctx.members.A.owner.userId}, now(), now() + interval '15 minutes')`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.ofWork && { workId }) }, ...(request.body && { body: { do: 'kinds', runtimeId, area: 'try-out', connection } }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, workId, runtimeId, name, connection], mixed: make(B(ctx)) }
    },
  }
}

/** FLW-5: a signed release of A that lets another package use one of its flows. */
function studioPackagesFixture(request: { ofPackage?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { input, ids } = await studioReleaseFixture({ ofRelease: true }).setup!(ctx)
      const [flow, title] = [`a-secret-flow-${++n}`, `A secret title ${n}`]
      const offers = [{ kind: 'workflow', id: flow, title, openTo: ['caller'], expects: { input: { type: 'object', properties: {} } } }]
      const [row] = (await ctx.world.t.admin`update studio_releases set offers = ${{ offers }}::jsonb->'offers' where id = ${input.params!.releaseId!} returning package`) as Array<{ package: string }>
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...(request.ofPackage && { name: row!.package }) }, query: { caller: 'caller' } })
      return { input: make(A(ctx)), ids: [...ids, flow, title], ...(request.ofPackage && { mixed: make(B(ctx)) }) }
    },
  }
}

/** STU-8: a fixture of a route of the keys that sign A's releases. */
function studioSigningFixture(body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = Bun.randomUUIDv7()
      const [name, digest] = [`A secret key ${++n}`, createHash('sha256').update(id).digest('hex')]
      await ctx.world.t.admin`
        insert into studio_signing_keys (id, org_id, name, public_key, key_id, private_key_encrypted, created_by, created_at, replaced_at)
        values (${id}, ${A(ctx)}, ${name}, 'a public key', ${digest}, 'a sealed key', ${ctx.members.A.owner.userId}, now(), now())`
      return { input: { params: { orgId: A(ctx) }, ...(body !== undefined && { body }) }, ids: [id, name, digest] }
    },
  }
}

/** STU-3: a fixture of a route of a chat with Studio's assistant, which A's owner had about a project of A and which proposes a file. */
function studioChatFixture(request: { body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [chatId, questionId, answerId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
      const owner = ctx.members.A.owner.userId
      const words = ['A secret question for Studio', 'A secret answer of Studio', 'A secret summary of Studio', 'agents/secret-draft.yaml']
      await ctx.world.t.db.withOrg(
        ctx.orgA.id,
        async (tx) => {
          await tx.named('test.studio_chat')`insert into studio_chats (id, org_id, project_id, user_id, title) values (${chatId}, ${tx.orgId}, ${p.projectId}, ${owner}, ${words[0]!})`
          await tx.named('test.studio_chat_messages')`
            insert into studio_chat_messages (id, org_id, chat_id, role, text, status, max_cost_usd, cost_usd, finished_at)
            values (${questionId}, ${tx.orgId}, ${chatId}, 'person', ${words[0]!}, 'done', null, null, null),
                   (${answerId}, ${tx.orgId}, ${chatId}, 'assistant', ${words[1]!}, 'done', 0.5, 0.01, now())`
          await tx.named('test.studio_draft')`
            insert into studio_drafts (org_id, chat_id, base_version, revision, summary, files)
            values (${tx.orgId}, ${chatId}, 2, 1, ${words[2]!}, ${JSON.stringify([[words[3], 'id: secret-draft\n']])}::text::jsonb)`
        },
        { userId: owner },
      )
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, chatId }, ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...p.ids, chatId, questionId, answerId, ...words, 'secret-draft'], mixed: make(B(ctx)) }
    },
  }
}

/** STU-12: a fixture of a route that names a Runtime that A connected with Studio in its path. */
function studioRuntimeFixture(body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = Bun.randomUUIDv7()
      const name = `a-secret-studio-runtime-${++n}`
      await ctx.world.t.admin`
        insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${id}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, runtimeId: id }, ...(body !== undefined && { body }) })
      return { input: make(A(ctx)), ids: [id, name], mixed: make(B(ctx)) }
    },
  }
}

/** HST-1: the trial of A, which B must neither see nor wake, end or open. */
function studioTrialFixture(request: { state?: 'ready' | 'sleeping'; body?: (trialId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [id, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const place = `a-secret-place-${++n}`
      const db = ctx.world.t.admin
      await db`delete from studio_trials where org_id = ${A(ctx)}`
      await db`insert into studio_runtimes (id, org_id, name) values (${runtimeId}, ${A(ctx)}, ${`a-secret-studio-runtime-${n}`})`
      await db`
        insert into studio_trials (id, org_id, label, state, place, created_at, ends_at, limit_usd, runtime_id, state_at, next_at, ready_at)
        values (${id}, ${A(ctx)}, ${String(n).padStart(20, 'a')}, ${request.state ?? 'ready'}, ${place}, now(), now() + interval '14 days', 20, ${runtimeId}, now(), now(), now())`
      return { input: { params: { orgId: A(ctx) }, ...(request.body && { body: request.body(id) }) }, ids: [id, runtimeId, place] }
    },
  }
}

/** RDY-6: the hosted Runtime of A with its secrets, an address that it may reach and an own name, which B must neither see nor change, end or carry away. */
function studioHostedFixture(request: { state?: 'ready' | 'leaving' | 'none'; body?: (hostedId: string) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const [id, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [host, client, note] = [`a-secret-host-${++n}.acme.test`, `a-secret-client-${n}`, `a-secret-note-${n}`]
      const db = ctx.world.t.admin
      const { deps } = ctx.world
      await db`delete from studio_hosted where org_id = ${A(ctx)}`
      const input = { params: { orgId: A(ctx) }, ...(request.body && { body: request.body(id) }) }
      if (request.state === 'none') return { input, ids: [] }
      const secrets = await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) =>
        sealSecrets({ encryptForOrg: (t, c, plain) => deps.keys.encryptForOrg(t, c, plain), decryptForOrg: (t, c, value) => deps.keys.decryptForOrg(t, c, value), ownKeys: () => { throw new Error('no own key') } }, tx, id, { kind: 'ours' }, { ...newSecrets(new Date()), signIn: 'a-secret-of-the-sign-in', settings: { ERP_KEY: 'a-secret-of-the-erp' } }))
      await db`insert into studio_runtimes (id, org_id, name) values (${runtimeId}, ${A(ctx)}, ${`a-secret-studio-runtime-${n}`})`
      await db`
        insert into studio_hosted (id, org_id, label, region, state, size, image, created_at, key_at, state_at, next_at, secrets_encrypted, settings, secret_names, sign_in, runtime_id, ready_at, leave_asked_at, export_id, export_at, export_bytes, export_files, export_sha256, delete_at)
        values (${id}, ${A(ctx)}, ${String(n).padStart(20, 'h')}, 'eu', ${request.state ?? 'ready'}, 'small', 'an-image', now(), now(), now(), now() + interval '1 day', ${secrets}, ${`# ${note}\nareas: {}\n`}, '["ERP_KEY"]'::jsonb,
          ${{ issuer: `https://${host}`, clientId: client, groupsClaim: 'groups', hasSecret: true, hosts: [host], scopes: null, askedAt: null }}::jsonb, ${runtimeId}, now(),
          ${request.state === 'leaving' ? new Date() : null}, ${request.state === 'leaving' ? Bun.randomUUIDv7() : null}, ${request.state === 'leaving' ? new Date() : null}, ${request.state === 'leaving' ? 5 : null}, ${request.state === 'leaving' ? 1 : null}, ${request.state === 'leaving' ? 'a'.repeat(64) : null}, ${request.state === 'leaving' ? new Date(Date.now() + 86_400_000) : null})`
      await db`insert into studio_hosted_addresses (org_id, hosted_id, address, note, added_at) values (${A(ctx)}, ${id}, ${`erp.${host}`}, ${note}, now())`
      await db`insert into studio_hosted_domains (org_id, hosted_id, name, created_at, next_at) values (${A(ctx)}, ${id}, ${`agents.${host}`}, now(), now() + interval '1 day')`
      return { input, ids: [id, runtimeId, host, client, note] }
    },
  }
}
/** RDY-7: its copies, one that people want back, the version that is announced, and a file with everything. `state` of the restore: with what each route works. */
function studioHostedCopiesFixture(request: { state?: 'asked' | 'ready'; isMade?: boolean; params?: 'restoreId' | 'updateId' | 'exportId'; query?: Record<string, string>; body?: (hostedId: string, copyId: string) => unknown } = {}): IsolationFixture {
  const hosted = studioHostedFixture()
  return {
    setup: async (ctx) => {
      const { input, ids } = await hosted.setup!(ctx)
      const id = ids[0]!
      const db = ctx.world.t.admin
      const [copyId, chain, restoreId, updateId, exportId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [reason, version] = [`a-secret-reason-${n}`, `9.9.${n}`]
      const label = String(n).padStart(20, 'r')
      const file = '0'.repeat(24)
      await db`insert into studio_hosted_copies (org_id, id, hosted_id, why, state, began_at, made_at, chain, from_file, to_file, moment, bytes, rows, version)
        values (${A(ctx)}, ${copyId}, ${id}, 'daily', 'made', now() - interval '1 hour', now() - interval '1 hour', ${chain}, ${file}, ${file}, now() - interval '1 hour', 5, 7, ${version})`
      await db`insert into studio_hosted_restores (org_id, id, hosted_id, kind, state, copy_id, point_id, to_kind, image, asked_at, reason, until_at, begun_at, ready_at, moment, label)
        values (${A(ctx)}, ${restoreId}, ${id}, 'asked', ${request.state ?? 'asked'}, ${copyId}, ${copyId}, 'point', 'an-image', now(), ${reason}, now() + interval '1 day', now(), now(), now() - interval '1 hour', ${label})`
      await db`insert into studio_hosted_updates (org_id, id, hosted_id, from_image, to_image, to_version, announced_at, begins_at) values (${A(ctx)}, ${updateId}, ${id}, 'an-image', 'another-image', ${version}, now(), now() + interval '4 days')`
      if (request.isMade !== false)
        await db`insert into studio_hosted_exports (org_id, id, hosted_id, state, asked_at, made_at, bytes, files, sha256, delete_at) values (${A(ctx)}, ${exportId}, ${id}, 'made', now(), now(), 5, 3, ${'e'.repeat(64)}, now() + interval '7 days')`
      const params = { ...input.params, ...(request.params && { [request.params]: { restoreId, updateId, exportId }[request.params] }) }
      return { input: { ...input, params, ...(request.query && { query: request.query }), ...(request.body && { body: request.body(id, copyId) }) }, ids: [...ids, copyId, restoreId, updateId, exportId, reason, version, label] }
    },
  }
}
/** RDY-8: what is measured of it, a break with what we wrote about it, the customer's own address, planned work, and a key of somebody of our support. */
function studioHostedWatchFixture(request: { params?: Record<string, string>; body?: (doorId: string) => unknown } = {}): IsolationFixture {
  const hosted = studioHostedFixture()
  return {
    setup: async (ctx) => {
      const { input, ids } = await hosted.setup!(ctx)
      const id = ids[0]!
      const db = ctx.world.t.admin
      const [breakId, windowId, doorId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const [cause, told, note, person, reason] = ['cause', 'told', 'work', 'person', 'reason'].map((word) => `a-secret-${word}-${n}`) as [string, string, string, string, string]
      const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000)
      await db`insert into studio_hosted_watch (org_id, hosted_id, decided_until, tell_email) values (${A(ctx)}, ${id}, now(), ${`${told}@acme.test`})`
      await db`insert into studio_hosted_looks (org_id, hosted_id, hour, place, results, ms) values (${A(ctx)}, ${id}, ${hour}, 'fra', ${'u'.repeat(60)}, array_fill(20, array[60]))`
      await db`insert into studio_hosted_days (org_id, hosted_id, day, up, down, partly) values (${A(ctx)}, ${id}, current_date, 700, 3, 0)`
      await db`insert into studio_hosted_breaks (org_id, id, hosted_id, began_at, ended_at, minutes, what, places, cause_text, done_text, written_at) values (${A(ctx)}, ${breakId}, ${id}, now() - interval '1 hour', now() - interval '57 minutes', 3, 'p', '["fra"]'::jsonb, ${cause}, 'done', now())`
      await db`insert into studio_hosted_windows (org_id, id, hosted_id, kind, from_at, until_at, note, made_at) values (${A(ctx)}, ${windowId}, ${id}, 'planned', now() + interval '80 hours', now() + interval '81 hours', ${note}, now())`
      await db`insert into studio_hosted_doors (org_id, id, hosted_id, person_name, person_email, reason, with_texts, areas, hours, asked_at) values (${A(ctx)}, ${doorId}, ${id}, ${person}, ${`${person}@nexgile.test`}, ${reason}, false, '[]'::jsonb, 4, now())`
      return { input: { ...input, params: { ...input.params, ...request.params }, ...(request.body && { body: request.body(doorId) }) }, ids: [...ids, breakId, windowId, doorId, cause, told, note, person, reason] }
    },
  }
}
const HOSTED_SETTINGS = 'areas:\n  service:\n    name: Service\n    timeZone: Europe/Berlin\n    features: [runs]\n    roles:\n      administrator: { groups: [admins] }\n'

/** OBS-5: a fixture of the page over all Runtimes: one of A, with an area that did something. */
function studioAllRuntimesFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const id = Bun.randomUUIDv7()
      const [name, area] = [`a-secret-studio-runtime-${++n}`, `a-secret-area-${n}`]
      await ctx.world.t.admin`
        insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${id}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      await ctx.world.t.admin`insert into studio_runtime_numbers (org_id, runtime_id, area, day, package, started, done, failed, canceled, overdue, cost_usd, told_at) values (${A(ctx)}, ${id}, ${area}, current_date, 'a-secret-package', 3, 3, 0, 0, 0, 1.5, now())`
      return { input: { params: { orgId: A(ctx) } }, ids: [id, name, area] }
    },
  }
}

/** SEE-4: a fixture of the report of who builds: a project of A with a change of somebody and tries whose requests are gone. */
function studioBuildersFixture(body?: unknown): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      await ctx.world.t.admin`insert into studio_try_days (org_id, project_id, person_id, day, kind, number, cost_usd) values (${A(ctx)}, ${p.projectId}, ${ctx.members.A.editor.userId}, current_date, 'try', 3, 0.5)`
      return { input: { params: { orgId: A(ctx) }, ...(body !== undefined && { body }) }, ids: p.ids }
    },
  }
}

/** STU-10: a fixture of a route about a try of a project of A, which a Runtime of A works on. Its encrypted parts are not readable, for nobody. */
function studioTryFixture(request: { ofProject?: true; isChat?: true; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [tryId, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const name = `a-secret-studio-runtime-${++n}`
      const db = ctx.world.t.admin
      const { userId } = ctx.members.A.editor
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      const order = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) =>
        packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-order', id: tryId }, JSON.stringify({ do: 'try', id: tryId, link: 1, area: 'secret-area', ...(request.isChat ? { start: { agent: 'secret-agent' }, input: {}, chat: { text: 'a secret message', as: { roles: ['secret-role'] } } } : { start: { workflow: 'secret-workflow' }, input: 'a secret input' }) }))),
      )
      await db`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, tries, taken_at, taken_until, created_by, created_at, expires_at)
        values (${tryId}, ${A(ctx)}, ${runtimeId}, 'try', 1, 'secret-area', ${p.projectId}, 1, ${order}, 'taken', 1, now(), now() + interval '1 day', ${userId}, now(), now())`
      const [kind, start] = request.isChat ? ['agent', 'secret-agent'] : ['workflow', 'secret-workflow']
      await db`
        insert into studio_tries (org_id, id, project_id, group_id, start_kind, start_id, chat_id, chat_turn)
        values (${A(ctx)}, ${tryId}, ${p.projectId}, ${tryId}, ${kind!}, ${start!}, ${request.isChat ? tryId : null}, ${request.isChat ? 1 : null})`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(!request.ofProject && (request.isChat ? { chatId: tryId } : { tryId })) }, ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...p.ids, tryId, runtimeId, name, 'secret-area', start!, ...(request.isChat ? ['a secret message', 'secret-role'] : ['a secret input'])], mixed: make(B(ctx)) }
    },
  }
}

/** DAT-6: a fixture of a route about an answer in a conversation of A that was not right, or about the examples of right answers in its project. */
function studioAnswerFixture(request: { of: 'project' | 'chat' | 'try' | 'mark'; query?: Record<string, string>; body?: unknown }): IsolationFixture {
  return {
    setup: async (ctx) => {
      const { input, ids } = await studioTryFixture({ isChat: true }).setup!(ctx)
      const { projectId, chatId } = input.params as { projectId: string; chatId: string }
      const id = Bun.randomUUIDv7()
      const said = { step: 'answer', read: 'secret-read', question: 'a secret question', query: 'SELECT secret_number FROM secret_table', words: 'secret words about it' }
      const sealed = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-answer-mark', id }, JSON.stringify(said))))
      await ctx.world.t.admin`
        insert into studio_answer_marks (org_id, id, project_id, try_id, tool_hash, person_id, is_right, what, about, said_encrypted, version, at)
        values (${A(ctx)}, ${id}, ${projectId}, ${chatId}, sha256('secret-read'::bytea), ${ctx.members.A.editor.userId}, false, 'number', '{number/secret-number}', ${sealed}, 1, now())`
      const parts: Record<typeof request.of, Record<string, string>> = { project: {}, chat: { chatId }, try: { tryId: chatId }, mark: { markId: id } }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId, ...parts[request.of] }, ...(request.query && { query: request.query }), ...(request.body !== undefined && { body: request.body }) })
      return { input: make(A(ctx)), ids: [...ids, id, 'secret-number', 'secret_table', 'a secret question', 'secret words about it'], mixed: make(B(ctx)) }
    },
  }
}

/** QUA-4: a fixture of a route about a round of simulated users with an agent of a project of A, and about its one conversation, or one that asks for a new round. */
function studioRoundFixture(request: { of?: 'project' | 'talk'; body?: unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [roundId, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const name = `a-secret-studio-runtime-${++n}`
      const db = ctx.world.t.admin
      const { userId } = ctx.members.A.editor
      const report = {
        place: 0, user: 'secret-user', wish: 'secret-wish', messages: [{ by: 'user', text: 'a secret message' }], answers: [], done: [], end: 'has_it', turns: 1, goal: { reached: true, why: 'a secret reason', left: [] },
        judges: [], failures: [], result: 'good', costUsd: '0.01', evidence: null, run: null, endOfRun: null,
      }
      const seal = (label: string, id: string, text: string) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, text)))
      const order = await seal('studio-order', roundId, JSON.stringify({ do: 'simulate', id: roundId, link: 6, area: 'secret-area', round: { users: ['secret-user'], wishes: ['secret-wish'], turns: 1, usd: '1.00', atOnce: 1, seed: 1 } }))
      const talk = await seal('studio-round-talk', `${roundId}:0`, JSON.stringify(report))
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      await db`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, tries, taken_at, taken_until, created_by, created_at, expires_at)
        values (${roundId}, ${A(ctx)}, ${runtimeId}, 'simulate', 6, 'secret-area', ${p.projectId}, 1, ${order}, 'taken', 1, now(), now() + interval '1 day', ${userId}, now(), now())`
      await db`
        insert into studio_rounds (org_id, id, project_id, users, wishes, turns, at_once, seed, usd)
        values (${A(ctx)}, ${roundId}, ${p.projectId}, ${[{ name: 'secret-user', title: 'A secret user', attacks: false }]}, ${[{ id: 'secret-wish', title: 'A secret wish', refused: false }]}, 1, 1, 1, 1)`
      await db`insert into studio_round_talks (org_id, round_id, place, result, ended, turns, reached, cost_usd, talk_encrypted) values (${A(ctx)}, ${roundId}, 0, 'good', 'has_it', 1, true, 0.01, ${talk})`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.of !== 'project' && { roundId }), ...(request.of === 'talk' && { place: '0' }) }, ...(request.body !== undefined && { body: request.body }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, roundId, runtimeId, name, 'secret-area', 'secret-user', 'secret-wish', 'A secret wish', 'a secret message', 'a secret reason'], mixed: make(B(ctx)) }
    },
  }
}

/** BLD-2: a fixture of a route about the model of an agent of A, with a Runtime that has models and one try. */
function studioModelChoiceFixture(request: { of?: 'project' | 'try'; body?: object } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [setId, orderId, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const name = `a-secret-studio-runtime-${++n}`
      const db = ctx.world.t.admin
      const { userId } = ctx.members.A.editor
      const actor: StudioActor = { userId, audit: { type: 'user', id: userId }, meta: { requestId: 'isolation', ip: null, userAgent: null } }
      const files = [{ path: 'agents/secret-of-a.yaml', content: 'id: secret-of-a\ntitle: A secret title\nrole: You read secret letters.\ninstructions: Say a secret sentence.\nmodel: main\ntools: []\ninput: { type: object, properties: {} }\noutput: { type: object, properties: { said: { type: string } } }\nbudget: { money: { amount: "0.10", currency: EUR } }\nmax_model_calls: 2\nmax_tool_calls: 1\ntimeout: 1m\n' }]
      await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => saveStudioVersion(studioEnv(ctx.world.deps), tx, actor, p.projectId, { base: 2, message: '', files, deleted: [] }), { userId })
      const said = { takes: ['tests'], health: { ready: true, parts: [], troubles: [] }, areas: [{ id: 'secret-test-area', isTest: true, open: 0, active: [], models: [{ role: 'main', model: 'secret-model' }, { role: 'small', model: 'secret-small-model' }] }], releases: null }
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, link, last_seen_at, said) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', 14, now(), ${said})`
      await db`
        insert into studio_model_tries (org_id, id, set_id, kind, project_id, project_version, agent, work, runtime, area, role, model, state, tests, passed, runs, message, created_by, created_at, ended_at)
        values (${A(ctx)}, ${orderId}, ${setId}, 'tests', ${p.projectId}, 3, 'secret-of-a', ${'a'.repeat(64)}, ${name}, 'secret-test-area', 'main', 'secret-model', 'failed', 1, 0, 3, 'a secret message', ${userId}, now(), now())`
      const make = (orgId: string): FixtureRequest => ({
        params: { orgId, projectId: p.projectId, ...(request.of !== 'project' && { agent: 'secret-of-a' }), ...(request.of === 'try' && { setId }) },
        ...(request.body && { body: { version: 3, runtimeId, area: 'secret-test-area', ...request.body } }),
      })
      return { input: make(A(ctx)), ids: [...p.ids, setId, orderId, runtimeId, name, 'secret-test-area', 'secret-of-a', 'A secret title', 'secret-model', 'secret-small-model', 'a secret message'], mixed: make(B(ctx)) }
    },
  }
}

/** QUA-5: a fixture of a route about what goes wrong in the work of a project of A, and about its one change or its one decision. `startsWith`: the rest of a request for a change of its one group. */
function studioImproveFixture(request: { of?: 'project' | 'order' | 'change' | 'decision' | 'finding' | 'organisation' | 'chat' | 'limit'; body?: unknown; startsWith?: object } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const [lookId, changeId, decisionId, groupId, runtimeId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), crypto.randomUUID(), Bun.randomUUIDv7()]
      const name = `a-secret-studio-runtime-${++n}`
      const db = ctx.world.t.admin
      const { userId } = ctx.members.A.editor
      const seal = (label: string, id: string, value: unknown) => ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label, id }, JSON.stringify(value))))
      // an agent that the change fits
      const actor: StudioActor = { userId, audit: { type: 'user', id: userId }, meta: { requestId: 'isolation', ip: null, userAgent: null } }
      const files = [{ path: 'agents/secret-of-a.yaml', content: 'id: secret-of-a\ninstructions: |\n  Say a secret sentence to everybody.\n' }]
      await ctx.world.t.db.withOrg(ctx.orgA.id, (tx) => saveStudioVersion(studioEnv(ctx.world.deps), tx, actor, p.projectId, { base: 2, message: '', files, deleted: [] }), { userId })
      const group = { id: groupId, name: 'a secret group', cause: 'instructions', cases: 3 }
      const looked = { low_score: 3, mark: 0, repair: 0, said_no: 0, test: 0 }
      const report = {
        end: 'all', looked, groups: [{ ...group, from: looked, agent: 'secret-of-a', since: null, last: '2026-12-28' }], alone: 0, waiting: 0, unreadable: 0, costUsd: '0.01', model: 'secret-model',
      }
      const edits = [{ do: 'say', agent: 'secret-of-a', text: 'another secret sentence', insteadOf: 'a secret sentence' }]
      const run = { result: 'good', usd: '0.01', ms: 1 }
      const state = {
        cases: [crypto.randomUUID()], before: [{ ...run, result: 'not_good' }], ways: [{ edits, missing: null, why: 'a secret reason', left: null, runs: [run] }], best: 0, tests: [], testsOf: 0, spentUsd: '0.02',
      }
      await db`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${A(ctx)}, ${name}, ${'A'.repeat(43)}, now(), '1.0.0', now())`
      for (const [id, kind, result] of [[lookId, 'groups', report], [changeId, 'improve', { end: 'all', state, models: { writer: 'secret-model' } }]] as const) {
        const [order, answer] = [await seal('studio-order', id, { do: kind, id, link: 11, area: 'secret-area' }), await seal('studio-answer', id, { result })]
        await db`
          insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, answer_encrypted, state, tries, created_by, created_at, expires_at, ended_at)
          values (${id}, ${A(ctx)}, ${runtimeId}, ${kind}, 11, 'secret-area', ${p.projectId}, 1, ${order}, ${answer}, 'done', 1, ${userId}, now(), now(), now())`
      }
      await db`insert into studio_wrong_looks (org_id, id, project_id, area, days, usd, looked, cases) values (${A(ctx)}, ${lookId}, ${p.projectId}, 'secret-real-area', 14, 1, 3, 3)`
      await db`
        insert into studio_improvements (org_id, id, project_id, area, group_id, ways, usd, ended, verdict, about_encrypted)
        values (${A(ctx)}, ${changeId}, ${p.projectId}, 'secret-real-area', ${groupId}, 1, 1, 'all', 'better', ${await seal('studio-improve-about', changeId, { group, own: null })})`
      if (request.of === 'decision' || request.of === 'project') {
        await db`
          insert into studio_improve_decisions (org_id, id, project_id, improvement_id, area, group_id, decision, body_encrypted, decided_by, decided_at)
          values (${A(ctx)}, ${decisionId}, ${p.projectId}, ${changeId}, 'secret-real-area', ${groupId}, 'refused', ${await seal('studio-improve-decision', decisionId, { group, edits, missing: null, reason: 'a secret no' })}, ${userId}, now())`
      }
      const [findingId, eventId, watchId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await db`
        insert into studio_findings (org_id, id, project_id, runtime_id, area, group_id, agent, name_encrypted, kind, cause, severity, because, state, first_at, last_at, cases, is_money, versions, examples, needs_encrypted, opened_at, changed_at)
        values (${A(ctx)}, ${findingId}, ${p.projectId}, ${runtimeId}, 'secret-real-area', ${groupId}, 'secret-of-a', ${await seal('studio-finding', findingId, 'a secret finding')}, 'value', 'instructions', 'high', '{kind}', 'new', now(), now(), 3, false,
          '[]', '[]', ${await seal('studio-finding-needs', findingId, { kind: 'document', what: 'a secret need' })}, now(), now())`
      await db`insert into studio_finding_days (org_id, finding_id, project_id, day, cases) values (${A(ctx)}, ${findingId}, ${p.projectId}, current_date, 3)`
      await db`
        insert into studio_finding_events (org_id, id, finding_id, project_id, at, what, details, body_encrypted, by_user)
        values (${A(ctx)}, ${eventId}, ${findingId}, ${p.projectId}, now(), 'state', '{"state":"seen"}', ${await seal('studio-finding-event', eventId, { why: 'a secret word' })}, ${userId})`
      await db`
        insert into studio_agent_watches (org_id, id, project_id, runtime_id, area, package, agent, is_on, every, month_usd, set_by, set_at, next_at)
        values (${A(ctx)}, ${watchId}, ${p.projectId}, ${runtimeId}, 'secret-real-area', 'secret-package', 'secret-of-a', true, 'day', 20, ${userId}, now(), now() + interval '1 day')`
      const [chatId, limitId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      // an organisation has at most 20 chats, and a test can call each route in one organisation
      await db`delete from studio_finding_chats where org_id = ${A(ctx)} and id in (select id from studio_finding_chats where org_id = ${A(ctx)} order by id desc offset 10)`
      await db`
        insert into studio_finding_chats (org_id, id, kind, name, host, address_encrypted, tells, at_hour, time_zone, set_by, set_at)
        values (${A(ctx)}, ${chatId}, 'slack', 'a secret chat', 'a-secret-host.test', ${await seal('studio-finding-chat', chatId, 'https://a-secret-host.test/a-secret-address')}, '{critical}', 8, 'UTC', ${userId}, now())`
      await db`insert into studio_watch_limits (org_id, id, month_usd, set_by, set_at) values (${A(ctx)}, ${limitId}, 200, ${userId}, now())`
      await db`update studio_agent_watches set limit_id = ${limitId} where org_id = ${A(ctx)} and id = ${watchId}`
      await db`insert into studio_finding_choices (org_id, user_id, every, at_hour, time_zone) values (${A(ctx)}, ${userId}, 'day', 8, 'UTC') on conflict do nothing`
      const isOfOrg = request.of === 'organisation' || request.of === 'chat' || request.of === 'limit'
      const body = request.startsWith ? { lookId, group: groupId, ...request.startsWith }
        : request.of === 'limit' ? { agents: [{ projectId: p.projectId, runtimeId, area: 'secret-real-area', agent: 'secret-of-a' }], ...(request.body as object) } : request.body
      const of: Record<string, string> = { project: {}, organisation: {}, order: { orderId: changeId }, change: { changeId }, decision: { decisionId }, finding: { findingId }, chat: { chatId }, limit: { limitId } }[request.of ?? 'change']
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, ...(!isOfOrg && { projectId: p.projectId }), ...of }, ...(body !== undefined && { body }) })
      const ids = [...p.ids, lookId, changeId, decisionId, groupId, findingId, eventId, watchId, chatId, limitId, 'a secret chat', 'a-secret-host.test', 'a secret finding', 'a secret need', 'a secret word', runtimeId, name, 'secret-area', 'secret-real-area', 'a secret group', 'a secret sentence', 'another secret sentence', 'a secret reason', 'a secret no', 'secret-model']
      // the list of all projects takes nobody's id
      return { input: make(A(ctx)), ids, ...(request.of !== 'organisation' && { mixed: make(B(ctx)) }) }
    },
  }
}

/** FLW-10: a fixture of a route about an answer that somebody of A pinned for the tries of a project. */
function studioTryPinFixture(request: { ofProject?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const id = Bun.randomUUIDv7()
      const what = { what: { kind: 'step', workflow: 'secret-workflow', step: 'secret-step' }, output: 'a secret answer' }
      const pin = await ctx.world.t.db.withOrg(ctx.orgA.id, async (tx) => packEncrypted(await ctx.world.deps.keys.encryptForOrg(tx, { label: 'studio-try-pin', id }, JSON.stringify(what))))
      const { userId } = ctx.members.A.editor
      await ctx.world.t.admin`
        insert into studio_try_pins (org_id, id, project_id, place_hash, pin_encrypted, bytes, answered_at, pinned_by, pinned_at, used_at)
        values (${A(ctx)}, ${id}, ${p.projectId}, sha256(${id}::bytea), ${pin}, 1, now(), ${userId}, now(), now())`
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(!request.ofProject && { pinId: id }) } })
      return { input: make(A(ctx)), ids: [...p.ids, id, 'secret-workflow', 'secret-step', 'a secret answer'], mixed: make(B(ctx)) }
    },
  }
}

/** FIL-1: a fixture of a route about a file that somebody of A handed in to try a draft with. */
function studioTryFileFixture(request: { ofProject?: true } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const name = `a-secret-file-${++n}.txt`
      const { id } = await ctx.world.deps.objects.putFromServer({
        orgId: ctx.orgA.id, class: 'studio_try_file', fileName: name, contentType: 'application/octet-stream', body: new TextEncoder().encode('what a secret file of A says'), createdBy: ctx.members.A.editor.userId, ownerRef: `studio_project:${p.projectId}`,
      })
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId, ...(!request.ofProject && { fileId: id }) } })
      return { input: make(A(ctx)), ids: [...p.ids, id, name, 'what a secret file of A says'], mixed: make(B(ctx)) }
    },
  }
}

/** STU-11: a fixture of a route about the repository of a project of A. The two are not in step, so that there is something to decide. */
function studioGitFixture(request: { connect?: true; body?: (commit: string, a: { folder: string; outside: string; connectionId: string; owner: string }) => unknown } = {}): IsolationFixture {
  return {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const { id: connectionId, login: owner, repoId, fullName } = await aInstallation(ctx)
      const [folder, outside, commit] = [`a-secret-folder-${++n}`, `a-secret-branch-outside-${n}`, createHash('sha1').update(p.projectId).digest('hex')]
      if (!request.connect) {
        const problem = { code: 'both_changed', since: '2027-01-01T00:00:00.000Z', commit, version: 2, conflicts: [{ file: 'agents/secret-of-a.yaml', path: ['id'], what: 'value', mine: 'a secret value of A' }], total: 1 }
        await ctx.world.t.admin`
          insert into studio_git_links (org_id, project_id, repository_id, folder, branch, mode, connected_by, connected_at, place, problem, done, outside)
          values (${A(ctx)}, ${p.projectId}, ${repoId}, ${folder}, 'main', 'branch', ${ctx.members.A.owner.userId}, now(), ${{ version: 1, commit, together: null }}::jsonb, ${problem}::jsonb, 1, ${{ at: '2027-01-01T00:00:00.000Z', more: false, seen: { [outside]: { commit, base: commit, version: 1, has: 'same' } } }}::jsonb)`
        await ctx.world.t.admin`insert into studio_git_commits (org_id, project_id, version, written_commit) values (${A(ctx)}, ${p.projectId}, 1, ${commit})`
      }
      const body = request.body ? request.body(commit, { folder, outside, connectionId, owner }) : request.connect && { repositoryId: repoId, folder }
      const make = (orgId: string): FixtureRequest => ({ params: { orgId, projectId: p.projectId }, ...(body !== undefined && { body }) })
      return { input: make(A(ctx)), ids: [...p.ids, connectionId, owner, repoId, fullName, folder, outside, commit, 'a secret value of A'], mixed: make(B(ctx)) }
    },
  }
}

/** A fixture of a route that names A's running workspace and A's library skill in its path. */
function libraryWorkspaceFixture(): IsolationFixture {
  return {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await ctx.world.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws.id}`
      const s = await aLibrarySkill(ctx)
      const params = (orgId: string) => ({ orgId, workspaceId: ws.id, skillId: s.skillId })
      return { input: { params: params(A(ctx)) }, ids: [...s.ids, ws.id, ws.name], mixed: { params: params(B(ctx)) } }
    },
  }
}

/** MCH-12: a system in A's network that a relay of A offers, and one hour of its use. */
async function aNetworkSystem(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const c = await aDocumentConnection(ctx)
  const [relay, id, workspace] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  const [name, host] = [`A secret system ${++n}`, `a-secret-system-${n}.internal`]
  await admin`insert into relays (id, org_id, connection_id) values (${relay}, ${A(ctx)}, ${c.id})`
  await admin`
    insert into relay_systems (id, org_id, relay_id, ref, place, kind, name, address, hosts, port, reads_only, is_limited, signs_in, digest)
    values (${id}, ${A(ctx)}, ${relay}, ${`a-secret-${n}`}, 0, 'https', ${name}, ${`https://${host}`}, array[${host}], 443, true, false, false, ${'d'.repeat(43)})`
  await admin`
    insert into relay_system_uses (id, org_id, system_id, system_name, relay_name, workspace_id, workspace_name, hour, connections, first_at, last_at)
    values (${crypto.randomUUID()}, ${A(ctx)}, ${id}, ${name}, 'A secret relay', ${workspace}, 'A secret workspace', date_trunc('hour', now()), 1, now(), now())`
  return { id, ids: [c.id, id, name, host, workspace, 'A secret relay', 'A secret workspace'] }
}

const lastDay = (ctx: TwoOrgContext) => ({ from: new Date(ctx.world.clock.now - 86_400_000).toISOString(), to: new Date(ctx.world.clock.now + 3_600_000).toISOString() })

/** SEE-6: something unusual in A's audit log: a program that followed it and has stopped. */
async function aLook(ctx: TwoOrgContext): Promise<string> {
  const [token, last] = [crypto.randomUUID(), new Date(ctx.world.clock.now - 7_200_000)]
  await ctx.world.t.admin`insert into audit_readers (org_id, token_id, first_at, last_at, calls, usual_seconds) values (${A(ctx)}, ${token}, ${last}, ${last}, 5, 60)`
  return `sending:${token}:${last.getTime()}`
}

/** CTL-7: a source that A's people sign in to with their own account, in a workspace of A, and A's owner who is signed in there. */
async function aPersonSource(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const ws = await aWorkspace(ctx)
  const [id, signIn, slug] = [crypto.randomUUID(), crypto.randomUUID(), `a-secret-source-${++n}`]
  const [name, host, account] = [`A secret source ${n}`, `a-secret-source-${n}.test`, `a-secret-account-${n}@acme.test`]
  const way = JSON.stringify({ by: 'key', place: { at: 'headers', names: ['X-Key'] } })
  await admin`insert into person_sources (id, org_id, kind, address, name, mode, way, set_by, set_at) values (${id}, ${A(ctx)}, 'api', ${`https://${host}/api`}, ${name}, 'own', ${way}::text::jsonb, ${ctx.members.A.owner.userId}, now())`
  await admin`insert into person_source_places (org_id, workspace_id, slug, kind, address, name, way) values (${A(ctx)}, ${ws.id}, ${slug}, 'api', ${`https://${host}/api`}, ${name}, ${way}::text::jsonb)`
  await admin`
    insert into person_source_sign_ins (org_id, id, source_id, user_id, account, renews, signed_in_at, ended_at) values (${A(ctx)}, ${signIn}, ${id}, ${ctx.members.A.owner.userId}, ${account}, false, now(), now())`
  return { id, workspaceId: ws.id, slug, userId: ctx.members.A.owner.userId, ids: [id, signIn, ws.id, ws.name, slug, name, host, account] }
}
type PersonSourceRow = Awaited<ReturnType<typeof aPersonSource>>

/** SHW-9: a sign-in of the browser that every workspace of A gets, one that A's owner is about to share, and a workspace that opened it. */
async function aBrowserSignIn(ctx: TwoOrgContext) {
  const { admin } = ctx.world.t
  const ws = await aWorkspace(ctx)
  const [id, offer, use] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
  const [environment, address, other, account] = [`secretstage${++n}`, `https://a-secret-shop-${n}.test/`, `https://a-secret-offer-${n}.test/`, `a-secret-buyer-${n}`]
  const [owner, sealed] = [ctx.members.A.owner.userId, new Uint8Array([1])]
  await admin`
    insert into browser_sign_ins (org_id, id, environment, address, kind, sites, state_encrypted, account, account_encrypted, days, saved_by, saved_at, expires_at, changed_at)
    values (${A(ctx)}, ${id}, ${environment}, ${address}, 'staging', '{}', ${sealed}, ${account}, ${sealed}, 7, ${owner}, now(), now() + interval '7 days', now())`
  await admin`
    insert into browser_sign_in_offers (org_id, id, workspace_id, user_id, environment, address, kind, sites, state_encrypted, accounts, accounts_encrypted, expires_at)
    values (${A(ctx)}, ${offer}, ${ws.id}, ${owner}, ${environment}, ${other}, 'staging', '{}', ${sealed}, '{}', ${sealed}, now() + interval '15 minutes')`
  await admin`insert into browser_sign_in_uses (org_id, id, sign_in_id, workspace_id, used_at) values (${A(ctx)}, ${use}, ${id}, ${ws.id}, now())`
  await admin`insert into browser_production_places (org_id, workspace_id, environment, address, seen_at) values (${A(ctx)}, ${ws.id}, 'live', ${`https://a-secret-live-${n}.test/`}, now())`
  return { id, offer, ids: [id, offer, use, ws.id, ws.name, environment, address, other, account, `https://a-secret-live-${n}.test/`] }
}
/** One of its routes: `more` is what it takes beside the organisation. */
const browserSignIn = (more: (s: { id: string; offer: string }) => { params: Record<string, string>; query?: Record<string, string>; body?: object }): IsolationFixture => ({
  setup: async (ctx) => {
    const s = await aBrowserSignIn(ctx)
    const { params, ...rest } = more(s)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: s.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})
/** A route of such a source: `more` is what it takes beside the organisation. */
async function anAddressList(ctx: TwoOrgContext): Promise<string[]> {
  const { admin } = ctx.world.t
  const [name, ask, id, agent] = [`A secret office ${++n}`, `Ask a secret person ${n}`, crypto.randomUUID(), `A secret browser ${n}`]
  await admin`
    insert into org_address_lists (org_id, mode, anywhere, ask, version, since, changed_at) values (${A(ctx)}, 'watch', '{}', ${ask}, 1, now(), now())
    on conflict (org_id) do update set ask = excluded.ask, version = 1`
  await admin`insert into org_address_ranges (org_id, range, name, groups) values (${A(ctx)}, '192.0.2.0/24', ${name}, '{people}') on conflict (org_id, range) do update set name = excluded.name`
  await admin`
    insert into org_address_refusals (org_id, id, refused, caller, who, user_id, address, user_agent, times, first_at, last_at)
    values (${A(ctx)}, ${id}, false, 'people', ${ctx.members.A.owner.userId}, ${ctx.members.A.owner.userId}, '203.0.113.77', ${agent}, 1, now(), now())`
  return [name, ask, id, agent, '192.0.2.0/24', '203.0.113.77']
}

const personSource = (more: (s: PersonSourceRow) => { params: Record<string, string>; query?: Record<string, string>; body?: object }): IsolationFixture => ({
  setup: async (ctx) => {
    const s = await aPersonSource(ctx)
    const { params, ...rest } = more(s)
    return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: s.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
  },
})

/** CLI-10: a setting of A: one of its groups. It is reached by a person of B in A's organisation, and by its id in B's own. */
const settingFixture = (more: (s: { id: string; name: string }) => { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; namesNothing?: true }): IsolationFixture => ({
  setup: async (ctx) => {
    const [id, name] = [Bun.randomUUIDv7(), `A secret group ${++n}`]
    await ctx.world.t.admin`insert into org_groups (id, org_id, name, description) values (${id}, ${A(ctx)}, ${name}, 'secret')`
    const { params, namesNothing, ...rest } = more({ id, name })
    const input = (orgId: string) => ({ params: { orgId, ...params }, ...rest })
    return { input: input(A(ctx)), ids: [id, name], ...(!namesNothing && { mixed: input(B(ctx)) }) }
  },
})

const KNOWLEDGE_UPLOAD_BODY = { files: [{ name: 'added-by-b.md', contentType: 'text/markdown', sizeBytes: 5, sha256: createHash('sha256').update('hello').digest('hex') }] }

export const ISOLATION_FIXTURES: Record<RouteId, IsolationFixture> = {
  'health.live': { exempt: 'public liveness check; no organisation data' },
  'health.ready': { exempt: 'public readiness check; no organisation data' },
  'auth.signIn': { exempt: 'public start of a sign-in; no organisation data' },
  'auth.callback': { exempt: "the identity provider's redirect back; no organisation data" },
  'auth.methods': { exempt: 'public; says which sign-ins the deployment offers, nothing of an organisation' },
  'auth.email.start': { exempt: 'public start of a sign-in by email; answers the same for every address, no organisation data' },
  'auth.email.verify': { exempt: 'public end of a sign-in by email; sets the session of the person the code belongs to, no organisation data' },
  'auth.signOut': { exempt: "ends the caller's own session and takes no id (the signed-out pass covers it)" },
  'keys.jwks': { exempt: 'the public keys runners verify platform tokens with, on the internal listener; no organisation data' },
  'invitations.lookup': {
    exempt:
      'authorised by the invitation token, a secret only the invited person gets; whoever holds it sees the organisation and inviter names (invitations.integration.ts)',
  },
  'invitations.sender': {
    exempt:
      'authorised by the token of the link, a secret only the invited person gets; whoever holds it sees the names of the organisation and of who sent it, as the email does (project-guests.integration.ts, setup-handovers.integration.ts)',
  },

  'me.get': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  // OPS-14: the caller's own acceptances; no organisation's data
  'legal.required': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'legal.accept': { setup: async () => ({ input: { body: [{ document: 'terms', version: currentLegalVersion('terms').version }] }, ids: [], expect: 200 }) },
  // PLT-14: B lists only its own tokens; A's tokens cannot be created, listed or revoked from B.
  'me.apiTokens.list': { setup: async (ctx) => ({ input: { query: { limit: '100' } }, ids: [(await aToken(ctx, 'personal')).id], expect: 200 }) },
  'me.apiTokens.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'intruder', scopes: ['org:read'] } }, ids: [] }) },
  'me.apiTokens.revoke': {
    setup: async (ctx) => {
      const t = await aToken(ctx, 'personal')
      return { input: { params: { orgId: A(ctx), tokenId: t.id } }, ids: [t.id], mixed: { params: { orgId: B(ctx), tokenId: t.id } } }
    },
  },
  'orgs.apiTokens.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [(await aToken(ctx, 'service')).id] }) },
  'orgs.apiTokens.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'intruder', scopes: ['org:read'], role: 'admin' } }, ids: [] }) },
  'orgs.apiTokens.revoke': {
    setup: async (ctx) => {
      const t = await aToken(ctx, 'service')
      return { input: { params: { orgId: A(ctx), tokenId: t.id } }, ids: [t.id], mixed: { params: { orgId: B(ctx), tokenId: t.id } } }
    },
  },
  'openapi.get': { exempt: 'public: the OpenAPI document of the token routes; no organisation data' },
  // The caller's own name: nothing of A is read or written.
  'me.update': { setup: async () => ({ input: { body: { displayName: 'B side person' } }, ids: [], expect: 200 }) },
  'me.sessions.list': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.sessions.revoke': {
    // A session of a member of A: not the caller's, so 404, and A's session stays active.
    setup: async (ctx) => ({ input: { params: { sessionId: ctx.members.A.viewer.sessionId } }, ids: [ctx.members.A.viewer.sessionId] }),
  },
  'me.sessions.revokeOthers': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.currentOrg.set': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx) } }, ids: [] }) },
  // The caller's own personal space (ADR 0014): nothing of A is read or written.
  'me.personalSpace.create': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  // What the caller's own address lets them join: A has invited nobody of B, and confirmed no domain.
  'orgs.home.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.setup.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // A step of A's setup: B's members hand none over and take none back; the link's token is the invitations' case, and the list the caller's own
  'orgs.setup.handovers.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { step: 'git', email: 'intruder@b.test' } }, ids: [] }) },
  'orgs.setup.handovers.extend': {
    setup: async (ctx) => {
      const { id } = await aHandover(ctx)
      return { input: { params: { orgId: A(ctx), handoverId: id } }, ids: [id], mixed: { params: { orgId: B(ctx), handoverId: id } } }
    },
  },
  'orgs.setup.handovers.revoke': {
    setup: async (ctx) => {
      const { id } = await aHandover(ctx)
      return { input: { params: { orgId: A(ctx), handoverId: id } }, ids: [id], mixed: { params: { orgId: B(ctx), handoverId: id } } }
    },
  },
  'setupHandovers.lookup': {
    exempt: 'authorised by the token of the link, a secret only the colleague gets; whoever holds it sees the names of the organisation and of who asks (setup-handovers.integration.ts)',
  },
  'setupHandovers.accept': {
    // the token of A's handover in the hands of B's member: the email check refuses it, and nothing of A changes
    setup: async (ctx) => {
      const { id, token } = await aHandover(ctx)
      return { input: { body: { token } }, ids: [id], expect: 403 }
    },
  },
  'setupHandovers.mine': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  // it is the colleague's to finish: for anybody else the step is not there
  'setupHandovers.finish': {
    setup: async (ctx) => {
      const { id } = await aHandover(ctx)
      return { input: { params: { handoverId: id }, body: { note: null } }, ids: [id], expect: 404 }
    },
  },
  'me.company.get': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'me.company.join': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx) } }, ids: [] }) },
  'me.company.ask': { setup: async () => ({ input: { body: {} }, ids: [], expect: 404 }) },
  // the requests of A's colleagues, for B's members: 404 before anything is read
  'orgs.joinRequests.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: [] }) },
  'orgs.joinRequests.accept': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), requestId: await aJoinRequest(ctx) }, body: { role: 'editor' } }, ids: [] }) },
  'orgs.joinRequests.decline': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), requestId: await aJoinRequest(ctx) } }, ids: [] }) },
  'orgs.roleRequest.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.roleRequest.make': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: {} }, ids: [] }) },
  'orgs.roleRequests.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: [] }) },
  'orgs.roleRequests.accept': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), requestId: await aRoleRequest(ctx) } }, ids: [] }) },
  'orgs.roleRequests.decline': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), requestId: await aRoleRequest(ctx) } }, ids: [] }) },
  'orgs.create': { setup: async () => ({ input: { body: { name: 'B side', slug: freshSlug() } }, ids: [], expect: 201 }) },
  'orgs.list': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'invitations.accept': {
    // A's invitation token in the hands of B's member: the email check refuses it, and nothing of A changes.
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { body: { token: inv.token } }, ids: [inv.id], expect: 403 }
    },
  },

  'orgs.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // PLT-10. A's audit log, listed or exported, by B's members: 404 before anything is read (A's rows include its ids).
  'audit.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'audit.follow': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { after: '0' } }, ids: [] }) },
  // SEE-6: the numbers, the findings and the seal of A's audit log, by B's members: 404 before anything is read or written
  'audit.overview': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: lastDay(ctx) }, ids: [] }) },
  'audit.overview.file': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: lastDay(ctx) }, ids: [] }) },
  'audit.look': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: lastDay(ctx) }, ids: [] }) },
  'audit.look.see': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { id: await aLook(ctx), note: 'Not theirs to say' } }, ids: [] }) },
  'audit.look.unsee': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { id: await aLook(ctx) } }, ids: [] }) },
  'audit.seal': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'audit.seal.prove': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'activity.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'audit.export': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { format: 'jsonl', from: new Date(ctx.world.clock.now - 86_400_000).toISOString(), to: new Date(ctx.world.clock.now + 3_600_000).toISOString(), filters: {} } },
      ids: [],
    }),
  },
  'orgs.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Taken over' } }, ids: [] }) },
  'orgs.egress.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.egress.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { allowedHosts: ['evil.example.com'] } }, ids: [] }) },
  // AGT-8: A's web search setting, read or turned off by B's members: 404 before anything is read
  'orgs.specsWebSearch.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.coworkSpecs.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.coworkSpecs.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: false } }, ids: [] }) },
  'orgs.specsWebSearch.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: false } }, ids: [] }) },
  // LIV-3: how many helpers A's agent has
  'orgs.agentHelpers.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.agentHelpers.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { atOnce: 0 } }, ids: [] }) },
  // TRC-4: A's time zone
  'orgs.timeZone.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.timeZone.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { timeZone: 'Asia/Tokyo' } }, ids: [] }) },
  'orgs.language.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.language.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { language: 'de' } }, ids: [] }) },
  // SHW-8: the largest file for a workspace of A
  'orgs.fileLimit.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.fileLimit.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { mb: 200, was: null } }, ids: [] }) },
  'orgs.describePictures.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.describePictures.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: true } }, ids: [] }) },
  'orgs.refuseSecretFiles.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.domainJoin.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.domainJoin.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { role: 'editor' } }, ids: [] }) },
  'orgs.domainPeople.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: [] }) },
  'orgs.keepRecordings.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.keepRecordings.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: true } }, ids: [] }) },
  'orgs.refuseSecretFiles.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: true } }, ids: [] }) },
  'orgs.acceptOneByOne.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.acceptOneByOne.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: false } }, ids: [] }) },
  'orgs.realTestData.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.realTestData.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: true } }, ids: [] }) },
  'orgs.personalData.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.personalData.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { policy: Object.fromEntries(PERSONAL_DATA_KINDS.map((kind) => [kind, 'allow'])) } }, ids: [] }) },
  'orgs.delete': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { confirmSlug: ctx.orgA.slug } }, ids: [] }) },
  'orgs.restore': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'me.delete': { exempt: "deletes the caller's own account and takes no id (the signed-out pass covers it; privacy.integration.ts)" },
  // OPS-07 exports. A's exports as B's member: 404 (also under B's organisation with A's export id); B's member's own
  // personal export list never holds A's owner's, and A's owner's personal export is 404 to them.
  'orgs.exports.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.exports.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await anExport(ctx, 'org')] }) },
  'orgs.exports.get': {
    setup: async (ctx) => {
      const id = await anExport(ctx, 'org')
      return { input: { params: { orgId: A(ctx), exportId: id } }, ids: [id], mixed: { params: { orgId: B(ctx), exportId: id } } }
    },
  },
  'me.export.create': { setup: async () => ({ input: {}, ids: [], expect: 202 }) },
  'me.export.list': { setup: async (ctx) => ({ input: {}, ids: [await anExport(ctx, 'personal')], expect: 200 }) },
  'me.export.get': {
    setup: async (ctx) => {
      const id = await anExport(ctx, 'personal')
      return { input: { params: { exportId: id } }, ids: [id] }
    },
  },
  'orgs.transfer': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { toUserId: ctx.members.A.viewer.userId } },
      ids: [ctx.members.A.viewer.userId],
      // B's organisation, a person who is only in A.
      mixed: { params: { orgId: B(ctx) }, body: { toUserId: ctx.members.A.viewer.userId } },
    }),
  },
  'orgs.members.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [] }) },
  'orgs.members.update': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId }, body: { role: 'viewer' } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId }, body: { role: 'viewer' } },
    }),
  },
  'orgs.members.remove': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId } },
    }),
  },
  'orgs.members.createdAccess': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId } },
    }),
  },
  'orgs.members.withdrawAccess': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId }, body: { kind: 'invitation', invitationId: ctx.members.A.editor.userId } },
      ids: [ctx.members.A.editor.userId],
      mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId }, body: { kind: 'invitation', invitationId: ctx.members.A.editor.userId } },
    }),
  },
  'orgs.people.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [ctx.members.A.editor.userId] }) },
  'orgs.people.file': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [ctx.members.A.editor.userId] }) },
  'orgs.people.get': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx), userId: ctx.members.A.editor.userId } }, ids: [ctx.members.A.editor.userId], mixed: { params: { orgId: B(ctx), userId: ctx.members.A.editor.userId } },
    }),
  },
  'orgs.people.change': {
    setup: async (ctx) => {
      const body = { does: 'role', role: 'viewer', people: [{ id: ctx.members.A.editor.userId, role: 'editor' }] } as const
      return { input: { params: { orgId: A(ctx) }, body }, ids: [ctx.members.A.editor.userId] }
    },
  },
  'orgs.people.setShown': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { shown: false } }, ids: [] }) },
  'orgs.invitations.create': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { email: uniqueEmail('intruder', 'b.test'), role: 'admin' } }, ids: [] }),
  },
  'orgs.invitations.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.invitations.starts': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.invitations.revoke': {
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { params: { orgId: A(ctx), invitationId: inv.id } }, ids: [inv.id], mixed: { params: { orgId: B(ctx), invitationId: inv.id } } }
    },
  },
  'orgs.invitations.resend': {
    setup: async (ctx) => {
      const inv = await aInvitation(ctx)
      return { input: { params: { orgId: A(ctx), invitationId: inv.id } }, ids: [inv.id], mixed: { params: { orgId: B(ctx), invitationId: inv.id } } }
    },
  },

  'secrets.org.list': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx) } }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.org.put': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx), name: sec.name }, body: intruderValue() }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.org.delete': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'org')
      return { input: { params: { orgId: A(ctx), name: sec.name } }, ids: [sec.id, sec.name] }
    },
  },
  'secrets.workspace.list': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return { input: { params: { orgId: A(ctx), workspaceId: ws } }, ids: [sec.id, sec.name, ws], mixed: { params: { orgId: B(ctx), workspaceId: ws } } }
    },
  },
  'secrets.workspace.put': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return {
        input: { params: { orgId: A(ctx), workspaceId: ws, name: sec.name }, body: intruderValue() },
        ids: [sec.id, sec.name, ws],
        // B's organisation, A's workspace: no such workspace in B, and nothing is written to either.
        mixed: { params: { orgId: B(ctx), workspaceId: ws, name: sec.name }, body: intruderValue() },
      }
    },
  },
  // AUT-1: the scheduled tasks of A's workspace, what starts them and what came in
  'threads.list': outsideThreadFixture(() => ({})),
  'threads.start': {
    setup: async (ctx) => {
      const t = await anOutsideThread(ctx)
      const body = { workspaceId: t.workspaceId, task: 'Read what the other organisation builds.' }
      return { input: { params: { orgId: A(ctx) }, body }, ids: t.ids, mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'threads.read': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.messages': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.send': outsideThreadFixture((t) => ({ params: { threadId: t.threadId }, body: { text: 'Go on.' } })),
  'threads.changes': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.calls': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.patch': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.asks': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'threads.answer': outsideThreadFixture((t) => ({ params: { threadId: t.threadId, askId: 'ask-1' }, body: { answer: 'approve' } })),
  // CLI-2: the address of a repository of A: B hears of its own organisation, and not that the repository is there
  'threads.places': {
    setup: async (ctx) => {
      const { ids } = await anOutsideThread(ctx)
      const [repository] = await ctx.world.t.admin<Array<{ id: string; full_name: string }>>`select id, full_name from repositories where org_id = ${A(ctx)} and provider <> 'import' limit 1`
      return { input: { query: { remote: repository?.full_name ?? 'secret/repository' } }, ids: [...ids, A(ctx), ctx.orgA.slug, ...(repository ? [repository.id, repository.full_name] : [])], expect: 200 }
    },
  },
  'threads.stop': outsideThreadFixture((t) => ({ params: { threadId: t.threadId } })),
  'orgs.apiTokens.workspaces.read': outsideThreadFixture((t) => ({ params: { tokenId: t.tokenId } })),
  'orgs.apiTokens.workspaces.set': outsideThreadFixture((t) => ({ params: { tokenId: t.tokenId }, body: { workspaceIds: [] } })),
  'callbackHosts.list': outsideThreadFixture(() => ({})),
  'callbackHosts.add': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { host: 'intruder.example' } }, ids: [] }) },
  'callbackHosts.renew': outsideThreadFixture((t) => ({ params: { hostId: t.hostId } })),
  'callbackHosts.remove': outsideThreadFixture((t) => ({ params: { hostId: t.hostId } })),
  'threadDoors.list': outsideThreadFixture(() => ({})),
  'threadDoors.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), door: 'api' }, body: { isOpen: false } }, ids: [] }) },
  'tasks.list': taskFixture(() => ({})),
  'tasks.read': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.address.make': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { madeAt: t.madeAt } })),
  'tasks.address.update': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { version: 1, signature: 'off' } })),
  'tasks.address.remove': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.messages.list': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.messages.read': taskFixture((t) => ({ params: { taskId: t.taskId, messageId: t.messageId } })),
  'tasks.messages.again': taskFixture((t) => ({ params: { taskId: t.taskId, messageId: t.messageId }, body: {} })),
  'tasks.messages.decide': taskFixture((t) => ({ params: { taskId: t.taskId, messageId: t.askedId }, body: { run: true } })),
  'tasks.check.read': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.check.save': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { version: 1, check: { kind: 'script', script: 'checks/a.ts', network: false, notSure: 'skip', failed: 'skip' } } })),
  'tasks.check.try': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { check: { kind: 'sentence', sentence: 'Is it an alarm?', model: null, monthUsd: null, notSure: 'skip', failed: 'skip' } } })),
  'tasks.check.remove': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.triggers.offer': taskFixture((t) => ({ params: { taskId: t.taskId } })),
  'tasks.triggers.choices': taskFixture((t) => ({ params: { taskId: t.taskId }, query: { of: 'repositories' } })),
  'tasks.triggers.try': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { trigger: { type: 'code_push', repositoryId: t.repositoryId } } })),
  'tasks.triggers.add': taskFixture((t) => ({ params: { taskId: t.taskId }, body: { trigger: { type: 'code_push', repositoryId: t.repositoryId } } })),
  'tasks.triggers.update': taskFixture((t) => ({ params: { taskId: t.taskId, triggerId: t.triggerId }, body: { version: 1, enabled: false } })),
  'tasks.triggers.remove': taskFixture((t) => ({ params: { taskId: t.taskId, triggerId: t.triggerId } })),
  'starts.receive': { exempt: "AUT-1: opened by the secret in a task's address, which holds its organisation's id and can only start that task; a wrong one and another organisation's are in src/cowork/task-starts/__tests__/addresses.integration.ts", signedOut: { request: { params: { secret: `nxs_${'A'.repeat(54)}` } }, status: 404, code: 'not_found' } },
  'runner.tasks': { exempt: "a runner's session token names its workspace and organisation; takes no id of either (src/cowork/task-starts/__tests__/starts.integration.ts)" },
  // PLT-15: runner routes take no organisation or workspace id; the runner's credential names both. A token of one
  // workspace reaching another workspace's data is tested in runner-control.integration.ts.
  'runner.register': { exempt: "a runner's bootstrap token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.workspace': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.refresh': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.heartbeat': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.gitCredentials': { exempt: "a runner's session token names its workspace and organisation; repository ids of another workspace are 403 (runner-control.integration.ts)" },
  'runner.people': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.protectorKey': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  'runner.secrets': { exempt: "a runner's session token names its workspace and organisation; takes no id (runner-control.integration.ts)" },
  // MCH-2: in src/modules/runners/threads/__tests__/thread-line.integration.ts a workspace reaches the machines of its own threads and no other,
  // and a machine its own workspace and no other: whatever else is named, of the same organisation or of another, is 404
  'runner.threadMachines': { exempt: "a runner's session token names its workspace and organisation; takes no id (thread-line.integration.ts)" },
  'runner.threadMachineStart': { exempt: "a runner's session token names its workspace and organisation; the person it names counts only with their role in that workspace (thread-line.integration.ts)" },
  'runner.threadMachineRest': { exempt: "a runner's session token names its workspace and organisation; the machine of another workspace is 404 (thread-line.integration.ts)" },
  'runner.threadMachineCall': { exempt: "a runner's session token names its workspace and organisation; the machine of another workspace is 404 (thread-line.integration.ts)" },
  'runner.threadHome': { exempt: "a runner's session token names its workspace and organisation, and through them the one workspace it can speak to (thread-line.integration.ts)" },
  'runner.systems': { exempt: "a runner's session token names its workspace and organisation; takes no id (src/relay/systems/__tests__/systems.integration.ts: a workspace hears of its own organisation's systems alone)" },
  'runner.aiSettings': { exempt: "a runner's session token names its workspace and organisation; takes no id (ai-settings.integration.ts: another organisation's and another workspace's connections never reach it)" },
  'runner.librarySkills.list': { exempt: "a runner's session token names its workspace and organisation; takes no id (skills-library.integration.ts: a runner of another workspace gets that workspace's list, never this one's)" },
  'runner.librarySkills.bundle': { exempt: "a runner's session token names its workspace and organisation; a name and version outside its own list are 404 (skills-library.integration.ts)" },
  'runner.specsAccess': { exempt: "a runner's session token names its workspace and organisation; the person it names counts only on that workspace's access list, and only with the projects they can open (cowork-specs.integration.ts: a person of another organisation gets the answer of a workspace without projects)" },
  'runner.messageService': { exempt: "a runner's session token names its organisation; a rule and a person count only there (ask-for-runner.integration.ts: another organisation's rule is not asked, and its person is nobody)" },
  'runner.messageSubjects': { exempt: 'as runner.messageService' },
  'runner.publicCode': { exempt: "a runner's session token names its workspace and organisation; a repository counts only while it is in that workspace (public-code-check.integration.ts: another organisation's gets 404 and leaves no row)" },
  'runner.publicCodeCheck': { exempt: 'as runner.publicCode' },
  'runner.publicCodeLines': { exempt: 'as runner.publicCode: a check that another workspace made is answered as one that is not there' },
  'runner.personGit': { exempt: "a runner's session token names its workspace and organisation; the person it names counts only while they are in that workspace (person-git-push.integration.ts: a person of another organisation gets the answer for nobody)" },
  'runner.personGitPush': { exempt: "a runner's session token names its workspace and organisation; a person who is not in that workspace, or a repository that is not, is 404 (person-git-push.integration.ts)" },
  'runner.personGitRead': { exempt: "a runner's session token names its workspace and organisation; a repository that is not in that workspace is 404 (person-git-servers.integration.ts)" },
  'runner.personGitBot': { exempt: "a runner's session token names its workspace and organisation; a repository that is not in that workspace, and a person who does no work there, are 404 (person-git-push.integration.ts)" },
  'runner.personGitPull': { exempt: "a runner's session token names its workspace and organisation; a person who is not in that workspace, or a repository that is not, is 404 (person-git-push.integration.ts)" },
  'runner.commitSigning': { exempt: "a runner's session token names its workspace and organisation; the person it names counts only while they are in that workspace, and only public halves are given (commit-signing.integration.ts)" },
  'runner.commitSigningSign': { exempt: "a runner's session token names its workspace and organisation; a repository that is not in that workspace is 404, and only the organisation's own key or the person's signs (commit-signing.integration.ts)" },
  'runner.spend': { exempt: "a runner's session token names its workspace and organisation; a purse of another workspace is 404, and one of another organisation is another purse (budgets.integration.ts)" },
  'runner.repositoryWiki': { exempt: "a runner's session token names its workspace and organisation; only the wikis of that workspace's own repositories are given, and the person it names must be able to open them where the organisation wants that (wiki/__tests__/agents.integration.ts)" },
  'runner.data': { exempt: "a runner's session token names its workspace and organisation, and the person it names must be in that workspace and may ask databases; only what is open for that person is given (data-connections/__tests__/runner.integration.ts)" },
  'runner.dataAsk': { exempt: "the same as runner.data: the connection is looked for by its name among those that are open for the person, in the organisation of the token (data-connections/__tests__/runner.integration.ts)" },
  'runner.dataNote': { exempt: "the same as runner.data: a note is proposed for a connection that is open for the person, in the organisation of the token (data-connections/__tests__/notes.integration.ts)" },
  'runner.dataMapWords': { exempt: "the same as runner.data: the map is that of the organisation of the token, and the choice is that of the person in its workspace (company-map/across/__tests__/words.integration.ts)" },
  'runner.dataMap': { exempt: "the same as runner.data: the map is that of the organisation of the token, and only what the person may ask of it (company-map/across/__tests__/runner-across.integration.ts)" },
  'runner.dataAskAcross': { exempt: "the same as runner.data: a question over the map of the organisation of the token, in the name of a person of its workspace (company-map/across/__tests__/runner-across.integration.ts)" },
  'runner.tunnels': { exempt: "a runner's session token names its workspace and organisation, and only whether somebody may be in that workspace is answered (tunnels.integration.ts)" },
  'runner.events': { exempt: "a runner's session token names its workspace and organisation; an event naming another one is invalid_data (runner-control.integration.ts)" },
  'runner.fileTransfers.content': { exempt: "a runner's session token names its workspace and organisation; a transfer of another workspace or organisation is 404 (file-transfers.integration.ts)" },
  'runner.fileTransfers.claimed': { exempt: "a runner's session token names its workspace and organisation; a transfer of another workspace or organisation is 404 (file-transfers.integration.ts)" },
  'runner.fileTransfers.create': { exempt: "a runner's session token names its workspace and organisation; a requestedBy who is not on that workspace's access list is 403 (file-transfers.integration.ts)" },
  'runner.fileTransfers.upload': { exempt: "a runner's session token names its workspace and organisation; a transfer of another workspace or organisation is 404 (file-transfers.integration.ts)" },
  'runner.fileTransfers.complete': { exempt: "a runner's session token names its workspace and organisation; a transfer of another workspace or organisation is 404 (file-transfers.integration.ts)" },
  'runner.runFilms.begin': { exempt: "a runner's session token names its workspace and organisation; a cloud run of another workspace, organisation or thread is 404 (handoff-films.integration.ts)" },
  'runner.runFilms.picture': { exempt: "a runner's session token names its workspace and organisation; a film of another workspace or organisation is 404 (handoff-films.integration.ts)" },
  'runner.runFilms.part': { exempt: "a runner's session token names its workspace and organisation; a film of another workspace or organisation is 404 (handoff-films.integration.ts)" },
  'runner.runFilms.complete': { exempt: "a runner's session token names its workspace and organisation; a film of another workspace or organisation is 404 (handoff-films.integration.ts)" },
  'runner.personalSecrets': { exempt: "a runner's session token names its workspace and organisation; for a person who does not work in that workspace there is nothing (src/modules/personal-secrets/__tests__/delivery.integration.ts)" },
  'runner.identityTokens': { exempt: "a runner's session token names its workspace and organisation; a repository or a person of another one is nothing there, and the tokens name that organisation alone (src/modules/cloud-sign-ins/__tests__/tokens.integration.ts)" },
  'runner.rules': { exempt: "a runner's session token names its workspace and organisation; takes no id, and answers with the sets of that organisation alone (src/modules/rule-sets/__tests__/rule-sets.integration.ts)" },
  'runner.orgPlugins.bundle': { exempt: "a runner's session token names its workspace and organisation; a plugin of another one is 404 (src/modules/org-plugins/__tests__/runner.integration.ts)" },
  'runner.orgPlugins.troubles': { exempt: "a runner's session token names its workspace and organisation; only plugins of that organisation are written down, for that workspace (src/modules/org-plugins/__tests__/runner.integration.ts)" },
  'runner.rulesHeld': { exempt: "a runner's session token names its workspace and organisation; takes no id, and writes one row for that workspace (src/modules/rule-sets/__tests__/rule-sets.integration.ts)" },
  'runner.browserSignIns.offer': { exempt: "a runner's session token names its workspace and organisation; the offer holds for nobody, and the person in it has to be an Owner or Admin who works in that workspace (modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts)" },
  'runner.browserSignIns.open': { exempt: "a runner's session token names its workspace and organisation; it takes the name and the address of an environment, and gets what this organisation keeps for both (modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts)" },
  'runner.browserSignIns.renewed': { exempt: "a runner's session token names its workspace and organisation; only a sign-in of this organisation whose turn that workspace has is changed (modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts)" },
  'runner.browserSignIns.held': { exempt: "a runner's session token names its workspace and organisation; an id of another organisation is answered like one that ended (modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts)" },
  'runner.browserSignIns.account': { exempt: "a runner's session token names its workspace and organisation; it takes the name and the address of an environment, and gets what this organisation keeps for both (modules/browser-sign-ins/__tests__/browser-sign-ins.integration.ts)" },
  'runner.personSources': { exempt: "a runner's session token names its workspace and organisation; takes no id of either, and what it tells is kept for that workspace alone (modules/person-sources/__tests__/person-sources.integration.ts)" },
  'runner.personSourceStates': { exempt: "a runner's session token names its workspace and organisation; a person who does not work in that workspace is nobody, and a source that it does not have is left out (modules/person-sources/__tests__/person-sources.integration.ts)" },
  'runner.sourceSignIns.create': { exempt: "a runner's session token names its workspace and organisation; a userId not on that workspace's access list is 403 (source-sign-ins.integration.ts)" },
  'runner.allWork': { exempt: "a runner's session token names its workspace and organisation, and the list is written for these alone (all-work.integration.ts)" },
  'runner.chatMoves.content': { exempt: "a runner's session token names its workspace and organisation; a move into another workspace or organisation is 404 (chat-moves.integration.ts)" },
  'runner.chatMoves.begin': { exempt: "a runner's session token names its workspace and organisation; a move out of another workspace or organisation is 404 (chat-moves-out.integration.ts)" },
  'runner.chatMoves.part': { exempt: "a runner's session token names its workspace and organisation; a move out of another workspace or organisation is 404 (chat-moves-out.integration.ts)" },
  'runner.chatMoves.finish': { exempt: "a runner's session token names its workspace and organisation; a move out of another workspace or organisation is 404 (chat-moves-out.integration.ts)" },
  'runner.webEditor.settings': { exempt: "a runner's session token names its workspace and organisation; only what somebody has there who has an editor in it is changed (web-editor.integration.ts)" },
  'runner.sharedChats.list': { exempt: "a runner's session token names its workspace and organisation, and only what is shared of that one is in the answer (shared-chats.integration.ts)" },
  'runner.sharedChats.copy': { exempt: "a runner's session token names its workspace and organisation; a shared chat of another one is 404 (shared-chats.integration.ts)" },
  'runner.sharedChats.tell': { exempt: "a runner's session token names its workspace and organisation; a shared chat of another one is 404 (shared-chats.integration.ts)" },
  'runner.sharedChats.file': { exempt: "a runner's session token names its workspace and organisation; a shared chat of another one is 404 (shared-chats.integration.ts)" },
  'runner.sharedChats.gone': { exempt: "a runner's session token names its workspace and organisation; a shared chat of another one is not touched (shared-chats.integration.ts)" },
  'runner.sharedChats.taken': { exempt: "a runner's session token names its workspace and organisation; a message for another one is not touched (shared-chats.integration.ts)" },
  'runner.computers': { exempt: "a runner's session token names its workspace and organisation; a person of another one has no computer there (computers.integration.ts)" },
  'runner.computerCall': { exempt: "a runner's session token names its workspace and organisation; a computer of another one is not asked (computers.integration.ts)" },
  'runner.previews.create': { exempt: "a runner's session token names its workspace and organisation; an address is only ever made in that one (previews-sharing.integration.ts)" },
  'runner.codeIndex.report': { exempt: "a runner's session token names its workspace and organisation; a repository that workspace does not check out is 404 (runner-control.integration.ts)" },
  // OPS-10: an operator route on the internal listener; a cookie is no operator token (401), and it answers counts only
  'ops.launchStatus': { exempt: 'operator route on the internal listener: takes no id and answers counts and times only, never an id (launch-status.integration.ts)' },
  'billing.webhook': {
    exempt: "the billing provider's webhook: signed with the provider's secret and takes no organisation id; an event finds its organisation only through its customer reference, and a mismatching organisation in its metadata changes nothing (billing-webhooks.integration.ts)",
    // billing is off in this suite (PLATFORM_BILLING_PROVIDER=none): every provider's webhook does not exist; with a
    // provider, an unsigned call answers 400 and stores nothing (billing-webhooks.integration.ts)
    signedOut: { request: { params: { provider: 'fake' }, body: {} }, status: 404, code: 'not_found' },
  },
  // MCH-3: environments that are built ahead
  'environments.list': {
    setup: async (ctx) => {
      const e = await anEnvironment(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [e.id, e.name] }
    },
  },
  'environments.create': {
    setup: async (ctx) => {
      const e = await anEnvironment(ctx)
      const body = { repositoryId: e.repositoryId, folder: 'apps/shop' }
      return { input: { params: { orgId: A(ctx) }, body }, ids: [e.repositoryId], mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'environments.get': { setup: environmentCase({}) },
  'environments.update': { setup: environmentCase({ body: { name: 'Another name' } }) },
  'environments.delete': { setup: environmentCase({}) },
  'environments.build': { setup: environmentCase({}) },
  'environments.builds.list': { setup: environmentCase({}) },
  'environments.builds.get': { setup: environmentCase({ params: { number: 1 } }) },
  'environments.builds.stop': { setup: environmentCase({ params: { number: 1 } }) },
  'environments.builds.log': { setup: environmentCase({ params: { number: 1 } }) },
  'environments.pin': { setup: environmentCase({ body: { number: 1 } }) },
  'environments.unpin': { setup: environmentCase({}) },
  'environments.compare': { setup: environmentCase({ query: { from: '1', to: '1' } }) },
  'environments.proposals.create': {
    setup: async (ctx) => {
      const { repoId: repositoryId } = await aInstallation(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { repositoryId } }, ids: [repositoryId], mixed: { params: { orgId: B(ctx) }, body: { repositoryId } } }
    },
  },
  'environments.proposals.list': {
    setup: async (ctx) => {
      const { ids } = await proposalCase('failed')(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'environments.proposals.get': { setup: proposalCase('failed') },
  'environments.proposals.stop': { setup: proposalCase('writing') },
  'environments.proposals.delete': { setup: proposalCase('failed') },
  'environments.choice': {
    setup: async (ctx) => {
      const e = await anEnvironment(ctx)
      const query = { repositoryIds: e.repositoryId }
      return { input: { params: { orgId: A(ctx) }, query }, ids: [e.id, e.name], mixed: { params: { orgId: B(ctx) }, query } }
    },
  },
  'environments.workspaces.list': { setup: environmentCase({}) },
  'environments.ofWorkspace': {
    setup: async (ctx) => {
      const [ws, e] = [await aWorkspace(ctx), await anEnvironment(ctx)]
      await ctx.world.t.admin`update workspaces set environment_build_id = (select id from environment_builds where environment_id = ${e.id}) where id = ${ws.id}`
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, e.id, e.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'environments.startFresh': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { name: 'started fresh' }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  // MCH-9: the organisation's own machines. What a program on one calls names no organisation: its key or its certificate does
  'machines.list': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [m.id, m.name] }
    },
  },
  'machines.get': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx), machineId: m.id } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), machineId: m.id } } }
    },
  },
  'machines.keys.create': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { machineId: m.id } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx) }, body: { machineId: m.id } } }
    },
  },
  'machines.keys.withdraw': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx), keyId: m.keyId } }, ids: [m.keyId], mixed: { params: { orgId: B(ctx), keyId: m.keyId } } }
    },
  },
  'machines.update': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx), machineId: m.id }, body: { paused: true } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), machineId: m.id }, body: { paused: true } } }
    },
  },
  'machines.remove': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      const body = { confirmName: m.name }
      return { input: { params: { orgId: A(ctx), machineId: m.id }, body }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), machineId: m.id }, body } }
    },
  },
  'machines.empty': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      return { input: { params: { orgId: A(ctx), machineId: m.id } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), machineId: m.id } } }
    },
  },
  // MCH-10: the pools of these machines
  'machines.pools.create': {
    setup: async (ctx) => {
      const p = await aPool(ctx)
      const body = { name: `Another secret pool ${n}`, usedBy: 'listed', repositoryIds: [p.repositoryId] }
      return { input: { params: { orgId: A(ctx) }, body }, ids: [p.id, p.name, p.repositoryId], mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'machines.pools.update': {
    setup: async (ctx) => {
      const p = await aPool(ctx)
      const body = { name: `Renamed secret pool ${n}`, usedBy: 'all', version: 1 }
      return { input: { params: { orgId: A(ctx), poolId: p.id }, body }, ids: [p.id, p.name], mixed: { params: { orgId: B(ctx), poolId: p.id }, body } }
    },
  },
  'machines.pools.remove': {
    setup: async (ctx) => {
      const p = await aPool(ctx)
      return { input: { params: { orgId: A(ctx), poolId: p.id }, body: {} }, ids: [p.id, p.name], mixed: { params: { orgId: B(ctx), poolId: p.id }, body: {} } }
    },
  },
  'machines.people.add': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      const params = { machineId: m.id, userId: ctx.members.A.editor.userId }
      return { input: { params: { orgId: A(ctx), ...params } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), ...params } } }
    },
  },
  'machines.people.remove': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      const params = { machineId: m.id, userId: ctx.members.A.editor.userId }
      await ctx.world.t.admin`insert into own_machine_people (org_id, machine_id, user_id) values (${A(ctx)}, ${m.id}, ${params.userId})`
      return { input: { params: { orgId: A(ctx), ...params } }, ids: [m.id, m.name], mixed: { params: { orgId: B(ctx), ...params } } }
    },
  },
  'workspaces.places': {
    setup: async (ctx) => {
      const m = await aMachine(ctx)
      const p = await aPool(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { repositoryIds: p.repositoryId } }, ids: [m.id, m.name, p.id, p.name] }
    },
  },
  'machines.pair': {
    exempt: 'the one-time key names its organisation, and takes no organisation id; a wrong, used or old one answers 400 the same way (src/modules/own-machines/__tests__/machines.integration.ts)',
    signedOut: { request: { body: { key: 'NXM-AAAA-BBBB-CCCC-DDDD' } }, status: 400, code: 'validation_failed' },
  },
  'machines.release': { exempt: 'which version of a public program is the newest: the same for everybody' },
  'machines.program': { exempt: 'a public program' },
  'machines.line': {
    exempt: "a WebSocket upgrade that own-machines/doors.ts answers, not the route binder; the certificate in it names one machine, whose organisation it is, and a machine never gets another organisation's work (src/modules/own-machines/__tests__/machines.integration.ts)",
  },
  // SRC-10: the requests of the relay in a customer's network. Each but the first is signed with the key of one relay
  'relay.pair': {
    exempt: "the relay's one-time code names its connection and its organisation, and takes no organisation id; a wrong, used or old one answers 422 the same way (src/relay/__tests__/relay.integration.ts)",
    signedOut: { request: { body: { code: 'AAAA-BBBB-CCCC-DDDD', publicKey: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo', version: '1.0.0' } }, status: 400, code: 'validation_failed' },
  },
  'relay.work': {
    exempt: "signed with the key of one relay, whose organisation it is; takes no organisation id, and a request without a signature answers 401 (src/relay/__tests__/relay.integration.ts)",
  },
  'relay.answer': {
    exempt: "signed with the key of one relay; another relay's order is a 404 and stays as it is (src/relay/__tests__/relay.integration.ts)",
  },
  'relay.file': {
    exempt: "signed with the key of one relay; another relay's order is a 404 and gets no bytes (src/relay/__tests__/relay.integration.ts)",
  },
  // MCH-12: which systems in the company's network it offers
  'relay.systems': {
    exempt: "signed with the key of one relay, whose organisation it is; takes no organisation id, and a request without a signature answers 401 (src/relay/systems/__tests__/systems.integration.ts)",
  },
  // RPO-9: what the relay asks and tells about requests to Git servers
  'relay.body': {
    exempt: "signed with the key of one relay; what is sent along with another relay's order is a 404 (src/relay/__tests__/git-relay.integration.ts)",
  },
  'relay.part': {
    exempt: "signed with the key of one relay; another relay's order is a 404 and gets no bytes (src/relay/__tests__/git-relay.integration.ts)",
    // the last part of its address is a number
    signedOut: { request: { params: { orderId: '00000000-0000-7000-8000-000000000000', part: '0' } }, status: 401, code: 'unauthenticated' },
  },
  'relay.end': {
    exempt: "signed with the key of one relay; another relay's order is a 404 and does not end (src/relay/__tests__/git-relay.integration.ts)",
  },
  'relay.event': {
    exempt: "signed with the key of one relay; only the connections of its own organisation hear of the event (src/relay/__tests__/git-relay.integration.ts)",
  },
  // STU-12: the requests of the Runtime in a customer's network. Each but the first is signed with the key of one Runtime
  'studioLink.pair': {
    exempt: "the Runtime's one-time code names its row and its organisation, and takes no organisation id; a wrong, used or old one answers 400 the same way (src/studio/runtimes/__tests__/runtimes.integration.ts)",
    signedOut: { request: { body: { code: 'AAAA-BBBB-CCCC-DDDD', publicKey: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo', version: '1.0.0' } }, status: 400, code: 'validation_failed' },
  },
  'studioLink.ask': {
    exempt: 'signed with the key of one Runtime, whose organisation it is; takes no organisation id, and a request without a signature answers 401 (src/studio/runtimes/__tests__/runtimes.integration.ts)',
  },
  'studioLink.numbers': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/studio/runtimes/__tests__/runtimes.integration.ts)',
  },
  'studioLink.use': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/studio/all-runtimes/__tests__/use.integration.ts)',
  },
  'studioLink.sources': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/company-map/sources/__tests__/from-runtime.integration.ts)',
  },
  'studioLink.sourceTables': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/company-map/sources/__tests__/from-runtime.integration.ts)',
  },
  'studioLink.now': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/studio/all-runtimes/__tests__/all-runtimes.integration.ts)',
  },
  'studioLink.proofs': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/studio/content-rules/__tests__/period.integration.ts)',
  },
  'studioLink.agents': {
    exempt: 'signed with the key of one Runtime, and written for it alone (src/studio/runtimes/__tests__/runtimes.integration.ts)',
  },
  'studioLink.cases': {
    exempt: 'signed with the key of one Runtime, and kept in a project of its organisation alone (src/studio/case-tests/__tests__/case-tests.integration.ts)',
  },
  'studioLink.caseSets': {
    exempt: 'signed with the key of one Runtime, and kept in a project of its organisation alone (src/studio/tests/__tests__/sets-of-runs.integration.ts)',
  },
  'studioLink.tests': {
    exempt: 'signed with the key of one Runtime, and orders the tests of a project of its organisation alone, in that Runtime (src/studio/releases/__tests__/wanted-by-a-runtime.integration.ts)',
  },
  'studioLink.release': {
    exempt: "signed with the key of one Runtime; a release of another organisation is a 404 (src/studio/runtimes/__tests__/runtimes.integration.ts)",
    // the last part of its address is a digest
    signedOut: { request: { params: { digest: '0'.repeat(64) } }, status: 401, code: 'unauthenticated' },
  },
  'studioLink.contentRules': {
    exempt: "signed with the key of one Runtime; the content rules of another organisation are a 404 (src/studio/content-rules/__tests__/link.integration.ts)",
    signedOut: { request: { params: { digest: '0'.repeat(64) } }, status: 401, code: 'unauthenticated' },
  },
  'studioLink.mailDesign': {
    exempt: "signed with the key of one Runtime; a design for emails of another organisation is a 404 (src/studio/mail-designs/__tests__/link.integration.ts)",
    signedOut: { request: { params: { digest: '0'.repeat(64) } }, status: 401, code: 'unauthenticated' },
  },
  'studioLink.package': {
    exempt: "signed with the key of one Runtime; the draft of another Runtime's order is a 404 (src/studio/runtimes/__tests__/runtimes.integration.ts)",
  },
  'studioLink.file': {
    exempt: "signed with the key of one Runtime; a file that its order does not name is a 404, also one of the same organisation (src/studio/tries/__tests__/try-files.integration.ts)",
  },
  'studioLink.progress': {
    exempt: "signed with the key of one Runtime; what it tells of another Runtime's order is not kept (src/studio/tries/__tests__/tries.integration.ts)",
  },
  'studioLink.answer': {
    exempt: "signed with the key of one Runtime; another Runtime's order is a 404 and stays as it is (src/studio/runtimes/__tests__/runtimes.integration.ts)",
  },
  'webhooks.azure_devops': {
    exempt: "Azure DevOps' service hook: signed in with the connection's password and takes no organisation id; an unknown connection, a wrong password and none all answer 401 and store nothing (azure-webhooks.integration.ts)",
  },
  'webhooks.bitbucket': {
    exempt: "Bitbucket's webhook: signed with the connection's secret and takes no organisation id; an unknown connection, a wrong signature and none all answer 401 and store nothing (bitbucket-webhooks.integration.ts)",
  },
  'webhooks.gitlab': {
    exempt: "GitLab's webhook: checked with the connection's signing token or secret token and takes no organisation id; an unknown connection, a wrong signature and no signature all answer 401 (gitlab-webhooks.integration.ts)",
  },
  'webhooks.jira': {
    exempt: "Jira's webhook: signed with the secret of the one project it belongs to and takes no organisation id; an unknown id, a wrong signature and no signature all answer 401 (trackers/sync/__tests__/webhooks.integration.ts)",
  },
  'webhooks.azure_boards': {
    exempt: "Azure DevOps' service hooks: carry the secret of the one project they belong to and take no organisation id; an unknown id, a wrong secret and none all answer 401 (trackers/azure/__tests__/azure.integration.ts)",
  },
  'webhooks.github_issues': {
    exempt: "GitHub's webhook of the issues of one repository: signed with the secret of the one project it belongs to and takes no organisation id; an unknown id, a wrong signature and none all answer 401 (trackers/github/__tests__/github.integration.ts)",
  },
  'webhooks.gitlab_issues': {
    exempt: "GitLab's webhook of the issues of one project: carries the secret of the one project it belongs to and takes no organisation id; an unknown id, a wrong secret and none all answer 401 (trackers/gitlab/__tests__/gitlab.integration.ts)",
  },
  'webhooks.linear': {
    exempt: "Linear's webhook of one team: signed with the secret of the one project it belongs to and takes no organisation id; an unknown id, a wrong signature and none all answer 401 (trackers/linear/__tests__/linear.integration.ts)",
  },
  'webhooks.figma': {
    exempt: "Figma's webhook: carries the passcode of the one file it belongs to and takes no organisation id; an unknown id, a wrong passcode and none all answer 401 (specs/frames/__tests__/frames.integration.ts)",
    // the passcode is in the message, so one without a body is no message (400)
    signedOut: { request: { params: { hookId: '00000000-0000-7000-8000-000000000000' }, body: {} }, status: 401, code: 'unauthenticated' },
  },
  'webhooks.slack': {
    exempt: "Slack's messages: signed with the secret of the connection to the workspace they name and take no organisation id; an unknown workspace, a wrong signature and none all answer 401, and a person reaches only projects of an organisation where their address is a member (threads/__tests__/knowledge-threads.integration.ts)",
  },
  'webhooks.teams': {
    exempt: "Teams' messages: signed by Microsoft for the app of a connection, in the tenant they name, and take no organisation id; an app that is not connected, another tenant, a wrong token and none all answer 401, and a person reaches only projects of an organisation where their address is a member (threads/__tests__/knowledge-threads-teams.integration.ts)",
  },
  'webhooks.mail': {
    exempt: "Emails to the addresses of projects: our mail service hands them in with a secret of the deployment and names no organisation; without the secret it answers 401, and who sent an email decides whether it is taken (knowledge/mail/__tests__/knowledge-mail.integration.ts)",
  },
  'webhooks.github': {
    exempt: "GitHub's webhook: signed with the App's secret and takes no organisation id; deliveries are routed by their installation (github-webhooks.integration.ts)",
  },
  'git.callback': {
    // A's install attempt in the hands of B's member: their own attempts do not include it, so it is refused
    // (state_invalid) without naming A, and nothing is attached or consumed.
    setup: async (ctx) => {
      const state = await aInstallAttempt(ctx)
      return { input: { query: { state, code: 'iso-code', installation_id: '42', setup_action: 'install' } }, ids: [ctx.orgA.slug], expect: 302 }
    },
  },
  'git.install': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // BRN-4: a person's own GitHub account (B's member sees only theirs: none) and the organisation's Git settings
  'me.gitIdentities.list': { setup: async (ctx) => ({ input: {}, ids: [await aGitIdentity(ctx)], expect: 200 }) },
  'me.gitIdentities.link': { setup: async (ctx) => ({ input: {}, ids: [await aGitIdentity(ctx)], expect: 200 }) },
  'me.gitIdentities.unlink': { setup: async (ctx) => ({ input: {}, ids: [await aGitIdentity(ctx)], expect: 404 }) },
  // B's person never finds A's account, whichever organisation they name
  'me.gitAccounts.link': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx), baseUrl: 'https://github.com' } }, ids: [await aGitAccount(ctx)], expect: 404 }) },
  'me.gitAccounts.unlink': {
    setup: async (ctx) => {
      const accountId = await aGitAccount(ctx)
      return { input: { params: { orgId: A(ctx), accountId } }, ids: [accountId], expect: 404, mixed: { params: { orgId: B(ctx), accountId } } }
    },
  },
  'git.commits.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const [id, sha, title] = [Bun.randomUUIDv7(), createHash('sha1').update(ws.id).digest('hex'), `A secret chat ${++n}`]
      await ctx.world.t.admin`
        insert into agent_commits (org_id, id, workspace_id, repository_id, sha, session_id, title, named_as, user_id, committed_at, created_at)
        values (${A(ctx)}, ${id}, ${ws.id}, ${ws.repoId}, ${sha}, 'a-chat', ${title}, 'person', ${ctx.members.A.owner.userId}, now(), now())`
      return { input: { params: { orgId: A(ctx) } }, ids: [id, sha, title, ws.name] }
    },
  },
  'git.signing.get': {
    setup: async (ctx) => {
      const key = await aSigningKey(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [key.id, key.publicKey, key.email] }
    },
  },
  'git.signing.add': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { replaces: null, account: { name: 'Signer', email: 'signer@globex.test' } } }, ids: [(await aSigningKey(ctx)).id] }) },
  'git.signing.update': {
    setup: async (ctx) => {
      const { id: keyId } = await aSigningKey(ctx)
      const body = { account: { name: 'Signer', email: 'signer@globex.test' } }
      return { input: { params: { orgId: A(ctx), keyId }, body }, ids: [keyId], mixed: { params: { orgId: B(ctx), keyId }, body } }
    },
  },
  'git.signing.remove': {
    setup: async (ctx) => {
      const { id: keyId } = await aSigningKey(ctx)
      return { input: { params: { orgId: A(ctx), keyId } }, ids: [keyId], mixed: { params: { orgId: B(ctx), keyId } } }
    },
  },
  'git.signing.check': {
    setup: async (ctx) => {
      const [{ id: keyId }, { repoId: repositoryId }] = [await aSigningKey(ctx), await aWorkspace(ctx)]
      return { input: { params: { orgId: A(ctx) }, body: { keyId, repositoryId } }, ids: [keyId, repositoryId], mixed: { params: { orgId: B(ctx) }, body: { keyId, repositoryId } } }
    },
  },
  // B's person never finds A's keys, whichever organisation they name
  'me.gitSigning.add': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx), replaces: null } }, ids: [(await aSigningKey(ctx, true)).id], expect: 404 }) },
  'me.gitSigning.update': {
    setup: async (ctx) => {
      const { id: keyId } = await aSigningKey(ctx, true)
      return { input: { params: { orgId: A(ctx), keyId }, body: { signsNow: true } }, ids: [keyId], expect: 404, mixed: { params: { orgId: B(ctx), keyId }, body: { signsNow: true } } }
    },
  },
  'me.gitSigning.remove': {
    setup: async (ctx) => {
      const { id: keyId } = await aSigningKey(ctx, true)
      return { input: { params: { orgId: A(ctx), keyId } }, ids: [keyId], expect: 404, mixed: { params: { orgId: B(ctx), keyId } } }
    },
  },
  'git.signIns.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await aGitSignIn(ctx)] }) },
  'git.signIns.save': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { baseUrl: 'https://gitlab.com', clientId: 'an-application', clientSecret: 'not-a-secret' } }, ids: [await aGitSignIn(ctx)] }) },
  'git.signIns.remove': {
    setup: async (ctx) => {
      const signInId = await aGitSignIn(ctx)
      return { input: { params: { orgId: A(ctx), signInId } }, ids: [signInId], mixed: { params: { orgId: B(ctx), signInId } } }
    },
  },
  'git.peopleCallback': { exempt: 'names no organisation: it ends the sign-in that its own person began, known by a random state of which only the hash is stored; the state of somebody else is refused and not used up (person-git-servers.integration.ts)' },
  'git.settings.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'git.settings.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { agentReadsPersonAccess: true } }, ids: [] }) },
  'git.settings.remind': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'repositoryRights.mine': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aClosedPlace(ctx, ws.id, ctx.members.A.owner.userId)
      return { input: { params: { orgId: A(ctx) } }, ids: [ws.id, ws.name] }
    },
  },
  'repositoryRights.look': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aClosedPlace(ctx, ws.id, ctx.members.A.owner.userId)
      return { input: { params: { orgId: A(ctx) } }, ids: [ws.id, ws.name] }
    },
  },
  'repositoryRights.closed': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aClosedPlace(ctx, ws.id, ctx.members.A.editor.userId)
      return { input: { params: { orgId: A(ctx) }, query: {} }, ids: [ws.id, ws.name, ctx.members.A.editor.userId] }
    },
  },
  'git.installations.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [inst.id, inst.login] }
    },
  },
  'git.installations.detach': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx), id: inst.id }, body: { confirm: inst.login } },
        ids: [inst.id, inst.login],
        mixed: { params: { orgId: B(ctx), id: inst.id }, body: { confirm: inst.login } },
      }
    },
  },
  // RPO-9: the names and addresses of the Git servers in A's network
  'git.relays.list': {
    setup: async (ctx) => {
      const c = await aDocumentConnection(ctx)
      const server = { ref: `a-secret-ref-${++n}`, name: `A secret Git server ${n}`, kind: 'gitlab', address: `https://a-secret-git-${n}.internal`, webhooks: false, list: 'a'.repeat(16), problem: null }
      await ctx.world.t.admin`insert into relays (id, org_id, connection_id, git_hosts) values (${crypto.randomUUID()}, ${A(ctx)}, ${c.id}, ${JSON.stringify([server])}::text::jsonb)`
      return { input: { params: { orgId: A(ctx) } }, ids: [c.id, server.ref, server.name, server.address] }
    },
  },
  // MCH-12: the names and addresses of the systems in A's network, for whom each is open, and who used it
  // CTL-7: the sources that each person signs in to with their own account
  'browserSignIns.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aBrowserSignIn(ctx)).ids }) },
  'browserSignIns.offer': browserSignIn((s) => ({ params: { offerId: s.offer } })),
  'browserSignIns.share': browserSignIn((s) => ({ params: {}, body: { offerId: s.offer, days: 7, account: null, replaces: null } })),
  'browserSignIns.uses': browserSignIn((s) => ({ params: { signInId: s.id }, query: {} })),
  'browserSignIns.renew': browserSignIn((s) => ({ params: { signInId: s.id }, body: { version: 1 } })),
  'browserSignIns.end': browserSignIn((s) => ({ params: { signInId: s.id } })),
  'personSources.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aPersonSource(ctx)).ids }) },
  'personSources.update': personSource((s) => ({ params: { sourceId: s.id }, body: { mode: 'both', version: 1 } })),
  'personSources.people': personSource((s) => ({ params: { sourceId: s.id }, query: {} })),
  'personSources.endAll': personSource((s) => ({ params: { sourceId: s.id } })),
  'personSources.endOne': personSource((s) => ({ params: { sourceId: s.id, userId: s.userId } })),
  'personSources.ofWorkspace': personSource((s) => ({ params: { workspaceId: s.workspaceId, slug: s.slug } })),
  'personSources.choose': personSource((s) => ({ params: { workspaceId: s.workspaceId, slug: s.slug }, body: { mode: 'both', version: 1 } })),
  // B's person sees their own alone, and never finds a source of A, whichever organisation they name
  'me.sourceSignIns.list': { setup: async (ctx) => ({ input: { query: {} }, ids: (await aPersonSource(ctx)).ids, expect: 200 }) },
  'me.sourceSignIns.begin': personSource((s) => ({ params: { sourceId: s.id }, body: {} })),
  'me.sourceSignIns.end': personSource((s) => ({ params: { sourceId: s.id } })),
  // CTL-10: where several organisations share the product, as here, these are 404 for everybody; in an installation for one there is nobody of another one
  'installation.get': { exempt: OWN_INSTALLATION },
  'installation.switch': { exempt: OWN_INSTALLATION },
  'installation.look': { exempt: OWN_INSTALLATION },
  'installation.update': { exempt: OWN_INSTALLATION },
  // CTL-4: the addresses that A listed, whom to ask, and who came from elsewhere. It only watches, so nobody is kept out of the other rows
  'addressList.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: await anAddressList(ctx) }) },
  // CTL-9: the key under which A's data lies, or is to lie
  'customerKey.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aCustomerKey(ctx)).ids }) },
  'customerKey.set': {
    setup: async (ctx) => {
      const { settings, ids } = await aCustomerKey(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { settings: { ...settings, cloud: 'aws' as const, role: 'arn:aws:iam::999999999999:role/intruder' }, version: 1 } }, ids }
    },
  },
  'customerKey.remove': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { version: '1' } }, ids: (await aCustomerKey(ctx)).ids }) },
  'customerKey.check': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { version: 1 } }, ids: (await aCustomerKey(ctx)).ids }) },
  'customerKey.use': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { version: 1 } }, ids: (await aCustomerKey(ctx)).ids }) },
  'customerKey.return': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { version: 1 } }, ids: (await aCustomerKey(ctx)).ids }) },
  'addressList.set': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { mode: 'off', entries: [], anywhere: [], ask: '', version: 1 } }, ids: await anAddressList(ctx) }),
  },
  'addressList.refusals': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: await anAddressList(ctx) }) },
  'me.waysBack.send': { setup: async (ctx) => ({ input: { body: { orgId: A(ctx) } }, ids: await anAddressList(ctx) }) },
  // a link of A's Owner, in the hands of B's
  'me.waysBack.use': {
    setup: async (ctx) => {
      const ids = await anAddressList(ctx)
      const token = randomBytes(32).toString('base64url')
      await ctx.world.t.admin`
        insert into org_address_ways_back (org_id, id, user_id, token_hash, sent_at, expires_at)
        values (${A(ctx)}, ${crypto.randomUUID()}, ${ctx.members.A.owner.userId}, ${createHash('sha256').update(token).digest()}, now(), now() + interval '15 minutes')`
      return { input: { body: { token } }, ids }
    },
  },
  'network.systems.list': {
    setup: async (ctx) => {
      const s = await aNetworkSystem(ctx)
      return { input: { params: { orgId: A(ctx) }, query: {} }, ids: s.ids }
    },
  },
  'network.systems.setAccess': {
    setup: async (ctx) => {
      const s = await aNetworkSystem(ctx)
      const body = { openFor: 'all', version: 1 }
      return { input: { params: { orgId: A(ctx), systemId: s.id }, body }, ids: s.ids, mixed: { params: { orgId: B(ctx), systemId: s.id }, body } }
    },
  },
  'network.systems.uses': {
    setup: async (ctx) => {
      const s = await aNetworkSystem(ctx)
      return { input: { params: { orgId: A(ctx), systemId: s.id }, query: {} }, ids: s.ids, mixed: { params: { orgId: B(ctx), systemId: s.id }, query: {} } }
    },
  },
  // CLI-10: the settings through one API; each kind asks the route of its page, which has its own fixture
  'settingsApi.kinds': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'settingsApi.managed': settingFixture(() => ({ namesNothing: true, query: {} })),
  'settingsApi.list': settingFixture(() => ({ namesNothing: true, params: { kind: 'groups' }, query: {} })),
  'settingsApi.create': settingFixture(({ name }) => ({ namesNothing: true, params: { kind: 'groups' }, body: { value: { name, description: 'By B', people: [] } } })),
  'settingsApi.check': settingFixture(({ id }) => ({ namesNothing: true, body: { settings: [{ kind: 'groups', id, value: { description: 'By B' } }], whole: ['groups'] } })),
  'settingsApi.get': settingFixture(({ id }) => ({ params: { kind: 'groups', id } })),
  'settingsApi.change': settingFixture(({ id }) => ({ params: { kind: 'groups', id }, body: { value: { description: 'By B' } } })),
  'settingsApi.delete': settingFixture(({ id }) => ({ params: { kind: 'groups', id } })),
  'settingsApi.unmark': settingFixture(({ id }) => ({ params: { kind: 'groups', id } })),
  // PLT-06: B's people get 404 for A's organisation, and B's admin in B for A's connection, before any host is called
  'git.connections.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { provider: 'generic', baseUrl: 'https://git.example.com', token: 'intruder-token-0001', username: 'intruder', label: 'intruder', cloneUrls: ['https://git.example.com/a/b.git'] } },
      ids: [],
    }),
  },
  'git.connections.rotate': {
    setup: async (ctx) => {
      const c = await aConnection(ctx)
      return {
        input: { params: { orgId: A(ctx), installationId: c.id }, body: { token: 'intruder-token-0001' } },
        ids: [c.id, c.host],
        mixed: { params: { orgId: B(ctx), installationId: c.id }, body: { token: 'intruder-token-0001' } },
      }
    },
  },
  'git.connections.repositories.add': {
    setup: async (ctx) => {
      const c = await aConnection(ctx)
      const body = { cloneUrls: [`https://${c.host}/team-a/other.git`] }
      return { input: { params: { orgId: A(ctx), installationId: c.id }, body }, ids: [c.id, c.host], mixed: { params: { orgId: B(ctx), installationId: c.id }, body } }
    },
  },
  'git.connections.webhook': {
    setup: async (ctx) => {
      const c = await aConnection(ctx)
      return {
        input: { params: { orgId: A(ctx), installationId: c.id }, body: {} },
        ids: [c.id, c.host],
        mixed: { params: { orgId: B(ctx), installationId: c.id }, body: {} },
      }
    },
  },
  'git.connections.repositories.remove': {
    setup: async (ctx) => {
      const c = await aConnection(ctx)
      return {
        input: { params: { orgId: A(ctx), installationId: c.id, repositoryId: c.repoId } },
        ids: [c.id, c.host, c.repoId, c.fullName],
        mixed: { params: { orgId: B(ctx), installationId: c.id, repositoryId: c.repoId } },
      }
    },
  },
  // PRQ-1: the automatic review
  // DOR-9: commands in the comments of pull requests
  'commentCommands.repositories.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aReview(ctx)).ids.slice(0, 2) }) },
  'commentCommands.repositories.update': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), repositoryId: r.repoId }, body: { isOn: false } })),
  'reviews.repositories.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aReview(ctx)).ids }) },
  'reviews.repositories.update': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), repositoryId: r.repoId }, body: { isOn: false } })),
  'reviews.overview': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aReview(ctx)).ids }) },
  'reviews.numbers.export': {
    setup: async (ctx) => {
      // the month in which the review of the fixture is
      const month = new Date(ctx.world.clock.now).toISOString().slice(0, 7)
      return { input: { params: { orgId: A(ctx) }, query: { from: month, to: month } }, ids: (await aReview(ctx)).ids }
    },
  },
  'reviews.missed.run': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx) }, body: { repositoryId: r.repoId } })),
  'reviews.rules.get': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), repositoryId: r.repoId } })),
  'reviews.rules.add': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), repositoryId: r.repoId }, body: { kind: 'secret kind', line: 'No finding for it.' } })),
  'reviews.kinds.update': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), repositoryId: r.repoId }, body: { kind: 'secret kind', state: 'later' } })),
  'reviews.get': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx) }, query: { repositoryId: r.repoId, number: '7' } })),
  'reviews.again': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx) }, body: { repositoryId: r.repoId, number: 7 } })),
  'reviews.findings.update': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), findingId: r.findingId }, body: { status: 'closed' } })),
  'reviews.approvals.overview': approvalFixture((_r, ctx) => ({ namesNothing: true, params: { orgId: A(ctx) } })),
  'reviews.approvals.lock': approvalFixture((_r, ctx) => ({ namesNothing: true, params: { orgId: A(ctx) }, body: { isOpen: false } })),
  'reviews.approvals.rules.create': approvalFixture((r, ctx) => ({ params: { orgId: A(ctx) }, body: { repositoryId: r.repoId, paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10 } })),
  'reviews.approvals.rules.update': approvalFixture((r, ctx) => ({ params: { orgId: A(ctx), ruleId: r.ruleId }, body: { state: 'off', version: 1 } })),
  'reviews.approvals.rules.delete': approvalFixture((r, ctx) => ({ params: { orgId: A(ctx), ruleId: r.ruleId }, query: { version: '1' } })),
  'reviews.approvals.records': approvalFixture((_r, ctx) => ({ namesNothing: true, params: { orgId: A(ctx) } })),
  'reviews.approvals.takeBack': approvalFixture((r, ctx) => ({ params: { orgId: A(ctx), approvalId: r.approvalId } })),
  'reviews.findings.fix': reviewFixture((r, ctx) => ({ params: { orgId: A(ctx), findingId: r.findingId } })),
  'repositories.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [inst.repoId, inst.fullName, inst.id] }
    },
  },
  'repositories.branches.list': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx), repositoryId: inst.repoId } },
        ids: [inst.repoId, inst.fullName],
        mixed: { params: { orgId: B(ctx), repositoryId: inst.repoId } },
      }
    },
  },
  'repositories.sync': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      return {
        input: { params: { orgId: A(ctx) }, body: { installationId: inst.id } },
        ids: [inst.id],
        mixed: { params: { orgId: B(ctx) }, body: { installationId: inst.id } },
      }
    },
  },

  // PRQ-4: the pull requests of the connected repositories
  'pullRequests.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aPullRequest(ctx)).ids }) },
  'pullRequests.look': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aPullRequest(ctx)).ids }) },
  'pullRequests.find': {
    setup: async (ctx) => {
      const { url, ids } = await aPullRequest(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { url } }, ids, mixed: { params: { orgId: B(ctx) }, query: { url } } }
    },
  },
  'pullRequests.get': pullRequestFixture(),
  'pullRequests.commits': pullRequestFixture({ query: { head: HEAD_7 } }),
  'pullRequests.files': pullRequestFixture({ query: { head: HEAD_7 } }),
  'pullRequests.differences': pullRequestFixture({ query: { head: HEAD_7, files: '0' } }),
  'pullRequests.search': pullRequestFixture({ query: { head: HEAD_7, q: 'knows' } }),
  'pullRequests.picture': pullRequestFixture({ query: { head: HEAD_7, file: '0' } }),
  'pullRequests.explanation': pullRequestFixture({ query: { head: HEAD_7 } }),
  'pullRequests.explain': pullRequestFixture({ body: { head: HEAD_7 } }),
  'pullRequests.readFiles': pullRequestFixture({ body: { head: HEAD_7, files: [{ path: 'secret/file.ts', digest: 'x' }], isRead: true } }),

  // PRQ-5: what a person says about one of them
  'pullRequestReview.talk': pullRequestFixture({ query: { head: HEAD_7 } }),
  'pullRequestReview.get': pullRequestFixture({ query: { head: HEAD_7 } }),
  'pullRequestReview.save': pullRequestFixture({ body: { body: 'Good.', version: 0 } }),
  'pullRequestReview.saveDraft': pullRequestFixture({ params: { draftId: SOME_ID }, body: { body: 'Why?', version: 0, at: { head: HEAD_7, place: { path: 'secret/file.ts', side: 'new', from: 1, to: 1 }, lines: ['one'], before: null, after: null } } }),
  'pullRequestReview.deleteDraft': pullRequestFixture({ params: { draftId: SOME_ID } }),
  'pullRequestReview.send': pullRequestFixture({ body: { head: HEAD_7, decision: 'comment', asMe: false, version: 0, drafts: [] } }),
  'pullRequestReview.merge': pullRequestFixture({ body: { head: HEAD_7, way: 'merge' } }),
  'pullRequestReview.questions': pullRequestFixture(),
  'pullRequestReview.ask': pullRequestFixture({ body: { id: SOME_ID, head: HEAD_7, question: 'Why?' } }),
  'pullRequestReview.repair': pullRequestFixture({ body: { head: HEAD_7, about: { kind: 'draft', draftId: SOME_ID } } }),

  // WIS-3: the wiki of a repository
  'companySources.list': companySourcesFixture(),
  'companySources.found': companySourcesFixture(),
  'companySources.create': companySourcesFixture(({ free }) => ({ name: 'B was here', ways: [free] })),
  'companySources.takeIn': companySourcesFixture(({ free }) => ({ ways: [free] })),
  'companySources.apart': companySourcesFixture(({ key, free }) => ({ one: { kind: 'source', key }, other: free })),
  'companySources.get': companySourceFixture(),
  'companySources.update': companySourceFixture(() => ({ body: { expectedVersion: 1, name: 'B was here' } })),
  'companySources.delete': companySourceFixture(),
  'companySources.join': companySourceFixture(({ free }) => ({ body: { expectedVersion: 1, with: free } })),
  'companySources.separate': companySourceFixture(({ way }) => ({ body: { expectedVersion: 1, wayId: way } })),
  'companySources.tables': companySourceFixture(),
  'companySources.table': companySourceFixture(({ table }) => ({ query: { schema: 'public', name: table } })),
  'data.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aDatabase(ctx)).ids }) },
  'data.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'B was here', system: 'postgresql', way: 'password', settings: { host: 'db.example.com', database: 'b', user: 'b' }, secret: { password: 'made-up' } } }, ids: [] }) },
  'data.get': dataFixture(),
  'data.update': dataFixture(() => ({ body: { expectedVersion: 1, name: 'B was here' } })),
  'data.delete': dataFixture(),
  'data.check': dataFixture(),
  'data.tables': dataFixture(),
  'data.table': dataFixture(({ table }) => ({ query: { schema: 'public', name: table } })),
  'data.ask': dataFixture(({ table }) => ({ body: { title: 'What A has', statement: `select * from ${table}` } })),
  'data.estimate': dataFixture(({ table }) => ({ body: { statement: `select * from ${table}` } })),
  'data.questions': dataFixture(),
  'data.costs': dataFixture(() => ({ query: { days: '7' } })),
  // the workspace is A's; the question in it is of a database of A
  'data.workspaceQuestions': {
    setup: async (ctx) => {
      const [database, ws] = [await aDatabase(ctx), await aWorkspace(ctx)]
      await aAccess(ctx, ws.id, ctx.members.A.viewer.userId, 'viewer')
      await ctx.world.t.admin`update data_questions set workspace_id = ${ws.id} where id = ${database.question}`
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [...database.ids, ws.id], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  // ACR-3: one question over several sources
  'data.across.ofWorkspace': {
    setup: async (ctx) => {
      const { workspaceId, ids } = await aQuestionAcross(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId } }, ids, mixed: { params: { orgId: B(ctx), workspaceId } } }
    },
  },
  'data.across.get': acrossFixture(),
  'data.across.sent': acrossFixture({ part: 'p0' }),
  // ACR-5: who sees which rows
  'data.people': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aDatabase(ctx)).ids }) },
  'data.putPerson': {
    setup: async (ctx) => {
      const userId = ctx.members.A.viewer.userId
      return { input: { params: { orgId: A(ctx), userId }, body: { expectedVersion: 0, fields: { region: ['B was here'] } } }, ids: [userId, ...(await aDatabase(ctx)).ids], mixed: { params: { orgId: B(ctx), userId }, body: { expectedVersion: 0, fields: { region: ['B was here'] } } } }
    },
  },
  'data.tryRows': dataFixture(() => ({ body: { personId: SOME_ID } })),
  'data.putMyAccount': dataFixture(() => ({ body: { secret: { user: 'b', password: 'made-up' } } })),
  'data.beginMyAccount': dataFixture(),
  'data.deleteMyAccount': dataFixture(),
  'data.question': dataFixture(({ question }) => ({ params: { questionId: question } })),
  'data.notes': dataFixture(),
  'data.addNote': dataFixture(({ table }) => ({ body: { about: { schema: 'public', table }, note: 'B was here' } })),
  'data.updateNote': dataFixture(({ note }) => ({ params: { noteId: note }, body: { expectedVersion: 1, note: 'B was here' } })),
  'data.deleteNote': dataFixture(({ note }) => ({ params: { noteId: note } })),
  'data.askAgain': dataPageFixture(({ question }) => ({ body: { asked: question, checked: null, look: DATA_LOOK } })),
  'data.pages': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aDatabase(ctx)).ids }) },
  'data.keepPage': dataPageFixture(({ question }) => ({ body: { id: Bun.randomUUIDv7(), title: 'B was here', asked: question, checked: null, look: DATA_LOOK } })),
  'data.page': dataPageFixture(({ page }) => ({ params: { pageId: page } })),
  'data.updatePage': dataPageFixture(({ page }) => ({ params: { pageId: page }, body: { expectedVersion: 1, title: 'B was here' } })),
  'data.deletePage': dataPageFixture(({ page }) => ({ params: { pageId: page } })),
  'data.openPage': dataPageFixture(({ page }) => ({ params: { pageId: page }, body: {} })),
  'data.places': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aDatabase(ctx)).ids }) },
  'data.addSchedule': dataPageFixture(({ page }) => ({ params: { pageId: page }, body: { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo: { to: 'me' }, whenAway: 'later' } })),
  'data.updateSchedule': dataPageFixture(({ page, schedule }) => ({ params: { pageId: page, scheduleId: schedule }, body: { expectedVersion: 1, isPaused: true } })),
  'data.deleteSchedule': dataPageFixture(({ page, schedule }) => ({ params: { pageId: page, scheduleId: schedule } })),
  'data.sendNow': dataPageFixture(({ page, schedule }) => ({ params: { pageId: page, scheduleId: schedule } })),
  // USE-10: what somebody of A asked the company map
  'companyMap.ask.start': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aMapQuestion(ctx)).ids }) },
  'companyMap.ask': { setup: async (ctx) => { const { id, ids } = await aMapQuestion(ctx); return { input: { params: { orgId: A(ctx) }, body: { id: Bun.randomUUIDv7(), question: 'What does A have?' } }, ids, mixed: { params: { orgId: B(ctx) }, body: { id: Bun.randomUUIDv7(), question: 'What does A have?', follows: id } } } } },
  'companyMap.ask.questions': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aMapQuestion(ctx)).ids }) },
  'companyMap.ask.forgetAll': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aMapQuestion(ctx)).ids }) },
  'companyMap.draftRuns.list': mapDraftFixture(({ orgId }) => ({ params: { orgId } })),
  'companyMap.draftRuns.papers': mapDraftFixture(({ orgId }) => ({ params: { orgId } })),
  'companyMap.draftRuns.start': companySourcesFixture(({ key }) => ({ id: Bun.randomUUIDv7(), sources: [key], model: null })),
  'companyMap.draftRuns.get': mapDraftFixture(({ orgId, runId }) => ({ params: { orgId, runId } })),
  'companyMap.draftRuns.stop': mapDraftFixture(({ orgId, runId }) => ({ params: { orgId, runId }, body: {} })),
  'companyMap.draftRuns.answer': mapDraftFixture(({ orgId, runId, questionId }) => ({ params: { orgId, runId }, body: { question: questionId, answer: '1' } })),
  'companyMap.leads.get': mapLeadsFixture(),
  'companyMap.leads.count': mapLeadsFixture({ body: {} }),
  'companyMap.leads.list': mapLeadsFixture({ body: {}, field: 'name' }),
  'companyMap.match.get': mapMatchFixture(),
  'companyMap.match.run': mapMatchFixture({ body: {} }),
  'companyMap.match.stop': mapMatchFixture({ body: { run: '01a2ac83-0000-7000-8000-000000000000' } }),
  'companyMap.match.keep': mapMatchFixture({ body: { keep: true } }),
  'companyMap.match.pairs': mapMatchFixture({ query: { result: 'same' } }),
  'companyMap.match.look': mapMatchFixture({ body: {} }),
  'companyMap.match.answer': mapMatchFixture({ body: { from: ['1'], to: ['1'], answer: 'same' } }),
  'companyMap.match.answers': mapMatchFixture(),
  'companyMap.match.back': mapMatchFixture({ back: true, body: {} }),
  'companyMap.quality.get': knownQuestionFixture(),
  'companyMap.quality.load': { setup: async (ctx) => { const { ids } = await aQuestionAcross(ctx); return { input: { params: { orgId: A(ctx) } }, ids } } },
  'companyMap.quality.questions': knownQuestionFixture(() => ({ query: { query: 'Secret' } })),
  'companyMap.quality.add': knownQuestionFixture(({ source }) => ({ body: { id: Bun.randomUUIDv7(), question: 'What does A have?', known: { kind: 'number', is: '1' }, sources: [source] } })),
  'companyMap.quality.change': knownQuestionFixture(({ id, source }) => ({ of: { questionId: id }, body: { question: 'B was here', known: { kind: 'number', is: '1' }, sources: [source], seen: 1 } })),
  'companyMap.quality.remove': knownQuestionFixture(({ id }) => ({ of: { questionId: id } })),
  'companyMap.quality.now': knownQuestionFixture(({ id }) => ({ of: { questionId: id }, body: {} })),
  'companyMap.quality.measure': knownQuestionFixture(() => ({ body: { id: Bun.randomUUIDv7() } })),
  'companyMap.quality.stop': knownQuestionFixture(({ waiting }) => ({ of: { measureId: waiting }, body: {} })),
  'companyMap.quality.letCount': knownQuestionFixture(() => ({ body: { version: null, model: null } })),
  'companyMap.wrong.say': wrongAnswerFixture(({ asked }) => ({ body: { id: Bun.randomUUIDv7(), about: { kind: 'asked', id: asked }, said: 'B was here' } })),
  'companyMap.wrong.list': wrongAnswerFixture(),
  'companyMap.wrong.said': wrongAnswerFixture(),
  'companyMap.wrong.takeBack': wrongAnswerFixture(({ said }) => ({ of: { saidId: said } })),
  'companyMap.wrong.get': wrongAnswerFixture(({ id }) => ({ of: { wrongId: id } })),
  'companyMap.wrong.propose': wrongAnswerFixture(({ id }) => ({ of: { wrongId: id }, body: {} })),
  'companyMap.wrong.refuse': wrongAnswerFixture(({ id }) => ({ of: { wrongId: id }, body: {} })),
  'companyMap.wrong.again': wrongAnswerFixture(({ id }) => ({ of: { wrongId: id }, body: {} })),
  'companyMap.ask.forget': { setup: async (ctx) => { const { id, ids } = await aMapQuestion(ctx); return { input: { params: { orgId: A(ctx), questionId: id } }, ids, mixed: { params: { orgId: B(ctx), questionId: id } } } } },
  // CTL-11: the numbers that show whether it helps
  'benefit.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await someBenefit(ctx)).ids }) },
  'benefit.lines': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { by: 'repository' } }, ids: (await someBenefit(ctx)).ids }) },
  'benefit.lines.csv': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { by: 'group' } }, ids: (await someBenefit(ctx)).ids }) },
  'benefit.settings.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 1, requestMinutes: 1, lookMinutes: 1, peopleShown: false } }, ids: (await someBenefit(ctx)).ids }) },
  'benefit.count': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { from: '2026-01' } }, ids: (await someBenefit(ctx)).ids }) },
  'benefit.peopleShown': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await someBenefit(ctx)).ids }) },
  'wiki.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aWiki(ctx)).ids }) },
  'wiki.org.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'wiki.org.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 0, isAutomatic: false, monthlyUsd: 1 } }, ids: [] }) },
  'wiki.get': wikiFixture(),
  'wiki.page.get': wikiFixture(() => ({ page: true })),
  'wiki.search': wikiFixture(() => ({ query: { q: 'knows' } })),
  'wiki.write': wikiFixture(() => ({ body: {} })),
  'wiki.stop': wikiFixture(),
  'wiki.settings.put': wikiFixture(() => ({ body: { expectedVersion: 1, isOn: false, pace: 'week', monthlyUsd: 1, audience: 'Intruders', language: 'en', leftOut: [], model: null } })),
  'wiki.delete': wikiFixture(),
  'wiki.page.put': wikiFixture(() => ({ page: true, body: { expectedVersion: 1, text: 'B was here.' } })),
  'wiki.page.decide': wikiFixture((wiki) => ({ page: true, body: { expectedVersion: 1, section: wiki.section, decision: 'right' } })),
  'wiki.pullRequest': wikiFixture(),
  'codeIndex.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aHostedIndex(ctx)).ids }) },
  'codeIndex.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { scope: 'picked' } }, ids: (await aHostedIndex(ctx)).ids }) },
  'codeIndex.get': hostedIndexFixture(),
  'codeIndex.build': hostedIndexFixture(),
  'codeIndex.remove': hostedIndexFixture(),
  'codeIndex.search': { setup: async (ctx) => { const { repositoryId, ids } = await aHostedIndex(ctx); const body = { of: 'words', query: 'mail', repositoryIds: [repositoryId] }; return { input: { params: { orgId: A(ctx) }, body }, ids, mixed: { params: { orgId: B(ctx) }, body } } } },

  'secrets.workspace.delete': {
    setup: async (ctx) => {
      const sec = await aSecret(ctx, 'workspace')
      const ws = sec.workspaceId as string
      return { input: { params: { orgId: A(ctx), workspaceId: ws, name: sec.name } }, ids: [sec.id, sec.name, ws], mixed: { params: { orgId: B(ctx), workspaceId: ws, name: sec.name } } }
    },
  },

  // WEB-17: the organisation's AI connections and policy. B's members get 404 for A's organisation, and A's connection
  // id under B's organisation is no connection there.
  'ai.connections.list': {
    setup: async (ctx) => {
      const c = await aAiConnection(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [c.id, c.slug] }
    },
  },
  'ai.connections.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { slug: `iso-b-${++n}`, name: 'Intruder', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' } },
      ids: [],
    }),
  },
  'ai.connections.update': {
    setup: async (ctx) => {
      const c = await aAiConnection(ctx)
      const body = { expectedVersion: 1, name: 'Renamed by B' }
      return { input: { params: { orgId: A(ctx), connectionId: c.id }, body }, ids: [c.id, c.slug], mixed: { params: { orgId: B(ctx), connectionId: c.id }, body } }
    },
  },
  'ai.connections.rotateKey': {
    setup: async (ctx) => {
      const c = await aAiConnection(ctx)
      return {
        input: { params: { orgId: A(ctx), connectionId: c.id }, body: { apiKey: guardedValue() } },
        ids: [c.id, c.slug],
        mixed: { params: { orgId: B(ctx), connectionId: c.id }, body: { apiKey: guardedValue() } },
      }
    },
  },
  // an address that only a workspace reaches, so that no key of this test is ever sent to a provider
  'ai.connections.check': {
    setup: async (ctx) => {
      const c = await aAiConnection(ctx, ['house-model'], { presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.iso-a.example/v1' })
      return { input: { params: { orgId: A(ctx), connectionId: c.id } }, ids: [c.id, c.slug], mixed: { params: { orgId: B(ctx), connectionId: c.id } } }
    },
  },
  'ai.connections.delete': {
    setup: async (ctx) => {
      const c = await aAiConnection(ctx)
      return { input: { params: { orgId: A(ctx), connectionId: c.id } }, ids: [c.id, c.slug], mixed: { params: { orgId: B(ctx), connectionId: c.id } } }
    },
  },
  'ai.policy.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.policy.put': {
    setup: async (ctx) => ({
      input: {
        params: { orgId: A(ctx) },
        body: { expectedVersion: 0, allowedModels: ['intruder-*'], allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: false, defaultConnectionSlug: null },
      },
      ids: [],
    }),
  },
  'ai.modelWords.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.modelWords.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 0, models: null } }, ids: [] }) },
  // EVR-3: the organisation has no connection that listens, so nothing leaves the test; the files of a model are everybody's
  'ai.dictation.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.dictation.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 0, place: { kind: 'browser' } } }, ids: [] }) },
  'ai.dictation.transcribe': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { audio: 'QUFB'.repeat(20), language: 'de' } }, ids: [] }) },
  'ai.dictation.model': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), model: 'small' }, query: { device: 'cpu' } }, ids: [] }) },
  'ai.dictation.modelFile': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), model: 'small' }, query: { device: 'cpu', sha256: '0'.repeat(64), part: '0' } }, ids: [] }) },
  'ai.agentLimits.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.agentLimits.put': {
    setup: async (ctx) => ({
      input: {
        params: { orgId: A(ctx) },
        body: { expectedVersion: 0, own: { specsDayUsd: 1, recoveryDayUsd: null, requestUsd: null, runsDayUsd: null, runUsd: null, runsAtOnce: 1, jobsAtOnce: null, answersPerPerson: null } },
      },
      ids: [],
    }),
  },
  // The direct Cowork chat: the organisation has no connection it can use, so nothing leaves the test
  'ai.cowork.models': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.cowork': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { turns: [], message: 'What does the other organisation build?' } }, ids: [] }) },
  // Whether an organisation uses AI (an intruder turns nobody's off)
  'ai.use.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { usesAi: true } }, ids: [] }) },
  // ACC-5: Nexgile's own model (an intruder can neither read nor turn another organisation's)
  'ai.hostedModel.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'ai.hostedModel.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { enabled: false } }, ids: [] }) },

  'workspaces.create': {
    setup: async (ctx) => {
      const inst = await aInstallation(ctx)
      const body = { name: `intruder-${++n}`, repositoryIds: [inst.repoId] }
      return { input: { params: { orgId: A(ctx) }, body }, ids: [inst.repoId, inst.fullName], mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'workspaces.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: [ws.id, ws.name, ws.repoId] }
    },
  },
  // TIM-4: who is busy, and asking them
  'workspaces.line': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: [ws.id, ws.name] }
    },
  },
  'workspaces.line.ask': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body: {} }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body: {} } }
    },
  },
  'workspaces.get': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, ws.repoId, ws.fullName], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.update': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { name: 'renamed-by-b', idleStopMinutes: 240 }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'workspaces.start': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.stop': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.delete': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { confirmName: ws.name }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  // MCH-1: the machines of the threads of a workspace
  'threadMachines.list': {
    setup: async (ctx) => {
      const m = await aThreadMachine(ctx)
      const params = { orgId: A(ctx), workspaceId: m.wsId }
      return { input: { params }, ids: [m.id, m.wsId, m.threadId, m.name], mixed: { params: { ...params, orgId: B(ctx) } } }
    },
  },
  'threadMachines.start': {
    setup: async (ctx) => {
      const m = await aThreadMachine(ctx)
      const params = { orgId: A(ctx), workspaceId: m.wsId }
      const body = { threadId: m.threadId }
      return { input: { params, body }, ids: [m.id, m.wsId, m.name], mixed: { params: { ...params, orgId: B(ctx) }, body } }
    },
  },
  'threadMachines.get': threadMachine(),
  'threadMachines.load': threadMachine(),
  'threadMachines.stop': threadMachine(),
  'threadMachines.update': threadMachine({ keep: true }),
  'threadMachines.end': threadMachine({ now: true }),
  'workspaces.rpc': {
    exempt:
      "a WebSocket upgrade the gateway answers, not the route binder; another organisation's workspace, a mixed orgId/workspaceId pair and a person without access are 404 there, no cookie, a bad cookie and a revoked session 401 (gateway.integration.ts)",
  },
  'workspaces.events.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, query: { limit: '100' } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  // SAG-07: the code index of a workspace's repositories
  'workspaces.codeIndex.get': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, ws.repoId, ws.fullName], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.codeIndex.rebuild': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await ctx.world.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws.id}`
      const body = { repositoryId: ws.repoId }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name, ws.repoId, ws.fullName], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  // CLI-8: what the chats and threads of A's workspaces are now
  'allWork.list': {
    setup: async (ctx) => {
      const { ids } = await aWorkEntry(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'allWork.waiting': {
    setup: async (ctx) => {
      const { ids } = await aWorkEntry(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'allWork.answer': {
    setup: async (ctx) => {
      const { workspaceId, id, askId, ids } = await aWorkEntry(ctx)
      const body = { kind: 'chat', id, askId, answer: { text: 'Yes' } }
      return { input: { params: { orgId: A(ctx), workspaceId }, body }, ids, mixed: { params: { orgId: B(ctx), workspaceId }, body } }
    },
  },
  // EVR-4: A's people talk with the agent
  'talk.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'talk.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 0, place: { kind: 'browser' }, minutesPerDay: 30 } }, ids: [] }) },
  'talk.begin': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { id: crypto.randomUUID() } }, ids: [] }) },
  'talk.beat': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), talkId: crypto.randomUUID() }, body: { isOver: false } }, ids: [] }) },
  'talk.turn': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), talkId: crypto.randomUUID() }, body: { message: 'What waits for me?', turns: [], language: 'en' } }, ids: [] }) },
  'talk.speech': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), talkId: crypto.randomUUID() }, body: { text: 'Nothing waits for you.', language: 'en' } }, ids: [] }) },
  'talk.do': {
    setup: async (ctx) => {
      const { workspaceId, id, askId, ids } = await aWorkEntry(ctx)
      const body = { id: crypto.randomUUID(), yes: 'tap', deed: { do: 'answer', workspaceId, kind: 'chat', id, askId, answer: { text: 'Yes' } } }
      const params = { orgId: A(ctx), talkId: crypto.randomUUID() }
      return { input: { params, body }, ids, mixed: { params: { ...params, orgId: B(ctx) }, body } }
    },
  },
  // CLI-5: the chats that A's people move into their workspaces
  'chatMoves.targets': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { remotes: [] } }, ids: [ws.id, ws.name] }
    },
  },
  'chatMoves.ask': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { folders: [] }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'chatMoves.begin': {
    setup: async (ctx) => {
      const m = await aChatMove(ctx)
      const body = { id: m.moveId, sizeBytes: 10 }
      return { input: { params: { orgId: A(ctx), workspaceId: m.workspaceId }, body }, ids: m.ids, mixed: { params: { orgId: B(ctx), workspaceId: m.workspaceId }, body } }
    },
  },
  'chatMoves.part': {
    setup: async (ctx) => {
      const m = await aChatMove(ctx)
      const params = { workspaceId: m.workspaceId, moveId: m.moveId, part: '1' }
      const rest = { query: { sha256: 'a'.repeat(64) }, rawBody: new Uint8Array(10) }
      return { input: { params: { orgId: A(ctx), ...params }, ...rest }, ids: m.ids, mixed: { params: { orgId: B(ctx), ...params }, ...rest } }
    },
  },
  'chatMoves.finish': { setup: ofChatMove },
  'chatMoves.get': { setup: ofChatMove },
  'chatMoves.drop': { setup: ofChatMove },
  // CLI-6: the chats that A's people bring to their computers
  'chatMoves.look': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { chatId: 'calm-river' }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'chatMoves.out': {
    setup: async (ctx) => {
      const m = await aChatMove(ctx)
      const body = { id: m.moveId, chatId: 'calm-river', has: [], stop: 'now' }
      return { input: { params: { orgId: A(ctx), workspaceId: m.workspaceId }, body }, ids: m.ids, mixed: { params: { orgId: B(ctx), workspaceId: m.workspaceId }, body } }
    },
  },
  'chatMoves.content': { setup: ofChatMove },
  'chatMoves.arrived': {
    setup: async (ctx) => {
      const { input, ids, mixed } = await ofChatMove(ctx)
      const body = { chatId: 'bright-lake' }
      return { input: { ...input, body }, ids, mixed: { ...mixed, body } }
    },
  },
  // SHW-1: the addresses of the apps that run in A's workspaces
  'previews.create': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { port: 5173, audience: 'org', namesVisitors: false }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'previews.list': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: p.workspaceId } }, ids: p.ids, mixed: { params: { orgId: B(ctx), workspaceId: p.workspaceId } } }
    },
  },
  'previews.end': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      const params = { workspaceId: p.workspaceId, previewId: p.previewId }
      return { input: { params: { orgId: A(ctx), ...params } }, ids: p.ids, mixed: { params: { orgId: B(ctx), ...params } } }
    },
  },
  'previews.apps': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'previews.update': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      const params = { workspaceId: p.workspaceId, previewId: p.previewId }
      return { input: { params: { orgId: A(ctx), ...params }, body: { days: 1 } }, ids: p.ids, mixed: { params: { orgId: B(ctx), ...params }, body: { days: 1 } } }
    },
  },
  'previews.listAll': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      return { input: { params: { orgId: A(ctx) }, query: {} }, ids: p.ids }
    },
  },
  'previews.endMany': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { ids: [p.previewId] } }, ids: p.ids }
    },
  },
  'previews.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'previews.saveRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { owners: 'org', editors: 'org', days: 7 } }, ids: [] }) },
  'previews.unlock': { exempt: 'public: the password of an address opens it for whoever has it; every other name and password gets one answer (previews-sharing.integration.ts)' },
  // SHW-3: creations of A's workspaces with an address
  'computers.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aComputer(ctx)).ids }) },
  'computers.share': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { deviceId: Bun.randomUUIDv7(), name: 'Mac of an intruder', system: 'macos', hours: 1, mayWrite: false, mayRun: false } },
      ids: [],
    }),
  },
  'computers.stop': {
    setup: async (ctx) => {
      const { computerId, ids } = await aComputer(ctx)
      return { input: { params: { orgId: A(ctx), computerId } }, ids, mixed: { params: { orgId: B(ctx), computerId } } }
    },
  },
  'computers.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'computers.saveRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { reach: 'commands' } }, ids: [] }) },
  'tunnels.open': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { to: { kind: 'port' as const, port: 5432 } }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'tunnels.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'tunnels.saveRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { isOn: false, ownKeys: true } }, ids: [] }) },
  'publications.look': {
    setup: async (ctx) => {
      const p = await aPublication(ctx)
      const body = { creationId: p.creationId, wake: false }
      return { input: { params: { orgId: A(ctx), workspaceId: p.workspaceId }, body }, ids: p.ids, mixed: { params: { orgId: B(ctx), workspaceId: p.workspaceId }, body } }
    },
  },
  'publications.publish': {
    setup: async (ctx) => {
      const p = await aPublication(ctx)
      const body = { creationId: p.creationId, version: 2, sha256: 'a'.repeat(64) }
      return { input: { params: { orgId: A(ctx), workspaceId: p.workspaceId }, body }, ids: p.ids, mixed: { params: { orgId: B(ctx), workspaceId: p.workspaceId }, body } }
    },
  },
  'publications.ofCreation': {
    setup: async (ctx) => {
      const p = await aPublication(ctx)
      const query = { creationId: p.creationId }
      return { input: { params: { orgId: A(ctx), workspaceId: p.workspaceId }, query }, ids: p.ids, mixed: { params: { orgId: B(ctx), workspaceId: p.workspaceId }, query } }
    },
  },
  'publications.list': {
    setup: async (ctx) => {
      const p = await aPublication(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { whose: 'all' } }, ids: p.ids }
    },
  },
  'publications.get': ofPublication(),
  'publications.update': ofPublication({ revision: 1, days: 7 }),
  'publications.end': ofPublication(),
  'publications.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'publications.saveRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { reach: 'org', days: 90, asksModel: false } }, ids: [] }) },
  'publications.open': ofVisitor(),
  'publications.page': ofVisitor({ version: 1 }),
  'publications.rows': ofVisitor(),
  'publications.write': ofVisitor({ writes: [{ op: 'delete', collection: 'notes', id: 'one' }] }),
  'publications.ask': ofVisitor({ prompt: 'What does it say?' }),
  'publications.linkOpen': WITH_THE_LINK,
  'publications.linkPage': WITH_THE_LINK,
  'publications.linkRows': WITH_THE_LINK,
  'publications.linkWrite': WITH_THE_LINK,
  // SHW-4: a chat that A's owner shared with A's editor
  'sharedChats.ofChat': sharedChat(({ workspaceId, chatId }) => ({ params: { workspaceId, chatId } })),
  'sharedChats.look': sharedChat(({ workspaceId, chatId }) => ({ params: { workspaceId, chatId }, body: { hides: NOTHING_LEFT_OUT } })),
  'sharedChats.whom': sharedChat(({ workspaceId, chatId }) => ({ params: { workspaceId, chatId }, query: { words: 'a' } })),
  'sharedChats.give': {
    setup: async (ctx) => {
      const c = await aSharedChat(ctx)
      const params = { workspaceId: c.workspaceId, chatId: c.chatId }
      const body = { to: { userId: ctx.members.A.editor.userId }, can: 'read', until: null, was: { can: 'write', until: null } }
      return { input: { params: { orgId: A(ctx), ...params }, body }, ids: c.ids, mixed: { params: { orgId: B(ctx), ...params }, body } }
    },
  },
  'sharedChats.hide': sharedChat(({ workspaceId, chatId }) => ({ params: { workspaceId, chatId }, body: { hides: { ...NOTHING_LEFT_OUT, files: true }, revision: 1 } })),
  'sharedChats.list': {
    setup: async (ctx) => {
      const { ids } = await aSharedChat(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { which: 'by_me' } }, ids }
    },
  },
  'sharedChats.open': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId } })),
  'sharedChats.entries': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId } })),
  'sharedChats.file': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId, key: 'a'.repeat(64) } })),
  'sharedChats.say': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId }, body: { id: Bun.randomUUIDv7(), text: 'Hello from somebody else' } })),
  'sharedChats.answer': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId }, body: { askId: 'q1', answer: { text: 'Yes' } } })),
  'sharedChats.take': sharedChat(({ sharedChatId, personId }) => ({ params: { sharedChatId, personId } })),
  'sharedChats.end': sharedChat(({ sharedChatId }) => ({ params: { sharedChatId } })),
  'sharedChats.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'sharedChats.saveRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { most: 'nobody', revision: 0 } }, ids: [] }) },
  // SHW-6: the editor of a person of A in a workspace of A
  'webEditor.state': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'webEditor.open': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body: {} }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body: {} } }
    },
  },
  'webEditor.close': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'webEditor.forget': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // the name is all that B's member knows: the answer is that of a name that never was
  'previews.open': {
    setup: async (ctx) => {
      const p = await aPreview(ctx)
      return { input: { body: { name: p.name, path: '/', seen: true } }, ids: p.ids, expect: 404 }
    },
  },
  'workspaces.access.list': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aAccess(ctx, ws.id, ctx.members.A.editor.userId, 'editor')
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name, ctx.members.A.editor.userId], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  'workspaces.access.set': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const params = { workspaceId: ws.id, userId: ctx.members.A.editor.userId }
      return { input: { params: { orgId: A(ctx), ...params }, body: { role: 'editor' } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), ...params }, body: { role: 'editor' } } }
    },
  },
  'workspaces.access.remove': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aAccess(ctx, ws.id, ctx.members.A.viewer.userId, 'viewer')
      const params = { workspaceId: ws.id, userId: ctx.members.A.viewer.userId }
      return { input: { params: { orgId: A(ctx), ...params } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), ...params } } }
    },
  },
  'workspaces.access.allow': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await aClosedPlace(ctx, ws.id, ctx.members.A.viewer.userId)
      const params = { workspaceId: ws.id, userId: ctx.members.A.viewer.userId }
      return { input: { params: { orgId: A(ctx), ...params }, body: { repositoryIds: [] } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), ...params }, body: { repositoryIds: [] } } }
    },
  },
  'workspaces.transfer': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      const body = { toUserId: ctx.members.A.editor.userId }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },

  // SPC-01. Every route names a project, spec or document of A (made by aSpecProject); the list and create routes
  // name only A's organisation.
  'specs.projects.list': {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: p.ids }
    },
  },
  'specs.projects.create': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Taken over by B', key: nextKey(), visibility: 'organisation' } }, ids: [] }),
  },
  'specs.projects.getByKey': specFixture((p, ctx) => ({ params: { orgId: A(ctx), key: p.key } })),
  'specs.projects.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.update': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'Renamed by B', visibility: 'private' } })),
  'specs.projects.delete': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // SPJ-2: A's archived project, which B may neither restore nor see listed
  'specs.projects.restore': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { archived: true }),
  // SPJ-1: B copies A's project (404, and no project is made in either organisation), and reads A's copy record
  'specs.projects.copy': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'Copied by B', key: 'BCOPY', visibility: 'private', parts: ['product', 'skills', 'automations'] } })),
  'specs.projects.copyRecord': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.copyRest': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.keepCopy': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.listArchived': {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx, { archived: true })
      return { input: { params: { orgId: A(ctx) }, query: { limit: '100' } }, ids: p.ids }
    },
  },
  'specs.members.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '100' } }), { member: true }),
  'specs.members.put': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, userId: ctx.members.A.viewer.userId }, body: { role: 'owner' } }), { member: true }),
  'specs.members.remove': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, userId: ctx.members.A.viewer.userId } }), { member: true }),
  'specs.repositories.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '100' } }), { repository: true }),
  'specs.repositories.connect': {
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      const inst = await aInstallation(ctx)
      const input = { params: { orgId: A(ctx), projectId: p.projectId }, body: { gitRepositoryId: inst.repoId } }
      return { input, ids: [...p.ids, inst.repoId, inst.fullName], mixed: underB(ctx, input) }
    },
  },
  'specs.parity.list': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.parity.create': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'B was here', old: { projectId: p.projectId, folderId: p.oldId }, new: { folderId: p.newId } } })),
  'specs.parity.get': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.parity.update': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { version: 1, name: 'B was here' } })),
  'specs.parity.delete': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.parity.items': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, query: { limit: '100' } })),
  'specs.parity.item': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, itemId: p.ruleItem } })),
  'specs.parity.pair': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, itemId: p.featureItem }, body: { version: 2, with: [] } })),
  'specs.parity.prove': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, itemId: p.ruleItem }, body: { version: p.version, testCaseId: null } })),
  'specs.parity.decide': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { items: [{ id: p.ruleItem, version: p.version }], decision: 'open' } })),
  'specs.parity.second': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { items: [{ id: p.ruleItem, version: p.version }], agree: true } })),
  'specs.parity.proposals': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { items: [{ id: p.featureItem, version: 2 }], answer: 'look_again' } })),
  'specs.parity.undo': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { batchId: p.batchId } })),
  'specs.parity.export': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.cutover.list': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.cutover.create': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'B was here', timeZone: 'UTC', startsAt: '2027-01-01T00:00', endsAt: '2027-01-02T00:00' } })),
  'specs.cutover.get': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.cutover.update': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { version: 1, name: 'B was here' } })),
  'specs.cutover.delete': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.cutover.addStep': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { kind: 'work', name: 'B was here', minutes: 1 } })),
  'specs.cutover.updateStep': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId }, body: { version: 1, name: 'B was here' } })),
  'specs.cutover.deleteStep': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId } })),
  'specs.cutover.acceptProposal': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { proposalId: p.proposalId } })),
  'specs.cutover.dropProposal': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, query: { proposalId: p.proposalId } })),
  'specs.cutover.startRun': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { kind: 'rehearsal' } })),
  'specs.cutover.run': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, runId: p.runId } })),
  'specs.cutover.act': cutoverFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, runId: p.runId }, body: { action: 'start', stepId: p.stepId } })),
  'specs.comparisons.candidates': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx) }, query: { projects: p.projects } })),
  'specs.comparisons.look': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx) }, body: { projects: p.projectIds } })),
  'specs.comparisons.answer': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx) }, body: { features: p.features, answer: 'same' } })),
  'specs.comparisons.list': comparisonFixture((_p, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.comparisons.get': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx), comparisonId: p.comparisonId } })),
  'specs.comparisons.delete': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx), comparisonId: p.comparisonId } })),
  'specs.comparisons.removeFeature': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx), comparisonId: p.comparisonId, documentId: p.features[0] } })),
  'specs.comparisons.compare': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx), comparisonId: p.comparisonId } })),
  'specs.comparisons.export': comparisonFixture((p, ctx) => ({ params: { orgId: A(ctx), comparisonId: p.comparisonId } })),
  'specs.oldSpecs.list': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.oldSpecs.create': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { place: { kind: 'folder', id: p.folderId } } })),
  'specs.oldSpecs.get': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.oldSpecs.findings': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.oldSpecs.start': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { budgetUsd: 5 } })),
  'specs.oldSpecs.stop': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.oldSpecs.delete': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.oldSpecs.differences': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.oldSpecs.decide': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { outcome: 'code', differences: [p.differenceId], reason: 'The code is right.' } })),
  'specs.oldSpecs.ofRule': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, ruleId: p.ruleId } })),
  'specs.oldSpecs.ofFile': oldSpecsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, fileId: p.fileId } })),
  'specs.oldSystemFiles.list': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId } })),
  'specs.oldSystemFiles.now': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId }, body: {} })),
  'specs.oldSystemFiles.publish': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId }, body: { rules: 'all', areas: null, forms: ['json'] } })),
  'specs.oldSystemFiles.names': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId }, body: { names: true } })),
  'specs.oldSystemFiles.get': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId, publicationId: p.publicationId } })),
  'specs.oldSystemFiles.changes': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId, publicationId: p.publicationId } })),
  'specs.oldSystemFiles.download': oldSystemFileFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId, publicationId: p.publicationId, form: 'json' } })),
  'specs.oldSystem.get': oldSystemFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.oldSystem.create': oldSystemFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'Another one', repositoryIds: [p.connectionId] } })),
  'specs.oldSystem.update': oldSystemFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId }, body: { name: 'A new name' } })),
  'specs.oldSystem.delete': oldSystemFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, systemId: p.systemId } })),
  'specs.codeSorts.list': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.codeSorts.create': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} })),
  'specs.codeSorts.get': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId } })),
  'specs.codeSorts.pieces': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId } })),
  'specs.codeSorts.piece': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId, pieceId: p.pieceId } })),
  'specs.codeSorts.decide': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId }, body: { kind: 'technical', pieceIds: [p.pieceId] } })),
  'specs.codeSorts.start': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId }, body: { budgetUsd: 9 } })),
  'specs.codeSorts.stop': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId } }), 'running'),
  'specs.codeSorts.delete': codeSortFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sortId: p.sortId } })),
  'specs.ruleReasons.get': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.ruleReasons.rules': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.ruleReasons.rule': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, ruleId: p.ruleId } })),
  'specs.ruleReasons.wishes': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.ruleReasons.report': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.ruleReasons.compare': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { budgetUsd: 3 } })),
  'specs.ruleReasons.stop': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), 'reading'),
  'specs.ruleReasons.decide': ruleReasonsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { decision: 'refuse', pairs: [{ ruleId: p.ruleId, wishId: p.wishId }] } })),
  'specs.pastWork.get': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.pastWork.items': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.pastWork.item': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, itemId: p.itemId } })),
  'specs.pastWork.leftOut': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.pastWork.years': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.pastWork.start': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { budgetUsd: 9 } })),
  'specs.pastWork.stop': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), 'collecting'),
  'specs.pastWork.correct': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { change: 'rename', item: { id: p.itemId, version: 1 }, title: 'Renamed' } })),
  'specs.pastWork.takeOver': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} })),
  'specs.pastWork.takeBack': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} })),
  'specs.pastWork.leftToBuild': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.pastWork.makeItems': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { requirements: [p.ruleId] } })),
  'specs.pastWork.delete': pastWorkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.forks.get': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.forks.set': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { baseId: p.baseId, forks: [{ repositoryId: p.forkId, name: 'Renamed' }] } })),
  'specs.forks.compare': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} })),
  'specs.forks.start': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { comparisonIds: [p.comparisonId] } })),
  'specs.forks.stop': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, comparisonId: p.comparisonId } })),
  'specs.forks.cell': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, cellId: p.cellId } })),
  'specs.forks.suggest': forkFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, cellId: p.cellId }, body: { finding: 0 } })),
  'specs.rechecks.latest': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.rechecks.create': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.rechecks.start': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, recheckId: p.recheckId } })),
  'specs.rechecks.stop': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, recheckId: p.recheckId } })),
  'specs.rechecks.settle': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, recheckId: p.recheckId, documentId: p.documentId } })),
  'specs.rechecks.takeLines': recheckFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, recheckId: p.recheckId, documentId: p.documentId } })),
  'specs.ruleVerdicts.list': ruleVerdictFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.ruleVerdicts.code': ruleVerdictFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, verdictId: p.verdictId } })),
  'specs.ruleVerdicts.decide': ruleVerdictFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, verdictId: p.verdictId }, body: { version: 1 } })),
  'specs.ruleSamples.get': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { system: p.systemId } })),
  'specs.ruleSamples.plan': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { system: p.systemId, share: '0.97', within: '0.03' } })),
  'specs.ruleSamples.create': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { systemId: p.systemId, goal: { share: 0.97, within: 0.03 }, personIds: [p.userId] } })),
  'specs.ruleSamples.update': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId }, body: { end: true } })),
  'specs.ruleSamples.next': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId } })),
  'specs.ruleSamples.grade': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, ruleId: p.ruleId }, body: { answer: 'right' } })),
  'specs.ruleSamples.rules': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId } })),
  'specs.ruleSamples.workbook': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId } })),
  'specs.ruleSamples.files': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId } })),
  'specs.ruleSamples.bringFile': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId }, query: { name: 'verdicts.xlsx' } })),
  'specs.ruleSamples.file': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, fileId: p.fileId } })),
  'specs.ruleSamples.decideFile': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, fileId: p.fileId }, body: { expert: 'Somebody' } })),
  'specs.ruleSamples.takeFile': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, fileId: p.fileId }, body: { seen: 'e'.repeat(64) } })),
  'specs.ruleSamples.takeFileBack': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, fileId: p.fileId } })),
  'specs.ruleSamples.dropFile': ruleSampleFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, sampleId: p.sampleId, fileId: p.fileId } })),
  'specs.valueChanges.list': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.valueChanges.get': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.valueChanges.change': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { placeIds: [p.placeId] } })),
  'specs.valueChanges.flag': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { placeIds: [p.placeId] } })),
  'specs.valueChanges.other': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { placeIds: [p.placeId] } })),
  'specs.valueChanges.back': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } }), 'changed'),
  'specs.valueChanges.item': valueChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.outsideActions.lists': outsideActionsFixture(({ projectId }) => ({ params: { projectId } })),
  'specs.outsideActions.look': outsideActionsFixture(({ projectId }) => ({ params: { projectId }, body: { from: 'question', ask: 'What do we have to do?' } })),
  'specs.outsideActions.get': outsideActionsFixture(({ projectId, listId }) => ({ params: { projectId, listId } })),
  'specs.outsideActions.leaveOut': outsideActionsFixture(({ projectId, listId, entryId }) => ({ params: { projectId, listId }, body: { entryIds: [entryId], out: true } })),
  'specs.outsideActions.approve': outsideActionsFixture(({ projectId, listId, entryId }) => ({ params: { projectId, listId }, body: { entries: [{ id: entryId, version: 1, digest: 'a'.repeat(64) }] } })),
  'specs.outsideActions.change': outsideActionsFixture(({ projectId, listId, entryId }) => ({ params: { projectId, listId, entryId }, body: { version: 1, title: 'Another title' } })),
  'specs.outsideActions.again': outsideActionsFixture(({ projectId, listId, entryId }) => ({ params: { projectId, listId, entryId } }), 'failed'),
  'specs.outsideActions.back': outsideActionsFixture(({ projectId, listId, entryId }) => ({ params: { projectId, listId, entryId } })),
  'specs.outsideActionKinds.get': outsideActionsFixture(() => ({ namesNothing: true })),
  'specs.outsideActionKinds.set': outsideActionsFixture(() => ({ namesNothing: true, body: { kinds: ['ticket_create'] } })),
  'specs.outsideActionAccounts.list': outsideActionsFixture(() => ({ namesNothing: true })),
  'specs.outsideActionAccounts.set': outsideActionsFixture(({ connectionId }) => ({ params: { connectionId }, body: { credential: { token: 'a-token-of-the-other' } } })),
  'specs.outsideActionAccounts.remove': outsideActionsFixture(({ connectionId }) => ({ params: { connectionId } })),
  'specs.wordChanges.list': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.wordChanges.look': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { way: 'exchange', words: [{ from: 'premium', to: 'price' }], writing: '' } })),
  'specs.wordChanges.create': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { way: 'exchange', words: [{ from: 'premium', to: 'price' }], writing: '', grammar: false } }), 'stopped'),
  'specs.wordChanges.get': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.wordChanges.texts': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.wordChanges.make': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: {} }), 'trial'),
  'specs.wordChanges.put': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.wordChanges.follow': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { kind: 'name' } }), 'done'),
  'specs.wordChanges.decide': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { textId: p.textId, decision: 'leave' } })),
  'specs.wordChanges.stop': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } })),
  'specs.wordChanges.back': wordChangeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId } }), 'done'),
  'specs.recovery.list': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.recovery.known': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.recovery.create': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} })),
  'specs.pagesToTake.ofRun': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.pagesToTake.getOfRun': recoveryPageFixture(),
  'specs.recovery.get': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.sources': recoverySourcesFixture(),
  'specs.recovery.areas': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.documents': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, areaId: p.areaId } })),
  'specs.recovery.setBudget': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { budgetUsd: 9 } })),
  'specs.recovery.setModel': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { word: 'quick', was: { word: null, mayBeWeaker: false } } })),
  'specs.recovery.start': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.pause': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.continue': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.stop': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.updateArea': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, areaId: p.areaId }, body: { version: 1, name: 'B was here' } })),
  'specs.recovery.splitArea': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, areaId: p.areaId }, body: { version: 1, paths: ['a-secret-folder/'] } })),
  'specs.recovery.mergeAreas': recoveryFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId, areaId: p.areaId }, body: { version: 1, areaId: p.otherId, areaVersion: 1 } })),
  'specs.recovery.tree.get': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.tree.change': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { changes: [{ do: 'rename', id: p.featureId, version: 1, name: 'B was here' }] } })),
  'specs.recovery.tree.ask': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { text: 'Put them together' } })),
  'specs.recovery.tree.answer': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { questionId: 'q1', option: 0 } })),
  'specs.recovery.tree.undo': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { version: 1 } })),
  'specs.recovery.tree.approve': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { version: 1 } })),
  'specs.recovery.tree.place': recoveryTreeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, query: { repositoryId: p.repositoryId, path: 'a-secret-folder/' } })),
  'specs.recovery.work.get': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.work.pages': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.report.runs': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.recovery.report.get': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.recovery.report.decide': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { line: p.line, seen: 'x', choice: 'nothing' } })),
  'specs.recovery.report.ask': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { asks: [{ line: p.line, seen: 'x', personId: p.userId }] } })),
  'specs.recovery.report.order': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { line: p.line, version: 0, after: null } })),
  'specs.recovery.report.change': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId }, body: { line: p.line, seen: 'x', documentId: p.runId } })),
  'specs.recovery.report.weigh': recoveryReportFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, runId: p.runId } })),
  'specs.closing.get': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.closing.start': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.closing.addPoint': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { kind: 'job', name: 'B was here' } })),
  'specs.closing.updatePoint': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, pointId: p.pointId }, body: { version: 1, name: 'B was here' } })),
  'specs.closing.deletePoint': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, pointId: p.pointId } })),
  'specs.closing.prove': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, pointId: p.pointId }, body: { version: 1, proof: { kind: 'text', text: 'B was here' } } })),
  'specs.closing.confirm': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, pointId: p.pointId }, body: { version: 1 } })),
  'specs.closing.makeItems': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { points: [p.pointId] } })),
  'specs.closing.acceptProposal': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { proposalId: p.proposalId } })),
  'specs.closing.dropProposal': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, query: { proposalId: p.proposalId } })),
  'specs.closing.close': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { version: p.version, on: '2026-12-01', reason: 'B was here' } })),
  'specs.closing.reopen': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { version: p.version } }), { closed: true }),
  'specs.closing.addDate': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { kind: 'other', name: 'B was here', dueOn: '2030-01-01', role: 'owner' } })),
  'specs.closing.updateDate': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, dateId: p.dateId }, body: { version: 1, name: 'B was here' } })),
  'specs.closing.deleteDate': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, dateId: p.dateId } })),
  'specs.closing.doneDate': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, dateId: p.dateId }, body: { version: 1, worked: true, note: 'B was here' } })),
  'specs.closing.confirmDate': closingFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, dateId: p.dateId }, body: { version: 1 } })),
  'specs.retirement.get': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId } })),
  'specs.retirement.plan': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { reason: 'B was here', retireOn: '2030-01-01', replacedById: null, touched: 'B', told: 'B', approverId: p.userId } })),
  'specs.retirement.change': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { version: p.version, reason: 'B was here' } })),
  'specs.retirement.withdraw': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { version: p.version } })),
  'specs.retirement.decide': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { version: p.version, decision: 'refuse', note: 'B was here' } })),
  'specs.retirement.decideWork': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { kind: 'spec', id: p.specId, decision: 'stops', note: 'B was here' } })),
  'specs.retirement.makeItems': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { parts: ['code'] } })),
  'specs.retirement.bringBack': retirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.featureId }, body: { version: p.version, reason: 'B was here' } }), { retired: true }),
  'specs.productMerges.list': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.productMerges.create': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'B was here', sides: [{ projectId: p.projectId, folderId: p.projectId }, { projectId: p.projectId, folderId: p.mergeId }] } })),
  'specs.productMerges.get': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId } })),
  'specs.productMerges.update': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { version: p.version, name: 'B was here' } })),
  'specs.productMerges.delete': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId } })),
  'specs.productMerges.rows': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId } })),
  'specs.productMerges.updateRow': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId, rowId: p.chosen }, body: { version: 2, newName: 'B was here' } })),
  'specs.productMerges.choose': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { rows: [{ id: p.chosen, version: 2 }], choice: 'drop', reason: 'B was here' } })),
  'specs.productMerges.join': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { rows: [{ id: p.described, version: 2 }, { id: p.same, version: 1 }] } })),
  'specs.productMerges.split': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { row: { id: p.chosen, version: 2 }, features: [p.feature] } })),
  'specs.productMerges.answer': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { rows: [{ id: p.described, version: 2 }], answer: 'accept' } })),
  'specs.productMerges.tree': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId } })),
  'specs.productMerges.make': productMergeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, mergeId: p.mergeId }, body: { version: p.version, leaveOpen: true } })),
  'specs.parityRuns.get': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.parityRuns.import': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, query: { day: '2026-12-02', cases: '10' }, body: [{ case: 1, field: 'B was here', old: '1', new: '2' }] })),
  'specs.parityRuns.delete': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, runId: p.runId } })),
  'specs.parityRuns.rows': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, runId: p.runId } })),
  'specs.parityRuns.decide': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { state: 'unknown', groups: [{ id: p.groupId, version: 1 }], note: 'B was here' } })),
  'specs.parityRuns.addRule': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { field: 'B was here', when: { kind: 'any' }, groups: ['B'], reason: 'B was here', itemId: null, until: null } })),
  'specs.parityRuns.changeRule': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, ruleId: p.ruleId }, body: { version: 1, when: { kind: 'any' }, groups: ['B'], reason: 'B was here', itemId: null, until: null } })),
  'specs.parityRuns.deleteRule': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, ruleId: p.ruleId } })),
  'specs.parityRuns.setGoal': parityRunFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { goal: 3 } })),
  'specs.shared.list': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.publisher.projectId } })),
  'specs.shared.get': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.publisher.projectId, sharedId: p.sharedId } })),
  'specs.shared.publish': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.publisher.projectId }, body: { documentId: p.publisher.documentIds[0]!, requirementId: '1' } })),
  'specs.shared.withdraw': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.publisher.projectId, sharedId: p.sharedId }, body: {} })),
  'specs.shared.available': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.user.documentIds[0]! } })),
  'specs.shared.insert': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.user.documentIds[0]! }, body: { sharedId: p.sharedId, version: 1 } })),
  'specs.shared.answer': sharedRequirementFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.user.documentIds[0]!, sourceId: p.sourceId }, body: { answer: 'suggest', changedAt: '2026-01-01T00:00:00.000Z' } })),
  'specs.platform.get': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.platform.objects': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { upgradeId: p.upgradeId, limit: '50' } })),
  'specs.platform.read': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.platform.risk': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { platform: 'salesforce', way: 'apex', change: { risk: 'high', reason: 'A reason' } } })),
  'specs.platform.upgrades.create': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { platform: 'salesforce', name: 'Spring', fileIds: [p.fileId] } })),
  'specs.platform.upgrades.get': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId } })),
  'specs.platform.upgrades.update': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId }, body: { name: 'Another name' } })),
  'specs.platform.upgrades.delete': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId } })),
  'specs.platform.upgrades.compare': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId } })),
  'specs.platform.upgrades.say': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId }, body: { objectId: p.objectId, say: { verdict: 'maybe', reason: 'A reason' } } })),
  'specs.platform.upgrades.testPlan': platformFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, upgradeId: p.upgradeId } })),
  'specs.measurements.list': measurementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // the file is text/csv, which the caller here does not send; the 404 comes before the file is read
  'specs.measurements.import': measurementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.measurements.delete': measurementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, importId: p.importId } })),
  'specs.measurements.suggest': measurementFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { documentId: p.documentId, targets: [{ measurement: 'A secret run: end', margin: 5 }] } })),
  'specs.contents.get': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.contents.headings': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { documents: p.documentId } })),
  'specs.contents.tree': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.contents.search': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { q: 'the' } })),
  'specs.contents.addFolder': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'B was here' } })),
  'specs.contents.changeFolder': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, folderId: p.folderId }, body: { name: 'B was here' } })),
  'specs.contents.deleteFolder': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, folderId: p.folderId } })),
  'specs.contents.move': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { entries: [{ kind: 'document', id: p.documentId }], to: null } })),
  'specs.contents.arrange': contentsFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { folders: [{ name: 'B was here' }] } })),
  'specs.places.get': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.places.add': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { names: ['B was here'] } })),
  'specs.places.change': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { word: 'B was here' } })),
  'specs.places.rename': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, placeId: p.placeId }, body: { name: 'B was here' } })),
  'specs.places.delete': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, placeId: p.placeId } })),
  'specs.places.set': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { features: [p.documentId], places: [p.placeId], state: 'not_planned' } })),
  'specs.places.undo': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: {} })),
  'specs.places.answerStep': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, stepId: p.stepId }, body: { answer: 'leave' } })),
  'specs.places.export': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { names: 'true' } })),
  'specs.places.ofFeature': placesFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId } })),
  'specs.transition.get': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId } })),
  'specs.transition.addStep': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { name: 'B was here' } })),
  'specs.transition.updateStep': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId }, body: { version: 1, name: 'B was here' } })),
  'specs.transition.deleteStep': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId } })),
  'specs.transition.set': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId }, body: { features: { items: [p.featureItem], use: 'new' }, records: { ids: [p.recordId], rule: { owner: 'new', share: 'copies' } } } })),
  // the step copies nothing, so A's own answer is 409 `transition_no_copies`
  'specs.transition.makeSpec': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, stepId: p.stepId }, body: {} })),
  'specs.transition.addRecord': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId }, body: { name: 'B was here', features: [p.featureItem] } })),
  'specs.transition.updateRecord': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, recordId: p.recordId }, body: { version: 1, name: 'B was here' } })),
  'specs.transition.deleteRecord': parityFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, planId: p.planId, recordId: p.recordId } })),
  'specs.repositoryTemplates.list': repositoryTemplateFixture((_r, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.repositoryTemplates.create': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx) }, body: { installationId: r.installationId, fullName: `${r.login}/by-b`, purpose: 'B was here', usableBy: 'project_admins' } })),
  'specs.repositoryTemplates.update': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), templateId: r.templateId }, body: { installationId: r.installationId, fullName: `${r.login}/by-b`, purpose: 'B was here', usableBy: 'project_admins', revision: 1 } })),
  'specs.repositoryTemplates.delete': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), templateId: r.templateId } })),
  'specs.repositoryTemplates.rule': repositoryTemplateFixture((_r, ctx) => ({ params: { orgId: A(ctx) }, body: { nameRule: 'by-b-*' } })),
  'specs.repositoryCreations.list': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.repositoryCreations.check': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { templateId: r.templateId, installationId: r.installationId, owner: r.login, name: 'by-b' } })),
  'specs.repositoryCreations.create': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { templateId: r.templateId, installationId: r.installationId, owner: r.login, name: 'by-b' } })),
  'specs.repositoryCreations.connect': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, creationId: r.creationId }, body: {} })),
  'specs.repositoryCreations.cancel': repositoryTemplateFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, creationId: r.creationId } })),
  'specs.repositories.update': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string }, body: { agentReads: 'when_needed' } }), { repository: true }),
  'specs.codeRepositories.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  // HLP-4: B's owner starts no machine of A's agent and has nothing fetched again
  'specs.codeRepositories.read': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: {} }), { repository: true }),
  'specs.repositories.disconnect': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.specs.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '100' } })),
  'specs.specs.listDeleted': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '100' } }), { deletedSpec: true }),
  'specs.specs.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: `B was here ${p.key}`, type: 'bugfix' } })),
  'specs.specs.getBySlug': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, slug: p.slug } })),
  'specs.specs.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.specs.update': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { title: 'Retitled by B' } })),
  'specs.specs.delete': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.specs.restore': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.document.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  'specs.document.markdown': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  'specs.activity.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '100' } })),
  // ACC-3: the project home
  'specs.projects.home': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // SHL-2: the list behind a number of the home
  'specs.projects.stage': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, stage: 'requirements' } })),
  // SHL-3: what waits for the person. Nothing waits in the fixture's project, so its owner has nothing to put off
  'specs.projects.agentsAtWork': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.workspaceLine': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.opened': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.waits': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.wait': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, kind: 'comment', id: p.documentIds[0] as string } })),
  'specs.projects.putOff': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, kind: 'comment', id: p.documentIds[0] as string }, body: { putOff: true, timeZone: 'Asia/Kolkata' } })),
  // SHL-1: the numbers in the side menu
  'specs.projects.menuCounts': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projects.firstSteps': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // RPL-4: no areas saved in the fixture's project, so its owner gets 404 too: the body is a valid one
  'specs.projects.areaStep': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { area: 'Billing', answer: 'stays', dismissed: true } })),
  // GRN-1.3: a project's Get started run and whether its button shows
  'specs.workflows.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, workflow: 'get_started' } })),
  // EDT-7: a document shared with one member of A
  'specs.shares.list': sharedFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  'specs.shares.put': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string, userId: ctx.members.A.viewer.userId }, body: { role: 'commenter' } })),
  'specs.shares.remove': sharedFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string, userId: ctx.members.A.viewer.userId } })),
  'specs.shares.mine': sharedFixture((_p, ctx) => ({ params: { orgId: A(ctx) }, query: { limit: '100' } }), { mixed: false }),
  'specs.shares.mineGet': sharedFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  // SGN-7: a member of A with a role on a part of the project only
  'specs.areas.list': areaFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.areas.put': areaFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, userId: a.userId }, body: { role: 'commenter', documentIds: [a.featureId] } })),
  'specs.areas.remove': areaFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, userId: a.userId } })),
  'specs.areas.readers': areaFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId }, query: { documentIds: a.featureId } })),
  'specs.areas.sees': areaFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, userId: a.userId } })),
  // IMP-10: a security finding of A's project, and who its contacts are
  'specs.securityContacts.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.securityContacts.set': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { userIds: [] } })),
  'specs.findings.list': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.findings.get': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), findingId: f.id } })),
  'specs.findings.update': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), findingId: f.id }, body: { version: 1, state: 'fixed' } })),
  'specs.findings.addPerson': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), findingId: f.id, userId: ctx.members.A.admin.userId } })),
  'specs.findings.removePerson': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), findingId: f.id, userId: ctx.members.A.owner.userId } })),
  'specs.findings.makeWorkItem': findingFixture((f, ctx) => ({ params: { orgId: A(ctx), findingId: f.id }, body: { title: 'Change input check in billing' } })),

  // SCN-1: the list of what is weak in the code
  'publicCode.overview': publicCodeFixture(),
  'publicCode.settings': publicCodeFixture(() => ({ body: { isOn: true, rules: { permissive: 'nothing', weak: 'note', strong: 'rewrite', unknown: 'note' }, waitsForCheck: true, allowed: [], version: 0 } })),
  'publicCode.service': publicCodeFixture(() => ({ body: { address: 'https://codes.b.test', agreed: true, version: 0 } })),
  'publicCode.removeService': publicCodeFixture(),
  'publicCode.checks': publicCodeFixture(({ repositoryId }) => ({ query: { repositoryId } })),
  'publicCode.file': publicCodeFixture(),
  'codeSearches.list': codeSearchFixture(),
  'codeSearches.of': codeSearchFixture(({ repositoryId }) => ({ params: { repositoryId } })),
  'codeSearches.settings': codeSearchFixture(({ repositoryId }) => ({ params: { repositoryId, search: 'weaknesses' }, body: SEARCH_BY_B })),
  'codeSearches.estimate': codeSearchFixture(({ repositoryId }) => ({ body: { repositoryId, search: 'weaknesses', scope: 'all' } })),
  'codeSearches.start': codeSearchFixture(({ repositoryId }) => ({ body: { repositoryId, search: 'weaknesses', scope: 'all', limitUsd: 5 } })),
  'codeSearches.get': codeSearchFixture(({ searchId }) => ({ params: { searchId } })),
  'codeSearches.stop': codeSearchFixture(({ searchId }) => ({ params: { searchId } })),
  'codeSearches.continue': codeSearchFixture(({ searchId }) => ({ params: { searchId }, body: {} })),
  'attackTests.targets.list': attackTestFixture(),
  'attackTests.targets.add': attackTestFixture(() => ({ namesNothing: true, body: { address: 'b-secret-shop.test', proof: 'dns' } })),
  'attackTests.targets.get': attackTestFixture(({ targetId }) => ({ params: { targetId } })),
  'attackTests.targets.remove': attackTestFixture(({ targetId }) => ({ params: { targetId } })),
  'attackTests.targets.verify': attackTestFixture(({ targetId }) => ({ params: { targetId } })),
  'attackTests.targets.place': attackTestFixture(({ targetId }) => ({ params: { targetId }, body: { repositoryId: null } })),
  'attackTests.agreement.get': attackTestFixture(({ targetId }) => ({ params: { targetId } })),
  'attackTests.agreement.accept': attackTestFixture(({ targetId }) => ({ params: { targetId }, body: AGREEMENT_BY_B })),
  'attackTests.list': attackTestFixture(),
  'attackTests.start': attackTestFixture(({ targetId }) => ({ body: { targetId, checks: ['injection'], limitUsd: 5 } })),
  'attackTests.get': attackTestFixture(({ runId }) => ({ params: { runId } })),
  'attackTests.stop': attackTestFixture(({ runId }) => ({ params: { runId } })),
  'attackTests.requests': attackTestFixture(({ runId }) => ({ params: { runId } })),
  'attackTests.holes': attackTestFixture(({ runId }) => ({ params: { runId } })),
  'attackTests.recheck': attackTestFixture(({ runId, holeId }) => ({ body: { runId, holeIds: [holeId] } })),
  'security.findings.list': codeFindingFixture(() => ({ namesNothing: true, query: { state: 'all' } })),
  'security.findings.get': codeFindingFixture(({ findingId }) => ({ params: { findingId } })),
  'security.findings.state': codeFindingFixture(({ findingId }) => ({ body: { findings: [{ id: findingId, version: 1 }], state: 'confirmed' } })),
  'security.findings.assign': codeFindingFixture(({ findingId }, ctx) => ({ params: { findingId }, body: { userId: ctx.members.A.editor.userId, version: 1 } })),
  'security.findings.severity': codeFindingFixture(({ findingId }) => ({ params: { findingId }, body: { severity: 'low', version: 1 } })),
  // a version that is over by then: who may start a repair hears that (409), and no thread starts here (findings/__tests__/repair.integration.ts starts them)
  'security.repairs.start': codeFindingFixture(({ findingId }) => ({ body: { findings: [{ id: findingId, version: 2 }] } })),
  'security.groups.list': codeFindingFixture(() => ({ namesNothing: true, query: { by: 'repository', state: 'all' } })),
  'security.numbers.get': codeFindingFixture(),
  'security.file.get': codeFindingFixture(() => ({ namesNothing: true, query: { format: 'sarif', state: 'all' } })),
  'security.file.take': codeFindingFixture(({ repositoryId }) => ({ query: { repositoryId }, body: { version: '2.1.0', runs: [] } })),
  'security.settings.get': codeFindingFixture(),
  'security.settings.set': codeFindingFixture(() => ({ namesNothing: true, body: { acceptNeedsAdmin: false, tellFrom: 'nothing', version: 0 } })),
  'incidents.agents.list': incidentFixture(),
  'incidents.agents.choices': incidentFixture(),
  // what B may not see is a wrong value here, and a filter that finds nothing (incidents/__tests__/incident-routes.integration.ts)
  'incidents.agents.add': incidentFixture(({ projectId, repositoryId }) => ({ namesNothing: true, body: { name: 'By B', projectIds: [projectId], repositoryIds: [repositoryId], workspaceId: null, tell: { to: 'nobody' }, timeZone: 'UTC' } })),
  'incidents.agents.change': incidentFixture(({ agentId }) => ({ params: { agentId }, body: { version: 1, isOn: false } })),
  'incidents.agents.remove': incidentFixture(({ agentId }) => ({ params: { agentId } })),
  'incidents.agents.test': incidentFixture(({ agentId }) => ({ params: { agentId } })),
  'incidents.list': incidentFixture(({ projectId, itemId }) => ({ namesNothing: true, query: { project: projectId, item: itemId } })),
  'incidents.get': incidentFixture(({ incidentId }) => ({ params: { incidentId } })),
  'incidents.look': incidentFixture(({ incidentId }) => ({ params: { incidentId } })),
  'incidents.say': incidentFixture(({ incidentId }) => ({ params: { incidentId }, body: { text: 'By B' } })),
  'incidents.repair': incidentFixture(({ incidentId }) => ({ params: { incidentId } })),
  'incidents.draft.make': incidentFixture(({ incidentId }) => ({ params: { incidentId } })),
  'incidents.draft.save': incidentFixture(({ incidentId }) => ({ params: { incidentId }, body: { text: 'By B', version: 1 } })),
  'security.sources.list': findingSourceFixture(),
  // the address is refused before anything is asked
  'security.sources.add': findingSourceFixture(() => ({ namesNothing: true, body: { kind: 'sonarqube', address: 'http://sonar.test', key: 'k' } })),
  'security.sources.change': findingSourceFixture(({ sourceId }) => ({ params: { sourceId }, body: { version: 1, isPaused: true } })),
  'security.sources.remove': findingSourceFixture(({ sourceId }) => ({ params: { sourceId } })),
  'security.sources.read': findingSourceFixture(({ sourceId }) => ({ params: { sourceId } })),
  'security.sources.projects': findingSourceFixture(({ sourceId }) => ({ params: { sourceId } })),
  'security.sources.project': findingSourceFixture(({ sourceId, projectId, repositoryId }) => ({ params: { sourceId, projectId }, body: { isOn: false, repositoryId } })),
  'security.batches.offer': findingSourceFixture(),
  'security.batches.list': findingSourceFixture(),
  'security.batches.start': findingSourceFixture(() => ({ namesNothing: true, body: { key: 'packages' } })),
  'security.batches.stop': findingSourceFixture(({ batchId }) => ({ params: { batchId } })),
  // SCN-4: which packages the repositories use
  'security.packages.get': packageFixture(),
  'security.packages.ask': packageFixture(({ name }) => ({ namesNothing: true, query: { q: name } })),
  'security.packages.repositories': packageFixture(),
  'security.packages.repair': packageFixture(({ name }) => ({ namesNothing: true, body: { q: `${name} before 2` } })),
  'security.packages.mark': packageFixture(({ repositoryId }) => ({ body: { repositoryId, type: 'tag', name: 'v9' } })),
  'security.packages.unmark': packageFixture(({ markedId }) => ({ params: { placeId: markedId } })),
  'security.packages.read': packageFixture(({ placeId }) => ({ params: { placeId } })),
  'security.packages.file': packageFixture(({ placeId }) => ({ params: { placeId } })),
  'security.packages.files': packageFixture(),

  // DSI-2: the company's standards for designs, and the exceptions from them (a session only)
  'specs.standards.get': standardsFixture((_, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.standards.settings': standardsFixture((_, ctx) => ({ params: { orgId: A(ctx) }, body: { version: 1, enabled: true, dailyCostUsd: 5, kinds: [] } })),
  'specs.standards.add': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx) }, body: { fileId: s.fileId } })),
  'specs.standards.update': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), standardId: s.standardId }, body: { ownerId: ctx.members.A.admin.userId } })),
  'specs.standards.remove': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), standardId: s.standardId } })),
  'specs.standards.updateRule': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), ruleId: s.ruleId }, body: { level: 'should' } })),
  'specs.standards.overview': standardsFixture((_, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.standards.design': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId } })),
  'specs.standards.check': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId }, body: {} })),
  'specs.standards.project': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.standards.setKinds': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, body: { kinds: [] } })),
  'specs.standards.ask': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, body: { ruleId: s.ruleId, documentId: s.documentId, reason: 'By B', until: new Date(ctx.world.clock.now + 14 * 86_400_000).toISOString().slice(0, 10) } })),
  'specs.standards.decide': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), exceptionId: s.exceptionId }, body: { version: 1, approve: true } })),
  'specs.standards.withdraw': standardsFixture((s, ctx) => ({ params: { orgId: A(ctx), exceptionId: s.exceptionId } })),

  // PLT-12. The person's own notifications: B's members get 200 with nothing of A (no row of A's owner, counts 0), 404
  // for A's notification id, and 404 for switches of an organisation they are not in.
  'me.notifications.list': { setup: async (ctx) => ({ input: { query: { orgId: A(ctx), limit: '100' } }, ids: [await aNotification(ctx)], expect: 200 }) },
  'me.notifications.unreadCount': { setup: async (ctx) => ({ input: { query: { orgId: A(ctx) } }, ids: [await aNotification(ctx)], expect: 200 }) },
  'me.notifications.read': {
    setup: async (ctx) => {
      const id = await aNotification(ctx)
      return { input: { body: { ids: [id] } }, ids: [id], expect: 200 }
    },
  },
  'me.notifications.archive': {
    setup: async (ctx) => {
      const id = await aNotification(ctx)
      return { input: { params: { id } }, ids: [id] }
    },
  },
  'me.notificationPreferences.get': { setup: async (ctx) => ({ input: {}, ids: [await aNotification(ctx)], expect: 200 }) },
  'me.notificationPreferences.put': {
    setup: async (ctx) => ({ input: { body: { items: [{ orgId: A(ctx), type: 'thread.finished', channel: 'email', enabled: true }] } }, ids: [] }),
  },
  // WEB-15: resetting A's switches as B's member is 404, as the PUT is.
  'me.notificationPreferences.reset': { setup: async (ctx) => ({ input: { query: { orgId: A(ctx) } }, ids: [] }) },

  // EVR-1. A person's devices are their own: B's members get 200 with none of A's owner, and 404 for the id of theirs. The switch is one of
  // organisations: whoever is in none changes no settings and tries no device (403 `feature_disabled`).
  'me.push.get': { setup: async (ctx) => ({ input: {}, ids: [await aPushDevice(ctx)], expect: 200 }) },
  'me.push.settings.set': { setup: async (ctx) => ({ input: { body: { quiet: false, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'UTC', shows: 'waits' } }, ids: [await aPushDevice(ctx)], expect: 200, expectOfNoOrg: 403 }) },
  'me.push.devices.add': { exempt: 'takes no id: it makes a device of the caller, and in a browser that was somebody else\'s it is the caller\'s from then on (notifications/push/__tests__/devices.integration.ts)' },
  'me.push.devices.end': {
    setup: async (ctx) => {
      const id = await aPushDevice(ctx)
      return { input: { params: { deviceId: id } }, ids: [id] }
    },
  },
  'me.push.devices.try': {
    setup: async (ctx) => {
      const id = await aPushDevice(ctx)
      return { input: { params: { deviceId: id } }, ids: [id], expectOfNoOrg: 403 }
    },
  },
  'push.arrived': { exempt: 'public: only the token of a message, signed for one device, says anything, and the answer says nothing (notifications/push/__tests__/devices.integration.ts)' },
  'orgs.push.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'orgs.containers.get': { setup: async (ctx) => { await aUsedContainers(ctx); return { input: { params: { orgId: A(ctx) } }, ids: ['Only this organisation has this reason.'] } } },
  'orgs.containers.set': { setup: async (ctx) => { await aUsedContainers(ctx); return { input: { params: { orgId: A(ctx) }, body: { isOn: true, memoryMb: 4096, diskGb: 20, version: 0 } }, ids: ['Only this organisation has this reason.'] } } },
  'orgs.phones.get': { setup: async (ctx) => { await anAndroidLicence(ctx); return { input: { params: { orgId: A(ctx) } }, ids: ['2026-01-02T03:04:05.678Z'] } } },
  'orgs.phones.setLicence': { setup: async (ctx) => { await anAndroidLicence(ctx); return { input: { params: { orgId: A(ctx) }, body: { isAccepted: true, licence: '2019-01-16' } }, ids: ['2026-01-02T03:04:05.678Z'] } } },
  'orgs.push.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { shows: 'waits' } }, ids: [] }) },
  // A message of A's owner by B's members: 404, also under B's organisation with A's message.
  'orgs.pushMessages.answer': {
    setup: async (ctx) => {
      const id = Bun.randomUUIDv7()
      await ctx.world.t.admin`insert into push_messages (org_id, id, user_id, type, kind, group_key, payload, status, send_after, wait_id, answers) values (${A(ctx)}, ${id}, ${ctx.members.A.owner.userId}, 'thread.needs_you', 'waits', ${`wait:${id}`}, ${{ workspaceId: id, threadId: 't-1' }}::jsonb, 'sent', now(), 'w', 2)`
      return { input: { params: { orgId: A(ctx), messageId: id }, body: { answer: 0 } }, ids: [id], mixed: { params: { orgId: B(ctx), messageId: id }, body: { answer: 0 } } }
    },
  },

  // PLT-17. A's object by B's members: 404 (also under B's organisation with A's object id).
  'objects.complete': objectFixture((objectId, orgId) => ({ params: { orgId, objectId } })),
  'objects.completeMany': objectFixture((objectId, orgId) => ({ params: { orgId }, body: { objectIds: [objectId] } })),
  'objects.parts': objectFixture((objectId, orgId) => ({ params: { orgId, objectId } })),
  'objects.part': objectFixture((objectId, orgId) => ({ params: { orgId, objectId, part: '1' }, query: { sha256: '0'.repeat(64) } })),
  'objects.get': objectFixture((objectId, orgId) => ({ params: { orgId, objectId } })),
  'objects.downloadUrl': objectFixture((objectId, orgId) => ({ params: { orgId, objectId } })),
  'storage.usage': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // WEB-14. Starting an upload into A's workspace, or reading A's transfer, by B's members: 404 (also under B's
  // organisation with A's ids).
  'fileTransfers.create': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await ctx.world.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws.id}`
      const body = { fileName: 'b-upload.bin', contentType: 'application/octet-stream', sizeBytes: 1024, sha256: createHash('sha256').update('b').digest('hex') }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'fileTransfers.get': {
    setup: async (ctx) => {
      const t = await aTransfer(ctx)
      return {
        input: { params: { orgId: A(ctx), workspaceId: t.workspaceId, transferId: t.transferId } },
        ids: [t.transferId, t.fileName],
        mixed: { params: { orgId: B(ctx), workspaceId: t.workspaceId, transferId: t.transferId } },
      }
    },
  },
  // Cancelling A's upload by B's members: 404, and the upload is left as it was (the suite checks A's rows after).
  'fileTransfers.cancel': {
    setup: async (ctx) => {
      const t = await aTransfer(ctx)
      return {
        input: { params: { orgId: A(ctx), workspaceId: t.workspaceId, transferId: t.transferId } },
        ids: [t.transferId, t.fileName],
        mixed: { params: { orgId: B(ctx), workspaceId: t.workspaceId, transferId: t.transferId } },
      }
    },
  },
  // WEB-16: A's sign-in link opened by B's members (and B's tokens) is wrong_account: 303 to /oauth/done without A's
  // source slug or workspace, and the code is never used.
  'sourceSignIns.callback': {
    setup: async (ctx) => {
      const s = await aSourceSignIn(ctx)
      return {
        input: { query: { state: s.state, code: 'iso-code' } },
        ids: [s.workspaceId, s.slug],
        expect: 303,
        signedOutRedirect: { status: 303, location: '/oauth/done?result=signed_out' },
      }
    },
  },
  'sourceSignIns.listSources': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id } }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id } } }
    },
  },
  // PLT-11: usage of A that names one of A's workspaces; B's members get 404 and never that id.
  'usage.summary': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { period: 'current' } }, ids: [await aUsageRow(ctx)] }) },
  'usage.daily': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { meter: 'runner.seconds', from: usageDay(ctx, -1), to: usageDay(ctx, 1), groupBy: 'workspace' } }, ids: [await aUsageRow(ctx)] }),
  },
  // CTL-1: budgets in money. An intruder neither reads, sets, raises nor takes away those of another organisation
  'budgets.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await aBudget(ctx)] }) },
  'budgets.people': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: [await aBudget(ctx), ctx.members.A.viewer.userId] }) },
  'budgets.mine': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await aBudget(ctx)] }) },
  'budgets.use': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { period: 'day' } }, ids: (await anOwnUse(ctx)).ids }) },
  'budgets.places': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { period: 'day' } }, ids: (await anOwnUse(ctx)).ids }) },
  'budgets.chat': {
    setup: async (ctx) => {
      const { workspaceId, sessionId, ids } = await anOwnUse(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { workspaceId, sessionId } }, ids, mixed: { params: { orgId: B(ctx) }, query: { workspaceId, sessionId } } }
    },
  },
  'budgets.each': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: [(await anOwnUse(ctx)).userId] }) },
  'budgets.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { scope: 'each_person', work: 'all', period: 'day', amountUsd: 0 } }, ids: [] }) },
  'budgets.update': {
    setup: async (ctx) => {
      const budgetId = await aBudget(ctx)
      return { input: { params: { orgId: A(ctx), budgetId }, body: { expectedVersion: 1, amountUsd: 0 } }, ids: [budgetId] }
    },
  },
  'budgets.delete': {
    setup: async (ctx) => {
      const budgetId = await aBudget(ctx)
      return { input: { params: { orgId: A(ctx), budgetId }, query: { expectedVersion: '1' } }, ids: [budgetId] }
    },
  },
  // CTL-13: rules for messages. An intruder reads neither what is looked for nor what was found, and changes nothing
  'messageRules.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aMessageRule(ctx)).ids }) },
  'messageRules.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'intruder', what: { kind: 'keys' }, then: 'note' } }, ids: [] }) },
  'messageRules.update': {
    setup: async (ctx) => {
      const { ruleId, ids } = await aMessageRule(ctx)
      const body = { expectedVersion: 1, on: false }
      return { input: { params: { orgId: A(ctx), ruleId }, body }, ids, mixed: { params: { orgId: B(ctx), ruleId }, body } }
    },
  },
  'messageRules.delete': {
    setup: async (ctx) => {
      const { ruleId, ids } = await aMessageRule(ctx)
      const query = { expectedVersion: '1' }
      return { input: { params: { orgId: A(ctx), ruleId }, query }, ids, mixed: { params: { orgId: B(ctx), ruleId }, query } }
    },
  },
  'messageRules.newSecret': {
    setup: async (ctx) => {
      const { ruleId, ids } = await aMessageRule(ctx)
      const body = { expectedVersion: 1 }
      return { input: { params: { orgId: A(ctx), ruleId }, body }, ids, mixed: { params: { orgId: B(ctx), ruleId }, body } }
    },
  },
  'messageRules.forAll': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { expectedVersion: 0, contact: 'intruder', exceptions: [], excerpts: true } }, ids: (await aMessageRule(ctx)).ids }) },
  'messageRules.try': {
    setup: async (ctx) => {
      const { setId, ids } = await aMessageRule(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { text: 'heron', setId } }, ids, mixed: { params: { orgId: B(ctx) }, body: { text: 'heron', setId } } }
    },
  },
  'messageRules.hits': {
    setup: async (ctx) => {
      const { ruleId, hitId, ids } = await aMessageRule(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { ruleId } }, ids: [...ids, hitId], mixed: { params: { orgId: B(ctx) }, query: { ruleId } } }
    },
  },
  // CTL-14: the plugins of the organisation
  'orgPlugins.rules': newOrgPlugin({}),
  'orgPlugins.setRules': newOrgPlugin({ body: { allowed: 'none', expectedVersion: 1 } }),
  // no mixed ids for the filter of the list nor for taking over several at once: with something of A, B gets the same answer as with something that
  // does not exist, an empty list and "gone" (org-plugins.integration.ts, "another organisation")
  'orgPlugins.list': newOrgPlugin({}),
  'orgPlugins.get': ofOrgPlugin(),
  'orgPlugins.fromFile': newOrgPlugin({ query: { fileName: 'intruder.zip' }, ...({ rawBody: new Uint8Array(10) } as object) }),
  'orgPlugins.fromRepository': newOrgPlugin({ body: { address: 'https://github.com/intruder/plugin' } }),
  'orgPlugins.forbid': newOrgPlugin({ body: { name: 'intruder' } }),
  'orgPlugins.update': ofOrgPlugin({ body: { standing: 'forbidden', expectedVersion: 1 } }),
  'orgPlugins.takeOver': {
    setup: async (ctx) => {
      const { pluginId, ids } = await anOrgPlugin(ctx)
      const body = { plugins: [{ id: pluginId, number: 1 }] }
      return { input: { params: { orgId: A(ctx) }, body }, ids }
    },
  },
  'orgPlugins.look': ofOrgPlugin(),
  'orgPlugins.remove': ofOrgPlugin({ query: { expectedVersion: '1' } }),
  'orgPlugins.addMarketplace': newOrgPlugin({ body: { address: 'https://github.com/intruder/plugins', forbid: true } }),
  'orgPlugins.updateMarketplace': ofOrgPlugin({ body: { standing: 'forbidden', expectedVersion: 1 } }, 'marketplaceId'),
  'orgPlugins.lookMarketplace': ofOrgPlugin({}, 'marketplaceId'),
  'orgPlugins.removeMarketplace': ofOrgPlugin({ query: { expectedVersion: '1' } }, 'marketplaceId'),
  'orgPlugins.mine': newOrgPlugin({ body: { repositories: ['0'.repeat(64)], known: null } }),
  'orgPlugins.bundle': {
    setup: async (ctx) => {
      const { pluginId, ids } = await anOrgPlugin(ctx)
      return { input: { params: { orgId: A(ctx), pluginId, number: '1' } }, ids, mixed: { params: { orgId: B(ctx), pluginId, number: '1' } } }
    },
  },
  // CTL-8: people's own secrets. An intruder neither reads, makes, changes nor ends one of another organisation, nor has one for a workspace or repository there
  'me.secrets.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aPersonalSecret(ctx)).ids }) },
  'me.secrets.put': {
    setup: async (ctx) => {
      const { name, workspaceId, repositoryId, ids } = await aPersonalSecret(ctx)
      const body = { value: guardedValue(), everywhere: false, workspaceIds: [workspaceId], repositoryIds: [repositoryId], endsAt: null, expectedVersion: null }
      return { input: { params: { orgId: A(ctx), name }, body }, ids, mixed: { params: { orgId: B(ctx), name }, body } }
    },
  },
  'me.secrets.delete': {
    setup: async (ctx) => {
      const { name, ids } = await aPersonalSecret(ctx)
      return { input: { params: { orgId: A(ctx), name } }, ids, mixed: { params: { orgId: B(ctx), name } } }
    },
  },
  'personalSecrets.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aPersonalSecret(ctx)).ids }) },
  'personalSecrets.end': {
    setup: async (ctx) => {
      const { secretId, ids } = await aPersonalSecret(ctx)
      return { input: { params: { orgId: A(ctx), secretId } }, ids, mixed: { params: { orgId: B(ctx), secretId } } }
    },
  },
  'personalSecrets.rules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aPersonalSecret(ctx)).ids }) },
  'personalSecrets.setRules': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { allowed: false, names: [], wins: 'person', expectedVersion: 0 } }, ids: (await aPersonalSecret(ctx)).ids }) },
  // CTL-6: sets of rules. An intruder neither reads, makes, changes nor deletes one of another organisation, and gives nothing there one
  'cloudSignIns.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aCloudSignIn(ctx)).ids }) },
  'cloudSignIns.create': {
    setup: async (ctx) => {
      const { repositoryId, ids } = await aCloudSignIn(ctx)
      const body = { name: 'intruder', settings: { cloud: 'aws' as const }, repositoryIds: [repositoryId] }
      return { input: { params: { orgId: A(ctx) }, body }, ids, mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'cloudSignIns.update': {
    setup: async (ctx) => {
      const { signInId, repositoryId, ids } = await aCloudSignIn(ctx)
      const body = { expectedVersion: 1, name: 'intruder', settings: { cloud: 'aws' as const }, repositoryIds: [repositoryId] }
      return { input: { params: { orgId: A(ctx), signInId }, body }, ids, mixed: { params: { orgId: B(ctx), signInId }, body } }
    },
  },
  'cloudSignIns.delete': {
    setup: async (ctx) => {
      const { signInId, ids } = await aCloudSignIn(ctx)
      const query = { expectedVersion: '1' }
      return { input: { params: { orgId: A(ctx), signInId }, query }, ids, mixed: { params: { orgId: B(ctx), signInId }, query } }
    },
  },
  'cloudSignIns.check': {
    setup: async (ctx) => {
      const { signInId, ids } = await aCloudSignIn(ctx)
      return { input: { params: { orgId: A(ctx), signInId }, body: {} }, ids, mixed: { params: { orgId: B(ctx), signInId }, body: {} } }
    },
  },
  'ruleSets.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aRuleSet(ctx)).ids }) },
  'ruleSets.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'intruder', rules: {} } }, ids: [] }) },
  'ruleSets.update': {
    setup: async (ctx) => {
      const { setId, ids } = await aRuleSet(ctx)
      return { input: { params: { orgId: A(ctx), setId }, body: { expectedVersion: 1, name: 'intruder' } }, ids, mixed: { params: { orgId: B(ctx), setId }, body: { expectedVersion: 1, name: 'intruder' } } }
    },
  },
  'ruleSets.delete': {
    setup: async (ctx) => {
      const { setId, ids } = await aRuleSet(ctx)
      const query = { expectedVersion: '1', evenInUse: 'true' }
      return { input: { params: { orgId: A(ctx), setId }, query }, ids, mixed: { params: { orgId: B(ctx), setId }, query } }
    },
  },
  'ruleSets.places': {
    setup: async (ctx) => {
      const { setId, repositoryId, ids } = await aRuleSet(ctx)
      return { input: { params: { orgId: A(ctx), setId }, query: {} }, ids: [...ids, repositoryId], mixed: { params: { orgId: B(ctx), setId } } }
    },
  },
  'ruleSets.give': {
    setup: async (ctx) => {
      const { setId, repositoryId, ids } = await aRuleSet(ctx)
      const body = { to: [{ kind: 'repository', id: repositoryId }, { kind: 'door', id: 'api' }] }
      return { input: { params: { orgId: A(ctx), setId }, body }, ids, mixed: { params: { orgId: B(ctx), setId }, body } }
    },
  },
  'ruleSets.take': {
    setup: async (ctx) => {
      const { setId, placeId, ids } = await aRuleSet(ctx)
      return { input: { params: { orgId: A(ctx), setId, placeId } }, ids, mixed: { params: { orgId: B(ctx), setId, placeId } } }
    },
  },
  'ruleSets.candidates': {
    setup: async (ctx) => {
      const { setId, repositoryId, ids } = await aRuleSet(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { kind: 'repository', setId } }, ids: [...ids, repositoryId], mixed: { params: { orgId: B(ctx) }, query: { kind: 'repository', setId } } }
    },
  },
  // each member asks for themselves; a repository of A under B's organisation is none
  'ruleSets.here': {
    setup: async (ctx) => {
      const { repositoryId, ids } = await aRuleSet(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { repositoryId } }, ids: [...ids, repositoryId], mixed: { params: { orgId: B(ctx) }, query: { repositoryId } } }
    },
  },
  // CTL-3: own roles. An intruder neither reads, makes, changes nor deletes one of another organisation, and gives nobody there anything
  'roles.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await anOwnRole(ctx)).ids }) },
  'roles.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'intruder', rights: [] } }, ids: [] }) },
  'roles.update': {
    setup: async (ctx) => {
      const { roleId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId }, body: { expectedVersion: 1, name: 'intruder' } }, ids, mixed: { params: { orgId: B(ctx), roleId }, body: { expectedVersion: 1, name: 'intruder' } } }
    },
  },
  'roles.delete': {
    setup: async (ctx) => {
      const { roleId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId }, query: { expectedVersion: '1', instead: 'nothing' } }, ids, mixed: { params: { orgId: B(ctx), roleId }, query: { expectedVersion: '1', instead: 'nothing' } } }
    },
  },
  'roles.holders': {
    setup: async (ctx) => {
      const { roleId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId }, query: {} }, ids: [...ids, ctx.members.A.viewer.userId] }
    },
  },
  'roles.give': {
    setup: async (ctx) => {
      const { roleId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId }, body: { to: [{ kind: 'person', id: ctx.members.B.viewer.userId }] } }, ids, mixed: { params: { orgId: B(ctx), roleId }, body: { to: [{ kind: 'person', id: ctx.members.B.viewer.userId }] } } }
    },
  },
  'roles.take': {
    setup: async (ctx) => {
      const { roleId, grantId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId, grantId } }, ids, mixed: { params: { orgId: B(ctx), roleId, grantId } } }
    },
  },
  'roles.candidates': {
    setup: async (ctx) => {
      const { roleId, ids } = await anOwnRole(ctx)
      return { input: { params: { orgId: A(ctx), roleId }, query: {} }, ids: [...ids, ctx.members.A.viewer.userId], mixed: { params: { orgId: B(ctx), roleId } } }
    },
  },
  'orgs.members.rights': {
    setup: async (ctx) => {
      const { ids } = await anOwnRole(ctx)
      const userId = ctx.members.A.viewer.userId
      return { input: { params: { orgId: A(ctx), userId } }, ids: [...ids, userId], mixed: { params: { orgId: B(ctx), userId } } }
    },
  },
  // CTL-2: budgets of groups, the report, and asking for more. Nobody of another organisation learns of a group, a request or what was said to it
  'budgets.groups': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.groups.find': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { q: 'secret' } }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.groups.create': {
    setup: async (ctx) => {
      const { otherId, ids } = await aGroupBudget(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { groupId: otherId, share: 'shared', work: 'all', period: 'month', amountUsd: 0 } }, ids }
    },
  },
  'budgets.groups.update': {
    setup: async (ctx) => {
      const { budgetId, ids } = await aGroupBudget(ctx)
      const body = { expectedVersion: 1, amountUsd: 0 }
      return { input: { params: { orgId: A(ctx), budgetId }, body }, ids, mixed: { params: { orgId: B(ctx), budgetId }, body } }
    },
  },
  'budgets.groups.delete': {
    setup: async (ctx) => {
      const { budgetId, ids } = await aGroupBudget(ctx)
      return { input: { params: { orgId: A(ctx), budgetId }, query: { expectedVersion: '1' } }, ids, mixed: { params: { orgId: B(ctx), budgetId }, query: { expectedVersion: '1' } } }
    },
  },
  'budgets.several': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.several.choose': {
    setup: async (ctx) => {
      const { userId, groupId, ids } = await aGroupBudget(ctx)
      return { input: { params: { orgId: A(ctx), userId }, body: { groupId } }, ids, mixed: { params: { orgId: B(ctx), userId }, body: { groupId } } }
    },
  },
  'budgets.lookedAfter': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.report': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { by: 'group' } }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.report.csv': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { by: 'group' } }, ids: (await aGroupBudget(ctx)).ids }) },
  'budgets.asks': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aBudgetRequest(ctx)).ids }) },
  'budgets.ask': {
    setup: async (ctx) => {
      const { groupId, ids } = await aGroupBudget(ctx)
      const body = { scope: 'group', groupId, work: 'all', period: 'month', amountUsd: 1, untilDay: usageDay(ctx, 0) }
      return { input: { params: { orgId: A(ctx) }, body }, ids }
    },
  },
  'budgets.ask.back': {
    setup: async (ctx) => {
      const { requestId, ids } = await aBudgetRequest(ctx)
      return { input: { params: { orgId: A(ctx), requestId } }, ids, mixed: { params: { orgId: B(ctx), requestId } } }
    },
  },
  'budgets.requests': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: {} }, ids: (await aBudgetRequest(ctx)).ids }) },
  'budgets.answer': {
    setup: async (ctx) => {
      const { requestId, ids } = await aBudgetRequest(ctx)
      return { input: { params: { orgId: A(ctx), requestId }, body: { answer: 'yes', amountUsd: 1 } }, ids, mixed: { params: { orgId: B(ctx), requestId }, body: { answer: 'yes', amountUsd: 1 } } }
    },
  },
  'budgets.rule': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'budgets.rule.set': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { on: true, amountUsd: 5 } }, ids: [] }) },
  'usage.threads': {
    setup: async (ctx) => {
      const m = await aThreadMachine(ctx)
      const now = ctx.world.clock.now
      await ctx.world.t.admin`
        insert into runner_instances (id, org_id, workspace_id, image, resource_class, started_at, stopped_at, created_at)
        values (${Bun.randomUUIDv7()}, ${ctx.orgA.id}, ${m.id}, 'fake', 'small', ${new Date(now - 60_000)}, ${new Date(now)}, ${new Date(now - 60_000)})`
      return { input: { params: { orgId: A(ctx) }, query: {} }, ids: [m.id, m.wsId, m.name] }
    },
  },
  'usage.containers': {
    setup: async (ctx) => {
      const id = await aUsedContainers(ctx)
      return { input: { params: { orgId: A(ctx) }, query: {} }, ids: [id] }
    },
  },
  'usage.export': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { from: usageDay(ctx, -1), to: usageDay(ctx, 1) } }, ids: [await aUsageRow(ctx)] }) },
  'plan.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'billing.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await aBillingCustomer(ctx), 'billing-a@acme.test'] }) },
  'billing.plans.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'billing.checkout': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { planId: 'default' } }, ids: [await aBillingCustomer(ctx)] }) },
  'billing.portal': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [await aBillingCustomer(ctx)] }) },
  'billing.email.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { billingEmail: 'intruder@acme.test' } }, ids: [await aBillingCustomer(ctx), 'billing-a@acme.test'] }) },
  // A personal export of A's owner, asked for by B's members: 404, nothing of it in the answer.
  'me.objects.downloadUrl': {
    setup: async (ctx) => {
      const owner = ctx.members.A.owner
      const o = await ctx.world.deps.objects.putFromServer({
        orgId: null,
        ownerUserId: owner.userId,
        class: 'personal_export',
        fileName: 'mine.zip',
        contentType: 'application/zip',
        body: new TextEncoder().encode('PK zip'),
        createdBy: owner.userId,
      })
      return { input: { params: { objectId: o.id } }, ids: [o.id] }
    },
  },
  // OPS-16. A's flags as B's member: 404 before anything is evaluated (A's values could differ from B's).
  'flags.org': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'flags.me': { setup: async () => ({ input: {}, ids: [], expect: 200 }) },
  'waitlist.join': { exempt: 'public waitlist form; takes no organisation and answers the same 202 to everyone' },
  'legal.subprocessors.subscribe': { exempt: 'public form of the subprocessor-change list; takes no organisation and answers the same 202 to everyone' },
  'legal.subprocessors.confirm': { exempt: 'public: confirms only the list entry its signed token names (src/legal/__tests__/subprocessor-list.integration.ts)' },
  'legal.subprocessors.unsubscribe': { exempt: 'public RFC 8058 one-click unsubscribe: deletes only the list entry its signed token names (src/legal/__tests__/subprocessor-list.integration.ts)' },
  'me.notifications.stream': {
    exempt: "an open Server-Sent Events stream (never ends); test/notification-stream.integration.ts checks that person B's stream never carries organisation A's notifications",
  },
  'notifications.unsubscribe': { exempt: 'public RFC 8058 one-click unsubscribe: acts only on the person and organisation its signed token names (test/unsubscribe.integration.ts)' },
  'notifications.unsubscribe.describe': { exempt: 'public: describes only what its signed token names, and changes nothing (test/unsubscribe.integration.ts)' },
  'specs.collab.ticket': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  // SPC-04: A's document and a suggestion on it (registered, so no live document is needed).
  'specs.suggestions.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { kind: 'delete', anchor: { quote: { exact: 'Introduction' } } } })),
  'specs.suggestions.register': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { id: crypto.randomUUID(), kind: 'insert', anchor: { quote: { exact: 'Introduction' } } } })),
  'specs.suggestions.write': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { id: crypto.randomUUID(), on: '0.0', steps: [{}] } })),
  'specs.suggestions.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, query: { status: 'all' } })),
  'specs.suggestions.get': suggestionFixture((s, ctx) => ({ params: { orgId: A(ctx), suggestionId: s } })),
  'specs.suggestions.accept': suggestionFixture((s, ctx) => ({ params: { orgId: A(ctx), suggestionId: s }, body: {} })),
  'specs.suggestions.reject': suggestionFixture((s, ctx) => ({ params: { orgId: A(ctx), suggestionId: s }, body: {} })),
  'specs.suggestions.decide': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { decision: 'reject' } })),
  'specs.suggestions.undo': suggestionFixture((s, ctx, documentId) => ({ params: { orgId: A(ctx), documentId }, body: { ids: [s] } })),
  'specs.suggestions.withdraw': suggestionFixture((s, ctx) => ({ params: { orgId: A(ctx), suggestionId: s } })),
  // TRC-1: a source of A's document, and the version that lists it
  'specs.sources.list': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId }, query: { state: 'all' } })),
  'specs.sources.create': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId }, body: { anchor: '#a-secret-place', target: { kind: 'statement', statement: 'Decided by B' } } })),
  'specs.sources.remove': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id } })),
  'specs.sources.validity.set': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id }, body: { validity: { from: null, to: '2027-06-30' } } })),
  'specs.sources.confirm': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id }, body: { changedAt: '2026-12-22T00:00:00.000Z' } })),
  // TRC-5: whom a question about A's source would go to, asking it, what waits in A's project, and an answer of A as a source
  'specs.sourceQuestions.get': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id } })),
  'specs.sourceQuestions.ask': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id }, body: { question: 'Asked by B' } })),
  'specs.sourceQuestions.list': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.sourceQuestions.takeReply': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), commentId: c.commentId } })),
  'specs.differences.fromSource': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, sourceId: s.id }, body: { words: 'Written down by B' } })),
  'specs.sources.toCheck': changedSourceFixture,
  // TRC-7: the requirements of A's project that have no source
  'specs.sources.without': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.sources.codeFiles': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId } })),
  'specs.sources.version': sourceFixture((s, ctx) => ({ params: { orgId: A(ctx), versionId: s.versionId } })),
  // SCP-3: the change requests of A's project, by B's members: 404, nothing written, sent, decided or told
  'specs.changeRequests.list': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.changeRequests.create': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { title: 'Asked by B' } })),
  'specs.changeRequests.get': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number } })),
  'specs.changeRequests.update': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number }, body: { title: 'Renamed by B', version: r.version } })),
  'specs.changeRequests.delete': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number } })),
  'specs.changeRequests.effect': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number } })),
  'specs.changeRequests.send': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number }, body: { version: r.version } })),
  'specs.changeRequests.takeBack': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number }, body: { version: r.version } })),
  'specs.changeRequests.decide': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number }, body: { decision: 'accepted', reason: 'Decided by B', version: r.version } })),
  'specs.changeRequests.finish': changeRequestFixture('accepted', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number } })),
  'specs.changeRequests.copy': changeRequestFixture('accepted', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, number: r.number } })),
  'specs.changeRequests.export': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.changeRequests.places': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, query: { q: 'secret' } })),
  'specs.changeRequests.settings': changeRequestFixture('draft', (r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { required: true, templateId: null } })),
  'specs.changeRequests.ofPhase': changeRequestFixture('accepted', (r, ctx) => ({ params: { orgId: A(ctx), specId: r.specId, phase: 'requirements' } })),
  'guest.changeRequests.list': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'guest.changeRequests.get': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), requestId: r.id } })),
  'guest.changeRequests.decide': changeRequestFixture('sent', (r, ctx) => ({ params: { orgId: A(ctx), requestId: r.id }, body: { decision: 'accepted', reason: 'Decided by B', version: r.version } })),
  // SCP-6: the question sets of A's project, their people and answers, and the questions of A's editor, by B's members
  'specs.questionSets.list': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.questionSets.create': questionSetFixture('draft', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, body: { title: 'Asked by B' } })),
  'specs.questionSets.send': questionSetFixture('draft', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, body: { sets: [{ id: s.setId, updatedAt: s.updatedAt }] } })),
  'specs.questionSets.get': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.questionSets.save': questionSetFixture('draft', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, body: { title: 'Renamed by B', updatedAt: s.updatedAt } })),
  'specs.questionSets.delete': questionSetFixture('draft', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.questionSets.close': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.questionSets.until': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, body: { dueOn: new Date(ctx.world.clock.now + 9 * 86_400_000).toISOString().slice(0, 10) } })),
  'specs.questionSets.addPerson': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, body: { userId: ctx.members.A.viewer.userId } })),
  'specs.questionSets.removePerson': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId, personId: s.personId } })),
  'specs.questionSets.remind': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId, personId: s.personId } })),
  'specs.questionAnswers.list': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.questionAnswers.settle': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, body: { key: s.key, answersKey: 'a'.repeat(64), outcome: { kind: 'settled', note: 'Settled by B' } } })),
  'specs.questionSets.mine': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), setId: s.setId } })),
  'specs.questionSets.answer': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), askId: s.askId }, body: { answer: 'given', words: 'Answered by B' } })),
  'guest.questionSets.list': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'guest.questionSets.get': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), setId: s.setId } })),
  'guest.questionSets.answer': questionSetFixture('open', (s, ctx) => ({ params: { orgId: A(ctx), askId: s.askId }, body: { answer: 'given', words: 'Answered by B' } })),
  // REG-1: the open points of A's project, by B's members: 404, nothing added, decided or commented
  'specs.openPoints.list': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { state: 'all' } })),
  'specs.openPoints.get': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number } })),
  'specs.openPoints.create': openPointFixture((p, ctx) => ({
    params: { orgId: A(ctx), projectId: p.projectId },
    body: { title: 'Made by B', sides: [{ target: { kind: 'statement', statement: 'One by B' } }, { target: { kind: 'statement', statement: 'Two by B' } }] },
  })),
  'specs.openPoints.update': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { title: 'Renamed by B', updatedAt: p.updatedAt } })),
  'specs.openPoints.decide': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { outcome: 'decided', decision: 'Decided by B', reason: 'By B', updatedAt: p.updatedAt } })),
  // REG-4
  'specs.openPoints.restsOnIt': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number } })),
  'specs.openPoints.changes': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number } })),
  'specs.openPoints.followUp': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { itemId: crypto.randomUUID() } })),
  'specs.openPoints.keepQuestions': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { chatId: r.chatId } })),
  'specs.openPoints.log': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { updatedAt: p.updatedAt } })),
  'specs.openPoints.fileBug': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { updatedAt: p.updatedAt } })),
  'specs.openPoints.holdTest': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { updatedAt: p.updatedAt } })),
  'specs.openPoints.suggestWording': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number } })),
  'specs.openPoints.comment': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { body: 'B was here' } })),
  'specs.openPoints.link': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number }, body: { specId: crypto.randomUUID() } })),
  'specs.openPoints.unlink': openPointFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: p.number, linkId: p.linkId } })),
  // EDT-2: A's project, where A's owner suggested in a document
  'specs.suggestions.pendingDocuments': {
    setup: async (ctx) => {
      const s = await aSuggestion(ctx)
      const input = { params: { orgId: A(ctx), projectId: s.projectId } }
      return { input, ids: s.ids, mixed: underB(ctx, input) }
    },
  },
  // SPC-05: A's document and a thread on it.
  'specs.comments.listThreads': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, query: { status: 'all' } })),
  'specs.comments.createThread': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { anchor: { type: 'document' }, body: 'B was here' } })),
  'specs.comments.reply': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId }, body: { body: 'B was here' } })),
  'specs.comments.edit': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), commentId: c.commentId }, body: { body: 'B was here' } })),
  'specs.comments.delete': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), commentId: c.commentId } })),
  'specs.comments.resolve': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId } })),
  'specs.comments.reopen': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId } })),
  'specs.comments.setAudience': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId }, body: { membersOnly: true } })),
  'specs.comments.setKind': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId }, body: { kind: 'missing' } })),
  'specs.comments.counts': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.offers.take': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { threadIds: [c.threadId], accept: true } })),
  'specs.offers.takeBack': suggestionFixture((s, ctx, documentId) => ({ params: { orgId: A(ctx), documentId }, body: { suggestionIds: [s] } })),
  // PGE-6: a difference on a page of A: B's owner reads no alert of it, hides none and tells nobody of A
  'specs.alerts.get': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.documentId } })),
  'specs.alerts.answer': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.documentId, kind: 'difference' }, body: { answer: 'not_a_problem' } })),
  'specs.alerts.tell': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.documentId, kind: 'difference' } })),
  // RVW-5: a finding of A's document; B's owner sees no walk, starts none and writes nothing under the finding
  'specs.commentChecks.ask': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { threadIds: [c.threadId] } })),
  'specs.reviewWalk.get': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId } })),
  'specs.reviewWalk.start': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { write: 'none' } })),
  'specs.reviewWalk.answer': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { threadId: c.threadId, own: { text: 'B was here', change: 'insert' } } })),
  'specs.reviewWalk.skip': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { threadId: c.threadId } })),
  'specs.reviewWalk.ask': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId }, body: { threadId: c.threadId, userId: ctx.members.B.owner.userId } })),
  'specs.flags.decide': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.documentId, threadId: c.threadId }, body: { madeAt: '2026-12-30T10:00:00.000Z', n: 0, reason: 'B was here' } })),
  'specs.comments.markRead': commentFixture((c, ctx) => ({ params: { orgId: A(ctx), threadId: c.threadId } })),
  'specs.events.stream': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // SPC-08: A's project and a steering document of it; B's owner gets 404 and nothing is made or changed in A
  'specs.projectDocs.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projectDocs.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { kind: 'steering', name: 'made-by-b', title: 'Made by B' } })),
  'specs.projectDocs.starterSet': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.projectDocs.update': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d }, body: { title: 'Renamed by B' } })),
  'specs.projectDocs.delete': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.projectDocs.listDeleted': projectDocFixture((_d, ctx, p) => ({ params: { orgId: A(ctx), projectId: p }, query: { limit: '100' } }), { isDeleted: true }),
  'specs.projectDocs.restore': projectDocFixture((d, ctx, p) => ({ params: { orgId: A(ctx), projectId: p, documentId: d } }), { isDeleted: true }),
  // SSK-1: A's skills, and an Editor's delete of A's skill
  'specs.skills.list': skillFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId } })),
  'specs.skills.delete': skillFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId, documentId: d.id } })),
  // SSK-3.1: the built-in skills A's project lacks, adding one, and Update and Keep mine of A's copy
  'specs.skills.builtinList': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // EDT-8: A's project's skill ratings
  'specs.skills.ratings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: {} })),
  // LRN-2: how often the skills of A's project are used, and one of them
  // SHL-5: the six numbers of A's project, what they were counted from and its file, and those over A's projects
  'specs.results.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.results.rows': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, number: 'agreed' } })),
  'specs.results.file': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.results.org': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aSpecProject(ctx)).ids }) },
  'specs.results.orgFile': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aSpecProject(ctx)).ids }) },
  'specs.skills.uses': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.skills.usesOf': skillFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId, documentId: d.id } })),
  'specs.skills.addBuiltin': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { source: 'writing-rules/design' } })),
  'specs.skills.updateBuiltins': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { update: [], add: ['writing-rules/design'] } })),
  'specs.skills.updateBuiltin': builtinCopyFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId, documentId: d.id }, body: { revision: 1 } })),
  'specs.skills.keepBuiltin': builtinCopyFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId, documentId: d.id }, body: { version: 1 } })),
  // SSK-4: publishing A's skill, the Specs agent skills of A's library, adding one to A's project, and Update, Merge and
  // Keep mine of A's copy
  'specs.skills.publish': skillFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId, documentId: d.id } })),
  'specs.skills.libraryList': libraryCopyFixture((c, orgId) => ({ params: { orgId, projectId: c.projectId } })),
  'specs.skills.addFromLibrary': libraryCopyFixture((c, orgId) => ({ params: { orgId, projectId: c.projectId }, body: { skillId: c.skillId } })),
  'specs.skills.updateFromLibrary': libraryCopyFixture((c, orgId) => ({ params: { orgId, projectId: c.projectId, documentId: c.copyId }, body: { revision: 1 } })),
  'specs.skills.mergeLibrary': libraryCopyFixture((c, orgId) => ({ params: { orgId, projectId: c.projectId, documentId: c.copyId }, body: { version: 2 } })),
  'specs.skills.keepLibrary': libraryCopyFixture((c, orgId) => ({ params: { orgId, projectId: c.projectId, documentId: c.copyId }, body: { version: 2 } })),
  // DOC-1: A's spec's features and A's feature's changes; B setting A's feature on A's spec
  // DSI-1: the API contracts of A's spec and project, and changing, replacing, comparing and deleting A's contract
  'specs.contracts.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.contracts.ofProject': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.contracts.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { name: 'made-by-b.yaml' } })),
  'specs.contracts.update': contractFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d }, body: { name: 'renamed-by-b.yaml' } })),
  'specs.contracts.replace': contractFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d }, body: { text: 'openapi: 3.1.0 # by B', revision: 1 } })),
  'specs.contracts.delete': contractFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.contracts.compare': contractFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d }, query: { base: 'approved' } })),
  'specs.features.ofSpec': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), specId: f.specId } })),
  'specs.features.setForSpec': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), specId: f.specId }, body: { documentIds: [f.id] } })),
  'specs.features.changes': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.id } })),
  'specs.features.tree': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.features.numbers': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.features.next': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.id } })),
  'specs.mapFeatures.get': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.mapFeatures.about': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { feature: f.id } })),
  'specs.mapFeatures.place': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.id }, body: { add: ['name:orders'], version: 0 } })),
  'specs.featurePairs.list': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.featurePairs.join': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { featureId: f.id, specId: f.id } })),
  'specs.featurePairs.takeBack': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { joinId: f.id } })),
  'specs.features.connected': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.id } })),
  'specs.featureDesigns.list': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { featureId: f.id } })),
  'specs.featureDesigns.write': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { featureIds: [f.id] } })),
  // DGN-5: the name of the place is the one of its feature
  'specs.featureDesigns.place': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, name: f.name } })),
  'specs.featureDesigns.begin': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { featureId: f.id, text: 'A table for each card.' } })),
  'specs.designMap.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.designMap.marks': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { component: 'Checkout' } })),
  'specs.designMap.fromCode': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  'specs.designMap.change': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { what: 'box', name: 'Isolation service', kind: 'service' } })),
  'specs.connections.get': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { of: `feature:${f.id}` } })),
  'specs.connections.evidence': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { of: `feature:${f.id}` } })),
  'specs.connections.checkEvidence': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { sha256: 'a'.repeat(64) } })),
  // BIG-1: what of A's project may go, and deleting A's features
  'specs.room.mayGo': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.room.deleteFeatures': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { ids: [f.id] } })),
  'specs.features.move': featureFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.id }, body: { parentId: null } })),
  // IMP-3: the rules of A's feature and what A's spec does to them
  'specs.ruleWhy.get': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId, ruleId: c.ruleId } })),
  'specs.ruleWhy.ask': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId, ruleId: c.ruleId } })),
  'specs.secondLook.get': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId } })),
  'specs.secondLook.start': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId } })),
  'specs.secondLook.take': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId }, body: { jobId: c.changeId, as: 'suggestion', rules: [0] } })),
  'specs.ruleWhy.keep': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId, ruleId: c.ruleId }, body: { jobId: c.changeId } })),
  'specs.featureRules.list': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId } })),
  // RUL-2: nobody of another organisation confirms one, or takes that back
  'specs.featureRules.confirm': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId, ruleId: c.ruleId }, body: { text: 'The system shall keep the first secret rule of A.' } })),
  'specs.featureRules.unconfirm': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId, ruleId: c.ruleId } })),
  'specs.ruleChanges.list': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), specId: c.specId } })),
  'specs.ruleChanges.create': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), specId: c.specId }, body: { criterionId: '1.1', ruleId: c.ruleId, action: 'replace' } })),
  'specs.ruleChanges.update': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), specId: c.specId, changeId: c.changeId }, body: { reason: 'Written by B' } })),
  'specs.ruleChanges.delete': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), specId: c.specId, changeId: c.changeId } })),
  // KNW-6: what A's person said about their meetings, and their account there
  'specs.arrivals.get': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId } })),
  'specs.arrivals.series': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId, connectionId: m.connectionId } })),
  'specs.arrivals.choose': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId }, body: { kind: 'ask', connectionId: m.connectionId, isPrivate: false } })),
  'specs.arrivals.change': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId, choiceId: m.choiceId }, body: { outsideKnow: true } })),
  'specs.arrivals.stop': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId, choiceId: m.choiceId } })),
  'specs.arrivals.answer': arrivingMeetingFixture((m) => ({ params: { projectId: m.projectId, meetingId: m.meetingId }, body: { answer: 'take', everyoneKnows: true, outsideKnow: true } })),
  'specs.arrivals.signIn': arrivingMeetingFixture((m) => ({ params: { connectionId: m.connectionId } })),
  'specs.arrivals.disconnect': arrivingMeetingFixture((m) => ({ params: { connectionId: m.connectionId }, query: { files: 'delete' } })),
  // KNW-4: what was found in a meeting of A, reading it, and suggesting from it
  'specs.meetings.get': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId } })),
  'specs.meetings.read': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId }, body: { again: true } })),
  'specs.meetings.update': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId, pointId: m.pointId }, body: { ticked: false } })),
  'specs.meetings.suggest': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId }, body: { points: [m.pointId] } })),
  'specs.meetings.cases': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId }, body: { points: [m.pointId] } })),
  'specs.meetings.answer': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId, questionId: m.questionId }, body: { answer: 'chosen', choice: 0 } })),
  'specs.meetings.ask': meetingFixture((m, ctx) => ({ params: { orgId: A(ctx), projectId: m.projectId, fileId: m.fileId }, body: { questions: [m.questionId] } })),
  // RUL-3: the rules of A that were sent, to whom, and answering in the place of A's owner
  'specs.ruleChecks.progress': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.ruleChecks.areas': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.ruleChecks.rules': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.ruleChecks.mine': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.ruleChecks.send': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, body: { areas: [{ documentId: c.featureId, personIds: [c.userId] }] } })),
  'specs.ruleChecks.passOn': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, body: { from: c.userId, to: null } })),
  'specs.ruleChecks.answer': ruleCheckFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, checkId: c.checkId }, body: { answer: 'unknown' } })),
  // RUL-5
  'specs.expertInterviews.list': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.expertInterviews.start': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, body: { expertId: c.otherId, documentIds: [c.featureId] } })),
  'specs.expertInterviews.get': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId } })),
  'specs.expertInterviews.write': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId }, body: { updatedAt: new Date().toISOString(), expertId: c.expertId, questions: [{ question: 'And now?' }] } }), { state: 'draft' }),
  'specs.expertInterviews.state': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId }, body: { to: 'stopped' } })),
  'specs.expertInterviews.read': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId } })),
  'specs.expertInterviews.pass': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId, questionId: c.questionId }, body: { personId: c.otherId } }), { question: 'unknown' }),
  'specs.expertInterviews.place': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, interviewId: c.interviewId, statementId: c.statementId }, body: { leave: true } }), { statement: 'confirmed' }),
  'specs.expertQuestions.mine': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  'specs.expertQuestions.answer': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, questionId: c.questionId }, body: { answer: 'unknown' } })),
  'specs.expertQuestions.decide': expertFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId, statementId: c.statementId }, body: { answer: 'wrong' } })),
  // RUL-1: the rules of A's feature document cannot be numbered
  'specs.ruleIds.create': ruleChangeFixture((c, ctx) => ({ params: { orgId: A(ctx), documentId: c.featureId } })),
  // IMP-1: what a spec of another organisation touches, and having it looked at
  'specs.apiCallers.get': apiCallerFixture(({ documentId }) => ({ params: { documentId } })),
  'specs.apiCallers.look': apiCallerFixture(({ documentId }) => ({ params: { documentId }, body: {} })),
  // the file is text/csv, which the caller here does not send; the 404 comes before the file is read
  'specs.apiCallers.importLog': apiCallerFixture(({ documentId }) => ({ params: { documentId }, query: { name: 'by-b' } })),
  'specs.apiCallers.deleteLog': apiCallerFixture(({ documentId, logId }) => ({ params: { documentId, logId } })),
  'specs.apiCallers.add': apiCallerFixture(({ documentId }) => ({ params: { documentId }, body: A_CALLER })),
  'specs.apiCallers.change': apiCallerFixture(({ documentId, callerId }) => ({ params: { documentId, callerId }, body: A_CALLER })),
  'specs.apiCallers.remove': apiCallerFixture(({ documentId, callerId }) => ({ params: { documentId, callerId } })),
  'specs.apiCallers.setPlan': apiCallerFixture(({ documentId }) => ({ params: { documentId }, body: { version: '9.9', due: '2027-12-31', told: ['B'], changeIds: [] } })),
  'specs.apiCallers.deletePlan': apiCallerFixture(({ documentId }) => ({ params: { documentId } })),
  'specs.impact.apis': apiCallerFixture(({ specId }) => ({ params: { specId } })),
  'specs.impact.get': impactFixture(),
  'specs.impact.look': impactFixture({ names: [{ name: 'employees' }] }),
  'specs.impact.mark': impactFixture((reportId: string, key: string) => ({ reportId, keys: [key], mark: 'looked_at' })),
  // IMP-2: holding how the rules of another organisation's spec behave today
  'specs.impact.hold': impactFixture((reportId: string, key: string) => ({ reportId, rules: [{ key }] })),
  // IMP-6: another organisation's overlapping specs, and what was agreed about them
  'specs.overlaps.list': overlapFixture(null),
  'specs.overlaps.agree': overlapFixture({ how: 'Agreed by B', key: 'a'.repeat(64) }),
  'specs.overlaps.withdraw': overlapFixture(),
  // SGN-8: who stands in for whom in A, asked for a project of A
  'specs.deputies.list': deputyFixture((d, ctx) => ({ params: { orgId: A(ctx) }, query: { projectId: d.projectId } })),
  'specs.deputies.set': deputyFixture((d, ctx) => ({ params: { orgId: A(ctx) }, body: { userId: ctx.members.A.editor.userId, deputyUserId: ctx.members.A.admin.userId, from: '2030-01-01', until: '2030-01-02', timeZone: 'UTC', projectIds: [d.projectId] } }), { mixed: false }),
  'specs.deputies.change': deputyFixture((d, ctx) => ({ params: { orgId: A(ctx), deputyId: d.deputyId }, body: { projectIds: null } })),
  'specs.deputies.end': deputyFixture((d, ctx) => ({ params: { orgId: A(ctx), deputyId: d.deputyId } })),
  // SGN-5: another organisation's requests between projects answer not_found, on both sides
  'handover.org.people': handoverFixture((_f, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'handover.org.things': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), from: f.from }, query: { left: 'true' } })),
  'handover.org.passOn': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), from: f.from }, body: { groups: [{ kind: 'work_item', to: null }], left: true } }), { mixed: false }),
  'handover.project.people': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'handover.project.things': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, from: f.from }, query: { left: 'true' } })),
  'handover.project.passOn': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, from: f.from }, body: { groups: [{ kind: 'work_item', to: null }], left: true } })),
  'handover.requests.list': handoverFixture((_f, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'handover.requests.answer': handoverFixture((f, ctx) => ({ params: { orgId: A(ctx), requestId: f.requestId }, body: { accept: true } })),
  'specs.programmes.list': programmeFixture((_, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'specs.programmes.create': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Made by B', key: nextKey(), visibility: 'organisation' } }, ids: [] }),
  },
  'specs.programmes.get': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), programmeId: f.programmeId } })),
  'specs.programmes.addProject': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), programmeId: f.programmeId }, body: { projectId: f.projectId } }), { add: true }),
  'specs.programmes.removeProject': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), programmeId: f.programmeId, projectId: f.projectId } })),
  'specs.programmes.ofProject': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.programmes.publish': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), programmeId: f.programmeId, projectId: f.projectId }, body: { publishes: false } })),
  'specs.programmes.leave': programmeFixture((f, ctx) => ({ params: { orgId: A(ctx), programmeId: f.programmeId, projectId: f.projectId } })),
  // SGN-4.2: the releases of a programme of A, what its projects say of them, and its weekly pages
  'specs.programmeReleases.list': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId } })),
  'specs.programmeReleases.create': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId }, body: { name: 'Planned by B' } })),
  'specs.programmeReleases.get': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId } })),
  'specs.programmeReleases.update': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId }, body: { version: 1, name: 'Named by B' } })),
  'specs.programmeReleases.delete': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId } })),
  'specs.programmeReleases.leaveOut': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId, projectId: f.projectId }, body: { leftOut: true } })),
  'specs.programmeReleases.freeze': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId }, body: { version: 1 } })),
  'specs.programmeReleases.export': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, releaseId: f.releaseId } })),
  'specs.programmeReleases.ofProject': programmeReleaseFixture((f) => ({ params: { projectId: f.projectId } })),
  'specs.programmeReleases.name': programmeReleaseFixture((f) => ({ params: { projectId: f.projectId, releaseId: f.releaseId }, body: { projectReleaseId: f.ownReleaseId, readyVersion: 1 } })),
  'specs.programmeWeeks.list': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId } })),
  'specs.programmeWeeks.write': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId } })),
  'specs.programmeWeeks.get': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, weekId: f.weekId } })),
  'specs.programmeWeeks.edit': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, weekId: f.weekId }, body: { version: 1, markdown: '1 change by B.' } })),
  'specs.programmeWeeks.send': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, weekId: f.weekId }, body: { version: 1 } })),
  'specs.programmeWeeks.delete': programmeReleaseFixture((f) => ({ params: { programmeId: f.programmeId, weekId: f.weekId } })),
  'specs.projectRequests.list': projectRequestFixture('asked', undefined, { side: 'asked' }, false),
  'specs.projectRequests.create': projectRequestFixture('asked', (toProjectId) => ({ toProjectId, title: 'Sent by B', need: 'All of it', neededBy: '2099-01-01', item: 'BB-1' }), undefined, false),
  'specs.projectRequests.targets': projectRequestFixture('asked', undefined, { q: 'secret' }, false),
  'specs.projectRequests.settings': projectRequestFixture('received', () => ({ allowed: false, personId: null }), undefined, false),
  'specs.projectRequests.get': projectRequestFixture('received'),
  'specs.projectRequests.update': projectRequestFixture('asked', () => ({ version: 1, title: 'Written by B' })),
  'specs.projectRequests.withdraw': projectRequestFixture('asked', () => ({ version: 1 })),
  'specs.projectRequests.accept': projectRequestFixture('received', () => ({ version: 1, date: '2099-01-01' })),
  'specs.projectRequests.refuse': projectRequestFixture('received', () => ({ version: 1, reason: 'Refused by B' })),
  'specs.projectRequests.move': projectRequestFixture('received', () => ({ version: 1, date: '2099-01-01' })),
  // SGN-2: another organisation's guests, their invitations and what they may see; an invitation in the wrong hands says who it is from
  'specs.guests.list': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId } })),
  'specs.guests.invite': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId }, body: { email: uniqueEmail('taken', 'guests.test'), documentIds: [g.documentId], role: 'viewer' } })),
  'specs.guests.resend': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId, invitationId: g.invitationId } })),
  'specs.guests.revoke': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId, invitationId: g.invitationId } })),
  'specs.guests.updateGrant': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId, grantId: g.grantId }, body: { role: 'viewer' } })),
  'specs.guests.confirm': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId }, body: { grantIds: [g.grantId] } })),
  'specs.guests.endGrant': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), projectId: g.projectId, grantId: g.grantId } })),
  'guests.list': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) }, query: { limit: '100' } }), { mixed: false }),
  // under B's organisation A's guests are none: 200 with nobody ended (guests.integration.ts)
  'guests.end': guestFixture((g, ctx) => ({ params: { orgId: A(ctx) }, body: { guestIds: [g.guestId, g.invitationId] } }), { mixed: false }),
  'guests.settings': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'guests.updateSettings': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) }, body: { enabled: false, allowedDomains: [], allowWithSso: false } }), { mixed: false }),
  'guest.invitations.lookup': {
    exempt: 'authorised by the invitation token, a secret only the invited person gets; the titles are for the invited address alone (guests.integration.ts)',
  },
  'guest.invitations.accept': guestFixture((g) => ({ body: { token: g.token } }), { expect: 403 }),
  'guest.orgs': guestFixture(() => ({}), { expect: 200 }),
  'guest.documents.list': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'guest.documents.get': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), documentId: g.documentId } })),
  // the file of A is one that nobody made here, for B and for a guest of A
  'guest.evidence.check': guestFixture((_g, ctx) => ({ params: { orgId: A(ctx) }, query: { sha256: 'a'.repeat(64) } }), { mixed: false }),
  'guest.documents.approve': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), documentId: g.documentId }, body: { revision: 1 } })),
  'guest.documents.withdrawApproval': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), documentId: g.documentId } })),
  'guest.documents.sendBack': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), documentId: g.documentId }, body: { reason: 'Sent back by B' } })),
  // SGN-11: B's owner starts no signature of A's spec, reads, signs and cancels nobody's, and sees none of A's
  'specs.signing.start': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), specId: s.specId, phase: 'requirements' }, body: SIGNING_BY_B })),
  'guest.documents.startSigning': guestFixture((g, ctx) => ({ params: { orgId: A(ctx), documentId: g.documentId }, body: SIGNING_BY_B })),
  'specs.signing.get': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), signingId: s.requestId } })),
  'specs.signing.sign': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), signingId: s.requestId } })),
  'specs.signing.cancel': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), signingId: s.requestId } })),
  'specs.signatures.list': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId } })),
  'specs.signatures.check': signatureFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId, signatureId: s.signatureId } })),
  // RPO-8: another organisation's new code answers not_found, on every route
  'specs.newCode.list': newCodeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.newCode.leaveOut': newCodeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, folderId: f.folderId }, body: { reason: 'Left out by B' } })),
  'specs.newCode.putBack': newCodeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, folderId: f.folderId } }), true),
  'specs.newCode.link': newCodeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, folderId: f.folderId }, body: { documentId: f.documentIds[1] as string } })),
  'specs.newCode.settings': newCodeFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { weekly: false, alert: null } })),
  // RPO-14: another organisation's fixes on release branches answer not_found, on every route
  'specs.releaseFixes.list': releaseFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.releaseFixes.makeItem': releaseFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, fixId: f.fixId } })),
  'specs.releaseFixes.close': releaseFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, fixId: f.fixId }, body: { reason: 'Closed by B' } })),
  'specs.releaseFixes.open': releaseFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, fixId: f.fixId } }), true),
  // DFT-1: another organisation's differences between code and documents answer not_found, on every route
  'specs.differences.list': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { state: 'all', documentId: f.documentId } })),
  'specs.differences.counts': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.differences.overview': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { show: 'all' } })),
  'specs.differences.decideTogether': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { answer: 'code_wrong', differences: [{ number: Number(f.number) }] } })),
  'specs.differences.checks': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.differences.checksCost': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.differences.switchChecksOn': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { pullRequests: true, merges: true } })),
  'specs.differences.checksNotNow': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.differences.get': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number } })),
  'specs.differences.decide': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number }, body: { answer: 'not_a_difference', reason: 'Said by B' } })),
  'specs.differences.handOver': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number }, body: { userId: null } })),
  'specs.differences.lookedAfter': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.documentId } })),
  'specs.differences.lookAfter': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), documentId: f.documentId }, body: { userId: null } })),
  'specs.differences.reopen': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number } }), 'code_wrong'),
  'specs.differences.work': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number } }), 'code_wrong'),
  'specs.differences.takeTest': differenceFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId, number: f.number, testId: f.documentId } }), 'code_wrong'),
  // IMP-5: another organisation's urgent fixes answer not_found, on every route
  'specs.urgentFixes.list': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.urgentFixes.create': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { text: 'Recorded by B' } })),
  'specs.urgentFixes.export': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { quarter: '2026-Q4' } })),
  'specs.urgentFixes.settings': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { label: 'b-was-here', workingDays: 9, blockAt: null } })),
  'specs.urgentFixes.get': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), fixId: f.id } })),
  'specs.urgentFixes.update': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), fixId: f.id }, body: { version: 1, text: 'Written by B' } })),
  'specs.urgentFixes.draft': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), fixId: f.id }, body: { version: 1 } })),
  'specs.urgentFixes.close': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), fixId: f.id }, body: { as: 'withdrawn', version: 1, note: 'Closed by B' } })),
  'specs.urgentFixes.reopen': urgentFixFixture((f, ctx) => ({ params: { orgId: A(ctx), fixId: f.id }, body: { version: 1 } }), 'done'),
  // SPC-09: A's system design documents, and the links and backlinks of A's document
  // DOC-5: a project's templates (B gets 404 for A's project) and the organisation's (B's caller is not A's member)
  'specs.templates.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.templates.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, type: 'spec-requirements' } })),
  'specs.templates.put': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, type: 'spec-requirements' }, body: { markdown: '# Written by B' } })),
  'specs.templates.reset': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, type: 'spec-requirements' } })),
  'specs.writingStandard.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.writingStandard.put': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { requirementIds: 'stable', terminology: true, behaviourRules: true } })),
  'specs.orgTemplates.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'specs.orgTemplates.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), type: 'work-item' } }, ids: [] }) },
  'specs.orgTemplates.put': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), type: 'work-item' }, body: { markdown: 'Written by B' } }, ids: [] }) },
  'specs.orgTemplates.reset': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), type: 'work-item' } }, ids: [] }) },
  // DSI-4: a project's terms (B gets 404 for A's project) and the organisation's (B's caller is not A's member)
  'specs.terms.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.terms.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { term: 'customer', avoid: ['client'] } })),
  'specs.terms.update': termFixture((id, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, termId: id }, body: TERM_OF_B })),
  'specs.terms.delete': termFixture((id, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, termId: id } })),
  'specs.terms.meanings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // USE-5: the words of A's company map for the documents of A's project, and A's terms beside the map
  'specs.mapWords.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.mapWords.targets': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.terms.onMap': termFixture((id, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, termId: id }, body: { do: 'propose', revision: 1 } })),
  'specs.orgTerms.onMap': orgTermFixture((id, ctx) => ({ params: { orgId: A(ctx), termId: id }, body: { do: 'propose', revision: 1 } })),
  'specs.orgTerms.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'specs.orgTerms.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { term: 'customer' } }, ids: [] }) },
  'specs.orgTerms.update': orgTermFixture((id, ctx) => ({ params: { orgId: A(ctx), termId: id }, body: TERM_OF_B })),
  'specs.orgTerms.delete': orgTermFixture((id, ctx) => ({ params: { orgId: A(ctx), termId: id } })),
  // SCP-5: A's own entries of the quality targets (B's caller is not A's member)
  'specs.quality.list': qualityFixture((_id, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.quality.create': qualityFixture((_id, ctx) => ({ params: { orgId: A(ctx) }, body: { entry: QUALITY_ENTRY_OF_B } })),
  'specs.quality.put': qualityFixture((id, ctx) => ({ params: { orgId: A(ctx), entryId: id }, body: { revision: 1, hidden: true, entry: QUALITY_ENTRY_OF_B } })),
  'specs.quality.reset': qualityFixture((id, ctx) => ({ params: { orgId: A(ctx), entryId: id } })),
  // SCP-12: A's own topics (B's caller is not A's member), and what A's project says of the topics (B gets 404 for it)
  'specs.ownTopics.list': topicFixture((_at, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.ownTopics.create': topicFixture((_at, ctx) => ({ params: { orgId: A(ctx) }, body: { topic: TOPIC_OF_B } })),
  'specs.ownTopics.put': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), topicId: at.topicId }, body: { topic: TOPIC_OF_B, revision: 1 } })),
  'specs.ownTopics.delete': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), topicId: at.topicId } })),
  'specs.topics.get': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), projectId: at.projectId } })),
  'specs.topics.setSystems': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), projectId: at.projectId }, body: { systems: ['api'] } })),
  'specs.topics.exclude': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), projectId: at.projectId, topic: 'printing' }, body: { reason: 'Written by B' } })),
  'specs.topics.include': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), projectId: at.projectId, topic: 'printing' } })),
  'specs.topics.setPoint': topicFixture((at, ctx) => ({ params: { orgId: A(ctx), projectId: at.projectId, topic: 'printing' }, body: { point: 1 } })),
  // SCP-11: what A said about its requirements, and its plan (B gets 404 for A's project and document)
  'specs.scope.get': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { specId: p.specId } })),
  'specs.scope.set': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { documentId: p.documentId, anchor: '1', set: { saidBy: 'Written by B' }, was: { saidBy: 'A secret department' } } })),
  'specs.scope.setPlan': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { of: { specId: p.specId }, plan: { capacityDays: 1, until: null }, was: { capacityDays: 777, until: null } } })),
  'specs.scope.cut': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { action: 'undo', of: { specId: p.specId } } })),
  'specs.scope.setSettings': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { days: { S: 1, M: 2, L: 3 }, mustShare: 10 } })),
  'specs.scope.document': scopeFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId } })),
  // NXT-2: a question of A's chat that several models answered (404 for everybody but its person)
  'specs.severalAnswers.offer': severalAnswersFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { text: 'Written by B' } })),
  'specs.severalAnswers.get': severalAnswersFixture((p, ctx) => ({ params: { orgId: A(ctx), severalId: p.severalId } })),
  'specs.severalAnswers.again': severalAnswersFixture((p, ctx) => ({ params: { orgId: A(ctx), severalId: p.severalId }, body: {} })),
  // DPH-3: A's list of cases (B's caller is not A's member), its project's, and what A said about a requirement (B gets 404 for them)
  'specs.depthCheck.ofDocument': depthCheckFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId } })),
  'specs.depthCheck.start': depthCheckFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId }, body: {} })),
  'specs.depthCheck.get': depthCheckFixture((p, ctx) => ({ params: { orgId: A(ctx), checkId: p.checkId } })),
  'specs.depthCheck.stop': depthCheckFixture((p, ctx) => ({ params: { orgId: A(ctx), checkId: p.checkId }, body: {} })),
  'specs.depthCheck.again': depthCheckFixture((p, ctx) => ({ params: { orgId: A(ctx), checkId: p.checkId }, body: {} })),
  'specs.requirementCases.get': caseFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.requirementCases.put': caseFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { version: 'project:1', cases: [{ id: 'limits', on: false }] } })),
  'specs.requirementCases.reset': caseFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.orgRequirementCases.get': caseFixture((_p, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.orgRequirementCases.put': caseFixture((_p, ctx) => ({ params: { orgId: A(ctx) }, body: { version: 'organisation:1', cases: [{ id: 'limits', on: false }] } })),
  'specs.orgRequirementCases.reset': caseFixture((_p, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.caseStates.get': caseFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId } })),
  'specs.caseStates.put': caseFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId, caseId: 'limits' }, body: { requirement: { anchor: '1', title: 'A secret requirement' }, state: null, from: null } })),
  // SCP-14: the goals of A's project and what serves them (B gets 404 for A's project and document)
  'specs.goals.get': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.goals.requirements': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { view: 'open', goalId: p.goalId } })),
  'specs.goals.decide': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { action: 'unlink', linkIds: [p.linkId] } })),
  'specs.goals.explain': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, changeId: p.changeId }, body: { reason: 'Written by B', was: 'A secret reason' } })),
  'specs.goals.work': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.goals.decideWork': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { action: 'keep', items: [{ id: crypto.randomUUID(), version: 1 }] } })),
  'specs.goals.document': goalFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentId } })),
  // SCP-10: the variants of A's project (B gets 404 for it)
  'specs.variants.get': variantFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.variants.put': variantFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { dimensions: [{ name: 'Written by B', variants: [{ code: 'B', name: 'Written by B' }] }], version: 1 } })),
  'specs.variants.state': variantFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // SCP-1: A's list of demands, its sections and its demands
  'specs.demandLists.list': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.demandLists.create': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'Written by B', kind: 'tender', fileIds: [crypto.randomUUID()] } })),
  'specs.demandLists.get': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.demandLists.update': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { name: 'Written by B', revision: 1 } })),
  'specs.demandLists.delete': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.demandLists.setPeople': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { people: [ctx.members.B.owner.userId], revision: 1 } })),
  'specs.contractScope.list': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.contractScope.mark': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { items: [{ type: 'spec', id: crypto.randomUUID() }], mark: 'goodwill' } })),
  'specs.demandLists.newEdition': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { fileIds: [crypto.randomUUID()], revision: 1 } })),
  'specs.demandSections.list': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.demandSections.get': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, sectionId: at.sectionId } })),
  'specs.demandSections.read': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { sectionIds: [at.sectionId], take: 'none' } })),
  'specs.demands.list': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.demands.create': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { text: 'Written by B' } })),
  'specs.demands.update': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId }, body: { revision: 0, state: 'open', answer: 'Written by B' } })),
  'specs.demands.decide': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { decision: 'accept', demandIds: [at.demandId] } })),
  'specs.demands.changeMany': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { changes: [{ demandId: at.demandId, revision: 0, state: 'not_a_demand' }] } })),
  'specs.demandLinks.create': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId }, body: { documentId: p.documentIds[0]!, anchor: '1.1' } })),
  'specs.demandLinks.delete': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId, linkId: at.linkId } })),
  'specs.demandLinks.decide': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, body: { decision: 'accept', linkIds: [at.linkId] } })),
  // SCP-7: the controls of a regulation: in A's project, with a proof, and in the lists of A's organisation
  'specs.controls.list': controlFixture(false, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.controls.check': controlFixture(false, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId } })),
  'specs.controlProofs.create': controlFixture(false, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId }, body: { kind: 'link', title: 'From B', url: 'https://b.example.com/', goodUntil: '2099-01-01' } })),
  'specs.controlProofs.update': controlFixture(false, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId, proofId: at.proofId }, body: { revision: 1, title: 'From B' } })),
  'specs.controlProofs.delete': controlFixture(false, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId, demandId: at.demandId, proofId: at.proofId } })),
  'specs.controlLists.use': controlFixture(true, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { listId: at.listId } })),
  'specs.controlLists.leave': controlFixture(true, (at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.controlLists.list': controlFixture(true, (_at, _p, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.controlLists.create': controlFixture(true, (_at, _p, ctx) => ({ params: { orgId: A(ctx) }, body: { name: 'From B', kind: 'regulation', fileIds: [] } })),
  'specs.controlLists.delete': controlFixture(true, (at, _p, ctx) => ({ params: { orgId: A(ctx), listId: at.listId } })),
  'specs.controlLists.controls': controlFixture(true, (at, _p, ctx) => ({ params: { orgId: A(ctx), listId: at.listId } })),
  'specs.demandLists.exportCsv': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId } })),
  'specs.demandLists.workbook': demandFixture((at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId }, query: { fileId: at.fileId } })),
  'specs.demandLists.fillWorkbook': demandFixture((at, p, ctx) => ({
    params: { orgId: A(ctx), projectId: p.projectId, listId: at.listId },
    body: { fileId: at.fileId, sheets: [{ name: 'Demands', columns: { state: 1, answer: 2, requirement: null, reason: null } }], words: { open: '', met: 'Yes', partly_met: 'Partly', refused: 'No', not_a_demand: '' } },
  })),
  'specs.demandRequirements.search': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { q: 'secret' } })),
  'specs.documentDemands.list': demandFixture((_at, p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0]! } })),
  // SGN-1: A's approval templates (B's caller is not A's member) and the one A's project starts new specs with
  'specs.approvalTemplates.list': approvalTemplateFixture((_id, ctx) => ({ params: { orgId: A(ctx) } })),
  'specs.approvalTemplates.create': approvalTemplateFixture((_id, ctx) => ({ params: { orgId: A(ctx) }, body: { name: 'Written by B', policy: DEFAULT_APPROVAL_POLICY } })),
  'specs.approvalTemplates.update': approvalTemplateFixture((id, ctx) => ({ params: { orgId: A(ctx), templateId: id }, body: { name: 'Written by B' } })),
  'specs.approvalTemplates.delete': approvalTemplateFixture((id, ctx) => ({ params: { orgId: A(ctx), templateId: id } })),
  'specs.approvalDefault.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.approvalDefault.put': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { templateId: null } })),
  'specs.designDocs.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.designDocs.links': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.designDocs.backlinks': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.designDocs.check': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  // RPO-10: the release A's document is about
  'specs.designDocs.setRelease': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d }, body: { releaseId: null } })),
  'specs.designDocs.paths': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string }, query: { q: 'todo' } }), { repository: true }),
  // RPO-1: A's missing links looked up in A's other repositories
  'specs.designDocs.elsewhere': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  // DOC-4: the mentions of A's document, where an item of A's project is mentioned, and what `@` offers in it
  'specs.designDocs.mentions': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.designDocs.mentionedIn': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { kind: 'work_item', ref: 'NEX-1' } })),
  'specs.designDocs.mentionTargets': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { q: 'a' } })),
  // DOC-3: the component registry and the design categories of A's project.
  'specs.designDocs.components': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.designDocs.component': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, name: 'BillingService' } })),
  'specs.designCategories.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.designCategories.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'Integrations', startingText: '## Systems' } })),
  'specs.designCategories.update': designCategoryFixture((id, ctx) => ({ params: { orgId: A(ctx), categoryId: id }, body: { name: 'Renamed' } })),
  'specs.designCategories.delete': designCategoryFixture((id, ctx) => ({ params: { orgId: A(ctx), categoryId: id } })),
  // BRN-2: the code coverage of A's project, which has a connected repository
  'specs.designDocs.coverage': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  // CIX-1: the files of A's repository that are not counted
  'specs.designDocs.coverageLeftOut': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { repositoryId: p.connectionId as string, reason: 'unknown_type' } }), { repository: true }),
  // CIX-5: the folder choices of A's repository; B's owner gets 404 and changes none
  'specs.codeAreas.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.codeAreas.set': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string }, body: { folders: ['src'], previous: [] } }), { repository: true }),
  'specs.codePage.set': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string }, body: { codePage: 'ibm273' } }), { repository: true }),
  'specs.codeRules.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.codeRules.set': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string }, body: { folder: 'src', choice: 'leave_out' } }), { repository: true }),
  'specs.codeRules.noteSeen': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string } }), { repository: true }),
  // RPO-12: the owners of A's code; B's owner reads none, has no file read again and says of nobody who they are
  'specs.codeOwners.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  'specs.codeOwners.read': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.codeOwners.setPeople': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { owner: '@acme/billing', userIds: [], previous: [] } }), { repository: true }),
  'specs.codeOwners.ofSpec': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } }), { repository: true }),
  // DBR-4: what uses a table in A's repository; B's owner is not answered and starts no machine
  'specs.codeUses.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { repository: p.connectionId as string, symbol: 'orders' } }), { repository: true }),
  'specs.codeUses.start': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  // SAG-01: agent jobs on A's spec documents.
  'specs.agentJobs.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { kind: 'draft', target: 'requirements', specId: p.specId } })),
  'specs.agentJobs.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '20' } })),
  'specs.agentJobs.readiness': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.agentJobs.get': agentJobFixture((j, ctx) => ({ params: { orgId: A(ctx), jobId: j } })),
  'specs.agentJobs.cancel': agentJobFixture((j, ctx) => ({ params: { orgId: A(ctx), jobId: j } })),
  'specs.agentChats.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '20' } })),
  // AGT-7: another organisation's project is not found for its models
  // with a connection to tell of: a guest is not told its name
  'specs.agentModels.list': {
    setup: async (ctx) => {
      const [p, connection] = [await aSpecProject(ctx), await aAiConnection(ctx, ['deepseek-chat'])]
      const input = { params: { orgId: A(ctx), projectId: p.projectId } }
      return { input, ids: [...p.ids, connection.slug], mixed: underB(ctx, input) }
    },
  },
  'specs.modelWords.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.agentChats.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { context: { documentId: p.documentIds[0] } } })),
  'specs.agentChats.get': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.pageTakes.create': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { of: { chatId: r.chatId }, pages: [{ messageId: r.messageId, proposalId: 'p2' }] } })),
  'specs.pageTakes.get': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, takeId: r.takeId } })),
  'specs.pageTakes.again': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, takeId: r.takeId }, body: {} })),
  'specs.pageTakes.undo': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, takeId: r.takeId }, body: {} })),
  'specs.sentPages.list': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.sentPages.people': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.sentPages.send': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { to: ctx.members.A.editor.userId, pages: [{ messageId: r.messageId, proposalId: 'p2' }] } })),
  'specs.sentPages.get': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, messageId: r.messageId, proposalId: 'p3' } })),
  'specs.sentPages.take': pageTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId, messageId: r.messageId, proposalId: 'p3' }, body: {} })),
  'specs.pagesToTake.ofChat': pageToTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, query: { messageId: r.messageId } })),
  'specs.pagesToTake.get': pageToTakeFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId, proposalId: 'p2' } })),
  'specs.agentChats.events': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.send': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, body: { text: 'Which requirement covers the lockout timer?' } })),
  'specs.agentChats.cancel': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.delete': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  // AGT-9: another organisation's chat (and its message) is not found for Remove from the queue
  'specs.agentChats.removeQueued': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId } })),
  // TIM-4: nor for other words for a question that waits in line
  'specs.agentChats.changeWaiting': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId }, body: { text: 'Taken over', was: 'x' } })),
  // AGT-5: another organisation's chat is not found for Rename, Pin, Archive, the read mark and the download
  'specs.agentChats.update': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, body: { title: 'Taken over', pinned: true } })),
  'specs.agentChats.memory': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.goOn': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.correctSummary': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, body: { text: 'Taken over' } })),
  'specs.agentChats.read': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.export': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.apply': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId }, body: { proposalId: 'p1' } })),
  'specs.agentChats.takeBack': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId }, body: { proposalId: 'p1' } })),
  // AGT-6: A's chat and where it is shared, Share on an item of A, and an item's shared chats (B: 404 alike)
  'specs.agentChats.shares': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.share': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, body: { item: 'NEX-1' } })),
  'specs.agentChats.itemShares': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  'specs.agentChats.itemShare': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key, shareId: crypto.randomUUID() } })),
  'specs.agentChats.unshare': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key, shareId: crypto.randomUUID() } })),
  'specs.agentChats.changes': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  // LIV-1: the steps of an answer of A's chat
  'specs.agentChats.steps': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId }, query: { limit: '20' } })),
  // SOU-2: the flags that wait with a page of A's chat
  'specs.flags.proposed': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId, messageId: r.messageId, proposalId: 'p1' } })),
  // LIV-3: a helper of an answer of A's chat
  'specs.agentChats.helper': agentChatHelperFixture(),
  'specs.agentChats.stopHelper': agentChatHelperFixture(),
  'specs.agentChats.decideChanges': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId }, body: { decision: 'accept' } })),
  // AGT-4.2: the files of A's chat; B's owner gets 404, uploads nothing into A's chat and reads or deletes none of A's files
  'specs.agentChats.createAttachment': agentChatFixture((r, ctx) => ({
    params: { orgId: A(ctx), chatId: r.chatId },
    body: { name: 'b.png', contentType: 'image/png', sizeBytes: 1024, sha256: createHash('sha256').update('b').digest('hex') },
  })),
  'specs.agentChats.attachments': agentChatFixture((r, ctx) => ({ params: { orgId: A(ctx), chatId: r.chatId } })),
  'specs.agentChats.attachment': agentChatAttachmentFixture(),
  'specs.agentChats.deleteAttachment': agentChatAttachmentFixture(),
  'specs.agentChats.readAttachment': agentChatAttachmentFixture(),
  // DPH-8: a page of A's attached PDF, as a picture
  'specs.agentChats.attachmentPage': agentChatAttachmentFixture({ page: 1 }),
  'specs.statusProposals.list': statusProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), jobId: r.jobId } })),
  'specs.statusProposals.accept': statusProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), proposalId: r.proposalId } })),
  'specs.statusProposals.reject': statusProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), proposalId: r.proposalId } })),
  'specs.statusProposals.acceptAll': statusProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), jobId: r.jobId } })),
  // SPC-08: the checks of A's spec and of A's steering document; B's owner gets 404 and no text of A
  'specs.checks.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.document.checks': projectDocFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d } })),
  'specs.traceability.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  // SPC-07: approvals of A's spec; B's owner gets 404 and nothing is approved, reopened, asked or changed in A
  'specs.approvals.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.approvals.candidates': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.approvals.updatePolicy': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { required: 1 } })),
  'specs.phases.approve': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' }, body: { revision: 1 } })),
  'specs.phases.withdrawApproval': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' } })),
  'specs.phases.finish': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' } })),
  'specs.phases.reopen': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' }, body: { reason: 'Reopened by B' } })),
  'specs.phases.sendBack': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' }, body: { reason: 'Sent back by B' } })),
  'specs.phases.requestReview': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, phase: 'requirements' }, body: { userIds: [ctx.members.A.owner.userId] } })),
  // RPL-2: the rehearsals of A's spec; B's owner gets 404 and enters or deletes nothing in A
  'specs.rehearsals.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.rehearsals.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { heldOn: '2026-12-01', records: 1, durationSeconds: 1, checks: [{ name: 'Entered by B', old: '1', new: '1' }] } })),
  'specs.rehearsals.delete': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId, rehearsalId: '01a2273d-97a2-7000-9e62-918f72541c9c' } })),
  // SPC-10: work items of A's project, named by key (or by A's project); B's owner gets 404 and nothing is made or changed in A
  'specs.workItems.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '20' } })),
  'specs.workItems.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { title: 'Made by B' } })),
  'specs.workItems.get': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, query: { include: 'brief' } })),
  'specs.workItems.update': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { version: 1, title: 'Renamed by B' } })),
  'specs.workItems.cancel': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: {} })),
  'specs.workItems.restore': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: {} })),
  'specs.workItems.delete': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.otherKey } })),
  'specs.workItems.addDependency': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { waitsFor: i.otherKey } })),
  'specs.workItems.removeDependency': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.otherKey, otherKey: i.key } })),
  'specs.workItems.addLink': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { kind: 'thread', workspaceId: crypto.randomUUID(), threadId: crypto.randomUUID() } })),
  'specs.workItems.removeLink': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key, linkId: i.linkId } })),
  'specs.workItems.tick': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { line: { criterion: null, text: 'Ticked by B' }, ticked: true } })),
  'specs.workItems.stillFits': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { key: 'k' } })),
  'specs.workItems.events': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, query: { limit: '20' } })),
  // WI-3: the Context of A's item, a link to A's document, and the picker's targets of A's project
  'specs.workItems.context': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  'specs.workItems.addContext': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.otherKey }, body: { kind: 'document', targetId: i.documentId } })),
  'specs.workItems.removeContext': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key, linkId: i.contextLinkId } })),
  'specs.workItems.contextTargets': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, query: { kind: 'document' } })),
  // WI-4: A's project's own statuses, read, replaced or reset by B's members: 404
  'specs.workItemStatuses.list': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId } })),
  'specs.workItemStatuses.replace': workItemFixture((i, ctx) => ({
    params: { orgId: A(ctx), projectId: i.projectId },
    body: {
      statuses: (['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const).map((category, n) => ({ name: `B ${category}`, category, ...(n === 0 ? { isDefault: true } : {}) })),
    },
  })),
  'specs.workItemStatuses.reset': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId } })),
  'specs.workItems.comments': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, query: { limit: '20' } })),
  'specs.workItems.comment': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { body: 'B was here' } })),
  'specs.workItems.generate': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.workItems.plan': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.workItems.planTickets': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.workItems.makePlanTickets': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { trackerId: crypto.randomUUID(), types: { epic: '10000', story: '10001', task: '10002' } } })),
  'specs.workItems.planTicketFields': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, query: { trackerId: crypto.randomUUID(), epic: '10000' } })),
  'specs.workItems.epics': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  // SPC-12: pull requests that follow work items
  'specs.workItems.ticketTargets': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  'specs.workItems.ticketFields': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, query: { trackerId: crypto.randomUUID(), typeId: '10001' } })),
  'specs.workItems.makeTicket': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { trackerId: crypto.randomUUID(), typeId: '10001' } })),
  'specs.workItems.retryTicket': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  'specs.workItems.pullRequests': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  // SPC-11. The query routes name A's project (or only A's organisation: "My work" and its views); the others A's
  // item, phase or view.
  'specs.workItems.groups': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { groupBy: 'status' } })),
  'specs.workItems.export': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { columns: 'key,title,status' } })),
  'specs.workItems.next': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, query: { tz: 'Europe/Berlin' } })),
  'specs.programWork.get': programWorkFixture(),
  'specs.programWork.takeBack': programWorkFixture({ until: '2099-01-01T00:00:00.000Z' }),
  'specs.workItems.bulk': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, body: { items: [{ key: i.key, version: 1 }], set: { priority: 'urgent' } } })),
  'specs.workItems.move': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key }, body: { version: 1, after: i.otherKey, status: 'in_review' } })),
  'specs.workItems.myWork': {
    setup: async (ctx) => {
      const i = await aWorkItem(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { assignee: 'none', limit: '100' } }, ids: i.ids }
    },
  },
  'specs.views.list': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), projectId: v.projectId } })),
  'specs.views.create': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), projectId: v.projectId }, body: { name: 'Saved by B', kind: 'table', query: {}, shared: true } })),
  'specs.views.myWorkList': {
    setup: async (ctx) => {
      const v = await aViewAndPhase(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: v.ids }
    },
  },
  'specs.views.myWorkCreate': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Saved by B', kind: 'table', query: {} } }, ids: [] }),
  },
  'specs.views.update': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), viewId: v.viewId }, body: { name: 'Renamed by B', shared: false } })),
  'specs.views.delete': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), viewId: v.viewId } })),
  // SAG-02: knowledge files of A's organisation and project; B's owner gets 404, never a file, and adds nothing
  'specs.knowledge.org.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aKnowledgeFile(ctx)).ids }) },
  'specs.knowledge.org.upload': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: KNOWLEDGE_UPLOAD_BODY }, ids: [] }) },
  'specs.knowledge.org.added': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { since: '2026-01-01T00:00:00.000Z' } }, ids: (await aKnowledgeFile(ctx)).ids }) },
  'specs.knowledge.org.checkFiles': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: KNOWLEDGE_UPLOAD_BODY }, ids: [] }) },
  'specs.knowledge.org.createNote': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'note-by-b.md', markdown: '# Added by B' } }, ids: [] }) },
  'specs.knowledge.project.list': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId } })),
  'specs.knowledge.project.upload': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: KNOWLEDGE_UPLOAD_BODY })),
  'specs.knowledge.project.added': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { since: '2026-01-01T00:00:00.000Z' } })),
  'specs.knowledge.project.checkFiles': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: KNOWLEDGE_UPLOAD_BODY })),
  'specs.knowledge.project.createNote': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { name: 'note-by-b.md', markdown: '# Added by B' } })),
  'specs.search.query': {
    // SPC-14: A's spec, indexed, found by A for "secret"; B gets 404 for A's organisation, and for A's project under B
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      await ctx.world.t.db.withOrg(A(ctx), (tx) => indexSpec(tx, p.specId), { userId: ctx.members.A.owner.userId })
      const input = { params: { orgId: A(ctx) }, query: { q: 'secret', projectId: p.projectId } }
      return { input, ids: p.ids, mixed: underB(ctx, input) }
    },
  },
  'specs.search.everywhere': {
    // EAS-5: the same with the messages and the files
    setup: async (ctx) => {
      const p = await aSpecProject(ctx)
      await ctx.world.t.db.withOrg(A(ctx), (tx) => indexSpec(tx, p.specId), { userId: ctx.members.A.owner.userId })
      const input = { params: { orgId: A(ctx) }, query: { q: 'secret', projectId: p.projectId } }
      return { input, ids: p.ids, mixed: underB(ctx, input) }
    },
  },
  'specs.search.code': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { q: 'secret' } }), { repository: true }),
  'specs.knowledge.search': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId }, query: { q: 'secret' } })),
  'specs.knowledge.get': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.text': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.quotes': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.update': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { name: 'renamed-by-b.md' } })),
  'specs.knowledge.delete': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.personalData.get': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.personalData.examples': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.personalData.decide': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { decision: 'discard', version: 1 } })),
  // DRD-8: the pictures in A's file, and a description written into it
  'specs.knowledge.pictures.list': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.pictures.describe': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.pictures.view': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, key: 'a'.repeat(32) } })),
  'specs.knowledge.pictures.confirm': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, key: 'a'.repeat(32) }, body: { text: 'Written by B' } })),
  'specs.knowledge.pictures.forget': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, key: 'a'.repeat(32) } })),
  // DRD-5: the scanned pages of A's file, and a correction of one
  // DRD-14: B's file is no transcript; A's rows are looked for in every answer
  'specs.knowledge.speakers.list': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.speakers.name': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { version: 1, names: [{ label: 'Speaker 1', name: 'Written by B' }] } })),
  'specs.knowledge.recording.download': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.recording.delete': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.pages.list': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.pages.get': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, page: '1' } })),
  'specs.knowledge.pages.correct': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, page: '1' }, body: { version: 1, revision: 0, text: 'Written by B' } })),
  // REG-2: the near-copies of A's files, and which of them counts
  'specs.knowledge.org.copies.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aKnowledgeFile(ctx)).ids }) },
  'specs.knowledge.project.copies.list': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId } })),
  'specs.knowledge.copies.compare': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, otherId: f.fileId } })),
  'specs.knowledge.versions.compare': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, version: '1' } })),
  'specs.knowledge.copies.decide': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { decision: 'counts' } })),
  'specs.knowledge.state.set': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { state: 'draft' } })),
  'specs.knowledge.trust.set': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { level: 'conversation' } })),
  // SRC-15: A's confidentiality labels, their rules, and the label of A's file
  'specs.knowledgeLabels.list': knowledgeLabelFixture((l, orgId) => ({ params: { orgId } })),
  'specs.knowledgeLabels.create': knowledgeLabelFixture((l, orgId) => ({ params: { orgId }, body: { name: 'Made by B', origin: 'own', rule: 'allow' } })),
  'specs.knowledgeLabels.update': knowledgeLabelFixture((l, orgId) => ({ params: { orgId, labelId: l.labelId }, body: { rule: 'allow' } }), true),
  'specs.knowledgeLabels.delete': knowledgeLabelFixture((l, orgId) => ({ params: { orgId, labelId: l.labelId } }), true),
  'specs.knowledgeLabels.settings': knowledgeLabelFixture((l, orgId) => ({ params: { orgId }, body: { defaultRule: 'allow' } })),
  'specs.knowledgeLabels.setOnFile': knowledgeLabelFixture((l, orgId) => ({ params: { orgId, fileId: l.fileId }, body: { labelId: l.labelId } }), true),
  'specs.knowledge.owner.set': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { owner: { label: 'Named by B' } } })),
  'specs.knowledge.validity.set': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { validity: { from: null, to: '2027-06-30' } } })),
  'specs.knowledge.withdrawal.set': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { withdrawn: { reason: 'archived' } } })),
  'specs.knowledge.retry': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.unlock': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { version: 1, password: 'tried-by-b' } })),
  'specs.knowledge.download': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, version: '1' } })),
  'specs.knowledge.preview': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId, version: '1' } })),
  'specs.knowledge.document': knowledgeNoteFixture((note, orgId) => ({ params: { orgId, fileId: note.fileId } })),
  'specs.knowledge.note': knowledgeNoteFixture((note, orgId) => ({ params: { orgId, documentId: note.documentId } })),
  // KNW-3: a private area is of who asks, so B's people reach neither A's project, nor its files, by it
  'specs.knowledge.private.get': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId } })),
  'specs.knowledge.private.open': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId } })),
  'specs.knowledge.private.publish': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId }, body: { to: { kind: 'knowledge' }, name: 'published-by-b.md' } })),
  'specs.knowledge.private.keep': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledge.private.copy': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId }, body: { fileId: f.fileId } })),
  // KB-2: A's folders; B's members get 404 (also under B's organisation with A's ids), and nothing of A changes
  'specs.knowledge.org.folders.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: await anOrgKnowledgeFolder(ctx) }) },
  'specs.knowledge.org.folders.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Made by B' } }, ids: [] }) },
  'specs.knowledge.project.folders.list': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId } })),
  'specs.knowledge.project.folders.create': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId }, body: { name: 'Made by B', parentId: f.folderId } })),
  'specs.knowledge.folders.update': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, folderId: f.folderId }, body: { name: 'Renamed by B' } })),
  'specs.knowledge.folders.delete': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, folderId: f.folderId } })),
  // KNW-2: the tree of A's knowledge; `mixed` names A's place, folder and file under B's organisation
  'specs.knowledge.tree.level': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, query: { in: f.folderId } })),
  'specs.knowledge.tree.createPage': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, body: { name: 'Made by B', markdown: '# By B', under: { folderId: f.folderId } } })),
  'specs.knowledge.tree.write': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId, folderId: f.folderId }, body: { markdown: '# By B' } })),
  'specs.knowledge.tree.move': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, body: { item: { fileId: f.fileId }, under: null } })),
  'specs.knowledge.tree.copy': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, body: { item: { folderId: f.folderId }, under: null } })),
  'specs.knowledge.tree.inside': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, query: { folderId: f.folderId } })),
  'specs.knowledge.tree.deleted': knowledgeDeletionFixture((d, orgId) => ({ params: { orgId, placeId: d.projectId } })),
  'specs.knowledge.tree.delete': knowledgeFolderFixture((f, orgId) => ({ params: { orgId, placeId: f.projectId }, body: { item: { fileId: f.fileId }, counts: { pages: 0, files: 1, folders: 0 } } })),
  'specs.knowledge.tree.restore': knowledgeDeletionFixture((d, orgId) => ({ params: { orgId, placeId: d.projectId, deletionId: d.deletionId }, body: {} })),
  'specs.knowledge.tree.purge': knowledgeDeletionFixture((d, orgId) => ({ params: { orgId, placeId: d.projectId, deletionId: d.deletionId } })),
  // SRC-1: sources of A's project and of A's own files; B's owner (and B's tokens) get 404 and change nothing
  'specs.knowledge.completeUpload': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, fileId: s.fileId, version: '1' } })),
  'specs.knowledge.org.sources.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aKnowledgeSource(ctx, true)).ids }) },
  'specs.knowledge.org.sources.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Made by B' } }, ids: [] }) },
  'specs.knowledge.project.sources.list': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, projectId: s.projectId } })),
  'specs.knowledge.project.sources.create': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, projectId: s.projectId }, body: { name: 'Made by B' } })),
  'specs.knowledge.sources.update': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId }, body: { name: 'Renamed by B' } })),
  'specs.knowledge.sources.delete': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId } })),
  // SRC-2: another organisation's connection is a 404 before its document system is called
  'specs.knowledgeConnections.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aDocumentConnection(ctx)).ids }) },
  'specs.knowledgeConnections.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { kind: 'sharepoint', name: 'Intruder', tenant: 'fabrikam.onmicrosoft.test', clientId: '7c1d5f0e-0000-4000-a000-000000000009', credential: { secret: 'intruder-secret' }, places: [] } },
      ids: [],
    }),
  },
  'specs.knowledgeConnections.get': documentConnectionFixture(),
  'specs.knowledgeConnections.update': documentConnectionFixture({ body: { name: 'Taken over' } }),
  'specs.knowledgeConnections.delete': documentConnectionFixture({ query: { copies: 'delete' } }),
  'specs.knowledgeConnections.check': documentConnectionFixture(),
  'specs.knowledgeConnections.setCredential': documentConnectionFixture({ body: { credential: { secret: 'intruder-secret' } } }),
  'specs.knowledgeConnections.pause': documentConnectionFixture(),
  'specs.knowledgeConnections.resume': documentConnectionFixture(),
  'specs.knowledgeConnections.lookAfter': documentConnectionFixture(),
  // SRC-10: another organisation's relay is not paired anew from here
  'specs.knowledgeConnections.pairingCode': documentConnectionFixture(),
  'specs.knowledgeConnections.places': documentConnectionFixture({ query: { kind: 'space' } }),
  'specs.knowledgeConnections.findPlace': documentConnectionFixture({ body: { address: 'https://a-secret-tenant.sharepoint.test/sites/taken' } }),
  'specs.knowledgeConnections.createSource': documentConnectionFixture({ body: { projectId: null, choice: { space: 'HANDBOOK' } } }),
  'specs.knowledgeConnections.choice': startedSourceFixture(),
  'specs.knowledgeConnections.recount': startedSourceFixture({ body: { filters: { maxBytes: 1024 } } }),
  'specs.knowledgeConnections.discard': countedSourceFixture(),
  'specs.knowledgeConnections.preview': countedSourceFixture(),
  'specs.knowledgeConnections.start': countedSourceFixture({ body: {} }),
  // SRC-6: who reads what A's source copies, and the names of the files nobody reads
  'specs.knowledgeConnections.readers.get': countedSourceFixture(),
  'specs.knowledgeConnections.readers.set': countedSourceFixture({ body: { rule: 'everyone', confirmed: true } }),
  'specs.knowledgeConnections.originals.set': countedSourceFixture({ body: { originals: 'at_source' } }),
  'specs.knowledgeConnections.closedFiles': countedSourceFixture(),
  // of a source with a file that nobody can read: the answer of A names both the source and its project
  'specs.knowledgeConnections.unreadFiles': {
    setup: async (ctx) => {
      const k = await aKnowledgeSource(ctx)
      const c = await aDocumentConnection(ctx)
      await ctx.world.t.admin`update knowledge_sources set kind = 'confluence_cloud', connection_id = ${c.id} where id = ${k.sourceId}`
      await ctx.world.t.admin`update knowledge_files set access_state = 'unknown', access_reason = 'no_right' where source_id = ${k.sourceId}`
      return { input: { params: { orgId: A(ctx) } }, ids: k.ids }
    },
  },
  'specs.knowledgeConnections.states.get': documentConnectionFixture(),
  'specs.knowledgeConnections.owner.set': documentConnectionFixture({ body: { column: 'DocumentOwner' } }),
  'specs.knowledgeConnections.validity.set': documentConnectionFixture({ body: { columns: { from: 'ValidFrom', to: null } } }),
  'specs.knowledgeConnections.states.set': documentConnectionFixture({ body: { words: [{ word: 'Pending', meaning: 'valid' }] } }),
  // SRC-8: the projects of A's source, and what a project of A asks for
  'specs.knowledgeShared.projects.get': sharedSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId } })),
  'specs.knowledgeShared.projects.change': sharedSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId }, body: { only: false } })),
  'specs.knowledgeShared.asks': { setup: async (ctx) => { const { input, ids } = await sharedSourceFixture((_s, orgId) => ({ params: { orgId } })).setup!(ctx); return { input, ids } } },
  'specs.knowledgeShared.ask': sharedSourceFixture((s, orgId) => ({ params: { orgId, projectId: s.projectId }, body: { note: 'the policies' } })),
  // SRC-13: the address of A's project for forwarded emails
  'specs.knowledgeMail.get': mailAddressFixture(),
  'specs.knowledgeMail.make': mailAddressFixture({ body: {} }),
  'specs.knowledgeMail.remove': mailAddressFixture(),
  'specs.knowledgeShared.dropAsk': sharedSourceFixture((s, orgId) => ({ params: { orgId, projectId: s.projectId } })),
  // SRC-19: A's file, which a member of B wants gone, and the report of what A removed
  'specs.knowledgeRemovals.preview': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledgeRemovals.create': knowledgeFixture((f, orgId) => ({ params: { orgId, fileId: f.fileId } })),
  'specs.knowledgeRemovals.get': removalFixture((r, orgId) => ({ params: { orgId, removalId: r.removalId } })),
  'specs.knowledgeRemovals.list': { setup: async (ctx) => { const { input, ids } = await removalFixture((_r, orgId) => ({ params: { orgId } })).setup!(ctx); return { input, ids } } },
  'specs.knowledge.sources.sync': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId } }), true),
  'specs.knowledge.sources.notCopied': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId } }), true),
  'specs.knowledge.sources.retry': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId } }), true),
  // the question is A's, with the id a member of B sends
  'specs.knowledge.sources.withdrawal': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId }, body: { id: s.sourceId, answer: 'withdraw' } }), true),
  'specs.knowledge.sources.seen': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId }, body: { externalIds: [] } })),
  'specs.knowledge.sources.deleteFile': knowledgeSourceFixture((s, orgId) => ({ params: { orgId, sourceId: s.sourceId }, query: { externalId: s.externalId } })),
  'specs.knowledge.links.workItem.list': knowledgeLinkFixture((l, orgId) => ({ params: { orgId, key: l.key } })),
  'specs.knowledge.links.workItem.create': knowledgeLinkFixture((l, orgId) => ({ params: { orgId, key: l.key }, body: { fileId: l.fileId } })),
  'specs.knowledge.links.document.list': knowledgeLinkFixture((l, orgId) => ({ params: { orgId, documentId: l.documentId } })),
  'specs.knowledge.links.document.create': knowledgeLinkFixture((l, orgId) => ({ params: { orgId, documentId: l.documentId }, body: { fileId: l.fileId } })),
  'specs.knowledge.links.delete': knowledgeLinkFixture((l, orgId) => ({ params: { orgId, linkId: l.itemLinkId } })),
  'specs.phases.list': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), projectId: v.projectId } })),
  'specs.phases.create': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), projectId: v.projectId }, body: { name: 'Added by B' } })),
  'specs.phases.update': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), phaseId: v.phaseId }, body: { name: 'Renamed by B', position: 0 } })),
  'specs.phases.delete': viewFixture((v, ctx) => ({ params: { orgId: A(ctx), phaseId: v.phaseId } })),
  // SPC-17: uploading to A's document, reading, inspecting and deleting A's attachment, and listing those of A's work
  // item, by B's members: 404 (also under B's organisation with A's ids).
  'specs.attachments.create': specFixture((p, ctx) => ({
    params: { orgId: A(ctx), projectId: p.projectId },
    body: { targetType: 'document', targetId: p.documentIds[0] as string, name: 'b.png', contentType: 'image/png', sizeBytes: 1024, sha256: createHash('sha256').update('b').digest('hex') },
  })),
  'specs.attachments.read': attachmentFixture(),
  'specs.attachments.info': attachmentFixture(),
  'specs.attachments.html': attachmentFixture(),
  'specs.attachments.delete': attachmentFixture(),
  // SGN-3: Word files of A's documents and A's template for them; B's members get 404 and no file is asked for
  'specs.documentFiles.createForDocument': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { format: 'docx' } })),
  'specs.documentFiles.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { format: 'docx', of: { specId: p.specId } } })),
  'specs.documentFiles.get': documentFileFixture(),
  'specs.documentFiles.download': documentFileFixture(),
  // SGN-3.3: a Word file brought back to A's document, and what is in it; the 404 comes before the file is read
  'specs.returnedFiles.read': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string } })),
  'specs.returnedFiles.add': specFixture((p, ctx) => ({
    params: { orgId: A(ctx), documentId: p.documentIds[0] as string },
    body: { items: [{ key: '0'.repeat(32), kind: 'comment', author: 'B', at: null, text: 'B was here', words: '', answers: [], paragraph: null, anchor: null, threadId: null, as: 'comment' }] },
  })),
  'specs.codeImports.list': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId } })),
  'specs.codeImports.create': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, body: AN_EXPORT })),
  'specs.codeImports.get': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId } })),
  'specs.codeImports.delete': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId } })),
  'specs.codeImports.addVersion': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId }, body: AN_EXPORT })),
  'specs.codeImports.version': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId, number: '1' } })),
  'specs.codeImports.file': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId }, query: { path: 'README.md' } })),
  'specs.codeImports.comparison': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId } })),
  'specs.codeImports.compare': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId } })),
  'specs.codeImports.changes': codeImportFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId }, query: { from: '1', to: '1' } })),
  // it names the organisation only: under B it is B's own list, which is empty
  'specs.codeUploads.list': codeUploadFixture((_i, ctx) => ({ params: { orgId: A(ctx) } }), { mixed: false }),
  'specs.codeUploads.create': codeUploadFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, body: { ...A_VERSION_OF_CODE, name: 'By B' } })),
  'specs.codeUploads.addVersion': codeUploadFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId }, body: A_VERSION_OF_CODE })),
  'specs.codeUploads.part': codeUploadFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId, number: '1', part: '1' }, query: { sha256: '0'.repeat(64) } })),
  'specs.codeUploads.complete': codeUploadFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i.importId, number: '1' } })),
  'specs.codeImports.git.refs': { exempt: "a runner's import token names its workspace and organisation; another workspace's import is 404 (code-imports.integration.ts)" },
  'specs.codeImports.git.fetch': { exempt: "a runner's import token names its workspace and organisation; another workspace's import is 404 (code-imports.integration.ts)" },
  'specs.wordTemplate.get': wordTemplateFixture(),
  'specs.wordTemplate.put': wordTemplateFixture({ query: { name: 'by-b.dotx' } }),
  'specs.wordTemplate.delete': wordTemplateFixture(),
  'specs.attachments.listForItem': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), key: i.key } })),
  'specs.projects.settings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } }), { repository: true }),
  'specs.projects.updateSettings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { prSync: { commentOnPr: true } } })),
  'specs.repositories.rescan': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId, repositoryId: p.connectionId as string } }), { repository: true }),
  // SAG-06: A's drift settings and checks; B's owner gets 404, no check or setting of A, nothing changed or written again
  'specs.drift.settings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.drift.updateSettings': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { comment: true } })),
  'specs.drift.checks': driftCheckFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId }, query: { limit: '20' } })),
  'specs.drift.retry': driftCheckFixture((d, ctx) => ({ params: { orgId: A(ctx), driftCheckId: d.id } })),
  // SAG-05: A's feedback, themes, links and form; B's owner gets 404, nothing of A (no submitter, title or link), and nothing is stored or changed
  'specs.feedback.submit': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { title: 'Sent by B', body: 'B was here' } })),
  'specs.testCases.list': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, query: { q: 'secret', groupBy: 'label' } })),
  'specs.testCases.create': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, body: { title: 'Made by B', steps: [{ action: 'B acts', expected: 'B sees' }] } })),
  'specs.testCases.bulk': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, body: { ids: [c.caseId], status: 'deprecated' } })),
  'specs.testCases.importTools': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId } })),
  // the file is text/csv, which the caller here does not send; the 404 comes before the file is read
  'specs.testCases.import': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, query: { tool: 'qTest' } })),
  // DSI-7: B's owner finds no test set of A, and imports, renames, counts and deletes nothing there; the 404 comes before a file is read
  'specs.aiTestSets.list': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.aiTestSets.import': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId }, query: { set: s.setId } })),
  'specs.aiTestSets.get': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.aiTestSets.rename': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, body: { name: 'Renamed by B' } })),
  'specs.aiTestSets.remove': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.aiTestSets.cases': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, query: { result: s.resultId } })),
  'specs.aiTestSets.export': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId } })),
  'specs.aiTestSets.importResult': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId }, query: { model: 'model-of-b' } })),
  'specs.aiTestSets.count': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId, resultId: s.resultId }, body: {} })),
  'specs.aiTestSets.removeResult': aiTestSetFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId, setId: s.setId, resultId: s.resultId } })),
  'specs.testCaseRules.list': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), projectId: l.projectId } })),
  'specs.testCaseRules.decide': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), projectId: l.projectId }, body: { decision: 'accept', linkIds: [l.linkId] } })),
  'specs.testCaseRules.find': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), projectId: l.projectId }, query: { q: 'secret' } })),
  'specs.testCaseRules.ofCase': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), caseId: l.caseId } })),
  'specs.testCaseRules.link': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), caseId: l.caseId, ruleId: l.ruleId } })),
  'specs.testCaseRules.unlink': testCaseRuleFixture((l, ctx) => ({ params: { orgId: A(ctx), caseId: l.caseId, ruleId: l.ruleId } })),
  'specs.testCases.criteria': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), projectId: c.projectId }, query: { specId: c.specId } })),
  // WRK-3: the tests at the lines of an item of A's project, and one of A's cases linked to a line
  'specs.lineTests.list': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, query: { item: i.key } })),
  'specs.lineTests.change': workItemFixture((i, ctx) => ({ params: { orgId: A(ctx), projectId: i.projectId }, body: { item: i.key, line: { criterion: null, text: 'Linked by B' }, add: ['TC-1'] } })),
  'specs.testCases.get': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId } })),
  'specs.testCases.update': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId }, body: { version: 1, title: 'Renamed by B' } })),
  'specs.testCases.delete': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId } })),
  'specs.testCases.history': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId } })),
  'specs.testCases.comments': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId } })),
  'specs.testCases.comment': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId }, body: { body: 'Written by B' } })),
  'specs.testCases.attachments': testCaseFixture((c, ctx) => ({ params: { orgId: A(ctx), caseId: c.caseId } })),
  // OLD-8: A's test data; B's members get 404, nothing of A (no name, column or value), and nothing is made, kept, changed or deleted
  'specs.summaries.get': summaryFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId } })),
  'specs.summaries.confirm': summaryFixture((s, ctx) => ({ params: { orgId: A(ctx), documentId: s.documentId }, body: { right: true, seen: 'B was here' } })),
  'specs.summaries.list': summaryFixture((s, ctx) => ({ params: { orgId: A(ctx), projectId: s.projectId } })),
  'specs.drawings.list': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId } })),
  'specs.drawings.create': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId }, body: { kind: 'clickable', title: 'B was here', html: '<!doctype html><title>B</title><p>B</p>', documentId: d.documentId } })),
  'specs.drawings.ofDocument': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), documentId: d.documentId } })),
  'specs.drawings.get': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId } })),
  'specs.drawings.update': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId }, body: { title: 'Renamed by B' } })),
  'specs.drawings.delete': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId } })),
  'specs.drawings.html': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId, number: '1' } })),
  'specs.drawings.addVersion': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId }, body: { after: 2, from: 1 } })),
  'specs.drawings.keep': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId, number: '2' } })),
  'specs.drawings.drop': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId, number: '2' } })),
  'specs.drawings.comment': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId }, body: { version: 1, body: 'B was here' } })),
  'specs.drawings.changeComment': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId, commentId: d.commentId }, body: { done: true } })),
  'specs.drawings.deleteComment': drawingFixture((d, ctx) => ({ params: { orgId: A(ctx), drawingId: d.drawingId, commentId: d.commentId } })),
  'specs.testData.list': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), projectId: d.projectId } })),
  'specs.testData.create': testDataFixture((d, ctx) => ({
    params: { orgId: A(ctx), projectId: d.projectId },
    body: { way: 'made_up', name: 'Made by B', plan: { day: '2026-12-28', tables: [{ name: 't', columns: [{ name: 'c', type: 'id', shape: 'B-000' }], rows: 1 }], rules: [] } },
  })),
  'specs.testData.get': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId } })),
  'specs.testData.rows': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId, table: '0' } })),
  'specs.testData.download': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId }, query: { format: 'sql' } })),
  'specs.testData.setPlan': testDataFixture((d, ctx) => ({
    params: { orgId: A(ctx), setId: d.setId },
    body: { version: 1, plan: { day: '2026-12-28', tables: [{ name: 't', columns: [{ name: 'c', type: 'id', shape: 'B-000' }], rows: 1 }], rules: [] } },
  })),
  'specs.testData.decide': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId }, body: { version: 1, decisions: [{ person: null, columns: [{ rule: 'keep', known: false }] }] } })),
  'specs.testData.keep': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId }, body: { version: 1 } })),
  'specs.testData.update': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId }, body: { version: 1, name: 'Renamed by B' } })),
  'specs.testData.delete': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), setId: d.setId } })),
  'specs.testData.ofCase': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), caseId: d.caseId } })),
  'specs.testData.setOfCase': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), caseId: d.caseId }, body: { items: [] } })),
  'specs.testData.downloadOfCase': testDataFixture((d, ctx) => ({ params: { orgId: A(ctx), caseId: d.caseId }, query: { format: 'sql' } })),
  // SCP-4: A's releases; B's members get 404, nothing of A (no name, note, document or state), and nothing is frozen, changed or deleted
  'specs.releases.list': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.releases.create': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { name: 'Made by B', kind: 'baseline', freeze: true } })),
  'specs.releases.check': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: {} })),
  'specs.releases.setPolicy': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { pendingSuggestions: 'stop', openPoints: 'stop', unapprovedPhases: 'stop' } })),
  'specs.releases.get': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId } })),
  'specs.releases.update': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.plannedId }, body: { version: 1, name: 'Renamed by B' } })),
  'specs.releases.freeze': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.plannedId }, body: { version: 1 } })),
  'specs.releases.delete': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId }, body: { reason: 'Deleted by B' } })),
  'specs.releases.contents': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId } })),
  'specs.releases.document': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId, documentId: r.documentId } })),
  'specs.releases.states': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId }, query: { section: 'workItems' } })),
  'specs.releases.compare': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId }, query: { to: 'current' } })),
  'specs.releases.compareDocument': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId, documentId: r.documentId }, query: { to: 'current' } })),
  'specs.releases.exportControls': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId, listId: r.listId }, query: { format: 'csv' } })),
  'specs.releases.export': releaseFixture((r, ctx) => ({ params: { orgId: A(ctx), releaseId: r.releaseId } })),
  // TST-3: A's runs, executions and results; B's members get 404, nothing of A (no name, environment, step or comment), and nothing is made, changed, ended or exported
  'specs.testCases.executions': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), caseId: r.caseId } })),
  'specs.testRuns.list': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, query: { q: 'secret' } })),
  'specs.testRuns.create': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { name: 'Made by B', caseIds: [r.caseId] } })),
  'specs.testRuns.get': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.update': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId }, body: { version: 2, name: 'Renamed by B' } })),
  'specs.testRuns.delete': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.addCases': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId }, body: { caseIds: [r.caseId] } })),
  'specs.testRuns.start': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.end': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.executions': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId }, query: { q: 'secret', groupBy: 'tester' } })),
  'specs.testRuns.assign': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId }, body: { ids: [r.executionId], testerId: null } })),
  'specs.testRuns.export': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  // RUL-8: the file of results is text/csv, which the caller here does not send; the 404 comes before the file is read
  'specs.testRuns.importResults': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.exportCases': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testAccounts.environments': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId } })),
  // TST-4: Run with agent (org A's run seen from org B is a 404 before any check of the body or the allow-list)
  'specs.testRuns.agentRunGet': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testRuns.agentRun': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId }, body: { environmentUrl: 'https://app.example.test/' } })),
  'specs.testRuns.agentRunStop': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.runId } })),
  'specs.testAccounts.get': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId } })),
  'specs.testAccounts.file': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId } })),
  'specs.testAccounts.approve': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId }, body: { digest: 'b'.repeat(64) } })),
  'specs.testAccounts.revoke': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId } })),
  'specs.testAccounts.setSecret': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId, key: 'made-by-b' }, body: { value: 'B wrote this' } })),
  'specs.testAccounts.deleteSecret': testAccountsFixture((projectId, ctx) => ({ params: { orgId: A(ctx), projectId, key: 'made-by-b' } })),
  'specs.testExecutions.attachments': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), executionId: r.executionId } })),
  'specs.testExecutions.get': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), executionId: r.executionId } })),
  'specs.testExecutions.update': testRunFixture((r, ctx) => ({ params: { orgId: A(ctx), executionId: r.executionId }, body: { version: 2, result: 'pass' } })),
  // TST-5: bugs (a result with a bug filed is the execution's PATCH above)
  'specs.testBugs.list': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), projectId: b.projectId }, query: { q: 'secret' } })),
  'specs.testBugs.create': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), projectId: b.projectId }, body: { description: 'Filed by B', executionId: b.executionId } })),
  'specs.testBugs.get': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.testBugs.update': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId }, body: { version: 2, status: 'declined', declinedReason: 'Declined by B' } })),
  'specs.testBugs.delete': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.testBugs.linkWorkItem': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId }, body: { create: true } })),
  'specs.testBugs.unlinkWorkItem': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId, workItemId: b.workItemId } })),
  'specs.testBugs.regressionCase': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.testBugs.history': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.testBugs.comments': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.testBugs.comment': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId }, body: { body: 'Written by B' } })),
  'specs.testBugs.attachments': testBugFixture((b, ctx) => ({ params: { orgId: A(ctx), bugId: b.bugId } })),
  'specs.feedback.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { limit: '20' } })),
  'specs.feedback.around': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, query: { at: 'FB-1' } })),
  'specs.feedback.get': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), itemId: f.itemId } })),
  'specs.feedback.update': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), itemId: f.itemId }, body: { status: 'declined', updatedAt: new Date(ctx.world.clock.now).toISOString() } })),
  'specs.feedback.forgetSender': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), itemId: f.itemId } })),
  'specs.feedback.form': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedback.updateForm': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { enabled: false } })),
  'specs.feedback.rotateForm': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedback.publicForm': { exempt: PUBLIC_FEEDBACK_FORM },
  'specs.feedback.publicSubmit': { exempt: PUBLIC_FEEDBACK_FORM },
  // BTN-1: the senders of A's project by B's members, and the two routes of a sender's key, which only send (send.integration.ts)
  'specs.feedback.send': { exempt: PUBLIC_FEEDBACK_SENDER },
  'specs.feedback.sendFile': { exempt: PUBLIC_FEEDBACK_SENDER },
  'specs.feedbackSenders.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedbackSenders.create': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { name: 'Made by B', addresses: [] } })),
  'specs.feedbackSenders.update': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId }, body: { enabled: false } })),
  'specs.feedbackSenders.delete': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId } })),
  'specs.feedbackSenders.changeKey': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId }, body: { key: f.senderKey } })),
  'specs.feedbackSenders.makeSecret': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId }, body: { secretMadeAt: null } })),
  'specs.feedbackSenders.removeSecret': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId } })),
  // BTN-3: a work item of A's sender, the test messages of its button, and the address for emails
  'specs.feedbackSenders.workItem': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), senderId: f.senderId } })),
  'specs.feedbackSenders.tests': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedbackMail.get': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedbackMail.make': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: {} })),
  'specs.feedbackMail.remove': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  // BTN-4: A's address for alarms by B's members, and the route of the address, which only sends
  'specs.feedback.alarm': { exempt: PUBLIC_FEEDBACK_ALARMS },
  'specs.feedbackAlarms.read': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.feedbackAlarms.make': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { madeAt: null } })),
  'specs.feedbackAlarms.update': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { enabled: false } })),
  'specs.feedbackAlarms.remove': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.themes.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.themes.create': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId }, body: { title: 'Made by B' } })),
  'specs.themes.get': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themes.update': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { status: 'archived' } })),
  'specs.themes.live': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { version: null } })),
  'specs.themes.notLive': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themes.tell': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { live: f.liveId, toldAt: null, subject: 'Told by B', words: 'Told by B' } })),
  'specs.themes.holdMessage': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themes.createWorkItem': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themes.createSpec': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { type: 'feature' } })),
  'specs.feedbackLinks.create': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx) }, body: { fromKind: 'item', fromId: f.itemId, toKind: 'work_item', toId: f.workItemId } })),
  'specs.feedbackLinks.delete': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), linkId: f.linkId } })),
  // FB-1: A's theme's quotes, quoting A's item in A's theme, removing A's quote, by B's members: 404, nothing made or removed
  'specs.themeQuotes.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themeQuotes.create': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { itemId: f.itemId, text: 'A secret', start: 0, end: 8 } })),
  'specs.themeQuotes.delete': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), quoteId: f.quoteId } })),
  // SCP-8: the business cases of A's themes, by B's members: 404, nothing started, decided or removed
  'specs.themeCases.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.themeCases.save': feedbackFixture((f, ctx) => ({
    params: { orgId: A(ctx), themeId: f.themeId },
    body: { state: 'working', problem: 'Written by B', audience: null, value: null, measure: null, risks: null, doNothing: null, people: null, valueAmount: null, cost: null, updatedAt: null },
  })),
  'specs.themeCases.remove': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themeCases.decide': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { decision: 'yes', reason: 'Decided by B', updatedAt: '2026-12-01T00:00:00.000Z' } })),
  'specs.themeCases.result': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { result: 'yes' } })),
  // FDB-1: what A's theme was found to be, and asking for it again, by B's members: 404, no job started
  'specs.themeVerdicts.ask': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themeVerdicts.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  // FDB-2: what should happen with A's theme, and what people said in it, by B's members: 404, nothing decided, raised or made
  'specs.themeAnswers.give': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId }, body: { answer: 'raise', workItemId: f.workItemId, seen: null } })),
  'specs.themeAnswers.list': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  'specs.themeAnswers.reports': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), themeId: f.themeId } })),
  // SAG-05 M2: attaching a file to A's item, completing and reading A's file, by B's members: 404
  'specs.feedback.addAttachment': feedbackFixture((f, ctx) => ({
    params: { orgId: A(ctx), itemId: f.itemId },
    body: { name: 'b.png', contentType: 'image/png', sizeBytes: 1024, sha256: createHash('sha256').update('b').digest('hex') },
  })),
  'specs.feedback.completeAttachment': feedbackAttachmentFixture(),
  'specs.feedback.readAttachment': feedbackAttachmentFixture(),
  // SAG-05 M3: Suggest themes on A's project, and A's job's proposals, by B's members: 404, no job made, no proposal of A decided
  'specs.feedback.suggestThemes': feedbackFixture((f, ctx) => ({ params: { orgId: A(ctx), projectId: f.projectId } })),
  'specs.themeProposals.list': themeProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), jobId: r.jobId } })),
  'specs.themeProposals.accept': themeProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), proposalId: r.proposalId } })),
  'specs.themeProposals.reject': themeProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), proposalId: r.proposalId } })),
  'specs.themeProposals.acceptAll': themeProposalFixture((r, ctx) => ({ params: { orgId: A(ctx), jobId: r.jobId } })),
  // SAG-04: A's automations and their runs; B's owner gets 404, nothing of A (no name, host, secret name or body), and
  // nothing is made, changed, run or paused
  'specs.automations.list': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.create': specFixture((p, ctx) => ({
    params: { orgId: A(ctx), projectId: p.projectId },
    body: { name: 'Made by B', trigger: { type: 'knowledge_file_added' }, action: { type: 'cloud_task', prompt: 'B was here' } },
  })),
  'specs.automations.get': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.update': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, body: { name: 'Renamed by B' } })),
  'specs.automations.delete': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.enable': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.disable': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.runNow': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  // AUTO-3: A's automation's Test records and a Test; B's owner gets 404 and no run is made
  'specs.automations.testRecords': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, query: { triggerIndex: '0' } })),
  'specs.automations.test': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, body: { triggerIndex: 0, recordId: null } })),
  'specs.automations.acceptRunAs': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.runs': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, query: { limit: '20' } })),
  'specs.automations.run': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), runId: a.runId } })),
  // LRN-3: the notes of A's automation; B's owner gets 404, no word of them, and nothing is written or taken back
  'specs.automations.notes': noteFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId } })),
  'specs.automations.changeNotes': noteFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, body: { changes: [{ op: 'add', part: 'decided', text: 'B was here' }], keeps: false } })),
  'specs.automations.noteVersions': noteFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, query: { limit: '20' } })),
  'specs.automations.restoreNotes': noteFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, body: { version: 0, seen: 1 } })),
  // LRN-4: the proposals of A's project and what the runs of A's automation read; B's owner gets 404, and nothing is decided
  'specs.skillProposals.list': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId }, query: { limit: '20' } })),
  'specs.skillProposals.get': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId } })),
  'specs.skillProposals.reject': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: { reason: 'B was here' } })),
  'specs.skillProposals.accept': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: { revision: 1 } })),
  'specs.skillProposals.goBack': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: {} })),
  'specs.skillProposals.recommend': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: { recommend: true } })),
  'specs.skillProposals.send': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: {} })),
  'specs.skillProposals.tried': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId } })),
  'specs.skillProposals.try': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, proposalId: a.proposalId }, body: {} })),
  'specs.automations.reads': proposalFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, query: { limit: '20' } })),
  // AUTO-2.1: A's project's Recommended list, Add and the update of A's automation; B's owner gets 404 and nothing is made
  'specs.automations.recommended': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.addRecommended': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, entryId: 'fixture-entry' }, body: {} })),
  'specs.automations.updateRecommended': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), automationId: a.automationId }, body: { version: 2 } })),
  // LRN-1: the numbers, the six lines and the runs of A's project, and the switch of a line; B's owner gets 404 and nothing is switched
  'specs.automations.overview': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.projectRuns': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.switchLine': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, lineId: 'sort' }, body: { on: true } })),
  // RPO-13: the offer of A's project, Turn on and Not now; B's owner gets 404 and nothing is made or hidden
  'specs.automations.codeDriftOffer': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.turnOnCodeDrift': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.hideCodeDriftOffer': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  // SWI-1: what a project is offered, and its answers
  'specs.automations.offers': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId } })),
  'specs.automations.answerOffer': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, offer: 'sort' }, body: { number: 1, answer: 'never' } })),
  'specs.automations.tryOffer': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, offer: 'sort' }, body: { number: 1 } })),
  'specs.automations.closeOffer': automationFixture((a, ctx) => ({ params: { orgId: A(ctx), projectId: a.projectId, offer: 'sort' } })),
  'specs.automations.approveCall': pendingCallFixture((a, ctx) => ({ params: { orgId: A(ctx), runId: a.runId, callId: a.callId } })),
  'specs.automations.rejectCall': pendingCallFixture((a, ctx) => ({ params: { orgId: A(ctx), runId: a.runId, callId: a.callId }, body: { note: 'B says no' } })),
  'specs.automations.pauseState': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'specs.automations.pauseAll': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'specs.automations.resumeAll': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // HND-02: cloud runs of A's items; B's owner gets 404, nothing of A's run, workspace or thread, and no run is made or stopped
  'specs.cloudRuns.options': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), key: r.key } })),
  'specs.cloudRuns.create': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), key: r.key }, body: { workspaceId: r.workspaceId, repositoryId: r.repoId } })),
  'specs.cloudRuns.storyOptions': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.cloudRuns.createForStories': { setup: async (ctx) => {
    const p = await aSpecProject(ctx)
    const r = await aCloudRun(ctx)
    const input = { params: { orgId: A(ctx), specId: p.specId }, body: { stories: ['1'], workspaceId: r.workspaceId, repositoryId: r.repoId } }
    return { input, ids: [...p.ids, ...r.ids], mixed: underB(ctx, input) }
  } },
  'specs.cloudRuns.list': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), key: r.key }, query: { limit: '20' } })),
  'specs.cloudRuns.get': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id } })),
  'specs.cloudRuns.askForChange': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id }, body: { text: 'B was here' } })),
  'specs.cloudRuns.tryNow': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id } })),
  'specs.cloudRuns.film': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id, filmId: r.filmId } })),
  'specs.cloudRuns.filmVideo': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id, filmId: r.filmId } })),
  'specs.cloudRuns.filmPicture': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id, filmId: r.filmId, place: '0' } })),
  'specs.cloudRuns.publicPicture': { exempt: "a Git host fetches the picture of a pull request without a sign-in; its unguessable address is the permission, and with another organisation's id it is 404 (handoff-films.integration.ts)" },
  'specs.cloudRuns.find': cloudRunFixture((r) => ({ params: { runId: r.id } })),
  'specs.cloudRuns.stop': cloudRunFixture((r, ctx) => ({ params: { orgId: A(ctx), runId: r.id } })),
  // SPC-06: the versions of A's document and of A's project; B's owner gets 404, no name or text of A, and nothing is named
  'specs.versions.list': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, query: { limit: '20' } })),
  'specs.versions.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, body: { name: 'Named by B' } })),
  'specs.versions.get': versionFixture((v, ctx) => ({ params: { orgId: A(ctx), versionId: v } })),
  'specs.versions.download': versionFixture((v, ctx) => ({ params: { orgId: A(ctx), versionId: v } })),
  'specs.versions.rename': versionFixture((v, ctx) => ({ params: { orgId: A(ctx), versionId: v }, body: { name: 'Renamed by B' } })),
  'specs.versions.timeline': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { limit: '20' } })),
  'specs.versions.compare': specFixture((p, ctx) => ({ params: { orgId: A(ctx), documentId: p.documentIds[0] as string }, query: { from: 'current', to: 'current' } })),
  'specs.versions.restore': versionFixture((v, ctx) => ({ params: { orgId: A(ctx), versionId: v }, body: { revision: 0 } })),
  'specs.versions.restoreToPreview': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, query: { at: new Date(ctx.world.clock.now).toISOString() } })),
  'specs.versions.restoreTo': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId }, body: { at: new Date(ctx.world.clock.now).toISOString(), revisions: {} } })),
  // JSY-5: the history a document had before Nexgile
  // DSI-5: the files in Figma of A's private project, a frame's picture, and the setting
  'specs.lostPrograms.list': lostProgramFixture(),
  'specs.lostPrograms.create': lostProgramFixture(() => ({ body: { name: 'Invoices', testAddress: null, isTest: false } })),
  'specs.lostPrograms.get': lostProgramFixture((t) => ({ params: { programId: t.programId } })),
  'specs.lostPrograms.update': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: { version: 1, name: 'Invoices' } })),
  'specs.lostPrograms.delete': lostProgramFixture((t) => ({ params: { programId: t.programId } })),
  'specs.lostPrograms.addScreen': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: { name: 'Orders', place: null, fields: [], buttons: [], messages: [] } })),
  'specs.lostPrograms.updateScreen': lostProgramFixture((t) => ({ params: { programId: t.programId, screenId: t.screenId }, body: { version: 1, name: 'Orders', place: null, fields: [], buttons: [], messages: [] } })),
  'specs.lostPrograms.deleteScreen': lostProgramFixture((t) => ({ params: { programId: t.programId, screenId: t.screenId } })),
  'specs.lostPrograms.acceptScreen': lostProgramFixture((t) => ({ params: { programId: t.programId, screenId: t.screenId }, body: { version: 1 } })),
  'specs.lostPrograms.addTry': lostProgramFixture((t) => ({ params: { programId: t.programId, screenId: t.screenId }, body: { field: 'Amount', value: '1', taken: true, answer: null } })),
  'specs.lostPrograms.deleteTry': lostProgramFixture((t) => ({ params: { programId: t.programId, screenId: t.screenId, tryId: t.tryId } })),
  'specs.lostPrograms.addNote': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: { kind: 'wish', text: 'The screen for refunds' } })),
  'specs.lostPrograms.updateNote': lostProgramFixture((t) => ({ params: { programId: t.programId, noteId: t.noteId }, body: { done: true, answer: 'As the law says' } })),
  'specs.lostPrograms.deleteNote': lostProgramFixture((t) => ({ params: { programId: t.programId, noteId: t.noteId } })),
  'specs.lostPrograms.startSession': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: {} })),
  'specs.lostPrograms.stopSession': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: {} })),
  'specs.lostPrograms.writeDocument': lostProgramFixture((t) => ({ params: { programId: t.programId }, body: {} })),
  'specs.configTables.list': configTableFixture(),
  'specs.configTables.check': configTableFixture((t) => ({ body: { file: CONFIG_FILE, tableId: t.tableId } })),
  'specs.configTables.create': configTableFixture(() => ({ body: { file: CONFIG_FILE, name: 'T_RATES', key: ['CODE'], takenOn: '2026-01-02' } })),
  'specs.configTables.get': configTableFixture((t) => ({ params: { tableId: t.tableId } })),
  'specs.configTables.flags': configListFixture('flags', () => ({})),
  'specs.configTables.flagReads': configListFixture('flags', (p) => ({ query: { repository: p.connectionId as string } })),
  'specs.configTables.jobs': configListFixture('jobs', () => ({})),
  'specs.configTables.jobsCode': configListFixture('jobs', (p) => ({ query: { repository: p.connectionId as string } })),
  'specs.configTables.jobsDocument': configListFixture('jobs', () => ({ body: { version: 1 } })),
  'specs.configTables.jobsMeasurements': configListFixture('jobs', () => ({ body: { version: 1 } })),
  'specs.configTables.import': configTableFixture((t) => ({ params: { tableId: t.tableId }, body: { file: CONFIG_FILE, takenOn: '2026-01-02', version: 1 } })),
  'specs.configTables.remove': configTableFixture((t) => ({ params: { tableId: t.tableId } })),
  'specs.unusedCode.get': unusedCodeFixture((p) => ({ query: { repository: p.connectionId } })),
  'specs.unusedCode.look': unusedCodeFixture((p) => ({ body: { repository: p.connectionId } })),
  'specs.unusedCode.keep': unusedCodeFixture((p) => ({ body: { repository: p.connectionId, file: p.file, name: p.name, in: null, kept: true } })),
  'specs.unusedCode.checkList': unusedCodeFixture(() => ({ body: { file: USAGE_FILE } })),
  'specs.unusedCode.importList': unusedCodeFixture(() => ({ body: { file: USAGE_FILE, name: 'Scheduler', kind: 'programs', from: '2025-01-01', to: '2025-12-31' } })),
  'specs.unusedCode.removeList': unusedCodeFixture((p) => ({ params: { listId: p.listId } })),
  'specs.configTables.candidates': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { repository: p.connectionId as string } }), { repository: true }),
  'specs.publishTargets.list': { setup: async (ctx) => { const { input, ids } = await publishingFixture().setup!(ctx); return { input, ids } } },
  'specs.publishTargets.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { kind: 'confluence_datacenter', name: 'Intruder', address: 'https://confluence.fabrikam.test', place: 'SPECS', credential: { token: 'intruder-token' } } },
      ids: [],
    }),
  },
  'specs.publishTargets.check': publishingFixture((p) => ({ params: { targetId: p.targetId } })),
  'specs.publishTargets.setCredential': publishingFixture((p) => ({ params: { targetId: p.targetId }, body: { credential: { token: 'intruder-token' } } })),
  'specs.publishTargets.delete': publishingFixture((p) => ({ params: { targetId: p.targetId } })),
  'specs.publishing.get': publishingFixture((p) => ({ params: { projectId: p.projectId } })),
  'specs.publishing.set': publishingFixture((p) => ({ params: { projectId: p.projectId }, body: { targetId: p.targetId, specs: 'chosen', timeZone: 'UTC' } })),
  'specs.publication.get': publishingFixture((p) => ({ params: { specId: p.specId } })),
  'specs.publication.publish': publishingFixture((p) => ({ params: { specId: p.specId }, body: {} })),
  'specs.publication.stop': publishingFixture((p) => ({ params: { specId: p.specId } })),
  // TRC-9: what waits for A's person, and what A's document rests on
  'specs.heldTexts.list': restrictedFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId } })),
  'specs.heldTexts.decide': restrictedFixture((r, ctx) => ({ params: { orgId: A(ctx), projectId: r.projectId }, body: { ids: [r.textId], choice: 'cancel' } })),
  'specs.documentMarks.get': restrictedFixture((r, ctx) => ({ params: { orgId: A(ctx), documentId: r.documentId } })),
  'specs.documentMarks.remove': restrictedFixture((r, ctx) => ({ params: { orgId: A(ctx), documentId: r.documentId }, body: { mark: r.mark, reason: 'Checked by B' } })),
  'specs.systems.get': connectedSystemFixture(),
  'specs.systems.set': connectedSystemFixture((c) => ({ params: { connectionId: c.id }, body: { on: false } })),
  'specs.systems.signIn': {
    setup: async (ctx) => {
      const s = await aSystemSignIn(ctx)
      const body = { projectId: null }
      return { input: { params: { orgId: A(ctx), connectionId: s.id }, body }, ids: s.ids, mixed: { params: { orgId: B(ctx), connectionId: s.id }, body } }
    },
  },
  'specs.systems.signOut': {
    setup: async (ctx) => {
      const s = await aSystemSignIn(ctx)
      return { input: { params: { orgId: A(ctx), connectionId: s.id } }, ids: s.ids }
    },
  },
  // A's sign-in that B's people come back with is wrong_account: 303 to /oauth/done without A's connection
  'specs.systems.callback': {
    setup: async (ctx) => {
      const s = await aSystemSignIn(ctx)
      return { input: { query: { state: s.state, code: 'iso-code' } }, ids: s.ids, expect: 303, signedOutRedirect: { status: 303, location: '/oauth/done?kind=system&result=signed_out' } }
    },
  },
  'specs.figma.get': figmaFixture(),
  'specs.figma.update': figmaFixture(() => ({ body: { readyOnly: true } })),
  'specs.figma.addFile': figmaFixture((f) => ({ body: { connectionId: f.connectionId, link: 'https://www.figma.com/design/another/x' } })),
  'specs.figma.askFile': figmaFixture((f) => ({ params: { fileId: f.fileId } })),
  'specs.figma.removeFile': figmaFixture((f) => ({ params: { fileId: f.fileId } })),
  'specs.figma.picture': figmaFixture((f) => ({ params: { frameId: f.frameId, version: '1' } })),
  'specs.trackers.choices': trackerFixture({}, (t) => ({ connectionId: t.connectionId })),
  'specs.trackers.list': trackerFixture({}, (t) => ({ projectId: t.projectId })),
  'specs.trackers.add': {
    setup: async (ctx) => {
      const t = await aTracker(ctx)
      const body = { connectionId: t.connectionId, externalId: '10001' }
      return { input: { params: { orgId: A(ctx), projectId: t.projectId }, body }, ids: t.ids, mixed: { params: { orgId: B(ctx), projectId: t.projectId }, body } }
    },
  },
  'specs.trackers.get': trackerFixture(),
  'specs.trackers.update': trackerFixture({ body: { paused: true } }),
  'specs.trackers.read': trackerFixture(),
  'specs.trackers.remove': trackerFixture({ query: { copy: 'delete' } }),
  'specs.trackers.mapping': trackerFixture(),
  'specs.trackers.saveMapping': trackerFixture({ body: { mapping: trackerMapping('Story'), saveAs: 'Another set' } }),
  // DOR-4: threads from chat programs
  'chatPrograms.list': chatProgramFixture(),
  // no chat program can be connected in this suite: another organisation's answer is the same with and without one
  'chatPrograms.connect': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { kind: 'made_up', way: 'token', programId: '01a2273d-97a2-7000-9e62-918f72541c90', fields: { token: 'x' } } }, ids: [] }) },
  'chatPrograms.prepare': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { kind: 'made_up', way: 'token' } }, ids: [] }) },
  // what A's person began at the page of a chat program, in the hands of B's people, is not_yours: 303 without A's address or the program
  'chatPrograms.installed': {
    setup: async (ctx) => {
      const c = await aChatInstall(ctx)
      return { input: { query: { state: c.state, code: 'iso-code' } }, ids: [c.programId, ctx.orgA.slug], expect: 303, signedOutRedirect: { status: 303, location: '/' } }
    },
  },
  'chatPrograms.update': chatProgramFixture((c) => ({ params: { programId: c.id }, body: { paused: true, version: 1 } })),
  'chatPrograms.check': chatProgramFixture((c) => ({ params: { programId: c.id } })),
  'chatPrograms.problems': chatProgramFixture((c) => ({ params: { programId: c.id } })),
  'chatPrograms.remove': chatProgramFixture((c) => ({ params: { programId: c.id } })),
  'chatPrograms.rooms': chatProgramFixture(),
  'chatPrograms.readRoom': chatProgramFixture((c) => ({ params: { roomId: c.roomId } })),
  'chatPrograms.updateRoom': chatProgramFixture((c) => ({ params: { roomId: c.roomId }, body: { who: 'editors', version: 1 } })),
  // AUT-8: the workstreams that live in a channel
  'chatPrograms.homes': chatHomeFixture(),
  'chatPrograms.workstreams': chatHomeFixture((c) => ({ params: { workspaceId: c.workspaceId } })),
  'chatPrograms.connectHome': chatHomeFixture((c) => ({ body: { roomId: c.roomId, workspaceId: c.workspaceId, projectId: 'another', every: 'week', day: 1, at: '09:00', timeZone: 'Europe/London' } })),
  'chatPrograms.updateHome': chatHomeFixture((c) => ({ params: { homeId: c.id }, body: { at: '10:00', version: 1 } })),
  'chatPrograms.removeHome': chatHomeFixture((c) => ({ params: { homeId: c.id } })),
  'chatPrograms.people': chatProgramFixture(),
  'chatPrograms.unlink': chatProgramFixture((c) => ({ params: { accountId: c.accountId } })),
  'chatPrograms.lookAtLink': { exempt: 'opened by the secret of a link, which only the person in the chat program got, in the body: it is looked for in the organisation of the path only, so that of another one is 404 (cowork/chat/__tests__/links.integration.ts)' },
  'chatPrograms.claimLink': { exempt: 'the same link: 404 in another organisation (cowork/chat/__tests__/links.integration.ts)' },
  'chatPrograms.hear': { exempt: "a chat program's event, with the program's own proof: it finds its organisation by the id of the program, and nothing is said about it without the proof (cowork/chat/__tests__/hear.integration.ts)", signedOut: { request: { params: { programId: '01a2273d-97a2-7000-9e62-918f72541c90' }, body: {} }, status: 404, code: 'not_found' } },
  'ticketStarts.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: (await aTracker(ctx)).ids }) },
  'ticketStarts.updateWriting': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { report: false, version: 0 } }, ids: [] }) },
  'ticketStarts.read': trackerFixture(),
  'ticketStarts.update': trackerFixture({ body: { assigned: false, version: 0 } }),
  'specs.trackerSync.get': trackerFixture(),
  'specs.trackerSync.update': trackerFixture({ body: { on: true } }),
  'specs.trackerSync.makeWebhook': trackerFixture({ body: { by: 'person' } }),
  'specs.trackerSync.removeWebhook': trackerFixture(),
  'specs.trackerSending.start': trackerFixture({ body: { credential: { token: 'made-up-token-that-writes' } } }),
  'specs.trackerSending.stop': trackerFixture(),
  'specs.trackerSending.changes': trackerFixture(),
  'specs.trackerSending.retry': trackerFixture(),
  'specs.trackers.removeMappingSet': {
    setup: async (ctx) => {
      const set = await aMappingSet(ctx)
      return { input: { params: { orgId: A(ctx), setId: set.id } }, ids: set.ids, mixed: { params: { orgId: B(ctx), setId: set.id } } }
    },
  },
  'specs.pastVersions.list': pastVersionFixture((v, orgId) => ({ params: { orgId, documentId: v.documentId } })),
  'specs.pastVersions.add': pastVersionFixture((v, orgId) => ({
    params: { orgId, documentId: v.documentId },
    body: { version: '1.0', datedOn: '2023-03-12', author: null, approvedBy: 'Written by B', approvedOn: null, meaning: null, fileId: null, url: 'https://wiki.example.test/b' },
  })),
  'specs.pastVersions.read': knowledgeFixture((f, orgId) => ({ params: { orgId, documentId: f.documentId }, body: { fileId: f.fileId } })),
  'specs.pastVersions.fromSource': knowledgeFixture((f, orgId) => ({ params: { orgId, documentId: f.documentId }, body: { fileId: f.fileId } })),
  'specs.pastVersions.confirm': pastVersionFixture((v, orgId) => ({
    params: { orgId, documentId: v.documentId },
    body: { entries: [{ id: v.proposedId, version: '1.0', datedOn: '2023-03-12', author: null, approvedBy: 'Written by B', approvedOn: null, meaning: null }] },
  })),
  'specs.pastVersions.remove': pastVersionFixture((v, orgId) => ({ params: { orgId, documentId: v.documentId }, body: { ids: [v.takenId] } })),
  'specs.pastVersions.table': knowledgeFixture((f, orgId) => ({ params: { orgId, projectId: f.projectId }, body: { fileId: f.fileId } })),
  // SPC-13: export to a repository and downloads in its layout
  'specs.exports.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.exports.get': exportFixture((e, ctx) => ({ params: { orgId: A(ctx), exportId: e } })),
  'specs.imports.create': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, body: { repositoryId: p.connectionId as string } }), { repository: true }),
  'specs.imports.get': importFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i } })),
  'specs.imports.apply': importFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i }, body: { resolutions: { x: { take: 'theirs' } } } })),
  'specs.imports.discard': importFixture((i, ctx) => ({ params: { orgId: A(ctx), importId: i } })),
  'specs.archives.spec': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.archives.project': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId } })),
  'specs.downloads.combined': specFixture((p, ctx) => ({ params: { orgId: A(ctx), projectId: p.projectId }, query: { module: 'specs', specIds: p.specId } })),
  'specs.repoStatus.get': specFixture((p, ctx) => ({ params: { orgId: A(ctx), specId: p.specId } })),
  'specs.collab.socket': {
    exempt:
      'the WebSocket upgrade, authorised by a ticket only the ticket route gives; its cross-organisation cases (a ticket of A on the path of B, a ticket for another document) are in src/specs/collab/__tests__/collab.integration.ts',
  },
  // PLT-18: A's verified domain. B's owner gets 404 for it under B's organisation before the plan or DNS is looked at.
  'sso.domains.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [(await aDomain(ctx)).domain] }) },
  'sso.domains.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { domain: `iso-new-${++n}.a.test` } }, ids: [] }) },
  'sso.domains.verify': {
    setup: async (ctx) => {
      const d = await aDomain(ctx)
      return { input: { params: { orgId: A(ctx), domainId: d.id } }, ids: [d.id, d.domain], mixed: { params: { orgId: B(ctx), domainId: d.id } } }
    },
  },
  'sso.domains.delete': {
    setup: async (ctx) => {
      const d = await aDomain(ctx)
      return { input: { params: { orgId: A(ctx), domainId: d.id } }, ids: [d.id, d.domain], mixed: { params: { orgId: B(ctx), domainId: d.id } } }
    },
  },
  // PLT-18 M2: A's identity provider. B's owner gets 404 for it under B's organisation before the plan is looked at.
  'sso.providers.list': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [(await aProvider(ctx)).id] }) },
  'sso.providers.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { kind: 'oidc', displayName: `iso ${++n}`, oidcIssuer: `https://idp-new-${n}.a.test`, oidcClientId: 'c', oidcClientSecret: 's' } },
      ids: [],
    }),
  },
  'sso.providers.get': providerFixture(),
  'sso.providers.delete': providerFixture(),
  'sso.providers.test': providerFixture(),
  'sso.providers.activate': providerFixture(),
  'sso.providers.disable': providerFixture(),
  'sso.providers.update': {
    setup: async (ctx) => {
      const p = await aProvider(ctx)
      return {
        input: { params: { orgId: A(ctx), providerId: p.id }, body: { displayName: 'changed by B' } },
        ids: [p.id, p.name],
        mixed: { params: { orgId: B(ctx), providerId: p.id }, body: { displayName: 'changed by B' } },
      }
    },
  },
  // PLT-18 M4: A's settings as B's owner: 404 before the plan or the active provider is looked at.
  'sso.directory.get': directoryFixture(null),
  'sso.directory.people': directoryFixture(null),
  'sso.directory.token': directoryFixture(null, { name: 'made by B' }),
  'sso.directory.forget': directoryFixture(null),
  'scim.config': directoryFixture(null),
  'scim.resourceTypes': directoryFixture(null),
  'scim.schemas': directoryFixture(null),
  'scim.users.list': directoryFixture(null),
  'scim.users.create': directoryFixture(null, { userName: 'new-by-b@a.test' }),
  'scim.users.get': directoryFixture('person'),
  'scim.users.replace': directoryFixture('person', { userName: 'changed-by-b@a.test', active: false }),
  'scim.users.update': directoryFixture('person', { Operations: [{ op: 'replace', path: 'active', value: false }] }),
  'scim.users.remove': directoryFixture('person'),
  'scim.groups.list': directoryFixture(null),
  'scim.groups.create': directoryFixture(null, { displayName: 'new by B' }),
  'scim.groups.get': directoryFixture('group'),
  'scim.groups.replace': directoryFixture('group', { displayName: 'changed by B', members: [] }),
  'scim.groups.update': directoryFixture('group', { Operations: [{ op: 'remove', path: 'members' }] }),
  'scim.groups.remove': directoryFixture('group'),
  'sso.settings.update': {
    setup: async (ctx) => {
      const p = await aProvider(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { jitEnabled: true } }, ids: [p.id] }
    },
  },
  'sso.auth.start': { exempt: "public start of a sign-in through an organisation's provider; an unknown slug and one without a provider answer alike" },
  'sso.auth.discover': { exempt: 'public; answers sso or default only, never an organisation' },
  'sso.auth.oidcCallback': { exempt: "an organisation provider's redirect back; bound to the browser's sign-in attempt" },
  'sso.auth.samlAcs': { exempt: "the SAML identity provider's post; checks nothing and answers only a page that posts it on" },
  'sso.auth.samlContinue': { exempt: "a SAML provider's response; bound to the browser's sign-in attempt" },
  'sso.auth.samlMetadata': { exempt: "public: this service's SAML metadata for a provider id, which names no organisation" },
  // HND-01: the MCP endpoint names no organisation; its tools act as the token's person through SPC-01's checks, and
  // answer not_found for another organisation's items (test/mcp.integration.ts).
  'mcp.post': { exempt: "the MCP endpoint's path names no organisation; its tools answer not_found across organisations (HND-01)" },
  // HND-06: the OAuth discovery documents and registration belong to no organisation (GLOBAL_TABLES.md).
  'oauth.serverMetadata': { exempt: 'public OAuth discovery document (RFC 8414); no organisation data' },
  'identity.configuration': { exempt: 'public OpenID Connect discovery document; no organisation data' },
  'identity.keys': { exempt: 'public keys of the platform for the tokens that clouds check; no organisation data' },
  'oauth.resourceMetadataMcp': { exempt: 'public OAuth discovery document (RFC 9728); no organisation data' },
  'oauth.resourceMetadataApi': { exempt: 'public OAuth discovery document (RFC 9728); no organisation data' },
  'oauth.resourceMetadataGateway': { exempt: 'public OAuth discovery document (RFC 9728); no organisation data' },
  'oauth.register': { exempt: 'public dynamic client registration (RFC 7591); a client belongs to no organisation' },
  'oauth.authorize': { exempt: 'public OAuth authorization request (RFC 6749 §4.1.1); it stores a request that belongs to no one yet' },
  'oauth.token': { exempt: 'public OAuth token endpoint: the code or refresh token is the credential, and tokens carry no organisation access' },
  'oauth.revoke': { exempt: 'public OAuth token revocation (RFC 7009): whoever holds a token may end it; no organisation data' },
  'oauth.deviceAuthorization': { exempt: 'public first step of signing in with a code (RFC 8628); it stores a request that belongs to no one yet' },
  // CLI-1: the code of a program that a member of A opened already: nobody else can open it. The switch is an organisation's, so to somebody in none it is off
  'oauth.device.open': { setup: async (ctx) => ({ ...(await aDeviceCode(ctx)), expectOfNoOrg: 403 }) },
  // HND-06: an authorization request a member of A opened is theirs; a member of B neither sees nor decides it.
  'oauth.requests.get': { setup: async (ctx) => aOAuthRequest(ctx, undefined) },
  'oauth.requests.decide': { setup: async (ctx) => aOAuthRequest(ctx, { allow: true }) },
  // Connected apps: B's member sees only their own grants (none of A's), and A's owner's grant is "not found" to them
  'me.oauthGrants.list': { setup: async (ctx) => ({ input: {}, ids: [await aOAuthGrant(ctx)], expect: 200 }) },
  'me.oauthGrants.revoke': {
    setup: async (ctx) => {
      const id = await aOAuthGrant(ctx)
      return { input: { params: { grantId: id } }, ids: [id] }
    },
  },
  // SAG-03: A's Skills Library, by B's members: 404 for A's organisation, and for A's skills and workspaces under B's
  // (nothing published, reviewed, installed or read; no skill id, name or SHA-256 of A in any answer)
  'skills.library.publish': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, query: { source: 'workspace' } }, ids: [] }) },
  'skills.library.publishFromWorkspace': {
    setup: async (ctx) => {
      const ws = await aWorkspace(ctx)
      await ctx.world.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws.id}`
      const body = { slug: 'b-skill', source: 'workspace' }
      return { input: { params: { orgId: A(ctx), workspaceId: ws.id }, body }, ids: [ws.id, ws.name], mixed: { params: { orgId: B(ctx), workspaceId: ws.id }, body } }
    },
  },
  'skills.library.list': {
    setup: async (ctx) => {
      const s = await aLibrarySkill(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: s.ids }
    },
  },
  'skills.library.get': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId } })),
  'skills.library.update': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId }, body: { forEveryone: true } })),
  'skills.library.bundle': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId, version: '1' } })),
  'skills.library.approve': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId, version: '1' } })),
  'skills.library.reject': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId, version: '1' } })),
  'skills.library.deprecate': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId } })),
  'skills.library.settings.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  'skills.library.settings.update': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { reviewRequired: true } }, ids: [] }) },
  'skills.library.workspaceInstall': libraryWorkspaceFixture(),
  'skills.library.workspaceUninstall': libraryWorkspaceFixture(),
  'skills.library.meInstall': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId } })),
  'skills.library.meUninstall': librarySkillFixture((skillId, orgId) => ({ params: { orgId, skillId } })),
  'skills.library.mine': {
    setup: async (ctx) => {
      const s = await aLibrarySkill(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: s.ids }
    },
  },
  // STU-1: who may approve and how many people that are is said to members only
  'studio.home.get': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [] }) },
  // STU-2: the projects of A, their versions and files
  'studio.projects.list': {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: p.ids }
    },
  },
  'studio.pipeline.send': studioProjectFixture({ body: packageForm(SMALL_PACKAGE, { base: 'newest' }) }),
  'studio.pipeline.check': studioProjectFixture({ body: packageForm(SMALL_PACKAGE) }),
  'studio.pipeline.tests': studioTestRunFixture({ stop: true }),
  'studio.pipeline.release': studioReleaseFixture({ ofRelease: true }),
  'studio.pipeline.places': studioProjectFixture(),
  'studio.projects.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { title: 'Made by B' } }, ids: [] }) },
  'studio.projects.get': studioProjectFixture(),
  'studio.projects.update': studioProjectFixture({ body: { title: 'Renamed by B' } }),
  'studio.projects.delete': studioProjectFixture(),
  'studio.projects.bringBack': studioProjectFixture({ deleted: true }),
  // ORG-1: who sees a project, the groups, and the projects that are shut
  'studio.access.get': studioAccessFixture({ of: 'project' }),
  'studio.access.open': studioAccessFixture({ of: 'project', body: () => ({ access: 'everyone', was: 'people' }) }),
  'studio.access.find': studioAccessFixture({ of: 'project', query: { q: 'a-secret' } }),
  'studio.access.add': studioAccessFixture({ of: 'project', body: ({ userId }) => ({ kind: 'person', id: userId, may: 'look' }) }),
  'studio.access.change': studioAccessFixture({ of: 'entry', body: () => ({ may: 'change', was: 'look' }) }),
  'studio.access.remove': studioAccessFixture({ of: 'entry' }),
  'studio.access.settings': studioAccessFixture({ of: 'org' }),
  'studio.access.updateSettings': studioAccessFixture({ of: 'org', body: () => ({ newProjects: 'people' }) }),
  'studio.access.shut': studioAccessFixture({ of: 'org' }),
  'studio.access.people': studioAccessFixture({ of: 'org' }),
  'studio.access.person': studioAccessFixture({ of: 'maker' }),
  'studio.access.personProjects': studioAccessFixture({ of: 'maker' }),
  'studio.access.letIn': studioAccessFixture({ of: 'project', body: () => ({ may: 'manage', reason: 'By B' }) }),
  // BLD-8: branches
  'studio.branches.list': studioBranchFixture({ of: 'project' }),
  'studio.branches.make': studioBranchFixture({ of: 'project', body: ({ branchId }) => ({ name: 'made-by-b', from: branchId }) }),
  'studio.branches.rename': studioBranchFixture({ of: 'branch', body: ({ name }) => ({ name: 'renamed-by-b', was: name }) }),
  'studio.branches.rules': studioBranchFixture({ of: 'branch', body: () => ({ protected: true, mayRelease: true, was: { protected: false, mayRelease: false } }) }),
  'studio.branches.delete': studioBranchFixture({ of: 'branch', query: { version: '1' } }),
  'studio.branches.bringBack': studioBranchFixture({ of: 'deleted' }),
  'studio.branches.takeIn': studioGitFixture({ body: (_, { outside }) => ({ name: outside }) }),
  // BLD-9: what goes from one branch into another
  'studio.promotions.list': studioPromotionFixture({ of: 'project' }),
  'studio.promotions.look': studioPromotionFixture({ of: 'project', body: ({ branchId }) => ({ into: branchId }) }),
  'studio.promotions.compare': studioPromotionFixture({ of: 'project', body: ({ branchId }) => ({ into: branchId }) }),
  'studio.promotions.files': studioPromotionFixture({ of: 'project', body: ({ branchId }) => ({ into: branchId, paths: ['agents/clerk.yaml'] }) }),
  'studio.promotions.bring': studioPromotionFixture({ of: 'project', body: ({ branchId }) => ({ into: branchId, way: 'direct', version: 1, target: 1 }) }),
  'studio.promotions.get': studioPromotionFixture({ of: 'asked' }),
  'studio.promotions.answer': studioPromotionFixture({ of: 'asked', body: () => ({ said: 'no', note: 'Said by B' }) }),
  'studio.promotions.renew': studioPromotionFixture({ of: 'asked', body: () => ({ version: 1, target: 1 }) }),
  'studio.promotions.withdraw': studioPromotionFixture({ of: 'asked' }),
  'studio.promotions.undo': studioPromotionFixture({ of: 'done', body: () => ({ target: 1 }) }),
  'studio.promotions.request': studioPromotionFixture({ of: 'asked' }),
  'studio.promotions.merge': studioPromotionFixture({ of: 'asked', body: () => ({ head: 'a'.repeat(40), way: 'merge' }) }),
  'studio.ways.list': studioWayFixture({ of: 'ways' }),
  'studio.ways.create': studioWayFixture({ of: 'ways', body: () => ({ name: `Made by B ${++n}`, isDefault: false, steps: TWO_STEPS }) }),
  'studio.ways.change': studioWayFixture({ of: 'way', query: { version: '1' }, body: () => ({ name: `Changed by B ${++n}`, isDefault: false, steps: TWO_STEPS }) }),
  'studio.ways.delete': studioWayFixture({ of: 'way', query: { version: '1' } }),
  'studio.ways.get': studioWayFixture({ of: 'project' }),
  'studio.ways.choose': studioWayFixture({ of: 'project', body: () => ({ choice: 'none' }) }),
  'studio.ways.values': studioWayFixture({ of: 'project' }),
  'studio.ways.settings': studioWayFixture({ of: 'project' }),
  'studio.ways.addValue': studioWayFixture({ of: 'project', body: () => ({ file: 'agent-package.yaml', path: ['name'] }) }),
  'studio.ways.putValue': studioWayFixture({ of: 'value', body: ({ projectId }) => ({ branch: projectId, version: 2, value: 'changed-by-b' }) }),
  'studio.ways.removeValue': studioWayFixture({ of: 'value' }),
  'studio.locks.list': studioLockFixture({ of: 'project' }),
  'studio.locks.lock': studioLockFixture({ of: 'project', body: { reason: 'Locked by B' } }),
  'studio.locks.unlock': studioLockFixture({ of: 'lock' }),
  'studio.locks.ask': studioLockFixture({ of: 'lock', body: { words: 'Asked by B' } }),
  // ORG-3: units
  'studio.units.list': studioUnitFixture(() => ({ namesNothing: true })),
  'studio.units.create': studioUnitFixture(({ top }) => ({ body: { name: 'Made by B', parentId: top } })),
  'studio.units.sight': studioUnitFixture(({ unitId, other }) => ({ query: { from: unitId, to: other } })),
  'studio.units.get': studioUnitFixture(({ unitId }) => ({ params: { unitId } })),
  'studio.units.rename': studioUnitFixture(({ unitId, name }) => ({ params: { unitId }, body: { name: 'Renamed by B', was: name } })),
  'studio.units.lookAtMove': studioUnitFixture(({ unitId, other }) => ({ params: { unitId }, query: { to: other } })),
  'studio.units.move': studioUnitFixture(({ unitId, other, top }) => ({ params: { unitId }, body: { to: other, was: top } })),
  'studio.units.lookAtClose': studioUnitFixture(({ unitId }) => ({ params: { unitId } })),
  'studio.units.close': studioUnitFixture(({ unitId }) => ({ params: { unitId }, body: { projects: 'up', saw: 1 } })),
  'studio.units.people': studioUnitFixture(({ unitId }) => ({ params: { unitId } })),
  'studio.units.rules': studioUnitFixture(({ unitId }) => ({ params: { place: unitId } })),
  'studio.units.setRules': studioUnitFixture(({ unitId }) => ({ params: { place: unitId }, body: { rules: { models: null, connections: null, monthUsd: '1', approverOfUnit: false, content: [] }, was: 0 } })),
  'studio.units.find': studioUnitFixture(({ unitId }) => ({ params: { unitId }, query: { q: 'a-secret' } })),
  'studio.units.addPerson': studioUnitFixture(({ other, userId }) => ({ params: { unitId: other }, body: { kind: 'person', id: userId, may: 'look' } })),
  'studio.units.changePerson': studioUnitFixture(({ unitId, placeId }) => ({ params: { unitId, entryId: placeId }, body: { may: 'change', was: 'look' } })),
  'studio.units.removePerson': studioUnitFixture(({ unitId, placeId }) => ({ params: { unitId, entryId: placeId } })),
  'studio.units.placeProject': studioUnitFixture(({ projectId, unitId, other }) => ({ params: { projectId }, body: { unitId: other, was: unitId } })),
  'studio.units.placeRuntime': studioUnitFixture(({ runtimeId, unitId, other }) => ({ params: { runtimeId }, body: { unitId: other, was: unitId } })),
  'studio.units.placeText': studioUnitFixture(({ textId, unitId, other }) => ({ params: { textId }, body: { unitId: other, was: unitId } })),
  'studio.units.placeEntry': studioUnitFixture(({ entryId, unitId, other }) => ({ params: { entryId }, body: { unitId: other, was: unitId } })),
  'studio.groups.list': studioAccessFixture({ of: 'org' }),
  'studio.groups.create': studioAccessFixture({ of: 'org', body: () => ({ name: 'Made by B' }) }),
  'studio.groups.get': studioAccessFixture({ of: 'group' }),
  'studio.groups.find': studioAccessFixture({ of: 'group' }),
  'studio.groups.update': studioAccessFixture({ of: 'group', body: () => ({ name: 'Renamed by B' }) }),
  'studio.groups.delete': studioAccessFixture({ of: 'group' }),
  'studio.groups.add': studioAccessFixture({ of: 'person' }),
  'studio.groups.remove': studioAccessFixture({ of: 'person' }),
  'studio.versions.list': studioProjectFixture(),
  'studio.versions.sittings': studioProjectFixture(),
  'studio.versions.save': studioProjectFixture({ body: { base: 2, files: [{ path: 'agents/by-b.yaml', content: 'id: by-b\n' }] } }),
  'studio.versions.get': studioProjectFixture({ params: { version: '2' } }),
  'studio.versions.files': studioProjectFixture({ params: { version: '1' } }),
  'studio.versions.file': studioProjectFixture({ params: { version: '1' }, query: { path: 'agents/secret-of-a.yaml' } }),
  'studio.versions.package': studioProjectFixture({ params: { version: '1' } }),
  'studio.notes.people': studioProjectFixture({ query: { q: 'a' } }),
  'studio.versions.download': studioProjectFixture({ params: { version: '1' }, query: { as: 'zip' } }),
  'studio.versions.restore': studioProjectFixture({ params: { version: '1' }, body: { base: 2 } }),
  'studio.versions.compare': studioProjectFixture({ query: { from: '1', to: '2' } }),
  // #1770: the list of all agents
  'studio.agents.list': {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids: p.ids }
    },
  },
  // FLW-5: what the projects offer to each other
  'studio.packages.list': studioPackagesFixture(),
  'studio.packages.get': studioPackagesFixture({ ofPackage: true }),
  // OBS-5: all Runtimes with their areas
  'studio.allRuntimes.get': studioAllRuntimesFixture(),
  'studio.allRuntimes.csv': studioAllRuntimesFixture(),
  'studio.allRuntimes.use': studioAllRuntimesFixture(),
  'studio.allRuntimes.useFile': studioAllRuntimesFixture(),
  // SEE-4: who builds
  'studio.builders.get': studioBuildersFixture(),
  'studio.builders.file': studioBuildersFixture(),
  'studio.builders.setPeople': studioBuildersFixture({ shown: false }),
  // LIB-1: who answers for them, their folders and tags, and those of other platforms
  'studio.registry.list': studioRegistryFixture(),
  'studio.registry.csv': studioRegistryFixture(),
  'studio.registry.agent': studioRegistryFixture(({ projectId }) => ({ params: { projectId, agent: 'secret-of-a' } })),
  'studio.registry.note': studioRegistryFixture(({ projectId }) => ({ body: { agents: [{ projectId, agent: 'secret-of-a', revision: 1 }], addTags: ['by B'] } })),
  'studio.registry.makeFolder': studioRegistryFixture(() => ({ namesNothing: true, body: { name: `By B ${++n}` } })),
  'studio.registry.renameFolder': studioRegistryFixture(({ folderId, folder }) => ({ params: { folderId }, body: { name: `By B ${++n}`, before: folder } })),
  'studio.registry.deleteFolder': studioRegistryFixture(({ folderId }) => ({ params: { folderId } })),
  'studio.registry.addOutside': studioRegistryFixture(() => ({ namesNothing: true, body: OUTSIDE_BY_B })),
  'studio.registry.outside': studioRegistryFixture(({ outsideId }) => ({ params: { outsideId } })),
  'studio.registry.changeOutside': studioRegistryFixture(({ outsideId }) => ({ params: { outsideId }, body: { ...OUTSIDE_BY_B, revision: 1 } })),
  'studio.registry.deleteOutside': studioRegistryFixture(({ outsideId }) => ({ params: { outsideId } })),
  'studio.registry.readCard': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { card: '{"name":"By B","url":"https://b.example.test"}' } }, ids: [] }) },
  'studio.registry.views': {
    setup: async (ctx) => {
      const [id, name] = [Bun.randomUUIDv7(), `a-secret-view-${++n}`]
      for (const { userId } of Object.values(ctx.members.A)) await ctx.world.t.admin`insert into studio_registry_views (id, org_id, user_id, name, name_key, query, created_at) values (${Bun.randomUUIDv7()}, ${A(ctx)}, ${userId}, ${name}, ${name}, '{}', now())`
      return { input: { params: { orgId: A(ctx) } }, ids: [id, name] }
    },
  },
  'studio.registry.keepView': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'By B', filters: {}, again: true } }, ids: [] }) },
  'studio.registry.deleteView': {
    setup: async (ctx) => {
      const [id, name] = [Bun.randomUUIDv7(), `a-secret-view-${++n}`]
      await ctx.world.t.admin`insert into studio_registry_views (id, org_id, user_id, name, name_key, query, created_at) values (${id}, ${A(ctx)}, ${ctx.members.A.viewer.userId}, ${name}, ${name}, '{}', now())`
      return { input: { params: { orgId: A(ctx), viewId: id } }, ids: [id, name], mixed: { params: { orgId: B(ctx), viewId: id } } }
    },
  },
  // BLD-3: the fields that each agent has, what is noted in them, and the file that brings notes
  'studio.registry.fields': studioRegistryFixture(),
  'studio.registry.makeField': studioRegistryFixture(() => ({ namesNothing: true, body: { name: `By B ${++n}`, kind: 'text' } })),
  'studio.registry.changeField': studioRegistryFixture(({ field }) => ({ params: { fieldId: field.id }, body: { name: `By B ${++n}`, kind: 'text', revision: 1 } })),
  'studio.registry.deleteField': studioRegistryFixture(({ field }) => ({ params: { fieldId: field.id } })),
  'studio.registry.agentNotes': studioRegistryFixture(({ projectId }) => ({ params: { projectId, agent: 'secret-of-a' } })),
  'studio.registry.outsideNotes': studioRegistryFixture(({ outsideId }) => ({ params: { outsideId } })),
  'studio.registry.offerValues': studioRegistryFixture(({ field }) => ({ query: { note: field.id } })),
  'studio.registry.setValues': studioRegistryFixture(({ projectId, field }) => ({ body: { changes: [{ of: { projectId, agent: 'secret-of-a' }, note: field.name, values: ['By B'], revision: 1 }] } })),
  'studio.registry.lookValuesFile': studioRegistryFixture(() => ({ namesNothing: true, body: { fileName: 'by-b.csv', content: Buffer.from('Agent,Project,By B\nsecret-of-a,,x').toString('base64') } })),
  'studio.registry.takeValuesFile': studioRegistryFixture(() => ({ namesNothing: true, body: { fileName: 'by-b.csv', content: Buffer.from('Agent,Project,By B\nsecret-of-a,,x').toString('base64'), columns: ['By B'], seen: 'nothing' } })),
  'studio.registry.settings': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { ownersNeeded: false } }, ids: [] }) },
  // LIB-5: what somebody has seen of the tours is theirs, in every organisation
  // RDY-1: the new parts of the organisation, one of which somebody turned and one that they ask for
  'studio.parts.list': studioPartFixture({}),
  'studio.parts.stops': studioPartFixture({ part: 'cnx' }),
  'studio.parts.turn': studioPartFixture({ part: 'cnx', body: { isOn: true, reason: 'Turned by B', number: 1 } }),
  'studio.parts.ask': studioPartFixture({ part: 'hst', body: { for: 'Asked for by B' } }),
  'studio.tours.list': { setup: (ctx) => seenTour(ctx, 'chat') },
  'studio.tours.keep': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), tour: 'chat' }, body: { step: 'by_b', address: null } }, ids: [] }) },
  'coworkTours.list': { setup: (ctx) => seenTour(ctx, 'cowork_places') },
  'coworkTours.keep': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), tour: 'cowork_places' }, body: { step: 'by_b', address: null } }, ids: [] }) },
  'companyMapWords.list': { setup: (ctx) => aChosenWord(ctx) },
  'companyMapWords.offered': { setup: async (ctx) => { const { input, ids } = await aChosenWord(ctx); return { input: { ...input, query: { words: 'secret' } }, ids } } },
  'companyMapWords.forget': { setup: async (ctx) => { const { input, ids } = await aChosenWord(ctx); return { input: { ...input, query: { id: ids[0]! } }, ids } } },
  'companyMapTours.list': { setup: (ctx) => seenTour(ctx, 'map_graph') },
  'companyMapTours.keep': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), tour: 'map_graph' }, body: { step: 'by_b', address: null } }, ids: [] }) },
  // the five steps of each project
  'studio.progress.list': {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      return { input: { params: { orgId: A(ctx) }, query: { project: p.ids[0]! } }, ids: p.ids }
    },
  },
  // #1771: the shared texts
  'studio.contentRules.page': studioContentRulesFixture(),
  'studio.contentRules.versions': studioContentRulesFixture(),
  'studio.contentRules.version': studioContentRulesFixture({ number: true }),
  'studio.contentRules.file': studioContentRulesFixture({ number: true }),
  'studio.contentRules.save': studioContentRulesFixture({ body: (draft) => ({ draft, newest: 1, rules: { models: { names: ['of-b'] } } }) }),
  'studio.contentRules.goBack': studioContentRulesFixture({ body: () => ({ to: 1 }) }),
  'studio.contentRules.discard': studioContentRulesFixture({ body: (draft) => draft }),
  'studio.contentRules.ask': studioContentRulesFixture({ body: (draft) => ({ ...draft, words: 'By B' }) }),
  'studio.contentRules.withdraw': studioContentRulesFixture({ state: 'asked', body: (draft) => draft }),
  'studio.contentRules.approve': studioContentRulesFixture({ state: 'asked', body: (draft) => ({ ...draft, words: 'By B' }) }),
  'studio.contentRules.refuse': studioContentRulesFixture({ state: 'asked', body: (draft) => ({ ...draft, words: 'By B' }) }),
  'studio.contentRules.statement': studioContentRulesFixture({ state: 'approved' }),
  'studio.contentRules.sign': studioContentRulesFixture({ state: 'approved', body: ({ id }) => ({ id, keyId: '00000000-0000-7000-8000-000000000000' }) }),
  'studio.contentRules.try': studioContentRulesFixture({ body: () => ({ rules: 'newest', place: 'input', projectId: null, text: 'By B' }) }),
  'studio.contentRules.tryFile': studioContentRulesFixture({ query: { name: 'b.txt' } }),
  'studio.contentRules.tryInRuntime': studioContentRulesFixture({ body: () => ({ rules: 'newest', place: 'input', projectId: NOBODYS_ID, runtimeId: NOBODYS_ID, area: 'b', text: 'By B' }) }),
  'studio.contentRules.examples': studioContentRulesFixture(),
  'studio.contentRules.addExample': studioContentRulesFixture({ body: () => EXAMPLE_BY_B }),
  'studio.contentRules.changeExample': studioContentRulesFixture({ example: true, body: () => ({ revision: 1, example: EXAMPLE_BY_B }) }),
  'studio.contentRules.deleteExample': studioContentRulesFixture({ example: true }),
  'studio.contentRules.runExamples': studioContentRulesFixture({ body: () => ({ rules: 'newest', after: null }) }),
  'studio.contentRules.setsSeen': studioContentRulesFixture(),
  'studio.contentRules.measures': studioContentRulesFixture({ query: { rules: 'newest' } }),
  'studio.contentRules.compare': studioContentRulesFixture({ body: () => ({ rules: 'newest', projectId: NOBODYS_ID, runtimeId: NOBODYS_ID, area: 'b', language: 'en' }) }),
  'studio.contentRules.measure': studioContentRulesFixture({ body: () => ({ rules: 'newest', projectId: NOBODYS_ID, runtimeId: NOBODYS_ID, area: 'b', rule: 'promises-return' }) }),
  'studio.contentRules.setReport': studioContentRulesFixture({ set: true, query: { format: 'json' } }),
  'studio.contentRules.timeReport': studioContentRulesFixture({ query: today() }),
  'studio.contentRules.timeFile': studioContentRulesFixture({ query: { ...today(), format: 'json' } }),
  'studio.contentRules.begin': studioContentRulesFixture({ params: { beginning: 'bank' }, body: (draft) => ({ draft, newest: 1 }) }),
  'studio.rulePapers.page': studioRulePapersFixture(),
  'studio.rulePapers.setState': studioRulePapersFixture({ point: true, body: { state: 'effective', evidence: 'good', reason: 'By B', seen: 1 } }),
  'studio.rulePapers.addFile': studioRulePapersFixture({ query: { name: 'by-b.txt', point: 'irap:Papers.1' } }),
  'studio.rulePapers.file': studioRulePapersFixture({ file: true }),
  'studio.rulePapers.setPoints': studioRulePapersFixture({ file: true, body: { points: ['irap:Papers.2'], seen: 1 } }),
  'studio.rulePapers.delete': studioRulePapersFixture({ file: true }),
  'studio.rulePapers.archive': studioRulePapersFixture({ query: { timeZone: 'Australia/Canberra' } }),
  'studio.mailDesigns.list': studioMailDesignsFixture(),
  'studio.mailDesigns.create': studioMailDesignsFixture({ name: 'written-by-b', title: 'By B' }),
  'studio.mailDesigns.allowFront': studioMailDesignsFixture({ address: 'https://by-b.globex.test/', reason: 'By B' }),
  'studio.mailDesigns.removeFront': studioMailDesignsFixture({ address: 'https://by-b.globex.test/' }),
  'studio.mailDesigns.get': studioMailDesignFixture(),
  'studio.mailDesigns.delete': studioMailDesignFixture(),
  'studio.mailDesigns.version': studioMailDesignFixture({ of: 'version' }),
  'studio.mailDesigns.file': studioMailDesignFixture({ of: 'version' }),
  'studio.mailDesigns.save': studioMailDesignFixture({ body: () => ({ revision: 1, title: 'By B', design: { colours: { header: '#000000', button: '#000000' }, texts: { en: { header: 'By B', footer: '' } } } }) }),
  'studio.mailDesigns.discard': studioMailDesignFixture({ body: () => ({ revision: 1 }) }),
  'studio.mailDesigns.goBack': studioMailDesignFixture({ body: () => ({ revision: 1, to: 1 }) }),
  'studio.mailDesigns.test': studioMailDesignFixture({ body: () => ({ revision: 1, language: 'en' }) }),
  'studio.mailDesigns.use': studioMailDesignFixture({ body: () => ({ revision: 1 }) }),
  'studio.mailDesigns.statement': studioMailDesignFixture({ waits: true }),
  'studio.mailDesigns.sign': studioMailDesignFixture({ waits: true, body: ({ keyId }) => ({ revision: 1, keyId }) }),
  'studio.mailDesigns.withdraw': studioMailDesignFixture({ waits: true, body: () => ({ revision: 1 }) }),
  'studio.companyMap.ofProject': studioCompanyMapFixture(),
  'studio.companyMap.entries': studioCompanyMapFixture({ query: ({ id }) => ({ search: id }) }),
  'studio.companyMap.effect': studioCompanyMapFixture({ body: ({ entry }) => ({ entries: [entry] }) }),
  'studio.companyMap.take': studioCompanyMapFixture({ body: ({ entry, at, base }) => ({ entries: [{ ...entry, at }], base }) }),
  'studio.companyMap.given': studioCompanyMapFixture({ body: ({ own }) => ({ entries: [own] }) }),
  'studio.companyMap.give': studioCompanyMapFixture({ body: ({ own, base }) => ({ entries: [own], base }) }),
  'studio.companyMap.projects': studioCompanyMapFixture({ ofOrg: true }),
  'studio.decisionTables.list': {
    setup: async (ctx) => {
      const { ids } = await studioDecisionTableFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.decisionTables.create': {
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      return { input: { params: { orgId: A(ctx) }, body: { projectId: p.projectId, rule: 'written-by-b', base: 1 } }, ids: p.ids }
    },
  },
  'studio.decisionTables.get': studioDecisionTableFixture(),
  'studio.decisionTables.write': studioDecisionTableFixture({ body: ({ name, projectId }) => ({ projectId, rule: name, base: 1, from: 1 }) }),
  'studio.decisionTables.change': studioDecisionTableFixture({ body: () => ({ owner: { role: 'written-by-b' } }) }),
  'studio.decisionTables.delete': studioDecisionTableFixture(),
  'studio.decisionTables.version': studioDecisionTableFixture({ of: 'version' }),
  'studio.decisionTables.decide': studioDecisionTableFixture({ of: 'version', body: () => ({ decision: 'refuse', reason: 'by B' }) }),
  'studio.decisionTables.ofProject': studioDecisionTableFixture({ of: 'project' }),
  'studio.decisionTables.effect': studioDecisionTableFixture({ of: 'effect' }),
  'studio.decisionTables.take': studioDecisionTableFixture({ of: 'project', body: ({ tableId }) => ({ tableId, version: 1, base: 1 }) }),
  'studio.judges.list': {
    setup: async (ctx) => {
      const { ids } = await studioJudgeFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.judges.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { file: { title: 'Written by B', question: 'By B?', scale: 'yes_no' } } }, ids: [A(ctx)] }) },
  'studio.judges.get': studioJudgeFixture(),
  'studio.judges.write': studioJudgeFixture({ body: () => ({ base: 1, file: { title: 'Written by B', question: 'By B?', scale: 'yes_no' } }) }),
  'studio.judges.version': studioJudgeFixture({ of: 'version' }),
  'studio.judges.delete': studioJudgeFixture(),
  'studio.judges.answers': studioJudgeFixture(),
  'studio.judges.addAnswers': studioJudgeFixture({ body: () => ({ answers: [{ name: 'by-b', text: 'By B.' }] }) }),
  'studio.judges.answer': studioJudgeFixture({ of: 'answer' }),
  'studio.judges.mark': studioJudgeFixture({ of: 'answer', body: () => ({ mark: 0, was: 1, version: 1 }) }),
  'studio.judges.deleteAnswer': studioJudgeFixture({ of: 'answer' }),
  'studio.judges.ofProject': studioJudgeFixture({ of: 'project' }),
  'studio.judges.use': studioJudgeFixture({ of: 'project', body: (name) => ({ name, on: true, base: 1 }) }),
  'studio.judges.takeAll': studioJudgeFixture({ of: 'project', body: () => ({ judges: ['tone'], base: 1 }) }),
  'studio.judges.setSeverity': studioJudgeFixture({ of: 'project', body: (name) => ({ base: 1, judges: [{ name, severity: { critical: 0 } }] }) }),
  // the names of the judges of the program are the same in every organisation
  'studio.judges.severity': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), judgeId: 'tone' }, body: { severity: { critical: 1 }, was: { medium: 1, low: 3 } } }, ids: [A(ctx)] }) },
  'studio.judges.measure': studioJudgeFixture({ of: 'measure', body: () => ({ version: 1, runtimeId: Bun.randomUUIDv7(), area: 'finance' }) }),
  'studio.judges.stop': studioJudgeFixture({ of: 'measurement' }),
  'studio.judges.propose': studioProgramJudgeFixture({ of: 'project', body: (name) => ({ name, base: 3, was: 1 }) }),
  'studio.judges.decide': studioProgramJudgeFixture({ of: 'library', body: () => ({ decision: 'approve' }) }),
  'studio.judges.runs': studioProgramJudgeFixture({ of: 'project' }),
  'studio.judges.try': studioProgramJudgeFixture({
    of: 'project',
    body: (name) => ({ name, file: { title: 'By B', code: { language: 'python', script: 'by-b' } }, code: { language: 'python', text: 'def judge(seen):\n    return "right"\n' }, from: 'tests', runtimeId: Bun.randomUUIDv7(), area: 'finance' }),
  }),
  'studio.judges.tried': studioProgramJudgeFixture({ of: 'try' }),
  'studio.judges.stopTry': studioProgramJudgeFixture({ of: 'try' }),
  'studio.classes.list': studioClassFixture({ of: 'project' }),
  'studio.classes.get': studioClassFixture(),
  'studio.classes.add': studioClassFixture({ body: () => ({ cases: [{ of: 'By B.', class: 'order' }] }) }),
  'studio.classes.case': studioClassFixture({ of: 'case' }),
  'studio.classes.mark': studioClassFixture({ of: 'case', body: () => ({ class: 'other', was: 'a-secret-class' }) }),
  'studio.classes.delete': studioClassFixture({ body: (caseId) => ({ cases: [caseId] }) }),
  'studio.classes.take': studioClassFixture({ of: 'other', body: () => ({ workflow: 'a-secret-mailbox', step: 'a-secret-step' }) }),
  'studio.classes.measure': studioClassFixture({ body: () => ({ of: `sha256:${'a'.repeat(64)}`, runtimeId: Bun.randomUUIDv7(), area: 'finance' }) }),
  'studio.classes.stop': studioClassFixture({ of: 'measurement' }),
  'studio.systems.places': studioSystemsFixture(),
  'studio.systems.ask': studioSystemsFixture({ body: true }),
  'studio.systems.work': studioSystemsFixture({ ofWork: true }),
  'studio.systems.stop': studioSystemsFixture({ ofWork: true }),
  'studio.tables.asked': studioMapFixture(),
  'studio.tables.places': studioTablesFixture(),
  'studio.tables.ask': studioTablesFixture({ body: true }),
  'studio.tables.work': studioTablesFixture({ ofWork: true }),
  'studio.tables.stop': studioTablesFixture({ ofWork: true }),
  'studio.texts.list': {
    setup: async (ctx) => {
      const { ids } = await studioTextFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.texts.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { title: 'Written by B', description: 'By B.', body: 'By B.' } }, ids: [A(ctx)] }) },
  'studio.texts.get': studioTextFixture(),
  'studio.texts.write': studioTextFixture({ body: () => ({ base: 1, title: 'Written by B', description: 'By B.', body: 'By B.' }) }),
  'studio.texts.version': studioTextFixture({ ofVersion: true }),
  'studio.texts.delete': studioTextFixture(),
  'studio.texts.ofProject': studioTextFixture({ ofProject: true }),
  'studio.texts.take': studioTextFixture({ ofProject: true, body: (textId) => ({ textId, version: 1, base: 1 }) }),
  // LIB-2: the library of skills
  'studio.skills.list': {
    setup: async (ctx) => {
      const { ids } = await studioTextFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.skills.create': {
    setup: async (ctx) => ({
      input: { params: { orgId: A(ctx) }, body: { title: 'Written by B', given: { kind: 'hand', files: [{ path: 'SKILL.md', content: '---\nname: written-by-b\ndescription: By B.\n---\n\nBy B.\n' }] } } }, ids: [A(ctx)],
    }),
  },
  'studio.skills.look': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { repositoryId: Bun.randomUUIDv7() } }, ids: [A(ctx)] }) },
  'studio.skills.get': studioTextFixture(),
  'studio.skills.change': studioTextFixture({ body: () => ({ audience: 'projects' }) }),
  'studio.skills.write': studioTextFixture({ body: () => ({ base: 1, title: 'Written by B', given: { kind: 'hand', files: [{ path: 'notes.md', content: 'By B.' }] } }) }),
  'studio.skills.file': studioTextFixture({ ofVersion: true, query: { path: 'SKILL.md' } }),
  'studio.skills.decide': studioTextFixture({ ofVersion: true, body: () => ({ decision: 'approve' }) }),
  // BLD-7: skills from any Git address
  'studio.skills.addresses': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) } }, ids: [A(ctx)] }) },
  'studio.skills.allow': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { base: 0, rule: 'none', reason: 'Written by B' } }, ids: [A(ctx)] }) },
  'studio.skills.take': {
    setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { from: { kind: 'git', repositoryId: Bun.randomUUIDv7() }, ref: { kind: 'default', name: null }, commit: 'a'.repeat(40), skills: [{ folder: 'x', title: 'Taken by B' }] } }, ids: [A(ctx)] }),
  },
  'studio.skills.decideAll': {
    setup: async (ctx) => {
      const { ids, input } = await studioTextFixture().setup!(ctx)
      const body = { decision: 'approve', skills: [{ id: input.params!.textId, version: 1 }] }
      return { input: { params: { orgId: A(ctx) }, body }, ids, mixed: { params: { orgId: B(ctx) }, body } }
    },
  },
  'studio.skills.together': studioTextFixture(),
  'studio.skills.lookAgain': studioTextFixture(),
  'studio.skills.newer': studioTextFixture(),
  'studio.skills.takeNewer': studioTextFixture({ body: () => ({ base: 1, commit: 'a'.repeat(40) }) }),
  // BLD-6: the ready skills. Themselves they are the same for everybody
  'studio.readySkills.list': { setup: async (ctx) => { const { ids } = await studioReadyFixture('library').setup!(ctx); return { input: { params: { orgId: A(ctx) } }, ids: [A(ctx), ...ids] } } },
  'studio.readySkills.get': { setup: async (ctx) => { const { ids } = await studioReadyFixture('project').setup!(ctx); return { input: { params: { orgId: A(ctx), readyId: 'meeting-minutes' } }, ids: [A(ctx), ...ids] } } },
  'studio.readySkills.take': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), readyId: 'summaries' }, body: { version: readySkill('summaries').version, language: 'en', name: `taken-by-b-${++n}`, title: 'Taken by B' } }, ids: [A(ctx)] }) },
  'studio.readySkills.try': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx), readyId: 'summaries' }, body: { language: 'en' } }, ids: [A(ctx)] }) },
  'studio.readySkills.newer': studioReadyFixture('library'),
  'studio.readySkills.takeNewer': studioReadyFixture('library', { newest: readySkill('meeting-minutes').version, base: 1 }),
  'studio.readySkills.inProject': studioReadyFixture('project'),
  'studio.readySkills.readers': studioProjectFixture(),
  'studio.readySkills.takeInto': studioProjectFixture({ body: { readyId: 'summaries', version: readySkill('summaries').version, language: 'en', base: 2 } }),
  'studio.readySkills.newerIn': studioReadyFixture('project'),
  'studio.readySkills.takeNewerIn': studioReadyFixture('project', { newest: readySkill('meeting-minutes').version, base: 3 }),
  // #1775: the app store
  'studio.store.list': {
    setup: async (ctx) => {
      const { ids } = await studioStoreFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.store.putIn': studioStoreFixture({ body: (entryId, projectId) => ({ projectId, version: 1, entryId, title: 'Put in by B', description: 'By B.', area: 'it' }) }),
  'studio.store.use': studioStoreFixture({ body: (entryId) => ({ from: { entryId, number: 1 }, title: 'Made by B' }) }),
  'studio.store.delete': studioStoreFixture({ withdrawn: true }),
  'studio.store.withdraw': studioStoreFixture(),
  'studio.store.bringBack': studioStoreFixture({ withdrawn: true }),
  'studio.store.compare': studioStoreFixture({ query: { from: '1', to: '1' } }),
  'studio.store.package': studioStoreFixture({ ofVersion: true }),
  'studio.store.decide': studioStoreFixture({ ofVersion: true, waiting: true, body: () => ({ decision: 'approve' }) }),
  'studio.store.takeBack': studioStoreFixture({ ofVersion: true, waiting: true }),
  'studio.store.origin': studioStoreFixture({ ofProject: true }),
  'studio.store.take': studioStoreFixture({ ofProject: true, body: () => ({ base: 2, number: 1 }) }),
  // LIB-4: projects that go from one organisation to others
  'studio.given.list': studioGivenFixture({ ofAll: true }),
  'studio.given.get': studioGivenFixture(),
  'studio.given.compare': studioGivenFixture({ query: { from: '1', to: '1' } }),
  'studio.given.package': studioGivenFixture({ ofVersion: true }),
  'studio.given.report': studioGivenFixture({ body: () => ({ number: 1, kind: 'wrong', words: 'Reported by B.' }) }),
  'studio.giving.get': studioGivenFixture({ ofAll: true }),
  'studio.giving.allow': studioGivenFixture({ ofAll: true, body: () => ({ allowed: true }) }),
  'studio.giving.send': studioGivenFixture({ ofAll: true, ofEntry: true, body: (entryId) => ({ entryId, number: 1, industry: null, licence: 'MIT', confirmed: true }) }),
  'studio.giving.takeBack': studioGivenFixture({ body: () => ({ reason: 'Taken back by B.' }) }),
  // STU-3: a chat about a project of A, which is private to A's owner
  'studio.assistant.get': studioProjectFixture(),
  'studio.assistant.start': studioProjectFixture({ body: { text: 'What does it do?' } }),
  'studio.assistant.addDocument': studioProjectFixture({ query: { name: 'procedure.txt' } }),
  'studio.assistant.removeDocument': studioDocumentFixture(),
  'studio.documents.read': studioProjectFixture({ query: { name: 'handbook.txt' } }),
  'studio.protect.try': studioProjectFixture({ body: { step: { do: 'encrypt', way: 'aes-256-gcm', key: 'north' }, clear: 'made up', file: null, boundTo: null, isInside: false, theirs: null } }),
  'studio.assistant.chat': studioChatFixture(),
  'studio.assistant.send': studioChatFixture({ body: { text: 'And then?' } }),
  'studio.assistant.events': studioChatFixture(),
  'studio.assistant.stop': studioChatFixture(),
  'studio.assistant.delete': studioChatFixture(),
  'studio.assistant.draft': studioChatFixture(),
  'studio.assistant.accept': studioChatFixture({ body: { revision: 1 } }),
  'studio.assistant.refuse': studioChatFixture({ body: { revision: 1 } }),
  // ONT-6: the business map of a project of A
  'studio.git.get': studioGitFixture(),
  'studio.git.connect': studioGitFixture({ connect: true }),
  'studio.git.disconnect': studioGitFixture(),
  'studio.git.look': studioGitFixture(),
  'studio.git.owners': studioGitFixture({ connect: true, body: () => undefined }),
  'studio.git.make': studioGitFixture({ connect: true, body: (_, { folder, connectionId, owner }) => ({ connectionId, owner, name: 'made-by-b', folder }) }),
  'studio.git.decide': studioGitFixture({ body: (commit) => ({ commit, version: 2, take: 'studio' }) }),

  // CMP-8: of a source of A, B hears nothing, says nothing about it and has nobody read it
  'companyMap.sourceChanges': companySourcesFixture(),
  'companyMap.answerChanges': companySourceFixture(() => ({ body: { mark: 'made-up', answers: [{ id: 'made-up', is: 'right' }] } })),
  'companyMap.paperChanges': mapPaperChangeFixture(),
  'companyMap.answerPaperChanges': mapPaperChangeFixture({ isAnswer: true }),
  'companyMap.lookAgain': companySourceFixture(() => ({ body: {} })),
  'companyMap.askRepair': companySourceFixture(() => ({ body: {} })),
  'companyMap.list': companyMapFixture({ namesNothing: true }),
  'companyMap.settings': companyMapFixture({ namesNothing: true, body: () => ({ peopleForFinal: 1 }) }),
  'companyMap.events': companyMapFixture({ namesNothing: true }),
  'companyMap.create': companyMapFixture({ namesNothing: true, body: () => ({ kind: 'object', content: { title: 'Written by B', table: 'b', key: ['id'], fields: { id: { type: 'integer' } } } }) }),
  'companyMap.get': companyMapFixture({ entry: true }),
  'companyMap.change': companyMapFixture({ entry: true, body: ({ revision }) => ({ revision, content: { title: 'Changed by B' } }) }),
  'companyMap.decide': companyMapFixture({ entry: true, body: ({ digest, revision }) => ({ decision: 'approve', seen: digest, revision }) }),
  'companyMap.history': companyMapFixture({ entry: true, query: { before: '01a2ac83-0000-7000-8000-000000000000' } }),
  'companyMap.tryEntry': companyMapFixture({ entry: true, body: ({ revision }) => ({ revision }) }),
  'companyMap.try': companyMapFixture({ namesNothing: true, body: ({ id, source }) => ({ kind: 'link', content: { title: 'Tried by B', from: { object: id, field: 'id' }, to: { object: id, field: 'id' }, source: { kind: 'database', ref: source } } }) }),
  'companyMap.decideMany': companyMapFixture({ namesNothing: true, body: ({ id, digest, revision }) => ({ decision: 'approve', entries: [{ kind: 'object', id, seen: digest, revision }] }) }),
  'companyMap.drafts': companyMapFixture({ namesNothing: true, body: () => ({ from: 'from-sql', entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'document', ref: 'b' } } }] }) }),
  'companyMap.compare': companyMapFixture({ namesNothing: true, body: ({ source }) => ({ from: 'from-openapi', entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'database', ref: source } } }] }) }),
  'companyMapFiles.get': companyMapFixture({ namesNothing: true }),
  'companyMapFiles.compare': companyMapFixture({ namesNothing: true }),
  'companyMapFiles.take': companyMapFixture({ namesNothing: true, query: { seen: `sha256:${'0'.repeat(64)}` } }),
  'companyMapFiles.entries': companyMapFixture({ namesNothing: true }),
  'companyMapFiles.entry': companyMapFixture({ entry: true }),
  'companyMapFiles.keep': companyMapFixture({ entry: true, makes: true, body: () => ({ content: { title: 'Kept by B' } }) }),
  'companyMapFiles.leave': companyMapFixture({ entry: true }),
  'companyMapHome.get': companyMapHomeFixture({}),
  'companyMapHome.choose': companyMapHomeFixture({ isChosen: true }),
  'companyMapHome.look': companyMapHomeFixture({}),
  'companyMapHome.leave': companyMapHomeFixture({}),
  'companyMapGraph.get': companyMapFixture({ namesNothing: true }),
  'companyMapGraph.place': companyMapFixture({ namesNothing: true, body: ({ id }) => ({ view: 'none', places: [{ key: `object/${id}`, x: 40, y: 40 }] }) }),
  'companyMapGraph.here': companyMapFixture({ namesNothing: true, body: ({ id }) => ({ window: crypto.randomUUID(), entry: `object/${id}` }) }),
  'companyMapGraph.find': companyMapFixture({ namesNothing: true, query: { words: 'order' } }),
  'companyMapGraph.parts': companyMapFixture({ namesNothing: true, query: { of: 'object/order', near: 'true' } }),
  'companyMapGraph.texts': companyMapFixture({ namesNothing: true, query: { of: 'object/order' } }),
  'companyMapGraph.tryLink': companyMapFixture({ namesNothing: true, body: ({ source }) => ({ from: { title: 'From B', isThing: false, places: [{ source, table: 'a_secret_table', columns: ['id'], key: ['id'] }] }, to: { title: 'To B', isThing: false, places: [{ source, table: 'a_secret_table', columns: ['id'], key: ['id'] }] } }) }),
  'companyMapGraph.save': companyMapFixture({ namesNothing: true, body: ({ id, revision }) => ({ entries: [{ do: 'change', kind: 'object', id, revision, content: { title: 'Changed by B' } }] }) }),
  'companyMapVersions.list': companyMapVersionFixture({ query: (entry) => ({ entry }) }),
  'companyMapVersions.changes': companyMapVersionFixture({ query: (entry, at) => ({ entry, to: at }) }),
  'companyMapVersions.entry': companyMapVersionFixture({ query: (entry, at) => ({ entry, at }) }),
  'companyMapVersions.entries': companyMapVersionFixture({ query: (entry, at) => ({ entries: entry, at }) }),
  'companyMapVersions.back': companyMapVersionFixture({ body: (at) => ({ to: at, seen: at }) }),
  'companyMapVersions.uses': companyMapVersionFixture({ query: (entries) => ({ entries }) }),
  'companyMapVersions.values': companyMapVersionFixture({ body: (at) => ({ id: 'a-secret-number', before: { at }, after: { at } }) }),
  'companyMapNumbers.list': companyMapNumberFixture({ of: 'list' }),
  'companyMapNumbers.value': companyMapNumberFixture({ of: 'number' }),
  'companyMapNumbers.ofToken': companyMapNumberFixture({ of: 'token' }),
  'companyMapNumbers.choose': companyMapNumberFixture({ of: 'token', body: { numbers: [{ id: 'turnover' }] } }),
  'companyMapNotes.list': companyMapNoteFixture(),
  'companyMapNotes.decide': companyMapNoteFixture({ row: true, body: { right: 'entry', expectedVersion: 1 } }),
  'companyMapNotes.ask': companyMapNoteFixture({ row: true, body: {} }),
  'companyMapNotes.known': companyMapNoteFixture({ query: (word) => ({ word }) }),
  'companyMapModels.list': {
    setup: async (ctx) => {
      const { key, ids } = await aCompanySource(ctx)
      const { repoId, fullName } = await aInstallation(ctx)
      const name = `a secret model of A ${++n}`
      await ctx.world.t.admin`
        insert into company_map_models (org_id, name, format, came_from, repository_id, branch, path, commit_id, sources, numbers_taken, numbers_left, taken_by, taken_at)
        values (${A(ctx)}, ${name}, 'dbt', 'repository', ${repoId}, 'main', 'models', ${'a'.repeat(40)}, ${`{${key}}`}::text[], 3, 1, ${ctx.members.A.editor.userId}, now())`
      return { input: { params: { orgId: A(ctx) } }, ids: [...ids, name, fullName] }
    },
  },
  'companyMapModels.tables': companySourcesFixture(({ table }) => ({ tables: [{ name: table }] })),
  'companyMapModels.compare': companyMapFixture({ namesNothing: true, body: ({ source }) => ({ name: 'By B', format: 'dbt', entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'database', ref: source } } }] }) }),
  'companyMapModels.take': companyMapFixture({ namesNothing: true, body: ({ source }) => ({ name: 'By B', format: 'dbt', from: { kind: 'files' }, entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'database', ref: source } } }] }) }),
  'companyMapModels.try': companyMapFixture({ namesNothing: true, body: ({ id }) => ({ numbers: [id] }) }),
  'companyMapModels.folder': {
    setup: async (ctx) => {
      const { repoId, fullName } = await aInstallation(ctx)
      const query = { repositoryId: repoId }
      return { input: { params: { orgId: A(ctx) }, query }, ids: [fullName], mixed: { params: { orgId: B(ctx) }, query } }
    },
  },
  'studio.map.list': studioMapFixture(),
  'studio.map.settings': studioMapFixture({ body: () => ({ peopleForFinal: 1 }) }),
  'studio.map.reviewers': studioMapFixture(),
  'studio.map.get': studioMapFixture({ entry: true }),
  'studio.map.history': studioMapFixture({ entry: true, query: { before: '01a2ac83-0000-7000-8000-000000000000' } }),
  'studio.map.decide': studioMapFixture({ entry: true, body: ({ digest, revision }) => ({ decision: 'approve', seen: digest, revision }) }),
  'studio.map.approve': studioMapFixture({ body: ({ id, digest, revision }) => ({ entries: [{ kind: 'object', id, seen: digest, revision }] }) }),
  'studio.map.drafts': studioMapFixture({ body: () => ({ from: 'from-sql', entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'database', ref: 'b' } } }] }) }),
  'studio.map.compare': studioMapFixture({ body: () => ({ from: 'from-openapi', entries: [{ kind: 'object', content: { title: 'Found by B', source: { kind: 'database', ref: 'a-secret-database' } } }] }) }),
  'studio.toolTexts.get': studioToolTextsFixture({ query: (ref) => ({ kind: 'service', ref }) }),
  'studio.toolTexts.calls': studioToolTextsFixture({ query: (ref) => ({ kind: 'service', ref }) }),
  'studio.toolTexts.estimate': studioToolTextsFixture({ body: (source) => ({ source, calls: 'all' }) }),
  'studio.toolTexts.start': studioToolTextsFixture({ body: (source) => ({ source, calls: 'all' }) }),
  'studio.toolTexts.work': studioToolTextsFixture({ round: true, body: () => ({ do: 'measure' }) }),
  'studio.toolTexts.take': studioToolTextsFixture({ body: (source, id) => ({ source, calls: [{ kind: 'read', id, revision: 1 }] }) }),
  'studio.toolTexts.leave': studioToolTextsFixture({ body: (source, id) => ({ source, calls: [{ kind: 'read', id }], leave: true }) }),
  'studio.map.source': studioMapFixture({ query: { ref: 'a-secret-database' } }),
  'studio.map.serviceFile': studioMapFixture({ body: () => ({ address: 'https://files.ledgerly.test/ledgerly.json' }) }),
  'studio.map.checks': studioMapFixture({ body: ({ id, digest }) => ({ from: 'map-check', at: new Date(0).toISOString(), entries: [{ kind: 'object', id, digest, results: [{ name: 'key', outcome: 'failed', note: 'Said by B' }] }] }) }),
  // EVL-4: the tests of a project of A
  'studio.tests.get': studioTestsFixture(),
  'studio.tests.make': studioTestsFixture({ body: { base: 2 } }),
  'studio.tests.files': studioTestsFixture({ query: { part: 'locked' } }),
  'studio.tests.createSet': studioTestsFixture({ body: { title: 'Made by B', tests: { kind: 'rule', id: 'b' } } }),
  'studio.tests.updateSet': studioTestsFixture({ ofSet: true, body: { title: 'Changed by B' } }),
  'studio.tests.deleteSet': studioTestsFixture({ ofSet: true }),
  'studio.tests.lookPast': studioTestsFixture({ ofSet: true, body: { content: 'YSxiCjEsMgo=' } }),
  'studio.tests.keepPast': studioTestsFixture({ ofSet: true, body: { content: 'YSxiCjEsMgo=', reading: {}, seen: 'x' } }),
  'studio.tests.cases': studioTestsFixture({ ofSet: true }),
  'studio.tests.withRelease': studioTestsFixture({ ofSet: true }),
  'studio.tests.decide': studioTestsFixture({ ofCase: true, body: { revision: 1, who: 'nobody' } }),
  'studio.tests.lock': studioTestsFixture({ ofSet: true, body: { share: 10 } }),
  'studio.tests.change': studioTestsFixture({ ofSet: true, ofRuns: true }),
  'studio.tests.ask': studioTestsFixture({ ofSet: true, ofRuns: true, body: { as: 'rows' } }),
  'studio.tests.takeBack': studioTestsFixture({ ofSet: true, ofRuns: true }),
  'studio.tests.accept': studioTestsFixture({ ofSet: true, ofRuns: true, body: { seen: 'x' } }),
  'studio.tests.decline': studioTestsFixture({ ofSet: true, ofRuns: true }),
  'studio.tests.saved': studioTestsFixture({ ofSet: true, ofRuns: true, query: { as: 'lines' } }),
  'studio.tests.lookSaved': studioTestsFixture({ body: { content: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=' } }),
  'studio.tests.keepSaved': studioTestsFixture({ body: { content: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=', seen: 'x', title: 'Made by B' } }),
  'studio.testReports.list': studioTrendFixture(),
  'studio.testReports.get': studioTrendFixture({ ofOne: true }),
  'studio.testReports.file': studioTrendFixture({ query: { format: 'json' } }),
  'studio.caseTests.list': studioCaseTestFixture({ ofOne: false }),
  'studio.caseTests.get': studioCaseTestFixture(),
  'studio.caseTests.take': studioCaseTestFixture(),
  'studio.caseTests.decline': studioCaseTestFixture(),
  'studio.releases.page': studioReleaseFixture(),
  'studio.releases.list': studioReleaseFixture(),
  'studio.releases.ask': studioReleaseFixture({ body: { version: 2, words: 'By B' } }),
  'studio.releases.get': studioReleaseFixture({ ofRelease: true }),
  'studio.releases.signAgain': studioReleaseFixture({ ofRelease: true, body: { words: 'By B', report: '01a2ac83-0000-7000-8000-000000000000' } }),
  'studio.releases.approve': studioReleaseFixture({ state: 'asked', ofRelease: true, body: { words: 'By B', report: '01a2ac83-0000-7000-8000-000000000000' } }),
  'studio.releases.refuse': studioReleaseFixture({ state: 'asked', ofRelease: true, body: { words: 'By B' } }),
  'studio.releases.withdraw': studioReleaseFixture({ state: 'asked', ofRelease: true, body: {} }),
  'studio.releases.statement': studioReleaseFixture({ state: 'approved', ofRelease: true }),
  'studio.releases.sign': studioReleaseFixture({ state: 'approved', ofRelease: true, body: { keyId: '01a2ac83-0000-7000-8000-000000000000' } }),
  'studio.releases.takeBack': studioReleaseFixture({ ofRelease: true, body: { words: 'By B' } }),
  'studio.releases.file': studioReleaseFixture({ ofRelease: true }),
  'studio.releases.addReport': studioReleaseFixture({ body: { content: 'e30=' } }),
  'studio.releases.runTests': studioTestRunFixture(),
  'studio.releases.stopTests': studioTestRunFixture({ stop: true }),
  'studio.releases.allow': studioReleaseFixture({ ofReport: true, body: { rule: 'must_pass', words: 'By B', until: '2030-01-01' } }),
  'studio.signing.get': studioSigningFixture(),
  'studio.signing.setKey': studioSigningFixture({ heldBy: 'studio', name: 'Of B', instead: null }),
  'studio.signing.update': studioSigningFixture({ reportDays: 1 }),
  'studio.tries.list': studioTryFixture({ ofProject: true }),
  'studio.tries.start': studioProjectFixture({ body: { runtimeId: crypto.randomUUID(), area: 'try-out', version: 1, start: { kind: 'workflow', id: 'by-b' }, models: [null], input: {} } }),
  'studio.findings.get': studioImproveFixture({ of: 'finding' }),
  'studio.findings.list': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.state': studioImproveFixture({ of: 'finding', body: { state: 'seen', version: 1 } }),
  'studio.findings.give': studioImproveFixture({ of: 'finding', body: { note: 'By B', timeZone: 'UTC', version: 1 } }),
  'studio.findings.people': studioImproveFixture({ of: 'project' }),
  'studio.findings.agents': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.lookAtMany': studioImproveFixture({ of: 'limit', body: { isOn: false, every: 'day', afterLow: null, proposeFrom: null, monthUsd: '1', version: 1 } }),
  'studio.findings.report': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.reportFile': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.audit': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.auditFile': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.told': studioImproveFixture({ of: 'organisation' }),
  'studio.findings.setTold': studioImproveFixture({
    of: 'organisation',
    body: { critical: { inApp: true, email: true }, back: { inApp: true, email: true }, given: { inApp: true, email: true }, digest: { inApp: true, email: true, every: 'week', atHour: 9, timeZone: 'UTC' }, ofAll: false, version: 1 },
  }),
  'studio.findings.fixTold': studioImproveFixture({
    of: 'organisation', body: { critical: { inApp: true, email: true }, back: { inApp: false, email: false }, given: { inApp: false, email: false }, digest: { inApp: false, email: false } },
  }),
  'studio.findings.addChat': studioImproveFixture({ of: 'organisation', body: { kind: 'webhook', address: 'https://hooks.example.test/b', name: 'Of B', tells: ['critical'] } }),
  'studio.findings.changeChat': studioImproveFixture({ of: 'chat', body: { name: 'Of B', version: 1 } }),
  'studio.findings.deleteChat': studioImproveFixture({ of: 'chat' }),
  'studio.findings.tryChat': studioImproveFixture({ of: 'chat' }),
  'studio.watches.list': studioImproveFixture({ of: 'project' }),
  'studio.watches.set': studioImproveFixture({ of: 'project', body: { runtimeId: Bun.randomUUIDv7(), area: 'finance', agent: 'secret-of-a', isOn: false, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: null, version: 0 } }),
  'studio.modelChoice.ask': studioModelChoiceFixture({ body: {} }),
  'studio.modelChoice.get': studioModelChoiceFixture(),
  'studio.modelChoice.hints': studioModelChoiceFixture({ of: 'project' }),
  'studio.modelChoice.stop': studioModelChoiceFixture({ of: 'try' }),
  'studio.modelChoice.take': studioModelChoiceFixture({ body: { role: 'small', reserve: null } }),
  'studio.modelChoice.try': studioModelChoiceFixture({ body: { roles: ['main'] } }),
  'studio.improve.allow': studioImproveFixture({ of: 'decision' }),
  'studio.improve.get': studioImproveFixture(),
  'studio.improve.look': studioImproveFixture({ of: 'project', body: { runtimeId: Bun.randomUUIDv7(), area: 'finance', days: 14, usd: '1.00' } }),
  'studio.improve.page': studioImproveFixture({ of: 'project' }),
  'studio.improve.refuse': studioImproveFixture({ body: { why: 'It is not true.' } }),
  'studio.improve.start': studioImproveFixture({ of: 'project', startsWith: { version: 1, usd: '1.00', ways: 1 } }),
  'studio.improve.stop': studioImproveFixture({ of: 'order' }),
  'studio.improve.take': studioImproveFixture({ body: { newestVersion: 3 } }),
  'studio.rounds.get': studioRoundFixture(),
  'studio.rounds.judge': studioRoundFixture({ of: 'talk', body: { verdict: 'not_good', note: 'It is not.', seen: null } }),
  'studio.rounds.list': studioRoundFixture({ of: 'project' }),
  'studio.rounds.start': studioRoundFixture({ of: 'project', body: { version: 1, runtimeId: Bun.randomUUIDv7(), area: 'finance', users: ['ready:impatient'], wishes: ['refund'], turns: 1, usd: '1.00' } }),
  'studio.rounds.stop': studioRoundFixture(),
  'studio.rounds.talk': studioRoundFixture({ of: 'talk' }),
  // DAT-6: whether an answer was right, and the examples of right ones
  'studio.answers.ofChat': studioAnswerFixture({ of: 'chat' }),
  'studio.answers.mark': studioAnswerFixture({ of: 'try', body: { right: false, step: 'answer', read: 'secret-read', what: 'time', words: 'Said by B' } }),
  'studio.answers.unmark': studioAnswerFixture({ of: 'try', query: { read: 'secret-read' } }),
  'studio.answers.notRight': studioAnswerFixture({ of: 'project' }),
  'studio.answers.done': studioAnswerFixture({ of: 'mark' }),
  'studio.examples.list': studioAnswerFixture({ of: 'project', query: { search: 'secret' } }),
  'studio.tries.look': studioTryFixture(),
  'studio.tries.chats': studioTryFixture({ ofProject: true, isChat: true }),
  'studio.tries.chat': studioTryFixture({ isChat: true }),
  'studio.tries.input': studioTryFixture(),
  'studio.tries.say': studioTryFixture({ body: { what: { do: 'go_on', step: 'by-b' } } }),
  'studio.tries.stop': studioTryFixture(),
  'studio.tryFiles.list': studioTryFileFixture({ ofProject: true }),
  'studio.tryFiles.add': studioProjectFixture({ query: { name: 'by-b.txt' } }),
  'studio.tryFiles.delete': studioTryFileFixture(),
  'studio.tryFiles.text': studioTryFileFixture(),
  'studio.tryPins.list': studioTryPinFixture({ ofProject: true }),
  'studio.tryPins.add': studioProjectFixture({ body: { tryId: crypto.randomUUID(), step: 'by-b', for: 'project' } }),
  'studio.tryPins.delete': studioTryPinFixture(),
  'studio.runtimes.list': {
    setup: async (ctx) => {
      const { ids } = await studioRuntimeFixture().setup!(ctx)
      return { input: { params: { orgId: A(ctx) } }, ids }
    },
  },
  'studio.runtimes.create': { setup: async (ctx) => ({ input: { params: { orgId: A(ctx) }, body: { name: 'Made by B' } }, ids: [] }) },
  'studio.runtimes.get': studioRuntimeFixture(),
  'studio.runtimes.rename': studioRuntimeFixture({ name: 'Renamed by B' }),
  'studio.runtimes.lookAtDelete': studioRuntimeFixture(),
  'studio.runtimes.delete': studioRuntimeFixture(),
  'studio.runtimes.newCode': studioRuntimeFixture(),
  'studio.runtimes.takeBack': studioRuntimeFixture(),
  'studio.runtimes.numbers': studioRuntimeFixture(),
  'studio.trial.get': studioTrialFixture(),
  'studio.trial.create': studioTrialFixture({ body: () => ({}) }),
  'studio.trial.wake': studioTrialFixture({ state: 'sleeping', body: () => ({}) }),
  'studio.trial.end': studioTrialFixture({ body: (trialId) => ({ trialId }) }),
  'studio.trial.enter': studioTrialFixture(),
  'studio.trial.release': studioReleaseFixture({ ofRelease: true }),
  'studio.trial.send': studioReleaseFixture({ ofRelease: true, body: {} }),
  'studio.hosted.get': studioHostedFixture(),
  'studio.hosted.order': studioHostedFixture({ state: 'none', body: () => ({ region: 'eu', size: 'small', key: { kind: 'ours' }, area: { name: 'Service', timeZone: 'Europe/Berlin' }, administrators: { groups: ['admins'], people: [] } }) }),
  'studio.hosted.resize': studioHostedFixture({ body: () => ({ was: 0, size: 'medium' }) }),
  'studio.hosted.setKey': studioHostedFixture({ body: () => ({ was: 0, key: { kind: 'ours' } }) }),
  'studio.hosted.renewKey': studioHostedFixture({ body: () => ({ was: 0 }) }),
  'studio.hosted.setSignIn': studioHostedFixture({ body: () => ({ was: 0, issuer: 'https://login.other.test', clientId: 'other', clientSecret: 'other' }) }),
  'studio.hosted.allow': studioHostedFixture({ body: () => ({ address: 'other.acme.test', note: '' }) }),
  'studio.hosted.disallow': studioHostedFixture({ body: () => ({ address: 'other.acme.test' }) }),
  'studio.hosted.setDomain': studioHostedFixture({ body: () => ({ was: 0, domain: null }) }),
  'studio.hosted.lookAtDomain': studioHostedFixture({ body: () => ({}) }),
  'studio.hosted.useDomain': studioHostedFixture({ body: () => ({ was: 0, use: false }) }),
  'studio.hosted.settings': studioHostedFixture(),
  'studio.hosted.setSettings': studioHostedFixture({ body: () => ({ was: 0, text: HOSTED_SETTINGS, secrets: {} }) }),
  'studio.hosted.leave': studioHostedFixture({ body: () => ({ was: 0 }) }),
  'studio.hosted.stay': studioHostedFixture({ state: 'leaving', body: () => ({ was: 0 }) }),
  'studio.hosted.end': studioHostedFixture({ state: 'leaving', body: (hostedId) => ({ hostedId }) }),
  'studio.hosted.export': studioHostedFixture({ state: 'leaving' }),
  'studio.hosted.exportKeys': studioHostedFixture({ state: 'leaving' }),
  'studio.hosted.copies': studioHostedCopiesFixture(),
  'studio.hosted.copiesHistory': studioHostedCopiesFixture({ query: { of: 'restores' } }),
  'studio.hosted.askRestore': studioHostedCopiesFixture({ body: (hostedId, copyId) => ({ hostedId, to: { copyId }, reason: 'the other one' }) }),
  'studio.hosted.answerRestore': studioHostedCopiesFixture({ params: 'restoreId', body: () => ({ yes: true }) }),
  'studio.hosted.useRestore': studioHostedCopiesFixture({ state: 'ready', params: 'restoreId', body: () => ({}) }),
  'studio.hosted.dropRestore': studioHostedCopiesFixture({ params: 'restoreId', body: () => ({}) }),
  'studio.hosted.setWindow': studioHostedCopiesFixture({ body: () => ({ was: 0, day: 1, hour: 1, timeZone: 'UTC' }) }),
  'studio.hosted.updateNow': studioHostedCopiesFixture({ params: 'updateId', body: () => ({}) }),
  'studio.hosted.makeExport': studioHostedCopiesFixture({ isMade: false, body: (hostedId) => ({ hostedId }) }),
  'studio.hosted.takeExport': studioHostedCopiesFixture({ params: 'exportId' }),
  'studio.hosted.state': studioHostedWatchFixture(),
  'studio.hosted.breaks': studioHostedWatchFixture(),
  'studio.hosted.measurements': studioHostedWatchFixture({ params: { month: new Date().toISOString().slice(0, 7) } }),
  'studio.hosted.setTold': studioHostedWatchFixture({ body: () => ({ was: null, email: 'other@acme.test', url: null }) }),
  'studio.hosted.tryTold': studioHostedWatchFixture({ body: () => ({}) }),
  'studio.hosted.doors': studioHostedWatchFixture(),
  'studio.hosted.askHelp': studioHostedWatchFixture({ body: () => ({ person: 'kim@nexgile.test', reason: 'A run does not go on', hours: 1, withTexts: false }) }),
  'studio.hosted.endHelp': studioHostedWatchFixture({ body: (doorId) => ({ doorId }) }),
  'me.tryPlace.find': {
    // the project of A has a package of this name, and the Runtime is one of A
    setup: async (ctx) => {
      const p = await aStudioProject(ctx)
      const runtime = Bun.randomUUIDv7()
      const name = `a-secret-package-${++n}`
      await ctx.world.t.admin`
        insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtime}, ${A(ctx)}, 'Plant', ${'A'.repeat(43)}, now(), '1.0.0', now())`
      await ctx.world.t.admin`
        insert into studio_files (org_id, project_id, path, content, sha256, size_bytes, from_version) values (${A(ctx)}, ${p.projectId}, 'agent-package.yaml', ${`name: ${name}\n`}, ${'a'.repeat(64)}, ${name.length + 7}, 1)`
      return { input: { query: { runtime, package: name } }, ids: [...p.ids, p.projectId] }
    },
  },
  'me.hosted.list': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.get': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.explain': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.announce': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.withdraw': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.doors': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.hosted.look': { exempt: 'only for the people of Nexgile whom the settings of the installation name; everybody else gets 404 (studio/hosted/watch/__tests__/operators.integration.ts)' },
  'me.trials.list': { exempt: 'only for the operators whom the settings of the installation name; everybody else gets 404 (studio/hosted/__tests__/operators.integration.ts)' },
  'me.trials.longer': { exempt: 'only for the operators whom the settings of the installation name; everybody else gets 404 (studio/hosted/__tests__/operators.integration.ts)' },
  'me.trials.stop': { exempt: 'only for the operators whom the settings of the installation name; everybody else gets 404 (studio/hosted/__tests__/operators.integration.ts)' },
  'me.connectionTries.list': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.connectionTries.get': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.connectionTries.start': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.connectionTries.check': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.connectionTries.end': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.connectionTries.switch': { exempt: 'only for the people whom PLATFORM_OPERATORS names; everybody else gets 404 (specs/connection-tries/__tests__/connection-tries.integration.ts)' },
  'me.given.list': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
  'me.given.get': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
  'me.given.compare': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
  'me.given.decide': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
  'me.given.takeDown': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
  'me.given.answer': { exempt: 'only for those at Nexgile whom the settings of the installation name; everybody else gets 404 (studio/given/__tests__/given-limits.integration.ts)' },
}
