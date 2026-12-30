/**
 * SAG-06 step 4: the `drift_check` agent job, on SAG-01's pipeline (`registerAgentJobKind`) with SAG-08's detached
 * checkout. One job per `drift_checks` row, created by `drift.pull_request` (`setCheckStarter`) as the project's
 * responsible person with `source: 'automation'` and no `automationId`: SAG-01's per-person hourly rate does not count
 * it; its per-job cap and the organisation's daily cost, job and concurrency limits do.
 *
 * - The start: `specs.agent_drafting` off completes the row `neutral` with `feature_disabled`; a refusal at the daily
 *   cost or job limit `skipped` with the limit named (`cost_limit`, `jobs_limit`); any other refusal `neutral`
 *   `could_not_run:<code>`. No runner is woken for any of them.
 * - The request (dispatcher's transaction): the row goes `running`; the linked items (key, title, purpose, acceptance lines, what is out of scope),
 *   the documents of the spec most of them belong to (requirements, bugfix, design), and the checkout
 *   `{ repositoryPath, ref: 'refs/pull/<n>/head', diffBase: <base branch>, maxFiles: 300 }` (SYNC-6, GitLab:
 *   `refs/merge-requests/<iid>/head`; RPO-3.2 and RPO-4, Azure DevOps and Bitbucket: its source branch), whose changed files the runner puts where the prompt holds `{{DIFF_STAT}}`. With `specs.drift_checks` off by then, the row completes
 *   `neutral` `turned_off` and the job ends.
 * - The prompt is made outside that transaction (`prepare`): the pull request's title and body are read from GitHub
 *   with the `drift_check` token (a GitLab merge request's with its connection's token) and never stored (the job's `instruction` is shown to its viewers, so it holds none).
 *   A pull request that is gone, closed, or whose head moved ends the job (`target_gone`).
 * - The answer (`parseDriftCheckReply`): each item's verdict and evidence (masked), the unexpected changes, the
 *   changed files no document covers (SYNC-6, `uncovered.ts`: read from the host, information only), the project's API
 *   contracts against the repository's API files (DSI-1, `contracts.ts`), what it changes of rules that tests hold
 *   (IMP-2, `held.ts`), what a document says differently (DFT-2, `differences/pull-request.ts`: each becomes a difference
 *   that waits for a person once the pull request is merged), and each
 *   spec update on a heading that is once in its document as SPC-04 suggestions of the `automation` source, author the
 *   responsible person, source details `{ automationName: 'Drift check', agentRunId, driftCheckId, prRepository,
 *   prNumber, headSha }` (the web app's "Drift check on #<n>"). Nothing changes a document without a person. The row
 *   completes with its conclusion (`conclusion.ts`) and counts; its check run shows the summary (`summary.ts`).
 * - A job that ends otherwise (no verdict, a timeout, a runner that could not be reached, a person who cancelled it)
 *   completes the row `neutral` with `could_not_run:<code>` (the `specs.agent_job.finished` subscriber), never
 *   `failure`. A newer head commit cancels the job (`setJobCanceller`); the dispatcher's wait then stops the turn.
 */
