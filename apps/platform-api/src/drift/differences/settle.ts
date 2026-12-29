/**
 * DFT-4: how the answer of a difference ends (docs/specs/drift-checks.md, "What follows from an answer"), so that the difference, its bug and
 * its suggestions never contradict each other. Everything here follows from what a person or a push did, after that was stored:
 *
 * - **Its pull request is merged**: what follows from an answer that somebody gave before starts now, in their name (work.ts).
 * - **Its bug is canceled or deleted**: nobody will change the code, so it is open again. **Its bug is done**: a push ends it when both sides
 *   agree. When they still do not after a while, it is open again.
 * - **All its suggestions are decided**: when none was accepted, it is open again; else it has ended, unless a side still says something else.
 *   Those that a bug has beside it (another document says the old thing too) are waited for with the bug.
 * - **Somebody undoes what they decided about its suggestions**: those wait again, and the answer that they followed from counts again.
 * - **A suggestion of it is accepted** on a text that somebody had approved: they are asked to look at it again.
 * - **A decision files a bug for the lines of an answer that the code is wrong**: it is planned in the work item that is there (same-lines.ts).
 * - **It ended while its bug is open**: the bug gets a comment that says so. Nothing is closed for anybody.
 * - **It ended because the text follows the code now**: a source of the text that names these lines is still right (still-right.ts).
 * - **Its answer does not count any more**: the agent stops, and what it suggested and nobody decided is withdrawn.
 *
 * Log: `drift.differences.settled` and `drift.differences.withdrawn` with counts and codes, never a text.
 */
import type { OrgTx } from '@nexgile/db'
import { SPEC_PHASES, type SpecPhase } from '@nexgile/platform-client'
import { sidesAgree } from '@nexgile/spec-model/differences'
import { ApiError } from '../../http/errors.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../../specs/activity.ts'
import { requestReviewOf } from '../../specs/approvals.ts'
import { registerAgentJobKind } from '../../specs/agent-jobs/service.ts'
import { cancelJobAndStop } from '../../specs/agent-jobs/cancel.ts'
import { readJob, type AgentJobRow } from '../../specs/agent-jobs/store.ts'
import { addComment } from '../../specs/work-items/service.ts'
import { readItem } from '../../specs/work-items/records.ts'
import { differenceUrl } from './address.ts'
import { DIFFERENCE_CHANGES_KIND, differenceWorkEnv, hasNoBug, NO_BUG, noWork, planBugOfDecision, startWork, type DifferenceWorkEnv } from './work.ts'
import { differenceChangesKind, madeFor, reportOf, sayingOf, SUGGESTIONS_EACH, withdrawAll, type MadeSuggestion } from './changes.ts'
import { actionsOf, RIGHT_FOR } from './rights.ts'
import { agree } from './follow-text.ts'
import { AFTER_DECIDED_MS, askToFollow, askToSettle, askToTell, askToWithdraw, DIFFERENCES_SETTLE_JOB, DIFFERENCES_WITHDRAW_JOB, MARKS_ATTEMPTS } from './queue.ts'
import { withdrawContrary } from './contrary.ts'
import { otherPlacesOf, rightPlaceOf } from './sides.ts'
import { stillRightByAnswer } from './still-right.ts'
import { answerAgain, changed, endDifference, openAgain, SYSTEM, type Answer } from './states.ts'
import { lockRows, placesOf, readRows, type DifferenceRow, type PlaceRow } from './store.ts'

/** After a bug is done its push is followed first, on every host. */
const AFTER_DONE_MS = 10 * 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const DIFFERENCES_WORK_SUBSCRIBER = 'drift.differences.work'
export const DIFFERENCES_WORK_VERBS = [
  'specs.difference.merged',
  'specs.difference.gone',
  'specs.work_item.updated',
  'specs.work_item.canceled',
  'specs.work_item.deleted',
  'specs.suggestion.accepted',
  'specs.suggestion.rejected',
  'specs.suggestion.withdrawn',
  'specs.suggestion.taken_back',
  'specs.suggestion.outdated',
  'specs.suggestion.reopened',
  'specs.test_bug.created',
] as const

