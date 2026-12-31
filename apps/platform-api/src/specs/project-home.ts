/**
 * The project home (ACC-3 step 1 and 2): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/home`
 * (`specs.projects.home`, `specs.project.view`, session only). One answer with
 * - `needsAttention`: lists, each one query on the existing tables with the person's rights on the project
 *   applied (their effective role and organisation role, as `allowedSpecsActions` gives them), each its count and its
 *   first `PROJECT_HOME_LIMITS.items` entries, newest first:
 *   - `approvals`: open review requests (SPC-07) that name the person, one per spec and phase, while the phase is the
 *     spec's current one, the person may still approve it (the spec's policy with their role now) and has no open
 *     approval of it: it leaves the list when they approve, and when the phase is approved or reopened;
 *   - `suggestions` (people with `suggestion.decide`): documents with pending suggestions of other people (SPC-04);
 *   - `comments`: documents with open comment threads the person started, wrote in or was mentioned in, where someone
 *     else wrote since they last opened the thread (SPC-05's unread mark) or last wrote in it (a reply through the API
 *     or the agent opens nothing, and a deleted reply of theirs was still written after what they read);
 *   - `statusProposals` (people with `workItem.write`): open proposals of **Check against code** (SAG-08);
 *   - `blockedItems`: the person's work items with the status Blocked (SPC-10);
 *   - `automationCalls` (AUTO-3): calls of the project's automations that wait for a person (a Confirm tool, AUTO-1.2)
 *     and have not expired, for the people who may decide them (`mayDecide`): the run's run-as person, and the
 *     project's Admins and Owners. A call leaves the list once it is approved, rejected, expired or closed with its run;
 *   - `urgentFixes` (IMP-5, people with `workItem.write`, while `specs.urgent_fixes` is on): open urgent fixes whose
 *     spec was owed before today (UTC), the longest overdue first;
 *   - `ruleChecks` (RUL-3, people with `document.suggest`, while `specs.rule_checks` is on): one entry for the rules
 *     that wait for the person's word, with how many;
 *   - `contractClauses` (SCP-2, while `specs.contract_scope` is on): clauses of the project's contracts that the person
 *     answers for, due within `DEMAND_LIMITS.dueSoonDays` days or overdue, whose work is not done; the earliest first;
 *   - `questionSets` (SCP-6, while `specs.question_sets` is on): open sets of questions of this project that ask the
 *     person, with how many wait for them, the first last day first;
 *   - `restrictedTexts` (TRC-9): one entry for the texts from restricted sources that wait for the person's answer.
 * - `prompts`: the prompt chips that apply (`PROJECT_HOME_PROMPTS`, in that order), each only for people with the
 *   right to act on it: `write_product_overview` (`document.edit`: no product or steering document holds text of its
 *   own, `hasOwnText` against the starter set), `first_spec` (`spec.create`: no live spec; DPH-7: nor a feature, where a feature has one page), `connect_repository`
 *   (`repositories.manage`: none connected), `items_without_phase` (`workItem.write`: the project has phases and an
 *   open item is in none), `requirements_without_design` (`document.edit`: of the 20 newest specs whose requirements or
 *   bug report are approved and whose design is not, one has a design with no text of its own) and
 *   `uncovered_criteria` (`document.edit`: of the 5 newest specs with tasks, one has criteria no task names, from
 *   SPC-08's cached checks run; a run that cannot be had leaves the chip out).
 * - `checklist` (ACC-4, people with `spec.create`; empty for others): the five getting-started steps, each from the
 *   project's state now, in one query of `exists` tests: `knowledge` (a project knowledge file or note processing or
 *   ready, or a new version uploading over one), `repository` (one connected), `work_items` (one exists), `coding_agent`
 *   (a successful `mcp.tool_called` audit event of another client than the product's own agent, whose project is this one, from 0349's partial index) and
 *   `first_feature` (a live spec's requirements or bug report approved, or GRN-1's Get started run at `done`); when
 *   neither holds, of the 20 newest live specs one whose requirements or bug report hold no template placeholder and a
 *   line of their own beyond the starter text (built-in, with the project's writing standard, or the project's
 *   template). A run of a product that is partly built and partly new ends once its areas are answered, with no feature
 *   written, so it does not count.
 * - `areas` (RPL-4, people with `document.suggest`, while `specs.agent_workflows` is on): the next step of each area of
 *   such a product (area-steps.ts); null when Get started asked about none.
 *
 * - `rules` (RUL-2, while `specs.rule_certainty` is on): how many rules the project's features have, and how many of
 *   them were read in the code, concluded or confirmed; null while nobody said any of this, and for a product without
 *   code (`rulesOf`).
 * - `sources` (TRC-7, while `specs.source_coverage` is on): how many requirements the project's specs have, and how many
 *   of them have a source (source-coverage.ts); null while there is no requirement.
 * - `agentsAtWork` (SHL-4): what agents do in the project now (agents-at-work/), as `waits` in a
 *   transaction of its own; nobody with a part of the project, and no guest, has it.
 * - `stages` (SHL-2): the five numbers of the home, each counted over what the person may see
 *   (home-stages.ts), after the rest and in a transaction of their own, so that nothing else waits for them or fails with them.
 * - `waits` (SHL-3): the things of `needsAttention` and the differences that wait for the person as one
 *   list, the heaviest first (home-waits/). It names a kind that cannot be read, so that list of `needsAttention` is then empty and
 *   the home is there; without `waits` the home fails, since an empty list would say that nothing waits.
 *
 * But for the rows of a feature's rules, which are read up to its text when they are behind it, nothing is written, stored or logged beyond the request line: the answer holds ids, keys, titles and counts the
 * person may already read on the project's pages (a work item's block reason too). No new table: what the person
 * opened last is kept by their browser (step 3).
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_HOME_LIMITS, type ProjectDepth, type ProjectHome, type ProjectHomePrompt, type SPECS_HOME_ROUTES } from '@nexgile/platform-client'
import { buildBugfixDesignTemplate } from '@nexgile/spec-model/bugfix'
import { buildDesignTemplate } from '@nexgile/spec-model/flows'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { hasOwnText, starterLines } from '@nexgile/spec-model/starter-text'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { codingAgentWorkedOn } from '../audit/recorded.ts'
import { allowedSpecsActions, findLiveProject, type SpecsAction } from './authz.ts'
import { databaseCopySql } from './code-imports/kinds.ts'
import { deputiesNow } from './deputies/store.ts'
import { featuresTotal } from './depth/numbers.ts'
import { fullDepthOn } from './full-depth.ts'
import { readSpecTraceability } from './checks/handlers.ts'
import { contractScopeOn } from './demands/handlers.ts'
import { requirementStarters, starterSettingsOf } from './document-facts.ts'
import {
  approvalsFor,
  automationCallsFor,
  blockedItemsFor,
  commentsFor,
  contractClausesFor,
  EMPTY,
  expertQuestionsFor,
  orEmpty,
  type HomeList,
  questionSetsFor,
  restrictedTextsFor,
  ruleChecksFor,
  statusProposalsFor,
  suggestionsFor,
  urgentFixesFor,
} from './home-lists.ts'
import { firstStepsHandlers } from './first-steps.ts'
import { agentsAtWorkHandlers, homeAgentsAtWork, workReader } from './agents-at-work/handlers.ts'
import { homeStageHandlers, projectStages, stageReader, type StagesEnv } from './home-stages.ts'
import { homeWaits, waitHandlers } from './home-waits/handlers.ts'
import { waitReader } from './home-waits/read.ts'
import { areaStepHandlers, areaStepsFor, AREAS_FLAG } from './area-steps.ts'
import { markedRules } from './feature-rules.ts'
import { actorOf, projectResource, READS } from './http.ts'
import { RULE_CERTAINTY_FLAG } from './rule-certainty.ts'
import { expertInterviewsOn } from './expert-interviews/env.ts'
import { openedHandlers } from './opened.ts'
import { questionSetsOn } from './question-sets/flag.ts'
import { RECOVERY_FLAG } from './recovery/service.ts'
import { isWholeProductWritten, lacksWholeProduct } from './recovery/whole-product.ts'
import { ruleChecksOn } from './rule-checks/service.ts'
import { coverageOn, sourceCounts } from './source-coverage.ts'
import { dayOf, URGENT_FIXES_FLAG } from './urgent-fixes/store.ts'
import { menuCountHandlers } from './menu-counts.ts'
import { PRODUCT_STARTER_LINES } from './where-to-begin.ts'
import { ofToday } from './past-work/today.ts'

// ---- prompts ----

/** Whether none of the project's product and steering documents holds text of its own (none at all counts). */
export async function needsProductOverview(tx: OrgTx, projectId: string): Promise<boolean> {
  const docs = await tx.named('specs.home.product_documents')<{ markdown: string }>`
    select left(markdown, 65536) as markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('product', 'steering') and deleted_at is null`
  return !docs.some((d) => hasOwnText(d.markdown, PRODUCT_STARTER_LINES))
}

