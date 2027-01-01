/**
 * SAG-08's `check_against_code` agent job: which open work items of a spec the code at the default branch of the
 * project's repository implements, as status proposals a person accepts (`status-proposals.ts`). The agent changes no
 * status.
 *
 * - The request (`{ kind, specId, workItemIds? }`, `workItem.write` on the spec): 409 `no_repository` without a
 *   connected repository; the items named (ids or keys of the spec's items), else the spec's open items, at most 100
 *   (422 `too_many_items`; none open: 422 `invalid_target`). The job has no document, so it runs beside a draft.
 * - The prompt (`buildCheckAgainstCodePrompt`): each item as data, by key, with its purpose and acceptance lines, and the
 *   spec's documents; the turn reads a detached checkout of the spec's repository (else the one with its last pull request, else the project's first) at
 *   `refs/heads/<default branch>` (the runner's `checkout`), and the commit it read is the job's `base_commit`. Each
 *   item's version is read here: accepting needs the item unchanged since.
 * - The answer (`parseCheckAgainstCodeReply`, the keys sent): no verdict ends the job `no_verdict`; each `done` and
 *   `partial` key is one proposal, its evidence masked and cut to 500 characters.
 */
import { AGENT_JOB_LIMITS, isFinalAgentJobStatus, PROJECT_REPOSITORIES_MAX, type AgentReads } from '@nexgile/platform-client'
import { buildCheckAgainstCodePrompt, parseCheckAgainstCodeReply, type CheckItem } from '@nexgile/spec-model'
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../../http/errors.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../../modules/runners/control.ts'
import { authorizeSpecs } from '../../authz.ts'
import { databaseCopySql } from '../../code-imports/kinds.ts'
import { findItem, keyOf, readItemsByIds, type WorkItemRow } from '../../work-items/records.ts'
import { OPEN_STATUSES } from '../../work-items/rules.ts'
import { AgentJobTargetGone, invalidTarget, promptDocuments, readSpec } from '../document-kinds.ts'
import { readingSplit } from '../project-repositories.ts'
import { invalid, type AgentJobKind, type AgentJobsEnv } from '../service.ts'
import type { AgentJobRow } from '../store.ts'
import { refuseOtherFields, saveReport } from './report.ts'
import { ofToday } from '../../past-work/today.ts'

const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/

interface CheckContext {
  /** By key: the item's id and its version when the job started. */
  items: Record<string, { id: string; version: number }>
  /** The repository that the agent reads, by its full name; a job queued before 26 December 2026 has none. */
  repository?: string
}

export interface CheckRepository {
  fullName: string
  defaultBranch: string
}

/**
 * The repository a check reads: the spec's own (`onDemand`: also one the agent workspace opens on demand, RPO-5.1), else
 * the project's first main one, else its first; null when the project has none.
 */
export async function checkRepository(tx: OrgTx, projectId: string, specRepositoryId: string | null, onDemand = false): Promise<CheckRepository | null> {
  const connected = await tx.named('specs.agent_jobs.check_repositories')<{ linkId: string; fullName: string; defaultBranch: string | null; agentReads: AgentReads | null }>`
    select c.id as "linkId", r.full_name as "fullName", r.default_branch as "defaultBranch", c.agent_reads as "agentReads"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null
    order by ${databaseCopySql(tx)}, c.created_at, c.id limit ${PROJECT_REPOSITORIES_MAX}`
  const { main } = readingSplit(connected)
  const pick = (onDemand ? connected : main).find((r) => r.linkId === specRepositoryId) ?? main[0] ?? connected[0]
  return pick ? { fullName: pick.fullName, defaultBranch: pick.defaultBranch || 'main' } : null
}

/**
 * The spec's own repository; for a spec that names none, the one where the last pull request of its items is: what is
 * built already is there, and not in the project's first repository.
 */