// ---- whether it is settled ----

/**
 * Whether, after everybody did their part, a side still says something else than the right one: its value does, or nobody can tell
 * and its words are those that the answer was about.
 */
export function stillDiffers(row: Pick<DifferenceRow, 'state' | 'rightPosition' | 'decidedAt'>, places: readonly PlaceRow[]): boolean {
  if (agree(places) === false) return true
  const right = rightPlaceOf(row, places)
  if (!right) return false
  return otherPlacesOf(right, places, row.state === 'code_wrong' ? 'code' : 'text').some((p) => sidesAgree([right, p]) === false || p.changedAt === null || (row.decidedAt !== null && p.changedAt < row.decidedAt))
}

/** `applied`: accepted, or its place reads otherwise by now, so that a new text may still be stored. */
type SuggestionCounts = { pending: number; applied: number; all: number }

async function suggestionCounts(tx: OrgTx, job: Pick<AgentJobRow, 'result'>, row: DifferenceRow): Promise<SuggestionCounts> {
  const [counts] = await tx.named('drift.differences.suggestion_counts')<SuggestionCounts>`
    select (count(*))::int as all, (count(*) filter (where s.status = 'pending'))::int as pending, (count(*) filter (where s.status in ('accepted', 'outdated')))::int as applied
    from spec_suggestions s where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(madeFor(reportOf(job.result), row))}::uuid[])`
  return counts!
}

/** Opens a difference again whose answer led to nothing, and tells who looks after it. */
async function openAgainBecause(tx: OrgTx, env: DifferenceWorkEnv, row: DifferenceRow, by: 'item' | 'suggestions', at: Date): Promise<void> {
  await openAgain(tx, env.events, SYSTEM, row, by, at)
  await askToTell(tx, row.projectId, `${by}:${row.id}:${row.version + 1}`, at.getTime())
}

/** Looks whether the answer of a difference is carried out; does nothing while somebody still has a part to do. */
export async function settle(tx: OrgTx, env: DifferenceWorkEnv, id: string): Promise<'open' | 'gone' | 'waits' | 'none'> {
  const row = (await lockRows(tx, [id])).get(id)
  if (!row || row.beforeMerge) return 'none'
  const at = new Date(env.now())
  if (row.state === 'code_wrong') {
    // one that led to no bug (`noWork`) waits for a person
    if (!row.madeItemId || hasNoBug(row)) return 'none'
    const item = row.workItemId ? await readItem(tx, row.workItemId) : null
    if (!item || item.status === 'canceled') {
      await openAgainBecause(tx, env, row, 'item', at)
      return 'open'
    }
    if (item.status !== 'done') return 'waits'
    // the documents that said the old thing too have suggestions, or get them now
    const job = row.changesJobId ? await readJob(tx, row.changesJobId) : null
    if (job && (job.finishedAt === null || (await suggestionCounts(tx, job, row)).pending > 0)) return 'waits'
  } else if (row.state === 'text_wrong') {
    if (!row.changesJobId) return 'none'
    const job = await readJob(tx, row.changesJobId)
    const n = job ? await suggestionCounts(tx, job, row) : null
    if (!n || n.all === 0) return 'none'
    if (n.pending > 0) return 'waits'
  } else return 'none'
  const places = (await placesOf(tx, [row.id])).get(row.id) ?? []
  if (stillDiffers(row, places)) {
    await openAgainBecause(tx, env, row, row.state === 'code_wrong' ? 'item' : 'suggestions', at)
    return 'open'
  }
  await endDifference(tx, env.events, SYSTEM, row, { why: 'agree', repositoryId: null, commit: null }, at)
  return 'gone'
}

// ---- what happened ----

