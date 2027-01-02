/**
 * DSI-2: what happens to the company's standards by itself, every minute (`specs.standards.sweep`), organisation by
 * organisation:
 *
 * 1. Marked files whose text changed are read again (a note once nobody edited it for five minutes).
 * 2. Exceptions whose last day passed end, and the comments of the rules they covered are open again; projects are
 *    asked before an exception ends.
 * 3. Checks whose agent job ended without an answer are over.
 * 4. Designs with a due rule are checked, while the organisation checks its designs: those edited since it was turned
 *    on or checked before, 10 minutes after their last edit, a design at most once an hour for its edits, two at a
 *    time. A check that failed is not tried again for the same text within six hours.
 *
 * A Design phase somebody asked to be reviewed is checked at once (`standards.review`), without the wait: the people
 * asked decide with the result beside them. Approving never waits for it.
 *
 * Which organisations have anything to do is read across them with the system role (ids only); everything else happens
 * inside one organisation. One that fails never keeps the others waiting.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { onSpecsActivity } from '../specs/activity.ts'
import { refuseWhenNotReady } from '../specs/agent-jobs/readiness.ts'
import { configuredAgentJobsEnv, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import { readOnlyRow } from '../specs/authz.ts'
import { standardsEnv, type StandardsEnv } from './audit.ts'
import { closeDeadChecks, CURRENT, FAILED_AGAIN_MS, findDesign, personFor, registerStandardsCheckKind, RUNNING_CHECKS_MAX, startCheck, writeComments, type CheckCause } from './checks.ts'
import { endPastExceptions, remindOfEndings } from './exceptions.ts'
import { changedStandardsFiles, FOR_PROJECT, FROM_RULES, lockStandards, readStandardsFile, standardsSettings, type StandardsSettingsRow } from './rules.ts'

export const STANDARDS_SWEEP_JOB = 'specs.standards.sweep'
export const STANDARDS_SWEEP_SECONDS = 60
export const STANDARDS_REVIEW_SUBSCRIBER = 'standards.review'
export const STANDARDS_FLAG = 'specs.company_standards' as const satisfies FlagKey
/** A design is checked this long after its last edit. */
export const DESIGN_QUIET_MS = 10 * 60_000
/** And at most this often for its edits. */
export const DESIGN_EVERY_MS = 60 * 60_000

export interface StandardsSweepEnv extends StandardsEnv {
  db: Db
  logger: Logger
  flagEnabled: (key: typeof STANDARDS_FLAG, ctx: { orgId: string }) => boolean
  jobs: () => AgentJobsEnv | null
}

export const standardsSweepEnv = (deps: AppDeps): StandardsSweepEnv => ({
  ...standardsEnv(deps),
  db: deps.db,
  logger: deps.logger,
  flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
  jobs: configuredAgentJobsEnv,
})

export interface SweepCounts {
  organisations: number
  read: number
  ended: number
  reminded: number
  started: number
  failed: number
}

/** One round over every organisation with standards or exceptions. */
export async function sweepStandards(env: StandardsSweepEnv): Promise<SweepCounts> {
  const out: SweepCounts = { organisations: 0, read: 0, ended: 0, reminded: 0, started: 0, failed: 0 }
  const orgs = await env.db.system(
    'specs.standards.sweep',
    (tx) => tx.named('standards.sweep_orgs')<{ orgId: string }>`
      select distinct s.org_id::text as "orgId" from design_standards s join organizations o on o.id = s.org_id and o.deleted_at is null order by 1`,
    { name: 'standards.sweep_orgs' },
  )
  for (const { orgId } of orgs) {
    // the kill switch stops the rounds: what waits is taken up when it is back on
    if (!env.flagEnabled(STANDARDS_FLAG, { orgId })) continue
    out.organisations++
    try {
      const done = await sweepOrganisation(env, orgId)
      for (const k of ['read', 'ended', 'reminded', 'started'] as const) out[k] += done[k]
    } catch (err) {
      out.failed++
      env.logger.warn("An organisation's standards were left for the next round", { event: 'standards.sweep_failed', org_id: orgId, err })
    }
  }
  return out
}