import type { OrgTx } from '@nexgile/db'
import type { DriftReport } from '@nexgile/platform-client'
import { type SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecAgentDocument } from '@nexgile/spec-model'
import { buildDriftCheckPrompt, DRIFT_DOCUMENTS, DRIFT_MAX_ITEMS, parseDriftCheckReply, type DriftDocument, type DriftItem, type DriftVerdict } from '@nexgile/spec-model/agent-jobs-drift'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../http/errors.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError } from '../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../modules/git/github/tokens.ts'
import { REPOSITORY_MOUNT_ROOT } from '../modules/runners/control.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../specs/activity.ts'
import { authorizeSpecs } from '../specs/authz.ts'
import { planSuggestions } from '../specs/agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, readSpec, readSpecDocument, writeBlockSuggestions } from '../specs/agent-jobs/document-kinds.ts'
import { saveReport, refuseOtherFields } from '../specs/agent-jobs/kinds/report.ts'
import { DAILY_COST_LIMIT_KEY } from '../specs/agent-jobs/limits.ts'
import {
  configuredAgentJobsEnv,
  createAgentJobWith,
  finishJob,
  invalid,
  observeFinished,
  registerAgentJobKind,
  type AgentJobKind,
  type AgentJobOutcome,
  type AgentJobsEnv,
} from '../specs/agent-jobs/service.ts'
import { readJob, type AgentJobRow } from '../specs/agent-jobs/store.ts'
import { keyOf, readItemsByIds, type WorkItemRow } from '../specs/work-items/records.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { isConnectedHost } from '../specs/repo-sync/host-error-types.ts'
import type { HostProvider } from '../specs/repo-sync/host-errors.ts'
import { settledFeatureText } from '../specs/rule-ids.ts'
import type { SuggestionActor } from '../specs/suggestions.ts'
import { driftConclusion, driftCounts } from './conclusion.ts'
import { readContractDrift } from './contracts.ts'
import { recordFindingsOfCheck, type FindingsOfCheck } from './differences/pull-request.ts'
import type { DriftEnv } from './env.ts'
import { enqueueGitHubWrite } from './github-writes.ts'
import { readMarksTouched } from './do-not-touch.ts'
import { readHeldBehavior } from './held.ts'
import { DRIFT_MAX_FILES, pullRequestDataOf, readConnectedPullRequest, type CheckStarter, type JobCanceller, type PullRequestData } from './pull-request-job.ts'
import { driftHeadings, driftSectionRange, replaceDriftSection } from './sections.ts'
import { readDriftSettings } from './settings.ts'
import { readUncoveredFiles } from './uncovered.ts'
import { checkOfJob, readCheck, shownStatus, type DriftCheckRow } from './store.ts'

export const DRIFT_JOB_KIND = 'drift_check'
export const DRIFT_FINISHED_SUBSCRIBER = 'drift.job-finished'
/** The name a drift check's suggestions show as their source (with the pull request's number). */
export const DRIFT_SOURCE_NAME = 'Drift check'

/** What `onResult` needs from the time the prompt was built. */
export interface DriftJobContext {
  driftCheckId: string
  /** Work item key → id. */
  items: Record<string, string>
  /** The documents a spec update may change, with their Markdown as the prompt had it and their headings. */
  documents: Array<{ target: DriftDocument; documentId: string; kind: SpecDocumentKind; base: string; headings: string[] }>
  pullRequest: { repository: string; number: number; headSha: string }
}

const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/

// ── the row ─────────────────────────────────────────────────────────────────

/**
 * The row of a check that did not compare anything ends with `reason` (only from `queued` or `running`; a row whose
 * GitHub writes failed keeps `stale` with this as the state to show). Its check run is written again.
 */
export async function endCheckWithReason(tx: OrgTx, driftCheckId: string, end: { status: 'completed' | 'skipped'; conclusion: 'neutral' | 'skipped'; reason: string }, tag: string): Promise<boolean> {
  const rows = await tx.named('drift.end_with_reason')<{ stale: boolean }>`
    update drift_checks set
      status = case when status = 'stale' then status else ${end.status} end,
      stale_from = case when status = 'stale' then ${end.status} else null end,
      conclusion = ${end.conclusion}, reason = ${end.reason.slice(0, 80)}, completed_at = now(), updated_at = now()
    where org_id = ${tx.orgId} and id = ${driftCheckId} and coalesce(stale_from, status) in ('queued', 'running')
    returning status = 'stale' as stale`
  if (rows.length === 0) return false
  if (!rows[0]!.stale) await enqueueGitHubWrite(tx, driftCheckId, 'sync', tag)
  return true
}

