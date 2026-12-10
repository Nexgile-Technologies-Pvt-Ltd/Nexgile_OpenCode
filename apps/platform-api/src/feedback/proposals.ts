/**
 * Theme proposals (SAG-05 step 5): what a `group_feedback` agent job proposed for each New item (`theme_proposals`),
 * and a person's decision on each. Nothing changes an item or a theme until someone who may triage accepts.
 *
 * - Shown state: `open`, `accepted`, `rejected` or `stale`. An open proposal whose item is no longer New, or has a
 *   theme, was triaged meanwhile: it shows `stale`, and a decision on it stores `stale` and answers 409 `stale`.
 * - Accept: the decisions of one job are taken one at a time (the job's row is locked first), so a new theme is made
 *   once: the first proposal accepted with `new_theme.ref = new:1` creates the theme (`createTheme`, THM-<n>) and
 *   every proposal of the job with that ref then points at it (`theme_id`). The item gets the theme and status Triaged
 *   through `triageItem` with the version it has (its own audit row). An existing theme that is gone or no longer of the
 *   project makes the proposal stale. A second accept answers the proposal as it is.
 * - Reject: an open proposal becomes `rejected`; a rejected one is answered as it is; an accepted or stale one answers
 *   409 `stale`.
 * - Accept all: each open proposal of the job in its own transaction (a stale one does not stop the others).
 *
 * Audit: `feedback.proposals_accepted` (`{ project_id, jobId, count }`, once for one accept or for Accept all, with
 * the job as its target) and `feedback.proposal_rejected`; theme and item changes write their own `feedback.*` rows.
 * Never a title, a description or an item's text. The log event `feedback.proposal_decided` carries ids and the state.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { feedbackKey, themeKey, type FeedbackStatus, type ThemeProposal, type ThemeProposalState } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { createTheme, triageItem, type FeedbackActor, type FeedbackEnv } from './service.ts'
import { readItem, readTheme } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The most proposals one job has (a job reads at most 200 items, one proposal each). */
export const THEME_PROPOSALS_LISTED = 200

export interface NewThemeProposal {
  ref: string
  title: string
  description: string
}