export async function sweepOrganisation(env: StandardsSweepEnv, orgId: string): Promise<Pick<SweepCounts, 'read' | 'ended' | 'reminded' | 'started'>> {
  const at = () => new Date(env.now())
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const files = await changedStandardsFiles(tx, at())
      if (files.length > 0) await lockStandards(tx)
      for (const id of files) {
        const r = await readStandardsFile(tx, id, at())
        if (r) env.logger.info("A standards file's rules were read", { event: 'standards.file_read', org_id: orgId, standard_id: id, ...r })
      }
      return files.length
    },
    // SRC-6: a standard is for everyone, so a file that not everyone reads is read as none
    { name: 'standards.sweep_files', files: 'nobody' },
  )
  const reminded = await env.db.withOrg(
    orgId,
    async (tx) => {
      await endPastExceptions(tx, env.now())
      await closeDeadChecks(tx, at())
      return remindOfEndings(tx, env)
    },
    { name: 'standards.sweep_exceptions' },
  )
  const ended = await reopenEnded(env, orgId)
  return { read, reminded, ended, started: await checkDue(env, orgId) }
}

/** The comments of what an ended exception covered are open again (or written, for a rule first broken while it counted). */
async function reopenEnded(env: StandardsSweepEnv, orgId: string): Promise<number> {
  const ended = await env.db.withOrg(
    orgId,
    (tx) => tx.named('standards.exceptions_ended')<{ id: string; ruleId: string; projectId: string; documentId: string | null }>`
      select e.id, e.rule_id as "ruleId", e.project_id as "projectId", e.document_id as "documentId" from design_standard_exceptions e
      where e.org_id = ${orgId} and e.state = 'ended' and e.ended_at is null order by e.until, e.id limit 50`,
    { name: 'standards.exceptions_ended' },
  )
  for (const e of ended) {
    const designs = await env.db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('standards.exception_designs')<{ documentId: string }>`
          select x.document_id as "documentId" from design_standard_results x
          join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.project_id = ${e.projectId} and d.deleted_at is null
          where x.org_id = ${orgId} and x.rule_id = ${e.ruleId} and x.verdict = 'breaks' and (${e.documentId}::uuid is null or d.id = ${e.documentId}::uuid)`
        const out: Array<{ documentId: string; userId: string }> = []
        for (const { documentId } of rows) {
          const design = await findDesign(tx, documentId)
          const userId = design ? await personFor(tx, design) : null
          if (userId) out.push({ documentId, userId })
        }
        return out
      },
      { name: 'standards.exception_designs' },
    )
    for (const d of designs) await writeComments(env, { orgId, documentId: d.documentId, ruleIds: [e.ruleId], actor: { userId: d.userId, source: 'agent' }, reopen: true })
    await env.db.withOrg(orgId, (tx) => tx.named('standards.exception_ended')`update design_standard_exceptions set ended_at = ${new Date(env.now())} where org_id = ${orgId} and id = ${e.id}`, { name: 'standards.exception_ended' })
  }
  return ended.length
}

interface DueDesign {
  documentId: string
  /** The design was checked before, and its text is still the same: only rules are new or changed. */
  sameText: boolean
}

/** Designs with a due rule that may be checked now, the one that waits longest first. */
export function dueDesigns(tx: OrgTx, settings: StandardsSettingsRow, now: number): Promise<DueDesign[]> {
  return tx.named('standards.due_designs')<DueDesign>`
    select d.id as "documentId", bool_and(x.rule_id is null or x.text_sha256 = d.markdown_sha256) and bool_or(b.checked) as "sameText"
    from spec_documents d
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null and p.kind not in ('org_knowledge', 'private') and not ${readOnlyRow(tx)}
    left join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id
    cross join lateral (select exists (select 1 from design_standard_results b where b.org_id = d.org_id and b.document_id = d.id) as checked) b
    join ${FROM_RULES(tx)} on r.org_id = d.org_id
    left join design_standard_results x on x.org_id = d.org_id and x.document_id = d.id and x.rule_id = r.id
    where d.org_id = ${tx.orgId} and d.kind in ('design', 'system_design') and d.deleted_at is null and (d.spec_id is null or sp.deleted_at is null)
      and d.size_bytes > 0 and (b.checked or d.updated_at > ${settings.enabledAt}) and d.updated_at <= ${new Date(now - DESIGN_QUIET_MS)}
      and ${FOR_PROJECT(tx)} and not coalesce(${CURRENT(tx)}, false)
      and not exists (
        select 1 from design_standard_checks c where c.org_id = d.org_id and c.document_id = d.id and (
          c.status = 'running'
          or (c.status = 'failed' and c.text_sha256 = d.markdown_sha256 and c.created_at > ${new Date(now - FAILED_AGAIN_MS)})
          or (c.text_sha256 <> d.markdown_sha256 and c.created_at > ${new Date(now - DESIGN_EVERY_MS)})))
    group by d.id, d.updated_at
    order by d.updated_at, d.id limit 200`
}