export async function hasLiveSpec(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.any_spec')<{ one: number }>`
    select 1 as one from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null limit 1`
  return rows.length > 0
}

/**
 * Whether the project has a page that says what to build: a spec, or, where a feature has one page (DPH-7, `onePage`), a feature. A run that writes
 * them all, or did, counts too (WHL-6): they wait to be taken over, and nobody is told to begin with the first one.
 */
export async function hasFirstPage(tx: OrgTx, projectId: string, onePage: boolean): Promise<boolean> {
  if (await hasLiveSpec(tx, projectId)) return true
  if (!onePage) return false
  const rows = await tx.named('specs.home.any_feature')<{ one: number }>`
    select 1 as one from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null limit 1`
  return rows.length > 0 || (await isWholeProductWritten(tx, projectId))
}

async function hasRepository(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.any_repository')<{ one: number }>`
    select 1 as one from spec_project_repositories c join repositories r on r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and not ${databaseCopySql(tx)} limit 1`
  return rows.length > 0
}

/** The project has phases, and an open work item (not Done, not Canceled) is in none of them. */
async function hasItemsWithoutPhase(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.items_without_phase')<{ one: number }>`
    select 1 as one
    where exists (select 1 from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and not from_past)
      and exists (select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and phase_id is null and status not in ('done', 'canceled'))`
  return rows.length > 0
}

/**
 * The starter text a spec's design may have begun with: headings alone, the two levels, a bug fix design; in every
 * language, since the project's may have been another one when the spec was made (LNG-3).
 */
function designStarters(title: string): Set<string> {
  return starterLines(
    SPEC_LANGUAGES.flatMap((language) => [
      buildStarterDocument('design', title, undefined, 'feature', undefined, undefined, { language }),
      buildDesignTemplate(title, 'high-level', language),
      buildDesignTemplate(title, 'low-level', language),
      buildBugfixDesignTemplate(title, language),
    ]),
  )
}

/** Of the newest specs whose requirements (or bug report) are approved and whose design is not, one has an empty design. */
async function hasRequirementsWithoutDesign(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.requirements_without_design')<{ title: string; markdown: string }>`
    select s.title, left(d.markdown, 65536) as markdown
    from specs s
    join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind = 'design' and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      and (s.workflow -> 'approvals' -> 'requirements' is not null or s.workflow -> 'approvals' -> 'bugfix' is not null)
      and s.workflow -> 'approvals' -> 'design' is null
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.designSpecs}`
  return rows.some((r) => !hasOwnText(r.markdown, designStarters(r.title)))
}

/** Of the newest specs whose tasks document lists tasks, one has acceptance criteria no task names. The answer is worked out when the transaction is closed: it may wait for a thread. */
async function readUncoveredCriteria(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string): Promise<() => Promise<boolean>> {
  const specs = await tx.named('specs.home.specs_with_tasks')<{ id: string; slug: string; type: 'feature' | 'bugfix' }>`
    select s.id, s.slug, s.type
    from specs s
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
      and exists (
        select 1 from spec_documents t
        where t.org_id = s.org_id and t.spec_id = s.id and t.kind = 'tasks' and t.deleted_at is null and strpos(t.markdown, '- [') > 0)
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.traceSpecs}`
  const traces: Array<Awaited<ReturnType<typeof readSpecTraceability>>> = []
  for (const spec of specs) traces.push(await readSpecTraceability(ctx, deps, tx, { ...spec, projectId }))
  return async () => {
    for (const traceability of traces) {
      const trace = await traceability()
      if (trace && trace.tasks > 0 && trace.criteria.some((c) => c.tasks.length === 0 && !c.notNow)) return true
    }
    return false
  }
}

/** The prompt chips that apply now and that `allowed` lets the person act on, in `PROJECT_HOME_PROMPTS` order: read in `tx`, and answered when it is closed. */
export async function promptsFor(ctx: RequestContext, deps: AppDeps, tx: OrgTx, projectId: string, allowed: ReadonlySet<SpecsAction>, part = false): Promise<() => Promise<ProjectHomePrompt[]>> {
  const out: ProjectHomePrompt[] = []
  // SGN-7: the product document and the phases are the whole project's, so somebody with a role on a part has neither to do
  if (!part && allowed.has('document.edit') && (await needsProductOverview(tx, projectId))) out.push('write_product_overview')
  if (allowed.has('spec.create') && !(await hasFirstPage(tx, projectId, fullDepthOn(deps.flags, tx.orgId, actorOf(ctx).userId)))) out.push('first_spec')
  if (allowed.has('repositories.manage') && !(await hasRepository(tx, projectId))) out.push('connect_repository')
  if (!part && allowed.has('workItem.write') && (await hasItemsWithoutPhase(tx, projectId))) out.push('items_without_phase')
  if (allowed.has('document.edit') && (await hasRequirementsWithoutDesign(tx, projectId))) out.push('requirements_without_design')
  const hasUncovered = allowed.has('document.edit') ? await readUncoveredCriteria(ctx, deps, tx, projectId) : null
  return async () => {
    if (await hasUncovered?.()) out.push('uncovered_criteria')
    return out.slice(0, PROJECT_HOME_LIMITS.prompts)
  }
}

// ---- the getting-started checklist (ACC-4) ----

interface ChecklistRow {
  knowledge: boolean
  repository: boolean
  workItems: boolean
  /** A spec's requirements or bug report approved, or Get started finished. */
  featureSettled: boolean
}

interface FeatureDocumentRow {
  title: string
  type: 'feature' | 'bugfix'
  kind: 'requirements' | 'bugfix'
  markdown: string
}

/**
 * Of the newest live specs, one whose requirements (or bug report) hold no template placeholder and a line of their
 * own: not one of the starter text's (built-in, with the project's writing standard, or the project's own template).
 */
async function hasWrittenRequirements(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.home.feature_documents')<FeatureDocumentRow>`
    select s.title, s.type, d.kind, left(d.markdown, 65536) as markdown
    from specs s
    join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.kind in ('requirements', 'bugfix') and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    order by s.updated_at desc, s.id
    limit ${PROJECT_HOME_LIMITS.featureSpecs}`
  const unfilled = rows.filter((r) => findTemplatePlaceholders(r.markdown).length === 0)
  if (unfilled.length === 0) return false
  const settings = await starterSettingsOf(tx, projectId)
  return unfilled.some((r) => hasOwnText(r.markdown, requirementStarters(r.kind, r.title, r.type, settings)))
}

/**
 * RUL-2: how sure the rules are, which says something where there is code to read. Of a product that nobody built yet it said of the rules from its
 * brief that they had "no code named" (WLK-1): there it is null, and `sources` says how many requirements say where they come from.
 */
async function rulesOf(tx: OrgTx, projectId: string, at: Date): Promise<ProjectHome['rules']> {
  const rules = await markedRules(tx, projectId, at)
  if (!rules || rules.counts.read + rules.counts.observed + rules.counts.confirmed > 0) return rules
  const [found] = await tx.named('specs.home.has_code')<{ hasCode: boolean }>`
    select exists (select 1 from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId}) as "hasCode"`
  return found!.hasCode ? rules : null
}

/** The five steps, done or not, in `PROJECT_CHECKLIST_STEPS` order. */
export async function checklistFor(tx: OrgTx, projectId: string): Promise<ProjectHome['checklist']> {
  const rows = await tx.named('specs.home.checklist')<ChecklistRow>`
    select
      exists (
        select 1 from knowledge_files f
        where f.org_id = ${tx.orgId} and (f.project_id = ${projectId} or f.source_id in (select g.source_id from knowledge_source_projects g where g.org_id = ${tx.orgId} and g.project_id = ${projectId}))
          and (f.status in ('processing', 'ready') or (f.status = 'uploading' and f.current_version > 1))) as knowledge,
      exists (select 1 from spec_project_repositories c join repositories r on r.id = c.git_repository_id
              where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and not ${databaseCopySql(tx)}) as repository,
      exists (select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and ${ofToday(tx, 'work_items')}) as "workItems",
      (
        exists (
          select 1 from specs
          where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
            and (workflow -> 'approvals' -> 'requirements' is not null or workflow -> 'approvals' -> 'bugfix' is not null))
        or exists (
          select 1 from spec_workflow_runs
          where org_id = ${tx.orgId} and project_id = ${projectId} and workflow = 'get_started' and state ->> 'step' = 'done'
            and state ->> 'product' is distinct from 'mixed')
      ) as "featureSettled"`
  const row = rows[0]!
  // the audit log is read through src/audit/ only (the module-boundary test)
  const codingAgent = await codingAgentWorkedOn(tx, projectId)
  const firstFeature = row.featureSettled || (await hasWrittenRequirements(tx, projectId))
  return [
    { step: 'knowledge', done: row.knowledge },
    { step: 'repository', done: row.repository },
    { step: 'first_feature', done: firstFeature },
    { step: 'work_items', done: row.workItems },
    { step: 'coding_agent', done: codingAgent },
  ]
}

/** DPH-6: how complete the pages of the features are; null when it could not be counted. */
const projectDepth = (env: StagesEnv, orgId: string, projectId: string, userId: string): Promise<ProjectDepth | null> =>
  env.db
    .withOrg(orgId, (tx) => featuresTotal(tx, projectId), { userId, name: 'specs.projects.home.depth' })
    .catch((err: unknown) => {
      env.logger.warn('How complete the features of a project are could not be counted', { event: 'specs.home.depth_failed', project_id: projectId, err })
      return null
    })

// ---- the route ----

export function projectHomeHandlers(deps: AppDeps): Handlers<typeof SPECS_HOME_ROUTES> {
  return {
    'specs.projects.home': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        const { userId } = actor
        const { orgId } = params
        const { project, role, allowed, areas, guest } = await deps.db.withOrg(orgId, async (tx) => {
          const project = await findLiveProject(tx, params.projectId)
          if (!project) throw new ApiError('not_found')
          const { role, allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
          if (!role) throw new ApiError('not_found')
          return { project, role, allowed: new Set(allowed), areas, guest }
        }, { userId, name: 'specs.projects.home.person' })
        // WHL-6: the one start of the whole product, for who may start a run
        const offersStart = !areas && !guest && project.kind !== 'programme' && allowed.has('document.edit') && fullDepthOn(deps.flags, orgId, userId) && deps.flags.isEnabled(RECOVERY_FLAG, { orgId, userId })
        const read = async (tx: OrgTx) => {
          // `waits` names a list that cannot be read, so with it the home is there without that list
          const list = <T>(read: () => Promise<HomeList<T>>) => orEmpty(ctx.log, tx, read)
          return {
            needsAttention: {
              approvals: await list(() => approvalsFor(tx, project, userId, role, deputiesNow(deps, orgId))),
              suggestions: allowed.has('suggestion.decide') ? await list(() => suggestionsFor(tx, project.id, userId)) : EMPTY,
              comments: await list(() => commentsFor(tx, project.id, userId)),
              statusProposals: allowed.has('workItem.write') ? await list(() => statusProposalsFor(tx, project.id)) : EMPTY,
              blockedItems: await list(() => blockedItemsFor(tx, project.id, userId)),
              automationCalls: await list(() => automationCallsFor(tx, project.id, userId, role, new Date(deps.now()))),
              urgentFixes: allowed.has('workItem.write') && deps.flags.isEnabled(URGENT_FIXES_FLAG, { orgId }) ? await list(() => urgentFixesFor(tx, project.id, dayOf(deps.now()))) : EMPTY,
              ruleChecks: allowed.has('document.suggest') && ruleChecksOn(deps, { orgId, userId }) ? await list(() => ruleChecksFor(tx, project.id, userId)) : EMPTY,
              expertQuestions: allowed.has('document.suggest') && expertInterviewsOn(deps, { orgId, userId }) ? await list(() => expertQuestionsFor(tx, project.id, userId)) : EMPTY,
              contractClauses: contractScopeOn(deps.flags, orgId, userId) ? await list(() => contractClausesFor(tx, project.id, userId, dayOf(deps.now()))) : EMPTY,
              questionSets: questionSetsOn(deps.flags, orgId, userId) ? await list(() => questionSetsFor(tx, project.id, userId)) : EMPTY,
              restrictedTexts: await list(() => restrictedTextsFor(tx, project.id, userId, new Date(deps.now()))),
            },
            prompts: await promptsFor(ctx, deps, tx, project.id, allowed, areas === true),
            checklist: allowed.has('spec.create') ? await checklistFor(tx, project.id) : [],
            areas: allowed.has('document.suggest') && deps.flags.isEnabled(AREAS_FLAG, { orgId, userId }) ? await areaStepsFor(tx, project.id) : null,
            rules: deps.flags.isEnabled(RULE_CERTAINTY_FLAG, { orgId, userId }) ? await rulesOf(tx, project.id, new Date(deps.now())) : null,
            sources: coverageOn(deps.flags, orgId, userId) ? await sourceCounts(tx, project.id) : null,
            ...(offersStart && (await lacksWholeProduct(tx, { userId, projectId: project.id }, deps.flags.isEnabled('specs.knowledge', { orgId, userId }))) ? { lacksWholeProduct: true as const } : {}),
          }
        }
        const env = { db: deps.db, now: deps.now, logger: ctx.log }
        const stagesOf = stageReader(deps, orgId, userId, { areas, guest })
        const waitsOf = waitReader(deps, orgId, { userId, role, allowed, seesNoCode: areas === true || guest === true }, query.tz)
        const workOf = workReader(deps, orgId, { userId, role, allowed, areas, guest })
        // Side by side: the lists alone take about as long as the rest, and nothing of the page is there before all of it is
        const [home, { stages, depth }, waits, agentsAtWork] = await Promise.all([
          deps.db.withOrg(orgId, read, { userId, name: 'specs.projects.home.read' }).then(async (home) => ({ ...home, prompts: await home.prompts() })),
          // the stages catch up the facts of the pages, which say how complete they are
          projectStages(env, orgId, project.id, stagesOf).then(async (stages) => ({ stages, depth: fullDepthOn(deps.flags, orgId, userId) ? await projectDepth(env, orgId, project.id, userId) : null })),
          homeWaits(env, orgId, project, waitsOf),
          workOf && homeAgentsAtWork(env, orgId, project.id, workOf),
        ])
        return { ...home, stages, waits, ...(agentsAtWork ? { agentsAtWork } : {}), ...(depth ? { depth } : {}) }
      },
    },
    ...homeStageHandlers(deps),
    ...menuCountHandlers(deps),
    ...firstStepsHandlers(deps),
    ...waitHandlers(deps),
    ...agentsAtWorkHandlers(deps),
    ...openedHandlers(deps),
    ...areaStepHandlers(deps),
  }
}
