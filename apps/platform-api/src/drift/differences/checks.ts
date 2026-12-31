/**
 * DFT-6: whether a project is told of differences between its code and its documents, and the offer to switch that on
 * (docs/specs/drift-checks.md, "Switching the checks on"). Two checks find them: the one of a pull request (a setting of the project,
 * drift/settings.ts) and the one after a merge (the automation **Detect code drift**, one for each repository).
 *
 * - There is an offer while one of them is off, the project has a repository whose pushes the app hears of, and documents that could say
 *   something else than its code. It shows by itself once for each repository (`spec_project_repositories.checks_asked_at`): any answer
 *   is one for all that are connected. **Not now** is one for the project, also for a repository that is connected later
 *   (`spec_projects.code_drift_offer_hidden_at`, for `CODE_DRIFT_OFFER_HIDDEN_DAYS` days, as RPO-13's line on the design page).
 * - Only a project's Owners and Admins answer it: it spends the organisation's money. Anyone else reads who can.
 * - What it costs is worked out from the project's own pull requests: those that were merged in the last four weeks, and the documents
 *   that link the files they changed. Once the checks ran three times, from what they cost. Nothing is guessed: with no merges, no
 *   answer of the Git host or no document that links code it is not known yet.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS, type DifferenceChecks, type DifferenceChecksCost, type SwitchChecksOnBody } from '@nexgile/platform-client'
import { FIRST_RUN_DOCUMENT_KINDS } from '@nexgile/spec-model/automations/recommended'
import { DETECT_CODE_DRIFT_ENTRY } from '@nexgile/spec-model/automations/recommended/detect-code-drift'
import type { z } from 'zod'
import { CODE_DRIFT_OFFER_FLAG, connectedRepositories, entryThatRuns, hideCodeDriftOffer, hostsWithPushes, isOfferHidden, offerOf, turnOnCodeDrift, uncheckedRepositories, whoMayTurnOn } from '../../automations/code-drift-offer.ts'
import type { RecommendedCatalogue } from '../../automations/recommended-catalogue.ts'
import type { AutomationsEnv } from '../../automations/service.ts'
import { countForCreate } from '../../automations/store.ts'
import { mostMerged, type MergedRequest, type MergeHosts } from '../../feedback/alarms/merges.ts'
import { ApiError } from '../../http/errors.ts'
import { defaultHasNoPrice } from '../../modules/ai-settings/model-words.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsEventContext } from '../../specs/activity.ts'
import { ResultCache } from '../../specs/checks/runner.ts'
import { linksCovering } from '../../specs/design-docs/linking.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import type { HostRepository } from '../../specs/urgent-fixes/host.ts'
import { readDriftSettings, saveDriftSettings } from '../settings.ts'
import { textArray } from './store.ts'

/** The switch of the check of pull requests. */
const PULL_REQUESTS_FLAG = 'specs.drift_checks'
/** Documents that can say something else than the code. */
const KINDS = ['requirements', 'bugfix', ...FIRST_RUN_DOCUMENT_KINDS]

export interface ChecksEnv {
  automations: AutomationsEnv
  catalogue: RecommendedCatalogue
  events: SpecsEventContext
}

const isOn = (env: Pick<ChecksEnv, 'automations'>, orgId: string, key: string): boolean => env.automations.flagEnabled?.(key, orgId) !== false

async function pushingRepositories(tx: OrgTx, env: Pick<ChecksEnv, 'automations'>, projectId: string) {
  return (await connectedRepositories(tx, projectId, hostsWithPushes((flag) => isOn(env, tx.orgId, flag)))).filter((r) => r.pushes)
}