async function checkDue(env: StandardsSweepEnv, orgId: string): Promise<number> {
  const jobs = env.jobs()
  if (!jobs) return 0
  const { due, room } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const settings = await standardsSettings(tx)
      if (!settings.enabled) return { due: [], room: 0 }
      const [running] = await tx.named('standards.checks_running')<{ n: number }>`select count(*)::int as n from design_standard_checks where org_id = ${orgId} and status = 'running'`
      const room = RUNNING_CHECKS_MAX - (running?.n ?? 0)
      return { room, due: room > 0 ? await dueDesigns(tx, settings, env.now()) : [] }
    },
    { name: 'standards.due' },
  )
  let started = 0
  for (const d of due) {
    if (started >= room) break
    const r = await checkByItself(env, jobs, orgId, d.documentId, d.sameText ? 'rules_changed' : 'edited')
    if (r === 'started') started++
    if (r === 'limit') break
  }
  return started
}

/** Codes of a refusal that is about the whole organisation for now: no other design is tried in this round. */
const ORGANISATION_REFUSALS = new Set(['quota_exceeded', 'feature_disabled'])

/** Starts a check nobody pressed for, as the person who edited the design last. `skipped` when it cannot run now. */
async function checkByItself(env: StandardsSweepEnv, jobs: AgentJobsEnv, orgId: string, documentId: string, cause: CheckCause): Promise<'started' | 'skipped' | 'limit'> {
  try {
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        const design = await findDesign(tx, documentId)
        const requestedBy = design ? await personFor(tx, design) : null
        if (!design || !requestedBy) return 'skipped'
        // without an AI connection nothing is queued: the page says so to the person who opens it
        await refuseWhenNotReady(tx, design.projectId, jobs.hostedModel)
        return (await startCheck(jobs, tx, { design, cause, requestedBy })).kind === 'started' ? 'started' : 'skipped'
      },
      { name: 'standards.check_start' },
    )
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    env.logger.info('A design was not checked against the standards', { event: 'standards.check_refused', org_id: orgId, document_id: documentId, cause, error_code: err.code })
    return ORGANISATION_REFUSALS.has(err.code) ? 'limit' : 'skipped'
  }
}

// ── wiring ──────────────────────────────────────────────────────────────────

/** The agent job kind, and the check of a Design phase somebody asked to be reviewed (API and worker roles). */
export function startStandards(env: () => StandardsSweepEnv): () => void {
  registerStandardsCheckKind()
  return onSpecsActivity(STANDARDS_REVIEW_SUBSCRIBER, ['specs.phase.review_requested'], async (entry) => {
    const e = env()
    const jobs = e.jobs()
    if (!jobs || !entry.specId || (entry.data as { phase?: unknown } | null)?.phase !== 'design' || !e.flagEnabled(STANDARDS_FLAG, { orgId: entry.orgId })) return
    const documentId = await e.db.withOrg(
      entry.orgId,
      async (tx) => {
        if (!(await standardsSettings(tx)).enabled) return null
        const [row] = await tx.named('standards.review_design')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${entry.specId!} and kind = 'design' and deleted_at is null`
        return row?.id ?? null
      },
      { name: 'standards.review_design' },
    )
    if (documentId) await checkByItself(e, jobs, entry.orgId, documentId, 'approval')
  })
}

/** main.ts: the job of the worker role. */
export function registerStandardsJobs(registry: JobRegistry, env: () => StandardsSweepEnv): void {
  if (registry.has(STANDARDS_SWEEP_JOB)) return
  registry.register(STANDARDS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: STANDARDS_SWEEP_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const done = await sweepStandards({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      if (done.organisations > 0) ctx.log.info('Standards swept', { event: 'standards.swept', ...done })
    },
  })
}