async function specRepositoryId(tx: OrgTx, specId: string): Promise<string | null> {
  const rows = await tx.named('specs.agent_jobs.spec_repository')<{ repositoryId: string | null }>`
    select coalesce(s.repository_id, (
      select c.id
      from work_items i
      join work_item_links l on l.org_id = i.org_id and l.item_id = i.id and l.kind = 'pull_request' and l.unlinked_at is null and l.ref->>'state' <> 'closed'
      join repositories r on r.org_id = i.org_id and lower(r.full_name) = lower(l.ref->>'repo') and coalesce(l.ref->>'provider', 'github') = r.provider and r.removed_at is null
      join spec_project_repositories c on c.org_id = i.org_id and c.project_id = s.project_id and c.git_repository_id = r.id
      where i.org_id = s.org_id and i.spec_id = s.id
      order by (l.ref->>'state' = 'merged') desc, l.created_at desc, l.id desc limit 1
    )) as "repositoryId"
    from specs s where s.org_id = ${tx.orgId} and s.id = ${specId}`
  return rows[0]?.repositoryId ?? null
}

/** The spec's open items, in key order (one more than the limit, to tell `too_many_items`). */
async function openItemsOf(tx: OrgTx, specId: string): Promise<Array<{ id: string }>> {
  return tx.named('specs.agent_jobs.check_open_items')<{ id: string }>`
    select id from work_items where org_id = ${tx.orgId} and spec_id = ${specId} and status = any(${`{${OPEN_STATUSES.join(',')}}`}::text[])
    order by number limit ${AGENT_JOB_LIMITS.checkItemsMax + 1}`
}

const tooMany = (count: number) =>
  new ApiError('too_many_items', `A check against code reads at most ${AGENT_JOB_LIMITS.checkItemsMax} work items (${count} asked): choose fewer.`, {
    details: { max: AGENT_JOB_LIMITS.checkItemsMax, count },
  })

/** An item as the prompt shows it: its key, title, purpose lines and acceptance lines. */
export function checkItemOf(item: WorkItemRow): CheckItem {
  return {
    id: keyOf(item),
    title: item.title,
    details: item.purpose.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
    acceptance: item.acceptance,
    files: [],
  }
}

/** The agent's evidence as stored: masked (`redactSecretsInText`), one paragraph, at most 500 characters. */
export function proposalEvidence(text: string | undefined): string | null {
  if (!text) return null
  const masked = redactSecretsInText(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!masked) return null
  const chars = [...masked]
  return chars.length <= AGENT_JOB_LIMITS.evidenceChars ? masked : `${chars.slice(0, AGENT_JOB_LIMITS.evidenceChars - 1).join('')}…`
}

