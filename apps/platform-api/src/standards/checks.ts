/**
 * DSI-2: the check of one design against the company's standards: which rules are due (`dueRules`), the agent job that
 * asks about them (`standards_check`, on SAG-01's pipeline), what its answer changes (`saveResults`), and the comments
 * on the broken rules (`writeComments`).
 *
 * - A rule is due for a design when it was never asked about, or the design's text or the rule's words changed since.
 *   A check asks about the due rules only, at most 60 at a time, so one changed rule leads to a check of that rule.
 * - The job has no document of its own (`agent_jobs.document_id` stays empty): it changes nothing in the design, so it
 *   never holds back a draft of it. Its row in `design_standard_checks` says which design and rules it is about.
 * - Limits: SAG-01's (kill switch, the organisation's agent cost and jobs a day), at most `CHECK_MAX_USD` a check or what is left of the day's limit, and
 *   the standards' own limit a day (`design_standard_settings.daily_cost_usd`): what the day's checks cost, and the cap
 *   of each that still runs. Checks of the sweep count for nobody's hourly rate.
 * - A broken rule becomes one comment on its passage, by the agent for the person the check ran as. It stays until the
 *   design keeps the rule, an exception is approved or a person resolves it. Resolved by a person, it is not written
 *   again for the same passage. A rule with an exception that counts gets no comment.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { STANDARDS_API_LIMITS } from '@nexgile/platform-client'
import { buildStandardsCheckPrompt, parseStandardsCheckReply, STANDARDS_LIMITS, standardRuleKey, type StandardsCheckResult, type StandardVerdict } from '@nexgile/spec-model/standards'
import { isOwnerRow } from '../authz/own-roles.ts'
import { ApiError } from '../http/errors.ts'
import { firstFoundForm, quoteForms } from '../mcp/tools/quote-forms.ts'
import { AgentJobTargetGone } from '../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../specs/agent-jobs/kinds/report.ts'
import { DAY_MS, lockOrgAgentJobs, utcDay } from '../specs/agent-jobs/limits.ts'
import { createAgentJobWith, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import { allowedSpecsActions, authorizeSpecs, findLiveProject, runsProjectRow } from '../specs/authz.ts'
import { createThread, reopenAnsweredThread, resolveAnsweredThread, type CommentActor, type CommentsEnv } from '../specs/comments.ts'
import { COVERS, utcDayOf } from './exceptions.ts'
import { FOR_PROJECT, FROM_RULES, RULE_COLUMNS, RULE_ORDER, standardsSettings, type RuleColumns } from './rules.ts'

export const STANDARDS_CHECK_KIND = 'standards_check'
/** What one check may cost at most, in USD (less when the agent jobs' own cap is lower). */
export const CHECK_MAX_USD = 0.5
/** With less than this left of the day's limit no check starts: it would stop half way. The smallest limit a day can have. */
export const CHECK_MIN_USD = STANDARDS_API_LIMITS.dailyCostMin
export const STANDARDS_COST_LIMIT_KEY = 'specs.standards.daily_cost'
/** Checks of one organisation that run at once; the sweep leaves the others for later. */
export const RUNNING_CHECKS_MAX = 2

const roundUsd = (n: number) => Math.round(n * 10_000) / 10_000

export type CheckCause = 'edited' | 'approval' | 'rules_changed' | 'person'

export interface DesignRow {
  id: string
  projectId: string
  specId: string | null
  specName: string | null
  title: string
  markdown: string
  sha256: string
}