/** The reason of a job that ended without a verdict. */
export function reasonOfFinishedJob(status: string | undefined, errorCode: string | undefined): string {
  if (errorCode === 'feature_disabled') return 'feature_disabled'
  const code = errorCode ?? (status === 'succeeded' ? 'no_verdict' : (status ?? 'unknown'))
  return `could_not_run:${code.replace(/[^a-z0-9_]/g, '_').slice(0, 60)}`
}

/** The reason of a refused job creation (`skipped` for a daily limit, else `neutral`). */
export function refusalOf(err: ApiError): { status: 'completed' | 'skipped'; conclusion: 'neutral' | 'skipped'; reason: string } {
  if (err.code === 'feature_disabled') return { status: 'completed', conclusion: 'neutral', reason: 'feature_disabled' }
  if (err.code === 'quota_exceeded') {
    const key = (err.details as { limitKey?: unknown } | undefined)?.limitKey
    return { status: 'skipped', conclusion: 'skipped', reason: key === DAILY_COST_LIMIT_KEY ? 'cost_limit' : 'jobs_limit' }
  }
  return { status: 'completed', conclusion: 'neutral', reason: `could_not_run:${err.code.replace(/[^a-z0-9_]/g, '_').slice(0, 60)}` }
}

// ── start and cancel (the hooks of drift.pull_request) ──────────────────────

/** `setCheckStarter`: the agent job of a new `queued` row, or the row's end when no job may start. */
export const startDriftJob: CheckStarter = async (env, tx, input) => {
  const jobs = configuredAgentJobsEnv()
  const end = async (e: Parameters<typeof endCheckWithReason>[2]) => {
    await endCheckWithReason(tx, input.driftCheckId, e, `start:${e.reason}`)
    env.logger.info('A drift check could not start its agent job', { event: 'drift.check_not_started', org_id: tx.orgId, drift_check_id: input.driftCheckId, reason: e.reason })
  }
  if (!jobs) return end({ status: 'completed', conclusion: 'neutral', reason: 'could_not_run:runner_unavailable' })
  if (!env.agentDrafting(tx.orgId)) return end({ status: 'completed', conclusion: 'neutral', reason: 'feature_disabled' })
  let job: AgentJobRow
  try {
    job = await createAgentJobWith(jobs, tx, {
      projectId: input.projectId,
      kind: DRIFT_JOB_KIND,
      requestedBy: input.responsible,
      source: 'automation',
      driftCheckId: input.driftCheckId,
      workItemIds: input.items.map((i) => i.id),
    })
  } catch (err) {
    if (err instanceof ApiError) return end(refusalOf(err))
    throw err
  }
  await tx.named('drift.job_started')`update drift_checks set job_id = ${job.id}, updated_at = now() where org_id = ${tx.orgId} and id = ${input.driftCheckId}`
}

/** `setJobCanceller`: a newer head commit ends the older check's job `canceled` (the dispatcher's wait stops its turn). */
export const cancelDriftJob: JobCanceller = async (_env, tx, jobId) => {
  const jobs = configuredAgentJobsEnv()
  if (!jobs) return
  const job = await readJob(tx, jobId, { lock: true })
  if (!job || job.finishedAt) return
  const row = await finishJob(jobs, tx, job, { status: 'canceled', errorCode: 'canceled', errorDetail: 'newer_commit' })
  observeFinished(jobs, row)
}

/** The `specs.agent_job.finished` subscriber: a drift job that ended without completing its row. */
export async function onDriftJobFinished(env: Pick<DriftEnv, 'db' | 'logger'>, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; status?: string; error_code?: string }
  if (data.kind !== DRIFT_JOB_KIND || !entry.objectId) return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const row = await checkOfJob(tx, entry.objectId!)
      if (!row) return
      const shown = shownStatus(row)
      if (shown !== 'queued' && shown !== 'running') return
      const reason = reasonOfFinishedJob(data.status, data.error_code)
      await endCheckWithReason(tx, row.id, { status: 'completed', conclusion: 'neutral', reason }, `finished:${entry.objectId}`)
      env.logger.info('A drift check could not run', { event: 'drift.check_could_not_run', org_id: tx.orgId, drift_check_id: row.id, reason })
    },
    { name: 'drift.job_finished' },
  )
}

