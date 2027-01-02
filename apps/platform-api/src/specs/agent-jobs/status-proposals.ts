/**
 * Status proposals (SAG-08 step 5): a `check_against_code` job's verdict as rows of `work_item_status_proposals`, and
 * the person's decision on each.
 *
 * - Accept: in one transaction of the organisation, the proposal's row is locked; an accepted one is answered as it is
 *   (a second accept changes nothing), a rejected or stale one answers 409 `stale`, a `partial` one 400
 *   `validation_failed`. Otherwise SPC-10's `updateWorkItem` moves the item to Done with the version it had when the job
 *   started, as the person, and `addComment` adds "Marked Done after agent check <job id> at <commit>: <evidence>" as
 *   the person. SPC-10's 409 `version_conflict` (the item changed since) makes the proposal `stale`, committed before
 *   the route answers 409 `stale`. The proposal becomes `accepted` with the change.
 * - Reject: an open proposal becomes `rejected`; a rejected one is answered as it is; an accepted or stale one answers
 *   409 `stale`.
 * - Accept all done: each open `done` proposal of the job in its own transaction (a stale one does not stop the others);
 *   `partial`, stale and decided ones are left. Two accepts at once are ordered by the row lock, and SPC-10's version
 *   check moves an item once.
 *
 * Each decision writes its audit action (`specs.status_proposal.accepted` / `.rejected`, accept-all
 * `specs.status_proposals.accepted_all` once) with ids, the state and the commit only; never the evidence. The metric
 * `specs_status_proposals_total{state}` and the log event `specs.status_proposal.decided` carry ids and the state.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { StatusProposalState, WorkItemStatusProposal } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsRequestMeta } from '../activity.ts'
import type { SpecsActor } from '../authz.ts'
import { addComment, updateWorkItem, type WorkItemsContext } from '../work-items/service.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ProposalRow {
  id: string
  orgId: string
  jobId: string
  projectId: string
  specId: string | null
  workItemId: string
  workItemKey: string
  workItemTitle: string
  workItemStatus: string
  workItemVersion: number
  itemVersion: number
  verdict: 'done' | 'partial'
  evidence: string | null
  baseCommit: string
  state: StatusProposalState
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  createdAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  sp.id, sp.org_id as "orgId", sp.job_id as "jobId", j.project_id as "projectId", j.spec_id as "specId", sp.work_item_id as "workItemId",
  p.key || '-' || w.number as "workItemKey", w.title as "workItemTitle", w.status as "workItemStatus", w.version as "workItemVersion",
  sp.item_version as "itemVersion", sp.verdict, sp.evidence, sp.base_commit as "baseCommit", sp.state, sp.decided_by as "decidedBy",
  u.display_name as "decidedByName", sp.decided_at as "decidedAt", sp.created_at as "createdAt"`

const FROM = (tx: OrgTx) => tx.fragment`
  work_item_status_proposals sp
  join agent_jobs j on j.id = sp.job_id and j.org_id = sp.org_id
  join work_items w on w.id = sp.work_item_id and w.org_id = sp.org_id
  join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
  left join users u on u.id = sp.decided_by`

/** The proposal, or null; `lock` takes its work item and its row until the transaction ends, in the order in which a deletion of the item takes them. */
export async function readProposal(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ProposalRow | null> {
  if (!UUID.test(id)) return null
  if (opts.lock) {
    await tx.named('specs.status_proposals.lock_item')`
      select 1 from work_items w where w.org_id = ${tx.orgId} and w.id = (select sp.work_item_id from work_item_status_proposals sp where sp.org_id = ${tx.orgId} and sp.id = ${id}) for no key update`
  }
  const rows = opts.lock
    ? await tx.named('specs.status_proposals.lock')<ProposalRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where sp.id = ${id} and sp.org_id = ${tx.orgId} for update of sp`
    : await tx.named('specs.status_proposals.get')<ProposalRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where sp.id = ${id} and sp.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** A job's proposals, in item key order (at most 100: a check reads at most 100 items). */
export async function listProposals(tx: OrgTx, jobId: string): Promise<ProposalRow[]> {
  if (!UUID.test(jobId)) return []
  return tx.named('specs.status_proposals.list')<ProposalRow>`
    select ${COLUMNS(tx)} from ${FROM(tx)} where sp.org_id = ${tx.orgId} and sp.job_id = ${jobId} order by w.number limit 100`
}

/** The state a person sees: an open proposal whose item changed since the job started is stale. */
export function shownState(r: Pick<ProposalRow, 'state' | 'itemVersion' | 'workItemVersion'>): StatusProposalState {
  return r.state === 'open' && r.workItemVersion !== r.itemVersion ? 'stale' : r.state
}

export function proposalJson(r: ProposalRow): WorkItemStatusProposal {
  return {
    id: r.id,
    jobId: r.jobId,
    workItemId: r.workItemId,
    workItemKey: r.workItemKey,
    workItemTitle: r.workItemTitle,
    workItemStatus: r.workItemStatus,
    itemVersion: r.itemVersion,
    proposedStatus: 'done',
    verdict: r.verdict,
    evidence: r.evidence,
    baseCommit: r.baseCommit,
    state: shownState(r),
    decidedBy: r.decidedBy,
    decidedByName: r.decidedByName,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }
}

/** What a decision does to a proposal in a given state (pure: the rules of step 5). */
export type DecisionStep = 'apply' | 'unchanged' | 'stale' | 'partial'

export function decisionStep(action: 'accept' | 'reject', p: Pick<ProposalRow, 'state' | 'verdict' | 'itemVersion' | 'workItemVersion'>): DecisionStep {
  if (action === 'accept') {
    if (p.state === 'accepted') return 'unchanged'
    if (p.state !== 'open') return 'stale'
    if (p.verdict !== 'done') return 'partial'
    return 'apply'
  }
  if (p.state === 'rejected') return 'unchanged'
  if (p.state !== 'open') return 'stale'
  return 'apply'
}

/** The comment an accept adds to the item's discussion. */
export function acceptNote(p: Pick<ProposalRow, 'jobId' | 'baseCommit' | 'evidence'>, withEvidence = true): string {
  const head = `Marked Done after agent check ${p.jobId} at ${p.baseCommit}`
  return withEvidence && p.evidence ? `${head}: ${p.evidence}` : `${head}.`
}

export interface ProposalsEnv {
  db: Db
  /** SPC-10's service context; the comments' per-person rate is not applied to an accept's note. */
  workItems: WorkItemsContext
  metrics: { proposals?: Pick<Counter, 'inc'> }
  logger: Pick<Logger, 'info'>
}

export type DecisionActor = SpecsActor & { meta?: SpecsRequestMeta }

const stale = () => new ApiError('stale', 'The work item changed since the check, or the proposal was decided: it can no longer be accepted.')
const partial = () =>
  new ApiError('validation_failed', 'A partly done item is shown, never marked done from a check.', { details: [{ path: 'params.proposalId', message: 'is a partial verdict' }] })

function observe(env: ProposalsEnv, p: Pick<ProposalRow, 'id' | 'jobId' | 'workItemId' | 'orgId'>, state: 'accepted' | 'rejected' | 'stale'): void {
  env.metrics.proposals?.inc({ state })
  env.logger.info('Status proposal decided', { event: 'specs.status_proposal.decided', state, proposal_id: p.id, job_id: p.jobId, work_item_id: p.workItemId, org_id: p.orgId })
}

async function markDecided(tx: OrgTx, p: ProposalRow, state: 'accepted' | 'rejected' | 'stale', by: string, at: Date): Promise<void> {
  await tx.named('specs.status_proposals.decide')`
    update work_item_status_proposals set state = ${state}, decided_by = ${by}, decided_at = ${at} where id = ${p.id} and org_id = ${tx.orgId}`
}

async function audit(tx: OrgTx, env: ProposalsEnv, p: ProposalRow, state: 'accepted' | 'rejected', actor: DecisionActor): Promise<void> {
  await recordSpecsEvent(tx, env.workItems, {
    projectId: p.projectId,
    verb: state === 'accepted' ? 'specs.status_proposal.accepted' : 'specs.status_proposal.rejected',
    objectType: 'work_item_status_proposal',
    objectId: p.id,
    ...(p.specId ? { specId: p.specId } : {}),
    source: actor.source,
    actorUserId: actor.userId,
    data: { project_id: p.projectId, ...(p.specId ? { spec_id: p.specId } : {}), job_id: p.jobId, proposal_id: p.id, work_item_id: p.workItemId, state, base_commit: p.baseCommit },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

/** The accept's change in `tx`: the item to Done (with its version then) and the note; 'stale' on SPC-10's conflict. */
async function applyAccept(tx: OrgTx, env: ProposalsEnv, p: ProposalRow, actor: DecisionActor, opts: { audit: boolean }): Promise<'accepted' | 'stale'> {
  const at = new Date(env.workItems.now())
  try {
    await updateWorkItem(tx, env.workItems, actor, p.workItemId, { status: 'done', version: p.itemVersion })
  } catch (err) {
    if (err instanceof ApiError && err.code === 'version_conflict') {
      await markDecided(tx, p, 'stale', actor.userId, at)
      return 'stale'
    }
    throw err
  }
  // The note is the person's words through SPC-10 (its secret check and the thread's limit apply); no per-minute rate
  const notes = { ...env.workItems, rateLimits: undefined }
  try {
    await addComment(tx, notes, actor, p.workItemId, { body: acceptNote(p) })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    if (err.code === 'secret_in_comment') await addComment(tx, notes, actor, p.workItemId, { body: acceptNote(p, false) })
    else if (err.code !== 'limit_reached') throw err
  }
  await markDecided(tx, p, 'accepted', actor.userId, at)
  if (opts.audit) await audit(tx, env, p, 'accepted', actor)
  return 'accepted'
}

/** Accept one proposal (see the file's comment). Returns it as it is after. */
export async function acceptProposal(env: ProposalsEnv, orgId: string, proposalId: string, actor: DecisionActor): Promise<ProposalRow> {
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ row: ProposalRow; outcome: 'accepted' | 'stale' | 'unchanged' }> => {
      const p = await readProposal(tx, proposalId, { lock: true })
      if (!p) throw new ApiError('not_found')
      const step = decisionStep('accept', p)
      if (step === 'unchanged') return { row: p, outcome: 'unchanged' }
      if (step === 'stale') throw stale()
      if (step === 'partial') throw partial()
      const outcome = await applyAccept(tx, env, p, actor, { audit: true })
      return { row: (await readProposal(tx, proposalId))!, outcome }
    },
    { userId: actor.userId, name: 'specs.status_proposals.accept' },
  )
  if (out.outcome === 'unchanged') return out.row
  observe(env, out.row, out.outcome)
  if (out.outcome === 'stale') throw stale()
  return out.row
}

/** Reject one proposal. Returns it as it is after. */
export async function rejectProposal(env: ProposalsEnv, orgId: string, proposalId: string, actor: DecisionActor): Promise<ProposalRow> {
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ row: ProposalRow; changed: boolean }> => {
      const p = await readProposal(tx, proposalId, { lock: true })
      if (!p) throw new ApiError('not_found')
      const step = decisionStep('reject', p)
      if (step === 'unchanged') return { row: p, changed: false }
      if (step === 'stale') throw stale()
      await markDecided(tx, p, 'rejected', actor.userId, new Date(env.workItems.now()))
      await audit(tx, env, p, 'rejected', actor)
      return { row: (await readProposal(tx, proposalId))!, changed: true }
    },
    { userId: actor.userId, name: 'specs.status_proposals.reject' },
  )
  if (out.changed) observe(env, out.row, 'rejected')
  return out.row
}

/**
 * Accept every open `done` proposal of the job, each in its own transaction; returns how many this call accepted and
 * the job's proposals after. The audit row `specs.status_proposals.accepted_all` is written once, with the count.
 */
export async function acceptAllProposals(env: ProposalsEnv, orgId: string, jobId: string, actor: DecisionActor): Promise<{ accepted: number; proposals: ProposalRow[] }> {
  const open = await env.db.withOrg(orgId, (tx) => listProposals(tx, jobId), { userId: actor.userId, name: 'specs.status_proposals.list' })
  let accepted = 0
  for (const candidate of open.filter((p) => p.state === 'open' && p.verdict === 'done')) {
    const outcome = await env.db.withOrg(
      orgId,
      async (tx) => {
        const p = await readProposal(tx, candidate.id, { lock: true })
        if (!p || decisionStep('accept', p) !== 'apply') return null
        try {
          return { p, outcome: await applyAccept(tx, env, p, actor, { audit: false }) }
        } catch (err) {
          // An item SPC-10 refuses to move (its own rules) is left open, and the others go on
          if (err instanceof ApiError && err.status < 500) return null
          throw err
        }
      },
      { userId: actor.userId, name: 'specs.status_proposals.accept_all_one' },
    )
    if (!outcome) continue
    observe(env, outcome.p, outcome.outcome)
    if (outcome.outcome === 'accepted') accepted++
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await listProposals(tx, jobId)
      const job = (await tx.named('specs.status_proposals.job')<{ projectId: string; specId: string | null }>`
        select project_id as "projectId", spec_id as "specId" from agent_jobs where id = ${jobId} and org_id = ${tx.orgId}`)[0]
      if (!job) throw new ApiError('not_found')
      const commit = rows[0]?.baseCommit
      await recordSpecsEvent(tx, env.workItems, {
        projectId: job.projectId,
        verb: 'specs.status_proposals.accepted_all',
        objectType: 'spec_agent_job',
        objectId: jobId,
        ...(job.specId ? { specId: job.specId } : {}),
        source: actor.source,
        actorUserId: actor.userId,
        data: { project_id: job.projectId, ...(job.specId ? { spec_id: job.specId } : {}), job_id: jobId, count: accepted, ...(commit ? { base_commit: commit } : {}) },
        ...(actor.meta ? { meta: actor.meta } : {}),
      })
      return { accepted, proposals: rows }
    },
    { userId: actor.userId, name: 'specs.status_proposals.accept_all' },
  )
}

/** The `work_item_status_proposal` resolver's lookup: the proposal's project (its job's). */
export async function proposalProjectId(tx: OrgTx, id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('specs.authz.status_proposal')<{ projectId: string }>`
    select j.project_id as "projectId" from work_item_status_proposals sp join agent_jobs j on j.id = sp.job_id and j.org_id = sp.org_id
    where sp.id = ${id} and sp.org_id = ${tx.orgId}`
  return rows[0]?.projectId ?? null
}