export async function differenceChecks(tx: OrgTx, env: Pick<ChecksEnv, 'automations' | 'catalogue'>, projectId: string, mayAnswer: boolean): Promise<z.input<typeof DifferenceChecks>> {
  const settings = await readDriftSettings(tx, projectId)
  if (!settings) throw new ApiError('not_found')
  const repositories = await pushingRepositories(tx, env, projectId)
  const hasCode = repositories.length > 0
  const canPullRequests = isOn(env, tx.orgId, PULL_REQUESTS_FLAG)
  const entry = hasCode ? await entryThatRuns(tx, env.automations, env.catalogue) : null
  const unchecked = entry ? ((await uncheckedRepositories(tx, env.automations, entry, projectId, { withoutLinks: true }))?.repositories ?? []) : []
  const pullRequests = hasCode && canPullRequests && settings.checks !== 'off'
  const merges = entry !== null && unchecked.length === 0
  const of = unchecked.length > 0 ? unchecked : canPullRequests && !pullRequests ? repositories : []
  let offer: z.input<typeof DifferenceChecks>['offer'] = null
  if (of.length > 0 && isOn(env, tx.orgId, CODE_DRIFT_OFFER_FLAG)) {
    const [known] = await tx.named('drift.differences.offer_facts')<{ hasDocuments: boolean; isNew: boolean }>`
      select exists (select 1 from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
          where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null) and d.kind = any(${textArray(tx, KINDS)})) as "hasDocuments",
        exists (select 1 from spec_project_repositories c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.checks_asked_at is null
          and c.git_repository_id = any(${uuidArray(of.map((r) => r.repositoryId))}::uuid[])) as "isNew"`
    if (known!.hasDocuments) offer = { repositories: of.slice(0, DIFFERENCE_LIMITS.checkedRepositories).map((r) => r.fullName), isNew: known!.isNew && !(await isOfferHidden(tx, env.automations, projectId)) }
  }
  return { hasCode, pullRequests, merges, offer, mayAnswer, people: mayAnswer ? [] : await whoMayTurnOn(tx, projectId, ['owner', 'admin']) }
}

/** SWI-1: whether somebody was asked about the repository (`repositories.id`) already, or said **Not now** for the project. */
export async function wasAskedAbout(tx: OrgTx, env: Pick<AutomationsEnv, 'now'>, projectId: string, repositoryId: string): Promise<boolean> {
  const [row] = await tx.named('drift.differences.was_asked')<{ asked: boolean }>`
    select exists (select 1 from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and git_repository_id = ${repositoryId} and checks_asked_at is not null) as asked`
  return row!.asked || (await isOfferHidden(tx, env, projectId))
}

/** Nobody is asked about the repositories that are connected now a second time. */
export async function wereAsked(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  await tx.named('drift.differences.checks_asked')`
    update spec_project_repositories set checks_asked_at = ${at} where org_id = ${tx.orgId} and project_id = ${projectId} and checks_asked_at is null`
}

/** Switches on what was ticked. The project's row is locked first, so a second press at the same time finds nothing left to do. */
export async function switchChecksOn(tx: OrgTx, env: ChecksEnv, actor: SpecsChangeActor, projectId: string, body: z.output<typeof SwitchChecksOnBody>): Promise<void> {
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  if (body.pullRequests) {
    if (!isOn(env, tx.orgId, PULL_REQUESTS_FLAG)) throw new ApiError('feature_disabled', undefined, { details: { flag: PULL_REQUESTS_FLAG } })
    const settings = await readDriftSettings(tx, projectId)
    if (settings?.checks === 'off') await saveDriftSettings(tx, { events: env.events, now: env.automations.now, log: env.automations.log }, actor, projectId, { checks: 'linked_prs' })
  }
  if (body.merges) await turnOnCodeDrift(tx, env.automations, env.catalogue, actor.userId, projectId, { withoutLinks: true })
  await wereAsked(tx, projectId, new Date(env.automations.now()))
}

/** **Not now**. */
export async function checksNotNow(tx: OrgTx, env: ChecksEnv, actor: SpecsChangeActor, projectId: string): Promise<void> {
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  await hideCodeDriftOffer(tx, env.automations, env.events, actor, projectId)
  await wereAsked(tx, projectId, new Date(env.automations.now()))
}

// ---- what it costs ----

const DAY_MS = 86_400_000
const WEEKS = 4
const WINDOW_MS = WEEKS * 7 * DAY_MS
/** Of how many merged pull requests the files are read: the newest. */
const FILES_READ = 10
const REPOSITORIES_READ = 10
/** A check that ran as often as this tells what the next ones cost. */
const RUNS_ENOUGH = 3
const RUNS_READ = 50

const cents = (usd: number) => Math.round(usd * 100) / 100