// ── the kind ────────────────────────────────────────────────────────────────

/** The live items among `ids` (their spec not deleted), in key order. */
async function liveItems(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<WorkItemRow[]> {
  if (ids.length === 0) return []
  const live = new Set(
    (
      await tx.named('drift.live_items')<{ id: string }>`
        select w.id from work_items w left join specs s on s.id = w.spec_id and s.org_id = w.org_id
        where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = any(${uuidArray([...ids])}::uuid[]) and (w.spec_id is null or s.deleted_at is null)`
    ).map((r) => r.id),
  )
  return (await readItemsByIds(tx, [...live])).sort((a, b) => a.number - b.number)
}

/** The spec most items belong to (the first in key order on a tie), or null when none has one. */
export function chooseSpec(items: ReadonlyArray<Pick<WorkItemRow, 'specId'>>): string | null {
  const counts = new Map<string, number>()
  for (const i of items) if (i.specId) counts.set(i.specId, (counts.get(i.specId) ?? 0) + 1)
  let best: string | null = null
  let n = 0
  for (const i of items) {
    const c = i.specId ? counts.get(i.specId)! : 0
    if (c > n) {
      best = i.specId
      n = c
    }
  }
  return best
}

const driftItemOf = (item: WorkItemRow): DriftItem => ({ id: item.id, key: keyOf(item), title: item.title, purpose: item.purpose, acceptance: item.acceptance, outOfScope: item.outOfScope })

/** The pull request that is still the one checked: open, at the checked head; else the job ends. */
function stillChecked(pr: PullRequestData | null, headSha: string): { title: string; body: string; headRef: string } {
  if (!pr) throw new AgentJobTargetGone('pull_request_gone')
  if (pr.state !== 'open') throw new AgentJobTargetGone('pull_request_closed')
  if (pr.headSha !== headSha) throw new AgentJobTargetGone('head_moved')
  return { title: pr.title, body: pr.body, headRef: pr.headRef }
}

/** The pull request's title and body and its branch, read with the `drift_check` token, or with the connection's credential (never stored). */
async function readPullRequestText(env: DriftEnv, orgId: string, c: { provider: HostProvider; installationId: string; repositoryId: string; fullName: string; prNumber: number; headSha: string }): Promise<{ title: string; body: string; headRef: string }> {
  if (c.provider !== 'github') {
    const read = await readConnectedPullRequest(env, orgId, { ...c, provider: c.provider })
    if (read === 'not_found') throw new AgentJobTargetGone('pull_request_gone')
    if (typeof read === 'string') throw new AgentJobTargetGone(`${c.provider}_${read === 'no_app' ? 'unconfigured' : 'access_lost'}`)
    return stillChecked(read, c.headSha)
  }
  const tokens = env.github.tokens
  if (!tokens) throw new AgentJobTargetGone('github_app_missing')
  try {
    const token = (await tokens.installationToken({ orgId, installationId: c.installationId, repositoryIds: [c.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
    const [owner, name] = c.fullName.split('/') as [string, string]
    const res = await env.github.client.request<unknown>({ endpoint: 'drift.pull_request', path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${c.prNumber}`, auth: { kind: 'token', token } })
    env.metrics?.githubRequests.inc({ op: 'read_pull', status: String(res.status) })
    return stillChecked(pullRequestDataOf(res.data), c.headSha)
  } catch (err) {
    if (err instanceof AgentJobTargetGone) throw err
    if (err instanceof GitHubNotFoundError) throw new AgentJobTargetGone('pull_request_gone')
    if (err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError) throw new AgentJobTargetGone('github_access_lost')
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    throw err
  }
}

/** Every string of a verdict that is stored or shown: masked. */
export function maskVerdict(v: DriftVerdict): DriftVerdict {
  const m = (s: string) => redactSecretsInText(s)
  return {
    items: v.items.map((i) => ({ ...i, evidence: m(i.evidence) })),
    specUpdates: v.specUpdates.map((u) => ({ ...u, reason: m(u.reason), newSectionMarkdown: m(u.newSectionMarkdown) })),
    unexpected: v.unexpected.map((u) => ({ path: m(u.path), why: m(u.why) })),
    // DFT-2: compared with the files and the documents as they are; what is kept of those is masked (differences/words.ts)
    differences: v.differences,
    differencesLeft: v.differencesLeft,
  }
}

/**
 * The spec updates that become suggestions: per document, those whose section overlaps none kept before them (a
 * section and one of its subsections cannot both be rewritten).
 */
export function keptUpdates(verdict: DriftVerdict, documents: DriftJobContext['documents']): Array<DriftVerdict['specUpdates'][number] & { doc: DriftJobContext['documents'][number] }> {
  const taken = new Map<string, Array<{ from: number; to: number }>>()
  const out: Array<DriftVerdict['specUpdates'][number] & { doc: DriftJobContext['documents'][number] }> = []
  for (const u of verdict.specUpdates) {
    const doc = documents.find((d) => d.target === u.document)
    if (!doc) continue
    const range = driftSectionRange(doc.base, doc.kind, u.heading)
    if (!range) continue
    const ranges = taken.get(doc.documentId) ?? []
    if (ranges.some((r) => range.from < r.to && r.from < range.to)) continue
    ranges.push(range)
    taken.set(doc.documentId, ranges)
    out.push({ ...u, doc })
  }
  return out
}

/** The kind; `envOf` gives this process's drift env (GitHub, the switches). */
export function driftCheckKind(envOf: () => DriftEnv | null): AgentJobKind {
  return {
    kind: DRIFT_JOB_KIND,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'documentId', 'instruction', 'selection', 'specId'])
      // only drift.pull_request creates it (SAG-01's create route does not list the kind)
      if (input.source !== 'automation' || !input.driftCheckId) throw invalid('body.kind', 'is not a kind of agent job')
      const row = await readCheck(tx, input.driftCheckId)
      if (!row || row.projectId !== input.projectId || shownStatus(row) !== 'queued') throw invalidTarget('drift_check_gone', 'The drift check is no longer queued.')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      const items = (await liveItems(tx, input.projectId, [...new Set(input.workItemIds ?? [])])).slice(0, DRIFT_MAX_ITEMS)
      if (items.length === 0) throw invalidTarget('no_linked_items', 'The pull request names no live work item of this project.')
      const report: DriftReport = {
        kind: 'drift_check',
        driftCheckId: row.id,
        pullRequest: { repository: row.fullName, number: row.prNumber, headSha: row.headSha },
        items: items.map(keyOf),
        itemIds: items.map((i) => i.id),
        counts: { items: items.length },
      }
      return { specId: chooseSpec(items), documentId: null, target: null, baseVersions: [], result: report as unknown as Record<string, unknown> }
    },

    async buildRequest(tx, job) {
      const drift = envOf()
      if (!drift) throw new AgentJobTargetGone('drift_unconfigured', 'turn_failed')
      const report = (job.result ?? {}) as Partial<DriftReport>
      const row = report.driftCheckId ? await readCheck(tx, report.driftCheckId, { lock: true }) : null
      const shown = row ? shownStatus(row) : null
      if (!row || row.jobId !== job.id || (shown !== 'queued' && shown !== 'running')) throw new AgentJobTargetGone('drift_check_gone')
      if (!drift.enabled(job.orgId)) {
        await endCheckWithReason(tx, row.id, { status: 'completed', conclusion: 'neutral', reason: 'turned_off' }, `turned_off:${job.id}`)
        throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      }
      const repo = (
        await tx.named('drift.job_repository')<{ installationId: string | null; removed: boolean; provider: string }>`
          select installation_id as "installationId", removed_at is not null as removed, provider from repositories where org_id = ${tx.orgId} and id = ${row.repositoryId}`
      )[0]
      if (!repo || repo.removed || !repo.installationId || (repo.provider !== 'github' && !isConnectedHost(repo.provider))) throw new AgentJobTargetGone('repository_gone', 'no_repository')
      const provider: HostProvider = repo.provider
      const items = await liveItems(tx, job.projectId, Array.isArray(report.itemIds) ? report.itemIds : [])
      if (items.length === 0) throw new AgentJobTargetGone('no_linked_items')
      const spec = job.specId ? await readSpec(tx, job.projectId, job.specId) : null
      const prompted: SpecAgentDocument[] = []
      const documents: DriftJobContext['documents'] = []
      for (const target of spec ? DRIFT_DOCUMENTS : []) {
        const doc = await readSpecDocument(tx, spec!.id, target)
        if (!doc) continue
        prompted.push({ target, title: doc.title, markdown: doc.markdown, approved: doc.lock === 'approved' })
        documents.push({ target, documentId: doc.id, kind: doc.kind, base: doc.markdown, headings: driftHeadings(doc.markdown, doc.kind) })
      }
      // running: the check run shows it
      const moved = await tx.named('drift.job_running')<{ stale: boolean }>`
        update drift_checks set
          status = case when status = 'stale' then status else 'running' end,
          stale_from = case when status = 'stale' then 'running' else null end, updated_at = now()
        where org_id = ${tx.orgId} and id = ${row.id} and coalesce(stale_from, status) = 'queued'
        returning status = 'stale' as stale`
      if (moved[0] && !moved[0].stale) await enqueueGitHubWrite(tx, row.id, 'sync', `running:${job.id}`)
      const context: DriftJobContext = {
        driftCheckId: row.id,
        items: Object.fromEntries(items.map((i) => [keyOf(i), i.id])),
        documents,
        pullRequest: { repository: row.fullName, number: row.prNumber, headSha: row.headSha },
      }
      const driftItems = items.map(driftItemOf)
      const pr = { provider, installationId: repo.installationId, repositoryId: row.repositoryId, fullName: row.fullName, prNumber: row.prNumber, headSha: row.headSha }
      // GitLab keeps each merge request's head at `refs/merge-requests/<iid>/head`; Azure DevOps keeps a trial merge only and Bitbucket Cloud nothing, so there it is the branch (`prepare`)
      const ref = provider === 'gitlab' ? `refs/merge-requests/${row.prNumber}/head` : `refs/pull/${row.prNumber}/head`
      const checkout = { repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${row.fullName}`, ref, diffBase: row.baseRef, maxFiles: DRIFT_MAX_FILES }
      return {
        prompt: '',
        context,
        checkout,
        prepare: async () => {
          const text = await readPullRequestText(drift, job.orgId, pr)
          if (provider === 'azure_devops' || provider === 'bitbucket') checkout.ref = `refs/heads/${text.headRef}`
          return buildDriftCheckPrompt({ pr: { number: row.prNumber, title: text.title, body: text.body }, items: driftItems, documents: prompted, differences: drift.differences?.enabled(job.orgId) === true })
        },
      }
    },

    async onResult(env: AgentJobsEnv, job, result, raw): Promise<AgentJobOutcome> {
      const c = raw as DriftJobContext
      const keys = new Set(Object.keys(c.items))
      const parsed = parseDriftCheckReply(result.reply, keys, new Map(c.documents.map((d) => [d.target, d.headings])))
      if (!parsed) return { error: 'no_verdict', detail: 'no_verdict_block' }
      const commit = job.baseCommit ?? result.checkout?.commit ?? null
      if (commit && COMMIT.test(commit) && commit !== c.pullRequest.headSha) return { error: 'target_gone', detail: 'head_moved' }
      const verdict = maskVerdict(parsed)
      const still = await env.db.withOrg(job.orgId, (tx) => readCheck(tx, c.driftCheckId), { name: 'drift.result_row' })
      if (!still || still.jobId !== job.id || !['queued', 'running'].includes(shownStatus(still))) return { error: 'canceled', status: 'canceled' }

      // spec updates: suggestions a person accepts or rejects (nothing changes the document without one)
      let made = 0
      let skipped = 0
      const perUpdate: number[] = []
      const updates = keptUpdates(verdict, c.documents)
      if (updates.length > 0 && job.requestedBy) {
        const actor: SuggestionActor = {
          userId: job.requestedBy,
          source: 'automation',
          sourceRef: `drift-check:${c.driftCheckId}`,
          sourceDetails: {
            automationName: DRIFT_SOURCE_NAME,
            agentRunId: job.id,
            driftCheckId: c.driftCheckId,
            prRepository: c.pullRequest.repository.slice(0, 200),
            prNumber: String(c.pullRequest.number),
            headSha: c.pullRequest.headSha,
            ...(result.usage.model ? { model: result.usage.model.slice(0, 100) } : {}),
          },
        }
        let stopped: string | null = null
        for (const u of updates) {
          if (stopped) {
            perUpdate.push(0)
            continue
          }
          const section = replaceDriftSection(u.doc.base, u.doc.kind, u.heading, u.newSectionMarkdown)
          // RUL-1: the rules of a feature keep the ids they have
          const ruled = section !== null && u.doc.kind === 'feature' && env.flagEnabled('specs.rule_evidence', { orgId: job.orgId })
          const reply = ruled ? await settledFeatureText(env.db, job.orgId, u.doc.documentId, u.doc.base, section) : section
          const plan = reply ? planSuggestions({ base: u.doc.base, reply, kind: u.doc.kind }) : null
          if (!plan || plan.suggestions.length === 0) {
            perUpdate.push(0)
            continue
          }
          const { outcome } = await writeBlockSuggestions(env, job, result, u.doc.documentId, plan, actor)
          made += outcome.suggestionCount ?? 0
          skipped += outcome.skippedCount ?? 0
          perUpdate.push(outcome.suggestionCount ?? 0)
          if ('error' in outcome) stopped = outcome.error
        }
        if (stopped) env.logger.warn('A drift check made only some of its suggestions', { event: 'drift.suggestions_stopped', org_id: job.orgId, drift_check_id: c.driftCheckId, error_code: stopped })
      }
      const kept: DriftVerdict = { ...verdict, specUpdates: updates.map(({ doc: _doc, ...u }) => u) }
      // SYNC-6: the changed files no document covers (information only; absent when the host could not be read)
      const drift = envOf()
      const uncovered = drift ? await readUncoveredFiles(drift, job.orgId, { projectId: still.projectId, repositoryId: still.repositoryId, prNumber: still.prNumber }) : null
      // DSI-1: the API contracts that name an API file of this repository, against that file at the head commit
      const contracts = drift ? await readContractDrift(drift, job.orgId, { projectId: still.projectId, repositoryId: still.repositoryId, prNumber: still.prNumber, headSha: still.headSha }, Object.values(c.items)) : null
      // IMP-2: whether it changes what tests of today's behaviour hold
      const held = drift ? await readHeldBehavior(drift, job.orgId, { projectId: still.projectId, repositoryId: still.repositoryId, prNumber: still.prNumber }, Object.values(c.items)) : null
      // DFT-2: what the code and the documents say differently
      const differences = drift?.differences?.enabled(job.orgId) ? await recordDifferencesOf(drift, job, c, still, kept) : null
      // MAP-5: what is not to be touched in the files it changes (information only)
      const marks = drift ? await readMarksTouched(drift, job.orgId, { projectId: still.projectId, repositoryId: still.repositoryId, prNumber: still.prNumber }, Object.values(c.items)) : null
      const counts = driftCounts(kept, made, uncovered, contracts, held, differences, marks)

      await saveReport(env, job, (r) => ({
        ...r,
        verdict: {
          items: kept.items,
          unexpected: kept.unexpected,
          specUpdates: kept.specUpdates.map((u, i) => ({ document: u.document, heading: [...u.heading].slice(0, 300).join(''), reason: u.reason, suggestions: perUpdate[i] ?? 0 })),
          ...(uncovered ? { uncovered } : {}),
          ...(contracts ? { contracts } : {}),
          ...(held ? { heldBehavior: held } : {}),
          ...(marks ? { doNotTouch: marks } : {}),
        },
        counts: { ...((r.counts as Record<string, number> | undefined) ?? {}), ...counts },
      }))
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          const row = await readCheck(tx, c.driftCheckId, { lock: true })
          if (!row || row.jobId !== job.id || !['queued', 'running'].includes(shownStatus(row))) return
          const settings = await readDriftSettings(tx, row.projectId)
          const conclusion = driftConclusion(kept, settings?.conclusionOnDifference ?? 'neutral', contracts, held, differences)
          await completeWithVerdict(tx, row, conclusion, counts, job.id)
        },
        { name: 'drift.result' },
      )
      return { suggestionCount: made, skippedCount: skipped }
    },
  }
}

/** How often what a check found is given to the record when its host or the database does not answer. */
const RECORD_TRIES = 3

/** DFT-2: writes down the differences of an answer; null when they could not be, and the check goes on without them: the next one, or the check after the merge, finds them again. */
async function recordDifferencesOf(env: DriftEnv, job: AgentJobRow, c: DriftJobContext, row: DriftCheckRow, verdict: DriftVerdict): Promise<FindingsOfCheck | null> {
  const documents = new Map(c.documents.map((d) => [d.target, { id: d.documentId, kind: d.kind, markdown: d.base }]))
  for (let n = 1; ; n++) {
    try {
      return await recordFindingsOfCheck(env.differences!, job.orgId, { key: `drift-check:${row.id}:${job.id}`, projectId: row.projectId, repositoryId: row.repositoryId, prNumber: row.prNumber, headSha: row.headSha }, documents, verdict.differences, verdict.differencesLeft)
    } catch (err) {
      if (n < RECORD_TRIES) {
        await (env.differences!.wait ?? Bun.sleep)(n * 1_000)
        continue
      }
      env.logger.warn('The differences of a drift check could not be written down', { event: 'drift.differences_not_recorded', org_id: job.orgId, drift_check_id: row.id, error: err instanceof Error ? err.name : 'unknown' })
      return null
    }
  }
}

async function completeWithVerdict(tx: OrgTx, row: DriftCheckRow, conclusion: string, counts: ReturnType<typeof driftCounts>, jobId: string): Promise<void> {
  await tx.named('drift.completed')`
    update drift_checks set
      status = case when status = 'stale' then status else 'completed' end,
      stale_from = case when status = 'stale' then 'completed' else null end,
      conclusion = ${conclusion}, reason = null, counts = ${counts}::jsonb, completed_at = now(), updated_at = now()
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (row.status !== 'stale') await enqueueGitHubWrite(tx, row.id, 'sync', `completed:${jobId}`)
}

/**
 * Registers the kind and the `specs.agent_job.finished` subscriber (API and worker roles: both create and end jobs).
 * Returns the function that removes them (tests; shutdown).
 */
export function startDriftAgent(envOf: () => DriftEnv | null): () => void {
  const offKind = registerAgentJobKind(driftCheckKind(envOf))
  const offFinished = onSpecsActivity(DRIFT_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], async (entry) => {
    const env = envOf()
    if (env) await onDriftJobFinished(env, entry)
  })
  return () => {
    offKind()
    offFinished()
  }
}