async function onItem(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const ids = await tx.named('drift.differences.of_item')<{ id: string }>`select id from drift_differences where org_id = ${tx.orgId} and made_item_id = ${entry.objectId} and state = 'code_wrong'`
      if (ids.length === 0) return
      const item = await readItem(tx, entry.objectId)
      for (const { id } of ids) {
        if (!item || item.status === 'canceled') {
          await settle(tx, env, id)
          continue
        }
        if (item.status !== 'done') continue
        const places = (await placesOf(tx, [id])).get(id) ?? []
        // the push that brought the fix may not have been followed yet, or its webhook may never come
        for (const repositoryId of new Set(places.flatMap((p) => p.repositoryId ?? []))) await askToFollow(tx, { projectId: entry.projectId, repositoryId }, `item:${entry.id}`)
        await askToSettle(tx, id, `item:${entry.id}`, env.now() + AFTER_DONE_MS)
      }
    },
    { name: 'drift.differences.item_changed' },
  )
}

/** The last answer that a text is wrong, from the project's activity: a difference that is open again has none of it any more. */
async function answerBefore(tx: OrgTx, row: DifferenceRow, job: AgentJobRow): Promise<Answer | null> {
  const report = reportOf(job.result)
  const followed = report.differences?.find((d) => d.id === row.id)
  const [decided] = await tx.named('drift.differences.last_answer')<{ by: string | null; at: Date; answer: string | null; right: number | null }>`
    select actor_user_id as by, at, data->>'answer' as answer, (data->>'right')::int as right from spec_activity
    where org_id = ${tx.orgId} and project_id = ${row.projectId} and object_id = ${row.id} and verb = 'specs.difference.decided' order by id desc limit 1`
  if (!followed || decided?.answer !== 'text_wrong') return null
  const answer: Answer = { answer: 'text_wrong', decidedBy: decided.by, decidedAt: decided.at, decideReason: followed.reason ?? null, rightPosition: decided.right, changesJobId: job.id, suggestionIds: madeFor(report, row).slice(0, SUGGESTIONS_EACH) }
  // the side that was right says something else by now: these suggestions do not
  const right = rightPlaceOf({ state: 'text_wrong', rightPosition: answer.rightPosition }, (await placesOf(tx, [row.id])).get(row.id) ?? [])
  return right && sayingOf(right) === followed.right ? answer : null
}

/** Somebody undid their decision about a suggestion of an agent: it waits again (LIV-5), and so does its difference. */
async function onWaitsAgain(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const found = await jobOfSuggestion(tx, entry.objectId)
      const job = found?.status === 'pending' ? await readJob(tx, found.jobId) : null
      if (!job) return
      const ids = (reportOf(job.result).made ?? []).find((m) => m.id === entry.objectId)?.differences ?? []
      for (const row of (await lockRows(tx, ids)).values()) {
        if (row.changesJobId === job.id) continue
        const answer = row.state === 'open' && row.reopenedBy === 'suggestions' ? await answerBefore(tx, row, job) : null
        if (answer) await answerAgain(tx, env.events, { source: entry.source, actorUserId: entry.actorUserId }, row, answer, new Date(env.now()))
        // it has another answer by now, which this suggestion contradicts
        else if (row.state !== 'open' && row.state !== 'asked') await askToWithdraw(tx, { differenceId: row.id, jobId: job.id })
      }
    },
    { name: 'drift.differences.suggestion_waits_again' },
  )
}

/** The agent job that made a suggestion, when it is one of these. */
async function jobOfSuggestion(tx: OrgTx, id: string): Promise<{ jobId: string; documentId: string; status: string } | null> {
  const [s] = await tx.named('drift.differences.of_suggestion')<{ jobId: string; documentId: string; status: string }>`
    select j.id as "jobId", s.document_id as "documentId", s.status from spec_suggestions s join agent_jobs j on j.org_id = s.org_id and j.id = (case when s.source_ref->>'agentRunId' ~ ${UUID.source} then (s.source_ref->>'agentRunId')::uuid end)
    where s.org_id = ${tx.orgId} and s.id = ${id} and s.source = 'agent' and j.kind = ${DIFFERENCE_CHANGES_KIND}`
  return s ?? null
}