/** What so many documents cost to compare with a change. */
const usdFor = (documents: number, most: number | null) => Math.min(Math.min(documents, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS) * DETECT_CODE_DRIFT_ENTRY.firstRun!.usdPerDocument, most ?? Number.POSITIVE_INFINITY)

interface CostRepository extends HostRepository {
  connectionId: string
}

/** How many were merged in the window: of a host that lists no more than `most`, as many as there would be at the same pace. */
export function mergedInWindow(merged: readonly Pick<MergedRequest, 'mergedAt'>[], most: number, now: number): number {
  if (merged.length < most) return merged.length
  const oldest = Math.min(...merged.map((m) => m.mergedAt))
  return Math.round((merged.length * WINDOW_MS) / Math.max(now - oldest, DAY_MS / 24))
}

const HOSTS_KEPT_MS = 600_000
/** Nobody may read it, or not now: asked again the next time. */
const NO_ANSWER = new Error('no answer')

/** The hosts, each answer kept for ten minutes. Everything else is read anew each time: a document that just got its first link counts at once. */
export function keptHosts(hosts: MergeHosts, clock: () => number): MergeHosts {
  const merged = new ResultCache<MergedRequest[]>(500)
  const files = new ResultCache<string[]>(1000)
  const kept = async <T>(cache: ResultCache<T>, key: string, read: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await cache.once(`${key}:${Math.floor(clock() / HOSTS_KEPT_MS)}`, async () => (await read()) ?? Promise.reject(NO_ANSWER))
    } catch (err) {
      if (err === NO_ANSWER) return null
      throw err
    }
  }
  return {
    isOn: (orgId, provider) => hosts.isOn(orgId, provider),
    merged: (orgId, repo, since) => kept(merged, `${orgId}:${repo.id}`, () => hosts.merged(orgId, repo, since)),
    files: (orgId, repo, number) => kept(files, `${orgId}:${repo.id}:${number}`, () => hosts.files(orgId, repo, number)),
  }
}