export const checkKind: AgentJobKind = {
  kind: 'check_against_code',
  // SAG-04: an automation may run it (its status proposals still wait for a person)
  automatable: true,
  work: 'check',

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'documentId', 'instruction', 'selection'])
    if (!input.specId) throw invalidTarget('spec_required', 'specId is required.')
    const spec = await readSpec(tx, input.projectId, input.specId)
    if (!spec) throw invalidTarget('spec_not_in_project', 'specId is not a spec of this project.')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'workItem.write', { projectId: input.projectId, specId: spec.id })
    if (!(await checkRepository(tx, input.projectId, await specRepositoryId(tx, spec.id)))) {
      throw new ApiError('no_repository', 'The project has no connected repository, so there is no code to check.')
    }
    let ids: string[]
    if (input.workItemIds) {
      const asked = [...new Set(input.workItemIds)]
      if (asked.length > AGENT_JOB_LIMITS.checkItemsMax) throw tooMany(asked.length)
      ids = []
      for (const ref of asked) {
        const found = await findItem(tx, ref)
        if (!found || found.projectId !== input.projectId) throw invalid('body.workItemIds', `${ref.slice(0, 64)} is not a work item of this project`)
        ids.push(found.id)
      }
      const rows = await readItemsByIds(tx, ids)
      const other = rows.find((r) => r.specId !== spec.id)
      if (other || rows.length !== ids.length) throw invalid('body.workItemIds', `${other ? keyOf(other) : 'an item'} is not a work item of this spec`)
    } else {
      const open = await openItemsOf(tx, spec.id)
      if (open.length > AGENT_JOB_LIMITS.checkItemsMax) {
        const [{ n }] = (await tx.named('specs.agent_jobs.check_open_count')<{ n: number }>`
          select count(*)::int as n from work_items where org_id = ${tx.orgId} and spec_id = ${spec.id} and status = any(${`{${OPEN_STATUSES.join(',')}}`}::text[]) and ${ofToday(tx, 'work_items')}`) as [{ n: number }]
        throw tooMany(n)
      }
      if (open.length === 0) throw invalidTarget('no_open_items', 'This spec has no open work items to check.')
      ids = open.map((r) => r.id)
    }
    const rows = await readItemsByIds(tx, ids)
    const byId = new Map(rows.map((r) => [r.id, r]))
    const ordered = ids.map((id) => byId.get(id)!).filter(Boolean)
    return {
      specId: spec.id,
      documentId: null,
      target: null,
      baseVersions: [],
      result: { kind: 'check_against_code', items: ordered.map(keyOf), itemIds: ordered.map((r) => r.id), counts: { items: ordered.length } },
    }
  },

  async buildRequest(tx, job, ctx) {
    const spec = job.specId ? await readSpec(tx, job.projectId, job.specId) : null
    if (!spec) throw new AgentJobTargetGone('spec_deleted')
    const repository = await checkRepository(tx, job.projectId, await specRepositoryId(tx, spec.id), ctx.openOnDemand === true)
    if (!repository) throw new AgentJobTargetGone('no_repository', 'no_repository')
    const report = (job.result ?? {}) as { itemIds?: unknown }
    const itemIds = Array.isArray(report.itemIds) ? report.itemIds.filter((x): x is string => typeof x === 'string') : []
    // Items done, canceled or deleted since the request are left out
    const rows = (await readItemsByIds(tx, itemIds)).filter((r) => (OPEN_STATUSES as readonly string[]).includes(r.status) && r.specId === spec.id)
    const order = new Map(itemIds.map((id, i) => [id, i]))
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    const documents = await promptDocuments(tx, job, spec)
    const prompt = buildCheckAgainstCodePrompt({ specName: spec.title, items: rows.map(checkItemOf), documents })
    if (!prompt) throw new AgentJobTargetGone('no_open_items')
    const context: CheckContext = { items: Object.fromEntries(rows.map((r) => [keyOf(r), { id: r.id, version: r.version }])), repository: repository.fullName }
    return {
      prompt,
      context,
      checkout: { repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${repository.fullName}`, ref: `refs/heads/${repository.defaultBranch}` },
    }
  },

  async onResult(env: AgentJobsEnv, job: AgentJobRow, result, raw) {
    const context = raw as CheckContext
    const keys = new Set(Object.keys(context.items))
    const verdict = parseCheckAgainstCodeReply(result.reply, keys)
    if (!verdict) return { error: 'no_verdict', detail: 'no_verdict_block' }
    const commit = job.baseCommit ?? result.checkout?.commit ?? null
    if (!commit || !COMMIT.test(commit)) return { error: 'turn_failed', detail: 'no_commit' }
    const done = verdict.done.filter((k) => keys.has(k))
    const partial = verdict.partial.filter((k) => keys.has(k) && !done.includes(k))
    const made = await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const current = await tx.named('specs.agent_jobs.check_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for no key update`
        if (!current[0] || isFinalAgentJobStatus(current[0].status)) return 0
        let n = 0
        for (const [key, v] of [...done.map((k) => [k, 'done'] as const), ...partial.map((k) => [k, 'partial'] as const)]) {
          const item = context.items[key]!
          const rows = await tx.named('specs.status_proposals.insert')<{ id: string }>`
            insert into work_item_status_proposals (id, org_id, job_id, work_item_id, item_version, proposed_status, verdict, evidence, base_commit, created_at)
            select ${Bun.randomUUIDv7()}, ${tx.orgId}, ${job.id}, w.id, ${item.version}, 'done', ${v}, ${proposalEvidence(verdict.notes?.[key])}, ${commit}, ${new Date(env.now())}
            from work_items w where w.org_id = ${tx.orgId} and w.id = ${item.id}
            on conflict (job_id, work_item_id) do nothing
            returning id`
          n += rows.length
        }
        return n
      },
      { name: 'specs.agent_jobs.check_proposals' },
    )
    await saveReport(env, job, (report) => ({
      ...report,
      ...(context.repository ? { repository: context.repository } : {}),
      verdict: { done, partial },
      counts: { ...((report.counts as Record<string, number> | undefined) ?? {}), done: done.length, partial: partial.length, notDone: keys.size - done.length - partial.length, proposals: made },
    }))
    if (made > 0) env.metrics.proposals?.inc({ state: 'open' }, made)
    return { suggestionCount: made, skippedCount: 0 }
  },
}
