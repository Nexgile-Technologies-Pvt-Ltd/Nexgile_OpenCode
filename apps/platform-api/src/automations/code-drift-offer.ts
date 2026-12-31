/**
 * RPO-13: the offer to keep a project's documents in step with its code: **Detect code drift** (SYNC-1.2) is a
 * Recommended automation that somebody must add and turn on, and a team that recovered its documents forgets it. The
 * offer shows under the answer in which a Reverse engineering run ended and as one line on the Design page.
 *
 * What is offered, per repository of the project: one whose code the project's design documents link
 * (`FIRST_RUN_DOCUMENT_KINDS`, as the first run counts them) and whose pushes no check reads. A check is an automation
 * that is on, not paused, runs on pushes to the repository, and was added from the entry or follows its skill. Only
 * repositories on GitHub, GitLab, Azure DevOps and Bitbucket that are still connected count: no other host's push starts an automation
 * (triggers/code-push.ts), so a check there would never run. Nor does one of GitLab while `specs.gitlab_pushes` is off, or
 * of Azure DevOps or Bitbucket while `cloud.azure_devops` or `cloud.bitbucket` is.
 *
 * Nothing is offered while a run could not start: the entry's switch `specs.code_drift`, the offer's own
 * `specs.code_drift_offer`, `specs.automations`, `specs.agent_chat` (a run is an agent's turn) or the organisation's
 * **Pause all**; nor for `CODE_DRIFT_OFFER_HIDDEN_DAYS` days after somebody pressed **Not now**
 * (`spec_projects.code_drift_offer_hidden_at`: the project's, not one person's; recorded in its activity).
 *
 * - The answer (`automations.read`) holds the offer only for a person who may add automations (Editor and above);
 *   anyone else learns who may (three names at most). The costs are the Recommended list's (`firstRunOf`), so the card
 *   and the automation's own dialog cannot differ.
 * - **Turn on** (`automations.manage`) does it all in one transaction, for each repository: the automation as **Add**
 *   makes it (as the caller, with its first check), then on. An automation of the entry that is there and off, or paused,
 *   is turned on instead: it keeps the person it runs as, unless it is paused because that person has no access any
 *   more, when the caller takes it over; its first check starts only when it never made one. The project's row is locked
 *   first, so a second press at the same time finds nothing left to do.
 * - **Not now** (`automations.manage`) hides the offer for the project.
 * - DFT-6 asks the same when a repository is connected, together with the check of pull requests (drift/differences/checks.ts). A
 *   repository for which somebody answered there is not offered here for as many days.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_DRIFT_OFFER_HIDDEN_DAYS, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS, type CodeDriftOffer, type CodeDriftOfferAnswer, type RecommendedFirstRun, type TurnOnCodeDriftAnswer } from '@nexgile/platform-client'
import { FIRST_RUN_DOCUMENT_KINDS, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import { DETECT_CODE_DRIFT_ENTRY } from '@nexgile/spec-model/automations/recommended/detect-code-drift'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsRequestMeta } from '../specs/activity.ts'
import { ownsProjectRow, runsProjectRow, type SpecsActor } from '../specs/authz.ts'
import { documentsLinkingInto } from '../specs/design-docs/linking.ts'
import { automationActionsOf, projectRoleOf } from './authz.ts'
import type { RecommendedCatalogue } from './recommended-catalogue.ts'
import { addRecommended, firstRunOf, offeredOf, startFirstRun } from './recommended.ts'
import { refuseWhileDisabled, setEnabled, updateAutomation, type AutomationsEnv } from './service.ts'
import { countForCreate, listAutomations, readOrgPause, type AutomationRow } from './store.ts'

/** The switch of the offer alone; the check's own is the entry's (`specs.code_drift`). */
export const CODE_DRIFT_OFFER_FLAG = 'specs.code_drift_offer'

const HIDDEN_MS = CODE_DRIFT_OFFER_HIDDEN_DAYS * 86_400_000