async function onSuggestion(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  const about = await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const s = await jobOfSuggestion(tx, entry.objectId)
      if (!s) return null
      const job = await readJob(tx, s.jobId)
      const ids = await tx.named('drift.differences.of_job')<{ id: string }>`select id from drift_differences where org_id = ${tx.orgId} and changes_job_id = ${s.jobId} and state in ('text_wrong', 'code_wrong')`
      for (const [id, row] of await readRows(tx, ids.map((r) => r.id))) {
        const n = await suggestionCounts(tx, job!, row)
        if (n.all === 0 || n.pending > 0) continue
        // the text that was accepted is stored in a moment, and may end the difference by itself
        if (n.applied > 0) await askToSettle(tx, id, `suggestions:${entry.id}`, env.now() + AFTER_DECIDED_MS)
        else await settle(tx, env, id)
      }
      return s
    },
    { name: 'drift.differences.suggestion_decided' },
  )
  if (about && entry.verb === 'specs.suggestion.accepted' && entry.actorUserId) await askApproversAgain(env, entry.orgId, { ...about, by: entry.actorUserId })
}

/**
 * Asks the people who had approved a text to look at it again, in the name of who accepted the last suggestion on it. Not the one who
 * accepted, nor somebody who may not approve it any more; and not twice in ten minutes (`requestReviewOf`).
 */
export async function askApproversAgain(env: DifferenceWorkEnv, orgId: string, about: { jobId: string; documentId: string; by: string }): Promise<number> {
  const [asked] = await env.db.withOrg(
    orgId,
    (tx) => tx.named('drift.differences.former_approvers')<{ specId: string; phase: SpecPhase; people: string[] }>`
      select d.spec_id as "specId", d.kind as phase, array_agg(distinct a.user_id::text) as people
      from spec_documents d join agent_jobs j on j.org_id = d.org_id and j.id = ${about.jobId} join spec_phase_approvals a on a.org_id = d.org_id and a.spec_id = d.spec_id and a.phase = d.kind
      where d.org_id = ${tx.orgId} and d.id = ${about.documentId} and d.deleted_at is null and a.user_id is not null and a.user_id <> ${about.by} and a.guest_domain is null
        and (a.withdrawn_at >= j.created_at and a.withdraw_reason in ('reopened', 'text_changed') or a.withdrawn_at is null and a.revision < d.revision)
        and not exists (select 1 from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.status = 'pending' and s.source = 'agent' and s.source_ref->>'agentRunId' = ${about.jobId})
      group by d.spec_id, d.kind`,
    { name: 'drift.differences.former_approvers' },
  )
  if (!asked || !SPEC_PHASES.includes(asked.phase)) return 0
  let people = asked.people
  for (let attempt = 0; attempt < 2 && people.length > 0; attempt++) {
    try {
      await requestReviewOf(env.approvals, { userId: about.by, source: 'person' }, orgId, asked.specId, asked.phase, people)
      env.logger.info('Asked who had approved a text to look at it again', { event: 'drift.differences.asked_again', org_id: orgId, spec_id: asked.specId, people: people.length })
      return people.length
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) throw err
      // who may not approve it any more is left out; asked a moment ago, or a phase whose turn it is not: nobody is asked twice
      const no = err.code === 'validation_failed' && Array.isArray(err.details) ? (err.details as Array<{ userIds?: string[] }>).flatMap((d) => d.userIds ?? []) : []
      if (no.length === 0) return 0
      people = people.filter((id) => !no.includes(id))
    }
  }
  return 0
}

/** Starts what follows from an answer that was given before the merge, as long as who gave it still may. */
async function onMerged(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  const read = (tx: OrgTx) => lockRows(tx, [entry.objectId]).then((rows) => rows.get(entry.objectId))
  const row = await env.db.withOrg(entry.orgId, read, { name: 'drift.differences.merged' })
  if (!row || row.workItemId || row.changesJobId || row.changesProblem || (row.state !== 'code_wrong' && row.state !== 'text_wrong')) return
  const by = row.decidedBy
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const now = await read(tx)
      if (!now || now.state !== row.state || now.workItemId || now.changesJobId) return
      await tx.named('drift.differences.start_work')`update drift_differences set ${changed(tx, new Date(env.now()))} where org_id = ${tx.orgId} and id = ${now.id}`
      const actions = by ? (await actionsOf(tx, { userId: by, source: 'person' }, now.projectId).catch((err) => (err instanceof ApiError ? null : Promise.reject(err))))?.actions : null
      if (by && actions && RIGHT_FOR[row.state as 'code_wrong' | 'text_wrong'].some((a) => actions.has(a))) return startWork(tx, env, { userId: by, source: 'person' }, now)
      await noWork(tx, now, NO_BUG.left)
    },
    { ...(by ? { userId: by } : {}), name: 'drift.differences.start_work' },
  )
}