/** A live design of a live project (a spec's design.md, or a system design document); null for anything else. */
export async function findDesign(tx: OrgTx, documentId: string): Promise<DesignRow | null> {
  const [row] = await tx.named('standards.design')<DesignRow>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", sp.title as "specName", d.title, d.markdown, d.markdown_sha256 as sha256
    from spec_documents d
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null and p.kind not in ('org_knowledge', 'private')
    left join specs sp on sp.org_id = d.org_id and sp.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.kind in ('design', 'system_design') and d.deleted_at is null and (d.spec_id is null or sp.deleted_at is null)`
  return row ?? null
}

export interface DueRule extends RuleColumns {
  standardId: string
  revision: number
  /** The rule was asked about before, for this text or an earlier one. */
  asked: boolean
}

/** Whether what is stored in `x` about rule `r` and design `d` still says something about both. */
export const CURRENT = (tx: OrgTx) => tx.fragment`(x.rule_id is not null and x.rule_revision = r.revision and x.text_sha256 = d.markdown_sha256)`

/** The rules for the design's project, the due ones only unless `all`. */
export function rulesFor(tx: OrgTx, documentId: string, opts: { all?: boolean } = {}): Promise<DueRule[]> {
  return tx.named('standards.rules_for')<DueRule>`
    select ${RULE_COLUMNS(tx)}, s.id as "standardId", r.revision, x.rule_id is not null as asked
    from spec_documents d
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    join ${FROM_RULES(tx)} on r.org_id = d.org_id
    left join design_standard_results x on x.org_id = d.org_id and x.document_id = d.id and x.rule_id = r.id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and ${FOR_PROJECT(tx)} and (${opts.all ?? false} or not coalesce(${CURRENT(tx)}, false))
    order by ${opts.all ? tx.fragment`x.checked_at nulls first,` : tx.fragment``} ${RULE_ORDER(tx)}`
}

/**
 * What the next check may cost: its cap, the agent jobs' own when that is lower, or what is left of the day's limit when
 * that is less. Null when less than `CHECK_MIN_USD` is left: a day's limit under the cap must still let a check start.
 */
export function checkCapUsd(env: Pick<AgentJobsEnv, 'config'>, dailyCostUsd: number, spentUsd: number): number | null {
  const cap = Math.min(CHECK_MAX_USD, env.config.jobMaxCostUsd)
  const left = roundUsd(dailyCostUsd - spentUsd)
  return left < Math.min(CHECK_MIN_USD, cap) ? null : Math.min(cap, left)
}

/** What the organisation's checks cost in the UTC day of `nowMs`: the finished ones, and the cap of each that runs. */
export async function standardsSpendToday(tx: OrgTx, nowMs: number): Promise<number> {
  const { start, end } = utcDay(nowMs)
  const [row] = await tx.named('standards.spend_today')<{ usd: string }>`
    select coalesce(sum(case when finished_at is null then max_cost_usd else coalesce(cost_usd, 0) end), 0)::text as usd
    from agent_jobs where org_id = ${tx.orgId} and kind = ${STANDARDS_CHECK_KIND} and (finished_at is null or (finished_at >= ${start} and finished_at < ${end}))`
  return Number(row?.usd ?? 0)
}

/** The person an unasked check runs as: who edited the design last, else who made its spec or project; one who may comment there now. */
export async function personFor(tx: OrgTx, design: DesignRow): Promise<string | null> {
  const project = await findLiveProject(tx, design.projectId)
  if (!project) return null
  const rows = await tx.named('standards.check_person')<{ userId: string }>`
    select user_id as "userId" from (
      (select u.actor_user_id as user_id, 0 as rank, -u.id as pos from spec_document_updates u where u.org_id = ${tx.orgId} and u.document_id = ${design.id} and u.actor_user_id is not null order by u.id desc limit 20)
      union all
      -- the edits before were folded into the document: who made them is kept without their order
      select a, 1, 0 from spec_documents d, unnest(d.authors_since_version) as a where d.org_id = ${tx.orgId} and d.id = ${design.id}
      union all
      (select v.created_by, 2, 0 from spec_document_versions v where v.org_id = ${tx.orgId} and v.document_id = ${design.id} and v.created_by is not null order by v.created_at desc limit 1)
      union all
      select sp.created_by, 3, 0 from specs sp where sp.org_id = ${tx.orgId} and sp.id = ${design.specId}::uuid
      union all
      select p.created_by, 4, 0 from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${design.projectId}
      union all
      select m.user_id, 5, 0 from spec_project_members m where m.org_id = ${tx.orgId} and m.project_id = ${design.projectId} and ${runsProjectRow(tx, tx.fragment`m`)}
      union all
      select m.user_id, 6, 0 from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)}
    ) c where user_id is not null order by rank, pos limit 40`
  for (const { userId } of new Map(rows.map((r) => [r.userId, r])).values()) {
    if ((await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.comment')) return userId
  }
  return null
}

export type StartResult = { kind: 'started' | 'running'; checkId: string } | { kind: 'nothing' }

/**
 * Starts a check of the design in `tx`: its agent job and its row. `nothing` when no rule is for its project, or none
 * is due (a person's check then asks about all of them again, the longest unasked first). Refusals throw: 409
 * `conflict` (`standards_off`), 402 `quota_exceeded` of the standards' own limit, and SAG-01's.
 */
export async function startCheck(env: AgentJobsEnv, tx: OrgTx, input: { design: DesignRow; cause: CheckCause; requestedBy: string }): Promise<StartResult> {
  const { design } = input
  const settings = await standardsSettings(tx)
  if (!settings.enabled) throw new ApiError('conflict', 'This organisation does not check its designs against its standards.', { details: { reason: 'standards_off' } })
  // before the running check is read, so that two starts at once make one
  await lockOrgAgentJobs(tx)
  const [running] = await tx.named('standards.check_running')<{ id: string }>`select id from design_standard_checks where org_id = ${tx.orgId} and document_id = ${design.id} and status = 'running'`
  if (running) return { kind: 'running', checkId: running.id }
  if (!design.markdown.trim()) return { kind: 'nothing' }
  let rules = await rulesFor(tx, design.id)
  if (rules.length === 0 && input.cause === 'person') rules = await rulesFor(tx, design.id, { all: true })
  rules = rules.slice(0, STANDARDS_LIMITS.rulesPerCheck)
  if (rules.length === 0) return { kind: 'nothing' }
  const now = env.now()
  const spent = await standardsSpendToday(tx, now)
  const cap = checkCapUsd(env, settings.dailyCostUsd, spent)
  if (cap === null) {
    throw new ApiError('quota_exceeded', "The checks against the company's standards reached today's cost limit.", {
      details: { limitKey: STANDARDS_COST_LIMIT_KEY, limit: settings.dailyCostUsd, used: roundUsd(spent), resetsAt: utcDay(now).end.toISOString() },
    })
  }
  const job = await createAgentJobWith(env, tx, {
    projectId: design.projectId,
    kind: STANDARDS_CHECK_KIND,
    ...(design.specId ? { specId: design.specId } : {}),
    requestedBy: input.requestedBy,
    source: input.cause === 'person' ? 'person' : 'automation',
    maxCostUsd: cap,
  })
  const id = Bun.randomUUIDv7()
  await tx.named('standards.check_insert')`
    insert into design_standard_checks (id, org_id, project_id, document_id, job_id, cause, status, rule_ids, rule_revisions, text_sha256, requested_by, created_at)
    values (${id}, ${tx.orgId}, ${design.projectId}, ${design.id}, ${job.id}, ${input.cause}, 'running', ${`{${rules.map((r) => r.ruleId).join(',')}}`}::text::uuid[], ${`{${rules.map((r) => r.revision).join(',')}}`}::text::int[],
            ${design.sha256}, ${input.requestedBy}, ${new Date(now)})`
  return { kind: 'started', checkId: id }
}

// ── the agent job ───────────────────────────────────────────────────────────

interface CheckContext {
  checkId: string
  documentId: string
  sha256: string
  markdown: string
  rules: Array<{ key: string; ruleId: string; revision: number }>
}

export const standardsCheckKind: AgentJobKind = {
  kind: STANDARDS_CHECK_KIND,
  automatable: false,

  // `startCheck` found the design and its rules; here is the right of the person it runs as
  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'documentId', 'instruction', 'selection', 'workItemIds', 'sources'])
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.comment', { projectId: input.projectId })
    return { specId: input.specId ?? null, documentId: null, target: null, baseVersions: [] }
  },

  async buildRequest(tx, job) {
    const [check] = await tx.named('standards.check_of_job')<{ id: string; documentId: string; ruleIds: string }>`
      select id, document_id as "documentId", rule_ids::text as "ruleIds" from design_standard_checks where org_id = ${tx.orgId} and job_id = ${job.id} and status = 'running' for update`
    if (!check) throw new AgentJobTargetGone('check_gone')
    const design = await findDesign(tx, check.documentId)
    if (!design) throw new AgentJobTargetGone('document_deleted')
    // the design and the rules as they are now: the check may have waited for its turn
    const wanted = new Set(check.ruleIds.slice(1, -1).split(','))
    const rules = (await rulesFor(tx, design.id, { all: true })).filter((r) => wanted.has(r.ruleId))
    if (rules.length === 0) throw new AgentJobTargetGone('no_rules')
    const files = [...new Set(rules.map((r) => r.standardId))]
    const asked = rules.map((r) => ({ key: standardRuleKey(files.indexOf(r.standardId), r.number), rule: r }))
    await tx.named('standards.check_dispatched')`
      update design_standard_checks set text_sha256 = ${design.sha256}, rule_ids = ${`{${rules.map((r) => r.ruleId).join(',')}}`}::text::uuid[], rule_revisions = ${`{${rules.map((r) => r.revision).join(',')}}`}::text::int[]
      where org_id = ${tx.orgId} and id = ${check.id}`
    const prompt = buildStandardsCheckPrompt({
      title: design.title,
      specName: design.specName,
      markdown: design.markdown,
      rules: asked.map(({ key, rule }) => ({ key, standard: rule.standard, number: rule.number, level: rule.level, text: rule.text })),
    })
    const context: CheckContext = { checkId: check.id, documentId: design.id, sha256: design.sha256, markdown: design.markdown, rules: asked.map(({ key, rule }) => ({ key, ruleId: rule.ruleId, revision: rule.revision })) }
    // everything the agent needs is in the prompt: no working folder, even when the project has repositories
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const context = raw as CheckContext
    const answers = parseStandardsCheckReply(result.reply, { keys: context.rules.map((r) => r.key), markdown: context.markdown })
    if (!answers) {
      await env.db.withOrg(job.orgId, (tx) => finishCheck(tx, context.checkId, 'no_verdict', new Date(env.now())), { name: 'standards.check_no_verdict' })
      return { error: 'no_verdict', detail: 'no_results_block' }
    }
    await env.db.withOrg(job.orgId, (tx) => saveResults(tx, context, answers, new Date(env.now())), { name: 'standards.check_results' })
    if (env.comments && job.requestedBy) {
      const model = result.usage.model ? { model: result.usage.model.slice(0, 100) } : {}
      await writeComments({ db: env.db, comments: env.comments, now: env.now }, { orgId: job.orgId, documentId: context.documentId, ruleIds: context.rules.map((r) => r.ruleId), actor: { userId: job.requestedBy, source: 'agent', sourceDetails: { agentRunId: job.id, ...model } } })
    }
    await env.db.withOrg(job.orgId, (tx) => finishCheck(tx, context.checkId, null, new Date(env.now())), { name: 'standards.check_done' })
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

let registered = false
/** Registers `standards_check` (once per process: the API creates jobs, the worker builds their requests). */
export function registerStandardsCheckKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(standardsCheckKind)
}

async function finishCheck(tx: OrgTx, checkId: string, reason: string | null, at: Date): Promise<void> {
  await tx.named('standards.check_finish')`
    update design_standard_checks set status = ${reason ? 'failed' : 'done'}, reason = ${reason}, finished_at = ${at} where org_id = ${tx.orgId} and id = ${checkId} and status = 'running'`
}

/** Checks whose agent job ended without an answer (refused, failed, canceled, lost) are over; returns how many. */
export async function closeDeadChecks(tx: OrgTx, at: Date): Promise<number> {
  const rows = await tx.named('standards.checks_dead')<{ id: string }>`
    update design_standard_checks c set status = 'failed', reason = left(coalesce(j.error_code, j.status, 'job_gone'), 80), finished_at = ${at}
    from design_standard_checks c2 left join agent_jobs j on j.org_id = c2.org_id and j.id = c2.job_id
    where c2.id = c.id and c.org_id = ${tx.orgId} and c.status = 'running' and (j.id is null or j.finished_at is not null)
    returning c.id`
  return rows.length
}

/** One row for each design and rule: the newest answer. The comment of a rule stays with it while it says the same. */
async function saveResults(tx: OrgTx, context: CheckContext, answers: readonly StandardsCheckResult[], at: Date): Promise<void> {
  const byKey = new Map(context.rules.map((r) => [r.key, r]))
  for (const a of answers) {
    const rule = byKey.get(a.key)!
    // a rule or design deleted while the agent worked keeps no result
    await tx.named('standards.result_save')`
      insert into design_standard_results (org_id, document_id, rule_id, rule_revision, verdict, passage, why, doubt, text_sha256, checked_at)
      select ${tx.orgId}, d.id, r.id, ${rule.revision}, ${a.verdict}, ${a.passage}, ${a.why}, ${a.doubt ?? null}, ${context.sha256}, ${at}
      from spec_documents d, design_standard_rules r where d.org_id = ${tx.orgId} and d.id = ${context.documentId} and r.org_id = ${tx.orgId} and r.id = ${rule.ruleId}
      on conflict (org_id, document_id, rule_id) do update set
        rule_revision = excluded.rule_revision, verdict = excluded.verdict, passage = excluded.passage, why = excluded.why, doubt = excluded.doubt, text_sha256 = excluded.text_sha256, checked_at = excluded.checked_at,
        -- a comment somebody resolved is forgotten once the rule is broken somewhere else, so that a new one is written
        thread_id = case
          when exists (select 1 from spec_comment_threads t where t.id = design_standard_results.thread_id and t.status = 'open') then design_standard_results.thread_id
          when excluded.verdict = 'breaks' and design_standard_results.verdict = 'breaks' and design_standard_results.passage = excluded.passage and design_standard_results.rule_revision = excluded.rule_revision then design_standard_results.thread_id
          else null end`
  }
}

// ── comments ────────────────────────────────────────────────────────────────

export interface CommentsRun {
  db: Db
  comments: CommentsEnv
  now: () => number
}

interface ToComment extends RuleColumns {
  verdict: StandardVerdict
  passage: string | null
  why: string | null
  threadId: string | null
  threadStatus: 'open' | 'resolved' | null
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
const clip = (text: string, max: number): string => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)

/** What a comment on a broken rule says: the rule as the company wrote it, then why. Starts as every conflict the agent finds. */
export function commentBody(r: Pick<ToComment, 'standard' | 'number' | 'level' | 'text' | 'why'>, passage: string | null): string {
  const lines = [`Conflict: this goes against rule ${r.number} of ${clip(flat(r.standard), 200)} (${r.level}).`, '', `> ${clip(flat(r.text), 1_200)}`]
  if (r.why) lines.push('', r.why)
  if (passage) lines.push('', `In the design: "${clip(flat(passage), 600)}"`)
  lines.push('', "Change the design, or ask the rule's owner for an exception in the Standards panel.")
  return lines.join('\n')
}

/**
 * Brings the comments of `ruleIds` in step with what is stored: a comment for a broken rule without one, the comment of
 * a rule the design keeps now resolved. With `reopen`, the resolved comment of a broken rule is opened again (its
 * exception ended). A comment that cannot be written (the text is gone, a limit) is left out: the result stays.
 */
export async function writeComments(run: CommentsRun, input: { orgId: string; documentId: string; ruleIds: readonly string[]; actor: CommentActor; reopen?: boolean }): Promise<{ written: number; resolved: number; reopened: number }> {
  const out = { written: 0, resolved: 0, reopened: 0 }
  if (input.ruleIds.length === 0) return out
  const { orgId, documentId, actor } = input
  const today = utcDayOf(run.now())
  const rows = await run.db.withOrg(
    orgId,
    (tx) => tx.named('standards.to_comment')<ToComment>`
      select ${RULE_COLUMNS(tx)}, x.verdict, x.passage, x.why, x.thread_id as "threadId", t.status as "threadStatus"
      from design_standard_results x
      join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.deleted_at is null
      join ${FROM_RULES(tx)} on r.org_id = x.org_id and r.id = x.rule_id and r.retired_at is null
      left join spec_comment_threads t on t.org_id = x.org_id and t.id = x.thread_id
      where x.org_id = ${orgId} and x.document_id = ${documentId} and x.rule_id = any(${`{${input.ruleIds.join(',')}}`}::text::uuid[])
        and not (x.verdict = 'breaks' and exists (
          select 1 from design_standard_exceptions e where e.org_id = x.org_id and e.rule_id = x.rule_id and e.project_id = d.project_id and (e.document_id is null or e.document_id = d.id) and ${COVERS(tx, today)}))
      order by ${RULE_ORDER(tx)}`,
    { name: 'standards.to_comment' },
  )
  const link = (ruleId: string, threadId: string | null) =>
    run.db.withOrg(orgId, (tx) => tx.named('standards.result_thread')`update design_standard_results set thread_id = ${threadId} where org_id = ${orgId} and document_id = ${documentId} and rule_id = ${ruleId}`, { name: 'standards.result_thread' })
  for (const r of rows) {
    if (r.verdict !== 'breaks') {
      if (r.threadId && r.threadStatus === 'open' && r.verdict !== 'unclear') {
        const note = r.verdict === 'keeps' ? `The design keeps rule ${r.number} now.` : `Rule ${r.number} does not apply to the design any more.`
        if (await run.db.withOrg(orgId, (tx) => resolveAnsweredThread(run.comments, tx, actor, { threadId: r.threadId!, documentId, note }), { userId: actor.userId, name: 'standards.comment_resolve' })) out.resolved++
        await link(r.ruleId, null)
      }
      continue
    }
    if (r.threadId) {
      if (input.reopen && r.threadStatus === 'resolved') {
        const note = `The exception from rule ${r.number} is over, and the design still goes against it.`
        if (await run.db.withOrg(orgId, (tx) => reopenAnsweredThread(run.comments, tx, actor, { threadId: r.threadId!, documentId, note }), { userId: actor.userId, name: 'standards.comment_reopen' })) out.reopened++
      }
      continue
    }
    try {
      const make = (anchor: Parameters<typeof createThread>[4]['anchor'], passage: string | null) => createThread(run.comments, actor, orgId, documentId, { anchor, body: commentBody(r, passage) })
      let thread: { id: string }
      try {
        thread = await firstFoundForm(quoteForms({ exact: r.passage ?? '' }), (form) => make({ type: 'quote', quote: form.quote }, null))
      } catch (err) {
        // the words are there twice, or were edited meanwhile: the comment is about the document, and quotes them
        if (!(err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous'))) throw err
        thread = await make({ type: 'document' }, r.passage)
      }
      await link(r.ruleId, thread.id)
      out.written++
    } catch (err) {
      const code = err instanceof ApiError ? err.code : null
      run.comments.logger.warn('A comment on a broken rule was left out', { event: 'standards.comment_left_out', org_id: orgId, document_id: documentId, rule_id: r.ruleId, error_code: code ?? 'error' })
      if (code === 'secret_in_comment' || code === 'validation_failed') continue
      // a limit, the document or the person's access gone: none of the rest can be written either
      break
    }
  }
  return out
}

/** How long a check that failed is not tried again by itself for the same text. */
export const FAILED_AGAIN_MS = DAY_MS / 4
export const CHECKS_PER_HOUR = STANDARDS_API_LIMITS.checksPerHour