/** What the offer reads of the environment. */
type OfferEnv = Pick<AutomationsEnv, 'flagEnabled' | 'featureEnabled' | 'limits' | 'now'>

type AutomationFacts = Pick<AutomationRow, 'id' | 'enabled' | 'pausedReason' | 'triggers' | 'action' | 'recommendedId'>

const onPushesTo = (a: Pick<AutomationRow, 'triggers'>, repositoryId: string) => a.triggers.some((t) => t.type === 'code_push' && t.repositoryId === repositoryId)

/** Whether an automation compares the pushes to the repository with the documents now. Pure. */
export function checksCodeDrift(a: AutomationFacts, repositoryId: string): boolean {
  const same = a.recommendedId === DETECT_CODE_DRIFT_ENTRY.id || (a.action.type === 'agent_prompt' && a.action.skill === DETECT_CODE_DRIFT_ENTRY.skill)
  return same && a.enabled && a.pausedReason === null && onPushesTo(a, repositoryId)
}

/** The first check of a repository, and what a month of its pushes costs, as the Recommended list has them. */
export interface UncheckedRepository {
  repositoryId: string
  fullName: string
  documents: number
  estimatedCostUsd: number
  monthlyCostUsd: number
  /** The entry's automation for this repository that is there already, off or paused. */
  automation: AutomationRow | null
  firstCheck: boolean
}

const cents = (usd: number) => Math.round(usd * 100) / 100

/** The offer of these repositories. Pure. */
export function offerOf(repositories: readonly UncheckedRepository[], documents: number, plan: Pick<RecommendedFirstRun, 'maxCostUsd' | 'monthlyRuns'>): CodeDriftOffer {
  const first = repositories.filter((r) => r.firstCheck)
  return {
    documents,
    repositories: repositories.map((r) => ({ repositoryId: r.repositoryId, fullName: r.fullName, documents: r.documents, firstCheck: r.firstCheck })),
    checked: first.reduce((n, r) => n + Math.min(r.documents, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS), 0),
    estimatedCostUsd: cents(first.reduce((n, r) => n + r.estimatedCostUsd, 0)),
    maxCostUsd: plan.maxCostUsd,
    monthlyRuns: plan.monthlyRuns,
    monthlyCostUsd: cents(repositories.reduce((n, r) => n + r.monthlyCostUsd, 0)),
  }
}

// ---- reading ----

/** The entry, unless a switch or the organisation's pause keeps its runs from starting (null then). */
export async function entryThatRuns(tx: OrgTx, env: OfferEnv, catalogue: RecommendedCatalogue): Promise<RecommendedAutomationEntry | null> {
  const on = (key: string) => env.flagEnabled?.(key, tx.orgId) !== false
  if (env.limits.disabled || !env.featureEnabled(tx.orgId) || !on('specs.agent_chat')) return null
  const entry = offeredOf(catalogue, env, tx.orgId).find((e) => e.id === DETECT_CODE_DRIFT_ENTRY.id)
  return entry && (await readOrgPause(tx)) === null ? entry : null
}

export interface ConnectedRepository {
  repositoryId: string
  fullName: string
  /** Its pushes start automations: on GitHub, GitLab, Azure DevOps or Bitbucket, and still connected. */
  pushes: boolean
}

/** The switches of what the pushes of a host start (RPO-2.2, RPO-3.3, RPO-4); GitHub's have none. */
export const PUSH_SWITCHES = { gitlab: 'specs.gitlab_pushes', azure_devops: 'cloud.azure_devops', bitbucket: 'cloud.bitbucket' } as const

/** The hosts whose pushes start automations now. */
export const hostsWithPushes = (on: (flag: (typeof PUSH_SWITCHES)[keyof typeof PUSH_SWITCHES]) => boolean): string[] => ['github', ...Object.entries(PUSH_SWITCHES).flatMap(([host, flag]) => (on(flag) ? [host] : []))]