/** Says at the bug of a difference that ended that nothing has to change any more; of one whose text follows the code now, that the sources of the text are still right. */
async function onGone(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = entry.data as { was?: string; why?: string; document_id?: string }
  if (data.why !== 'agree') return
  if (data.was === 'text_wrong') {
    await env.db.withOrg(
      entry.orgId,
      async (tx) => {
        const row = (await readRows(tx, [entry.objectId])).get(entry.objectId)
        if (row?.state === 'gone' && row.decidedBy) await stillRightByAnswer(tx, env, { userId: row.decidedBy, source: 'automation' }, row, row.decideReason)
      },
      { name: 'drift.differences.gone_sources' },
    )
    return
  }
  if (data.was !== 'code_wrong') return
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const row = (await readRows(tx, [entry.objectId])).get(entry.objectId)
      const item = row?.state === 'gone' && row.workItemId ? await readItem(tx, row.workItemId) : null
      if (!row || !item || item.status === 'done' || item.status === 'canceled' || !row.decidedBy) return
      const [about] = await tx.named('drift.differences.gone_about')<{ slug: string; key: string }>`select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${row.projectId}`
      const link = `[Difference ${row.number}](${differenceUrl(env.publicUrl, about!.slug, about!.key, row.number)})`
      const body = data.document_id ? `${link} has ended: the document was changed and says the same as the code now. Look whether anything is left to do here.` : `${link} has ended: the code and the documents say the same now. Close this item when nothing is left to do.`
      try {
        await addComment(tx, env.workItems, { userId: row.decidedBy, source: 'automation' }, item.id, { body })
      } catch (err) {
        if (!(err instanceof ApiError) || err.status >= 500) throw err
      }
    },
    { name: 'drift.differences.gone_item' },
  )
}

export async function onDifferenceWork(env: DifferenceWorkEnv, entry: SpecsActivityEntry): Promise<void> {
  if (!env.enabled(entry.orgId)) return
  if (entry.verb === 'specs.difference.merged') await onMerged(env, entry)
  else if (entry.verb === 'specs.difference.gone') await onGone(env, entry)
  else if (entry.verb.startsWith('specs.work_item.')) await onItem(env, entry)
  else if (entry.verb === 'specs.test_bug.created') await env.db.withOrg(entry.orgId, (tx) => planBugOfDecision(tx, env, { projectId: entry.projectId, id: entry.objectId, by: entry.actorUserId }), { name: 'drift.differences.bug_of_decision' })
  else if (entry.verb === 'specs.suggestion.reopened') await onWaitsAgain(env, entry)
  else await onSuggestion(env, entry)
}

// ---- an answer that does not count any more ----