export interface ThemeProposalRow {
  id: string
  orgId: string
  jobId: string
  projectId: string
  itemId: string
  itemNumber: number
  itemTitle: string
  itemStatus: FeedbackStatus
  itemThemeId: string | null
  themeId: string | null
  themeNumber: number | null
  themeTitle: string | null
  newTheme: NewThemeProposal | null
  /** As stored. */
  storedState: ThemeProposalState
  /** As shown: `stale` for an open proposal whose item was triaged meanwhile. */
  state: ThemeProposalState
  decidedBy: string | null
  decidedAt: Date | null
  createdAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  tp.id, tp.org_id as "orgId", tp.job_id as "jobId", i.project_id as "projectId", tp.item_id as "itemId", i.number as "itemNumber",
  i.title as "itemTitle", i.status as "itemStatus", i.theme_id as "itemThemeId", tp.theme_id as "themeId", t.number as "themeNumber",
  t.title as "themeTitle", tp.new_theme as "newTheme", tp.state as "storedState",
  case when tp.state = 'open' and (i.status <> 'new' or i.theme_id is not null) then 'stale' else tp.state end as state,
  tp.decided_by as "decidedBy", tp.decided_at as "decidedAt", tp.created_at as "createdAt"`

const FROM = (tx: OrgTx) => tx.fragment`
  theme_proposals tp
  join feedback_items i on i.id = tp.item_id and i.org_id = tp.org_id
  left join feedback_themes t on t.id = tp.theme_id and t.org_id = tp.org_id`

/** One proposal of the organisation, or null; `lock` takes its row until the transaction ends. */
export async function readThemeProposal(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ThemeProposalRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.lock
    ? await tx.named('feedback.proposals.lock')<ThemeProposalRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where tp.id = ${id} and tp.org_id = ${tx.orgId} for update of tp`
    : await tx.named('feedback.proposals.get')<ThemeProposalRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where tp.id = ${id} and tp.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** A job's proposals, in item number order. */
export async function listThemeProposals(tx: OrgTx, jobId: string): Promise<ThemeProposalRow[]> {
  if (!UUID.test(jobId)) return []
  return tx.named('feedback.proposals.list')<ThemeProposalRow>`
    select ${COLUMNS(tx)} from ${FROM(tx)} where tp.org_id = ${tx.orgId} and tp.job_id = ${jobId} order by i.number, tp.id limit ${THEME_PROPOSALS_LISTED}`
}

/** The project of a proposal (its item's), for the resolver; null when the organisation has none. */
export async function themeProposalProjectId(tx: OrgTx, id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('feedback.proposals.project')<{ projectId: string }>`
    select i.project_id as "projectId" from theme_proposals tp join feedback_items i on i.id = tp.item_id and i.org_id = tp.org_id
    where tp.org_id = ${tx.orgId} and tp.id = ${id}`
  return rows[0]?.projectId ?? null
}

export function themeProposalJson(p: ThemeProposalRow): ThemeProposal {
  return {
    id: p.id,
    jobId: p.jobId,
    projectId: p.projectId,
    item: { id: p.itemId, key: feedbackKey(p.itemNumber), title: p.itemTitle, status: p.itemStatus },
    theme: p.themeId && p.themeNumber !== null ? { id: p.themeId, key: themeKey(p.themeNumber), title: p.themeTitle ?? '' } : null,
    newTheme: p.newTheme ? { ref: p.newTheme.ref, title: p.newTheme.title, description: p.newTheme.description ?? '' } : null,
    state: p.state,
    decidedBy: p.decidedBy,
    decidedAt: p.decidedAt ? new Date(p.decidedAt).toISOString() : null,
    createdAt: new Date(p.createdAt).toISOString(),
  }
}

// ── decisions ───────────────────────────────────────────────────────────────

export interface ProposalsEnv {
  db: Db
  feedback: FeedbackEnv
  logger: Pick<Logger, 'info'>
}

const staleError = () => new ApiError('stale', 'This proposal no longer applies: its item was triaged, or it was decided, since the agent made it.')

/** The job's row, locked: the decisions of one job are taken one at a time. Null for a job that is not `group_feedback`. */
async function lockJob(tx: OrgTx, jobId: string): Promise<{ projectId: string } | null> {
  const rows = await tx.named('feedback.proposals.job_lock')<{ projectId: string }>`
    select project_id as "projectId" from agent_jobs where id = ${jobId} and org_id = ${tx.orgId} and kind = 'group_feedback' for update`
  return rows[0] ?? null
}

async function setState(tx: OrgTx, id: string, state: ThemeProposalState, by: string | null, at: Date): Promise<void> {
  await tx.named('feedback.proposals.state')`
    update theme_proposals set state = ${state}, decided_by = ${by}, decided_at = ${by ? at : null} where id = ${id} and org_id = ${tx.orgId}`
}

function decided(env: ProposalsEnv, p: Pick<ThemeProposalRow, 'id' | 'orgId' | 'jobId' | 'projectId' | 'itemId'>, state: ThemeProposalState): void {
  env.logger.info('Theme proposal decided', { event: 'feedback.proposal_decided', org_id: p.orgId, project_id: p.projectId, job_id: p.jobId, proposal_id: p.id, item_id: p.itemId, state })
}

type Decision = { kind: 'done'; row: ThemeProposalRow; changed: boolean } | { kind: 'stale'; row: ThemeProposalRow }

/**
 * Accept one locked open proposal in `tx`: the theme (made once per ref), the item's theme and status, the proposal's
 * state. Answers `stale` (stored) when the item was triaged meanwhile or the theme is gone.
 */
async function acceptIn(tx: OrgTx, env: ProposalsEnv, p: ThemeProposalRow, actor: FeedbackActor): Promise<Decision> {
  const at = new Date(env.feedback.now())
  if (p.storedState === 'accepted') return { kind: 'done', row: p, changed: false }
  if (p.storedState !== 'open') return { kind: 'stale', row: p }
  const item = await readItem(tx, p.itemId, { forUpdate: true })
  if (!item || item.status !== 'new' || item.themeId !== null) {
    await setState(tx, p.id, 'stale', null, at)
    return { kind: 'stale', row: p }
  }
  let themeId = p.themeId
  if (themeId) {
    const theme = await readTheme(tx, themeId)
    if (!theme || theme.projectId !== item.projectId) {
      await setState(tx, p.id, 'stale', null, at)
      return { kind: 'stale', row: p }
    }
  } else if (p.newTheme) {
    const theme = await createTheme(tx, env.feedback, actor, item.projectId, { title: p.newTheme.title, description: p.newTheme.description || null })
    themeId = theme.id
    // every proposal of the job that names this new theme now points at it, so accepting them makes no second theme
    await tx.named('feedback.proposals.new_theme_made')`
      update theme_proposals set theme_id = ${theme.id}
      where org_id = ${tx.orgId} and job_id = ${p.jobId} and theme_id is null and new_theme->>'ref' = ${p.newTheme.ref}`
  } else {
    await setState(tx, p.id, 'stale', null, at)
    return { kind: 'stale', row: p }
  }
  await triageItem(tx, env.feedback, actor, item.id, { themeId, status: 'triaged', updatedAt: new Date(item.updatedAt).toISOString() })
  await setState(tx, p.id, 'accepted', actor.userId, at)
  const row = await readThemeProposal(tx, p.id)
  return { kind: 'done', row: row!, changed: true }
}

async function auditAccepted(tx: OrgTx, env: ProposalsEnv, projectId: string, jobId: string, count: number, actor: FeedbackActor): Promise<void> {
  await env.feedback.audit.record(
    {
      action: 'feedback.proposals_accepted',
      orgId: tx.orgId,
      target: { type: 'spec_agent_job', id: jobId },
      outcome: 'success',
      details: { project_id: projectId, jobId, count },
      actor: { type: 'user', id: actor.userId },
      ip: null,
      requestId: env.feedback.requestId ?? null,
      userAgent: actor.userAgent ?? null,
    },
    tx,
  )
}

/** Accept one proposal (route `specs.feedback.acceptThemeProposal`); 409 `stale` once the stale state is stored. */
export async function acceptThemeProposal(env: ProposalsEnv, orgId: string, proposalId: string, actor: FeedbackActor): Promise<ThemeProposalRow> {
  const outcome = await env.db.withOrg(
    orgId,
    async (tx): Promise<Decision> => {
      const first = await readThemeProposal(tx, proposalId)
      if (!first) throw new ApiError('not_found')
      const job = await lockJob(tx, first.jobId)
      if (!job) throw new ApiError('not_found')
      const p = (await readThemeProposal(tx, proposalId, { lock: true }))!
      const d = await acceptIn(tx, env, p, actor)
      if (d.kind === 'done' && d.changed) await auditAccepted(tx, env, p.projectId, p.jobId, 1, actor)
      return d
    },
    { userId: actor.userId, name: 'feedback.proposals.accept' },
  )
  if (outcome.kind === 'stale') {
    decided(env, outcome.row, 'stale')
    throw staleError()
  }
  if (outcome.changed) decided(env, outcome.row, 'accepted')
  return outcome.row
}

/** Reject one proposal (route `specs.feedback.rejectThemeProposal`). */
export async function rejectThemeProposal(env: ProposalsEnv, orgId: string, proposalId: string, actor: FeedbackActor): Promise<ThemeProposalRow> {
  const outcome = await env.db.withOrg(
    orgId,
    async (tx): Promise<Decision> => {
      const first = await readThemeProposal(tx, proposalId)
      if (!first) throw new ApiError('not_found')
      if (!(await lockJob(tx, first.jobId))) throw new ApiError('not_found')
      const p = (await readThemeProposal(tx, proposalId, { lock: true }))!
      if (p.storedState === 'rejected') return { kind: 'done', row: p, changed: false }
      const at = new Date(env.feedback.now())
      if (p.storedState !== 'open') return { kind: 'stale', row: p }
      if (p.state === 'stale') {
        await setState(tx, p.id, 'stale', null, at)
        return { kind: 'stale', row: p }
      }
      await setState(tx, p.id, 'rejected', actor.userId, at)
      await env.feedback.audit.record(
        {
          action: 'feedback.proposal_rejected',
          orgId: tx.orgId,
          target: { type: 'feedback_theme_proposal', id: p.id },
          outcome: 'success',
          details: { project_id: p.projectId, jobId: p.jobId, item_id: p.itemId },
          actor: { type: 'user', id: actor.userId },
          ip: null,
          requestId: env.feedback.requestId ?? null,
          userAgent: actor.userAgent ?? null,
        },
        tx,
      )
      return { kind: 'done', row: (await readThemeProposal(tx, p.id))!, changed: true }
    },
    { userId: actor.userId, name: 'feedback.proposals.reject' },
  )
  if (outcome.kind === 'stale') {
    decided(env, outcome.row, 'stale')
    throw staleError()
  }
  if (outcome.changed) decided(env, outcome.row, 'rejected')
  return outcome.row
}

/** Accept every open proposal of a job, each in its own transaction (route `specs.feedback.acceptAllThemeProposals`). */
export async function acceptAllThemeProposals(env: ProposalsEnv, orgId: string, jobId: string, actor: FeedbackActor): Promise<{ accepted: number; proposals: ThemeProposalRow[] }> {
  const open = await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('feedback.proposals.open_of_job')<{ id: string }>`
        select tp.id from theme_proposals tp join feedback_items i on i.id = tp.item_id and i.org_id = tp.org_id
        where tp.org_id = ${tx.orgId} and tp.job_id = ${jobId} and tp.state = 'open' order by i.number, tp.id limit ${THEME_PROPOSALS_LISTED}`
      return rows.map((r) => r.id)
    },
    { userId: actor.userId, name: 'feedback.proposals.open_of_job' },
  )
  let accepted = 0
  let projectId: string | null = null
  for (const id of open) {
    const outcome = await env.db.withOrg(
      orgId,
      async (tx): Promise<Decision | null> => {
        if (!(await lockJob(tx, jobId))) return null
        const p = await readThemeProposal(tx, id, { lock: true })
        if (!p || p.jobId !== jobId) return null
        return acceptIn(tx, env, p, actor)
      },
      { userId: actor.userId, name: 'feedback.proposals.accept_all' },
    )
    if (!outcome) continue
    projectId = outcome.row.projectId
    if (outcome.kind === 'stale') decided(env, outcome.row, 'stale')
    else if (outcome.changed) {
      accepted++
      decided(env, outcome.row, 'accepted')
    }
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      if (accepted > 0 && projectId) await auditAccepted(tx, env, projectId, jobId, accepted, actor)
      return { accepted, proposals: await listThemeProposals(tx, jobId) }
    },
    { userId: actor.userId, name: 'feedback.proposals.accept_all_done' },
  )
}