export async function connectedRepositories(tx: OrgTx, projectId: string, hosts: readonly string[]): Promise<ConnectedRepository[]> {
  return tx.named('automations.code_drift_repositories')<ConnectedRepository>`
    select r.id as "repositoryId", r.full_name as "fullName",
      (r.provider in (select jsonb_array_elements_text((${{ hosts: [...hosts] }}::jsonb) -> 'hosts')) and r.removed_at is null) as pushes
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    order by c.created_at, c.id`
}

/** Of these automations, those whose first check ran or is on its way (one that failed or was skipped is made again). */
export async function withFirstCheck(tx: OrgTx, automationIds: readonly string[]): Promise<Set<string>> {
  if (automationIds.length === 0) return new Set()
  const rows = await tx.named('automations.code_drift_first_checks')<{ id: string }>`
    select distinct automation_id as id from automation_runs
    where org_id = ${tx.orgId} and trigger_summary ->> 'type' = 'first_run' and status in ('queued', 'running', 'waiting', 'succeeded')
      and automation_id = any(array(select e::uuid from jsonb_array_elements_text((${{ ids: [...automationIds] }}::jsonb) -> 'ids') as e))`
  return new Set(rows.map((r) => r.id))
}

/**
 * The repositories whose code nobody checks, with their costs; empty when there is none. `withoutLinks`: also one that no document
 * links yet, whose first check has nothing to read (DFT-6).
 */
export async function uncheckedRepositories(
  tx: OrgTx,
  env: OfferEnv,
  entry: RecommendedAutomationEntry,
  projectId: string,
  { withoutLinks = false }: { withoutLinks?: boolean } = {},
): Promise<{ plan: RecommendedFirstRun; repositories: UncheckedRepository[] } | null> {
  const plan = await firstRunOf(tx, entry, projectId)
  if (!plan || (plan.documents === 0 && !withoutLinks)) return null
  const connected = new Map((await connectedRepositories(tx, projectId, hostsWithPushes((flag) => env.flagEnabled?.(flag, tx.orgId) !== false))).filter((r) => r.pushes).map((r) => [r.repositoryId, r]))
  const automations = await listAutomations(tx, projectId, Math.max(env.limits.projectMax, 1000))
  const planned = new Map(plan.repositories.map((r) => [r.repositoryId, r]))
  const candidates = withoutLinks ? [...connected.keys()].map((repositoryId) => planned.get(repositoryId) ?? { repositoryId, documents: 0, estimatedCostUsd: 0, monthlyCostUsd: 0 }) : plan.repositories.filter((r) => r.documents > 0)
  const open = candidates.filter((r) => connected.has(r.repositoryId) && !automations.some((a) => checksCodeDrift(a, r.repositoryId)))
  const existing = new Map(open.map((r) => [r.repositoryId, automations.find((a) => a.recommendedId === entry.id && onPushesTo(a, r.repositoryId)) ?? null]))
  const checked = await withFirstCheck(tx, [...existing.values()].flatMap((a) => (a ? [a.id] : [])))
  return {
    plan,
    repositories: open.map((r) => {
      const automation = existing.get(r.repositoryId) ?? null
      return { ...r, fullName: connected.get(r.repositoryId)!.fullName, automation, firstCheck: r.documents > 0 && (automation === null || !checked.has(automation.id)) }
    }),
  }
}