/** The suggestions of a job that nobody decided, those that `is` picks; all of them once its report is cleared. */
async function pendingOf(tx: OrgTx, job: AgentJobRow, is: (made: MadeSuggestion) => boolean): Promise<string[]> {
  const report = reportOf(job.result)
  const picked = new Set((report.made ?? []).filter(is).map((m) => m.id))
  const rows = await tx.named('drift.differences.pending_of_job')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and project_id = ${job.projectId} and status = 'pending' and source = 'agent' and source_ref->>'agentRunId' = ${job.id} order by id`
  return rows.flatMap((r) => (report.cleared || picked.has(r.id) ? [r.id] : []))
}

/** Takes back what the agent suggested for a difference that is open again, or whose right side says something else by now. */
export async function withdrawChanges(env: DifferenceWorkEnv, orgId: string, about: { differenceId: string; jobId: string }): Promise<number> {
  const work = await env.db.withOrg(
    orgId,
    async (tx) => {
      const job = await readJob(tx, about.jobId)
      if (!job?.requestedBy) return null
      const report = reportOf(job.result)
      const row = (await readRows(tx, [about.differenceId])).get(about.differenceId)
      if (row?.changesJobId === job.id) {
        if (row.state !== 'gone') return null
        // the sides agree: the other suggestions still say what is right, unless the right side was changed to end it
        const followed = report.differences?.find((d) => d.id === row.id)
        const right = rightPlaceOf({ state: followed?.answer ?? 'text_wrong', rightPosition: row.rightPosition }, (await placesOf(tx, [row.id])).get(row.id) ?? [])
        if (right && followed && sayingOf(right) === followed.right) return null
      }
      const others = await tx.named('drift.differences.others_of_job')<{ id: string }>`select id from drift_differences where org_id = ${tx.orgId} and changes_job_id = ${job.id} and id <> ${about.differenceId} and state in ('text_wrong', 'code_wrong', 'gone')`
      const needed = new Set(others.map((o) => o.id))
      return { job, isPointless: job.finishedAt === null && needed.size === 0, ids: await pendingOf(tx, job, (m) => m.differences.includes(about.differenceId) && !m.differences.some((d) => needed.has(d))) }
    },
    { name: 'drift.differences.to_withdraw' },
  )
  if (!work) return 0
  const jobs = env.agentJobs()
  if (work.isPointless && jobs) await cancelJobAndStop(jobs, orgId, work.job.id, { userId: work.job.requestedBy! })
  const gone = await withdrawAll({ suggestions: env.suggestions }, work.job, work.ids)
  env.logger.info('What an agent suggested for a difference was taken back', { event: 'drift.differences.withdrawn', org_id: orgId, difference_id: about.differenceId, job_id: work.job.id, stopped: work.isPointless, withdrawn: gone })
  return gone
}

// ---- main.ts ----

/** The agent job's kind, and what follows from what happens to a bug, a suggestion and a difference (API and worker roles). Returns what removes them. */
export function startDifferenceAnswers(deps: AppDeps): () => void {
  const envOf = () => differenceWorkEnv(deps)
  const stops = [registerAgentJobKind(differenceChangesKind(envOf)), onSpecsActivity(DIFFERENCES_WORK_SUBSCRIBER, DIFFERENCES_WORK_VERBS, (entry) => onDifferenceWork(envOf(), entry))]
  return () => stops.forEach((stop) => stop())
}

/** The jobs of the worker role. */
export function registerDifferenceWork(registry: JobRegistry, envOf: () => DifferenceWorkEnv): void {
  if (registry.has(DIFFERENCES_SETTLE_JOB)) return
  const sample = '00000000-0000-4000-8000-000000000001'
  registry.register(DIFFERENCES_SETTLE_JOB, {
    samplePayload: { differenceId: sample },
    maxAttempts: MARKS_ATTEMPTS,
    async handler({ differenceId }, ctx) {
      const env = envOf()
      if (!ctx.orgId || typeof differenceId !== 'string' || !UUID.test(differenceId) || !env.enabled(ctx.orgId)) return
      const became = await env.db.withOrg(ctx.orgId, (tx) => settle(tx, env, differenceId), { name: 'drift.differences.settle' })
      ctx.log.info('The answer of a difference was looked at', { event: 'drift.differences.settled', difference_id: differenceId, became })
    },
  })
  registry.register(DIFFERENCES_WITHDRAW_JOB, {
    samplePayload: { differenceId: sample, jobId: sample },
    maxAttempts: MARKS_ATTEMPTS,
    async handler({ differenceId, jobId }, ctx) {
      if (!ctx.orgId || typeof differenceId !== 'string' || !UUID.test(differenceId)) return
      if (jobId === undefined) {
        const env = envOf()
        const gone = await withdrawContrary(env, ctx.orgId, differenceId)
        if (gone > 0) env.logger.info('What agents suggested against an answer was taken back', { event: 'drift.differences.withdrawn', org_id: ctx.orgId, difference_id: differenceId, contrary: true, withdrawn: gone })
        return
      }
      if (typeof jobId !== 'string' || !UUID.test(jobId)) return
      await withdrawChanges(envOf(), ctx.orgId, { differenceId, jobId })
    },
  })
}