export async function checksCost(env: { db: Db; hosts: MergeHosts; automations: AutomationsEnv; catalogue: RecommendedCatalogue; logger: Logger }, by: { userId: string }, orgId: string, projectId: string): Promise<z.input<typeof DifferenceChecksCost>> {
  const now = env.automations.now()
  const since = new Date(now - WINDOW_MS)
  const known = await env.db.withOrg(
    orgId,
    async (tx) => {
      const pushing = await pushingRepositories(tx, env, projectId)
      const repositories = await tx.named('drift.differences.cost_repositories')<CostRepository>`
        select r.id, r.installation_id as "installationId", r.full_name as "fullName", r.provider, c.id as "connectionId"
        from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.id = any(${uuidArray(pushing.map((r) => r.repositoryId))}::uuid[]) order by c.created_at, c.id limit ${REPOSITORIES_READ}`
      // of each push also those that no document was linked to: they cost nothing
      const [runs] = await tx.named('drift.differences.run_costs')<{ paid: number; pushes: number; usd: number; recent: number }>`
        select count(*) filter (where x.usd > 0)::int as paid, count(*)::int as pushes, coalesce(sum(x.usd), 0)::float8 as usd, count(*) filter (where x.at >= ${since})::int as recent from (
          select coalesce(r.cost_usd, 0) as usd, r.created_at as at from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
          where r.org_id = ${tx.orgId} and a.project_id = ${projectId} and (a.recommended_id = ${DETECT_CODE_DRIFT_ENTRY.id} or a.action->>'skill' = ${DETECT_CODE_DRIFT_ENTRY.skill!})
            and r.trigger_summary->>'type' = 'code_push' and not r.test and (r.status in ('succeeded', 'failed') or (r.status = 'skipped' and r.skipped_reason = 'no_linked_documents'))
          order by r.created_at desc limit ${RUNS_READ}) x`
      const [pulls] = await tx.named('drift.differences.pull_costs')<{ pulls: number; usd: number }>`
        select count(*)::int as pulls, coalesce(sum(x.usd), 0)::float8 as usd from (
          select c.repository_id, c.pr_number, sum(j.cost_usd) as usd from drift_checks c join agent_jobs j on j.org_id = c.org_id and j.id = c.job_id
          where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and j.cost_usd > 0
          group by c.repository_id, c.pr_number order by max(c.created_at) desc limit ${RUNS_READ}) x`
      const [linked] = await tx.named('drift.differences.linked_merged')<{ merged: number }>`
        select count(distinct (lower(l.ref->>'repo'), l.ref->>'number'))::int as merged from work_item_links l
        where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'pull_request' and l.unlinked_at is null and l.ref->>'state' = 'merged' and l.ref->>'takesBack' is null and l.ref->>'mergedAt' >= ${since.toISOString()}
          and lower(l.ref->>'repo') = any(${textArray(tx, repositories.map((r) => r.fullName.toLowerCase()))})`
      const entry = await entryThatRuns(tx, env.automations, env.catalogue)
      const open = entry ? await uncheckedRepositories(tx, env.automations, entry, projectId, { withoutLinks: true }) : null
      return { repositories, runs: runs!, pulls: pulls!, linked: linked!.merged, first: open ? offerOf(open.repositories, 0, open.plan) : null, maxUsd: open?.plan.maxCostUsd ?? null, isUnpriced: await defaultHasNoPrice(tx) }
    },
    { ...by, name: 'drift.differences.checks_cost' },
  )

  const merges: Array<MergedRequest & { of: CostRepository }> = []
  let merged = 0
  let hasAnswer = false
  await Promise.all(
    known.repositories.map(async (repo) => {
      if (!env.hosts.isOn(orgId, repo.provider)) return
      const own = await orNull(env.logger, () => env.hosts.merged(orgId, repo, since))
      if (!own) return
      hasAnswer = true
      merged += mergedInWindow(own, mostMerged(repo.provider), now)
      merges.push(...own.map((m) => ({ ...m, of: repo })))
    }),
  )
  const sample = merges.sort((a, b) => b.mergedAt - a.mergedAt).slice(0, FILES_READ)
  const files = (await Promise.all(sample.map(async (m) => ({ m, paths: await orNull(env.logger, () => env.hosts.files(orgId, m.of, m.number)) })))).flatMap(({ m, paths }) => (paths ? [{ m, paths }] : []))
  const documents = await env.db.withOrg(
    orgId,
    async (tx) => {
      const out: number[] = []
      for (const { m, paths } of files) out.push(new Set((await linksCovering(tx, { projectId, repositoryId: m.of.connectionId, paths })).map((l) => l.documentId)).size)
      return out
    },
    { ...by, name: 'drift.differences.checks_cost_documents' },
  )
  const mean = (all: readonly number[]) => all.reduce((sum, n) => sum + n, 0) / all.length

  const isMeasured = known.runs.paid >= RUNS_ENOUGH
  const guess = (counts: readonly number[]): number => mean(counts.map((n) => usdFor(n, known.maxUsd)))
  // no document links what was changed: nothing says yet what a check would read. Nor does anything say what a model costs that nobody entered a price for
  const each = known.isUnpriced ? null : isMeasured ? known.runs.usd / known.runs.pushes : documents.some((n) => n > 0) ? guess(documents) : null
  const pushes = hasAnswer ? merged : isMeasured ? known.runs.recent : 0
  const pull = known.isUnpriced ? null : known.pulls.pulls >= RUNS_ENOUGH ? known.pulls.usd / known.pulls.pulls : documents.length > 0 ? guess(documents.map((n) => Math.max(n, 1))) : null
  return {
    weeks: WEEKS,
    merged,
    merges: { usd: each !== null && pushes > 0 ? cents(each * pushes) : null, perMonth: pushes },
    pullRequests: { usd: pull !== null && pushes > 0 ? cents(pull * known.linked) : null, perMonth: known.linked },
    basis: each === null || pushes === 0 ? null : isMeasured ? 'runs' : 'estimate',
    first: known.first && known.first.checked > 0 && !known.isUnpriced ? { documents: known.first.checked, usd: known.first.estimatedCostUsd } : null,
    ...(known.isUnpriced ? { withoutPrice: true as const } : {}),
  }
}

/** A host that is down, or answers nonsense, has not said anything. */
async function orNull<T>(logger: Logger, read: () => Promise<T | null>): Promise<T | null> {
  try {
    return await read()
  } catch (err) {
    logger.warn('The merged pull requests could not be read for the cost of the checks', { event: 'drift.differences.cost_unread', error: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}