/** Whether **Not now** still holds for the project. */
export async function isOfferHidden(tx: OrgTx, env: Pick<AutomationsEnv, 'now'>, projectId: string): Promise<boolean> {
  const rows = await tx.named('automations.code_drift_hidden')<{ at: Date | null }>`
    select code_drift_offer_hidden_at as at from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  const at = rows[0]?.at
  return !!at && at.getTime() + HIDDEN_MS > env.now()
}

/** DFT-6: the repositories (`repositories.id`) for which somebody answered the offer of the checks within the same days. */
async function answeredLately(tx: OrgTx, env: Pick<AutomationsEnv, 'now'>, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('automations.code_drift_answered')<{ id: string }>`
    select git_repository_id as id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and checks_asked_at > ${new Date(env.now() - HIDDEN_MS)}`
  return new Set(rows.map((r) => r.id))
}

/** Some of the people who may turn the check on: the project's Owners first, then its Admins and Editors (LRN-1: or those with one of `roles`). */
export async function whoMayTurnOn(tx: OrgTx, projectId: string, roles: readonly string[] = ['owner', 'admin', 'editor']): Promise<string[]> {
  const rows = await tx.named('automations.code_drift_people')<{ name: string }>`
    select left(u.display_name, 200) as name
    from spec_project_members p
    join memberships m on m.org_id = p.org_id and m.user_id = p.user_id
    join users u on u.id = p.user_id and u.deleted_at is null
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.role = any(array(select jsonb_array_elements_text((${{ roles: [...roles] }}::jsonb) -> 'roles'))) and nullif(trim(u.display_name), '') is not null
    order by ${ownsProjectRow(tx, tx.fragment`p`)} desc, ${runsProjectRow(tx, tx.fragment`p`)} desc, p.created_at, u.id limit 3`
  return rows.map((r) => r.name)
}

/** The answer in which the project's Reverse engineering run ended, when it is in a chat of this person. SCP-13: a run about a prototype wrote no document of the code. */
async function runAnswerOf(tx: OrgTx, projectId: string, userId: string): Promise<CodeDriftOfferAnswer['runAnswer']> {
  const rows = await tx.named('automations.code_drift_run_answer')<{ chatId: string; messageId: string }>`
    select m.chat_id as "chatId", m.id as "messageId"
    from spec_workflow_runs r
    join spec_agent_chat_messages m on m.org_id = r.org_id and m.id = r.ended_message_id
    join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id and c.project_id = r.project_id and c.user_id = ${userId} and c.deleted_at is null
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.workflow = 'reverse_engineering' and r.state ->> 'step' = 'done'
      and r.state ->> 'mode' is distinct from 'prototype'`
  return rows[0] ?? null
}

/** What the person sees of the offer (see the file comment). */
export async function codeDriftOffer(tx: OrgTx, env: OfferEnv, catalogue: RecommendedCatalogue, userId: string, projectId: string): Promise<CodeDriftOfferAnswer> {
  const none: CodeDriftOfferAnswer = { offer: null, ask: null, runAnswer: null }
  if (env.flagEnabled?.(CODE_DRIFT_OFFER_FLAG, tx.orgId) === false || (await isOfferHidden(tx, env, projectId))) return none
  const entry = await entryThatRuns(tx, env, catalogue)
  const unchecked = entry ? await uncheckedRepositories(tx, env, entry, projectId) : null
  // DFT-6: somebody answered lately for these repositories ("only on pull requests")
  const answered = unchecked ? await answeredLately(tx, env, projectId) : new Set<string>()
  const open = unchecked && { ...unchecked, repositories: unchecked.repositories.filter((r) => !answered.has(r.repositoryId)) }
  if (!open || open.repositories.length === 0) return none
  const documents = await documentsLinkingInto(tx, { projectId, kinds: FIRST_RUN_DOCUMENT_KINDS, repositoryIds: open.repositories.map((r) => r.repositoryId) })
  const mayTurnOn = automationActionsOf(await projectRoleOf(tx, userId, projectId))?.has('automations.manage') === true
  return {
    offer: mayTurnOn ? offerOf(open.repositories, documents, open.plan) : null,
    ask: mayTurnOn ? null : { documents, people: await whoMayTurnOn(tx, projectId) },
    runAnswer: await runAnswerOf(tx, projectId, userId),
  }
}

/**
 * Whether **Detect code drift** is on, for a run's report: the project's connected repositories by name, those whose
 * pushes start no automation apart. Null while the check is switched off (`specs.code_drift`).
 */
export async function codeDriftState(tx: OrgTx, flags: { check: boolean; hosts: readonly string[] }, projectId: string): Promise<{ on: string[]; off: string[]; cannot: string[] } | null> {
  if (!flags.check) return null
  const repositories = await connectedRepositories(tx, projectId, flags.hosts)
  const automations = await listAutomations(tx, projectId, 1000)
  const out = { on: [] as string[], off: [] as string[], cannot: [] as string[] }
  for (const r of repositories) out[!r.pushes ? 'cannot' : automations.some((a) => checksCodeDrift(a, r.repositoryId)) ? 'on' : 'off'].push(r.fullName)
  return out
}

// ---- the two buttons ----

/** Run-as pauses: the person the automation runs as has no access any more, so somebody must take it over. */
export const RUN_AS_PAUSES: ReadonlyArray<AutomationRow['pausedReason']> = ['run_as_no_access', 'run_as_left']

/** **Turn on**: every repository of the offer gets the automation, on, with its first check (see the file comment). `withoutLinks`: also one that no document links yet. */
export async function turnOnCodeDrift(tx: OrgTx, env: AutomationsEnv, catalogue: RecommendedCatalogue, callerId: string, projectId: string, opts: { withoutLinks?: boolean } = {}): Promise<TurnOnCodeDriftAnswer> {
  refuseWhileDisabled(env)
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  if (await readOrgPause(tx)) throw new ApiError('conflict', "The organisation's automations are paused, so this check would not run. Resume them first.", { details: { reason: 'org_paused' } })
  const entry = await entryThatRuns(tx, env, catalogue)
  if (!entry) throw new ApiError('feature_disabled', 'Detect code drift is turned off for now.', { details: { flag: DETECT_CODE_DRIFT_ENTRY.flag } })
  const open = await uncheckedRepositories(tx, env, entry, projectId, opts)
  const turnedOn: TurnOnCodeDriftAnswer['turnedOn'] = []
  for (const r of open?.repositories ?? []) {
    let row = r.automation
    let run = null
    if (row === null) {
      const added = await addRecommended(tx, env, catalogue, callerId, projectId, entry.id, { repositoryId: r.repositoryId, firstRun: true })
      row = added.row
      run = added.firstRun
      await setEnabled(tx, env, callerId, row.id, true)
    } else {
      if (RUN_AS_PAUSES.includes(row.pausedReason)) await updateAutomation(tx, env, callerId, row.id, { runAsUserId: callerId })
      row = await setEnabled(tx, env, callerId, row.id, true)
      if (r.firstCheck) run = await startFirstRun(tx, env, callerId, row, { repositoryId: r.repositoryId, documents: r.documents })
    }
    turnedOn.push({ repositoryId: r.repositoryId, fullName: r.fullName, automationId: row.id, firstCheck: run ? { runId: run.id, skippedReason: run.skippedReason } : null })
  }
  return { turnedOn }
}

/** Hides the offer for the project without a word in its activity; whether it was shown until now. */
export async function hideOffer(tx: OrgTx, env: Pick<AutomationsEnv, 'now'>, projectId: string): Promise<boolean> {
  const now = new Date(env.now())
  const rows = await tx.named('automations.hide_code_drift_offer')<{ id: string }>`
    update spec_projects set code_drift_offer_hidden_at = ${now}
    where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null
      and (code_drift_offer_hidden_at is null or code_drift_offer_hidden_at <= ${new Date(now.getTime() - HIDDEN_MS)})
    returning id`
  return rows.length > 0
}

/** **Not now**: hides the offer for the project (a second press within the days changes and records nothing). */
export async function hideCodeDriftOffer(tx: OrgTx, env: Pick<AutomationsEnv, 'now'>, events: SpecsEventContext, actor: SpecsActor & { meta?: SpecsRequestMeta }, projectId: string): Promise<void> {
  if (!(await hideOffer(tx, env, projectId))) return
  await recordSpecsEvent(tx, events, {
    projectId,
    verb: 'specs.code_drift_offer.hidden',
    objectType: 'spec_project',
    objectId: projectId,
    data: { days: CODE_DRIFT_OFFER_HIDDEN_DAYS },
    ...eventActor(actor),
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}
