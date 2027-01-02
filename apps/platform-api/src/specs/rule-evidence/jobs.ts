/**
 * RUL-1: the evidence of a document that the host could not confirm when it was named (`unchecked`) is checked again:
 * job `specs.evidence.check`, one per document and minute, and another for what is named once that one has begun,
 * `EVIDENCE_CHECK_MAX_ATTEMPTS` attempts with the job's backoff (at the reset time after a rate limit).
 *
 * - The lines hold the words: `checked`, with the file's own lines.
 * - The words stand at exactly one other place of the file, no longer than a source may be: that place is taken.
 * - Anything else that the file answers: `wrong`. The row stays, so that a person sees what was claimed.
 * - The host is silent: it stays `unchecked`, and the job tries again while that helps.
 *
 * While `specs.rule_evidence` is off a queued check does nothing. Log: `specs.rule_evidence.checked` with counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import { uuidArray } from '../work-items/rules.ts'
import { checkCodeSources, type CodeCheckEnv, type CodeOutcome, type NamedCode, type TryLater } from './check.ts'
import { codeIdentity, codeLabel, lockSourcesOfCode, type CheckedCode } from './rows.ts'

export const EVIDENCE_CHECK_JOB = 'specs.evidence.check'
/** With the worker's backoff (20 s, doubled each time, at most an hour) about four hours. */
export const EVIDENCE_CHECK_MAX_ATTEMPTS = 12
/** How long one attempt waits for the host. */
const JOB_BUDGET_MS = 60_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('evidence is checked again by a job of the transaction that wrote it only')
    },
  }),
)

/** Queues the check of a document's unchecked evidence, soon; part of `tx`. */
export async function enqueueEvidenceCheck(tx: OrgTx, documentId: string, now: number): Promise<void> {
  await IN_TX.enqueue(
    { kind: EVIDENCE_CHECK_JOB, payload: { documentId }, dedupeKey: `specs-evidence:${documentId}:${Math.floor(now / 60_000)}`, runAt: new Date(now + 10_000), maxAttempts: EVIDENCE_CHECK_MAX_ATTEMPTS, seesThis: true },
    tx,
  )
}

export const EVIDENCE_PUSH_JOB = 'specs.evidence.push'
/** With the worker's backoff (20 s, doubled each time, at most an hour) about four hours. */
export const EVIDENCE_PUSH_MAX_ATTEMPTS = 12

/**
 * QAL-1: a run reads code for an hour, and somebody pushes meanwhile: its evidence is of the commit it began at, and that push was followed
 * before the evidence was there. So what was read at another commit than the last one that a push brought is followed from there to the head (pushes.ts), at the
 * next full minute, once for all that was written in this one; without that a rule would rest on code that is gone until the next push.
 */
export async function followNamedCode(tx: OrgTx, projectId: string, code: readonly Pick<CheckedCode, 'repositoryId' | 'commit' | 'state'>[], now: number): Promise<void> {
  const read = new Map<string, Set<string>>()
  for (const c of code) if (c.state === 'checked' && c.repositoryId !== null && c.commit !== null) read.set(c.repositoryId, new Set([...(read.get(c.repositoryId) ?? []), c.commit]))
  if (read.size === 0) return
  const heads = await tx.named('specs.rule_evidence.heads')<{ repositoryId: string; head: string }>`
    select c.id as "repositoryId", g.head_commit as head from spec_project_repositories c join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = any(${uuidArray([...read.keys()])}::uuid[]) and g.head_commit is not null and g.head_branch = g.default_branch`
  const minute = Math.floor(now / 60_000) + 1
  for (const { repositoryId, head } of heads) {
    if ([...read.get(repositoryId)!].every((commit) => commit === head)) continue
    await IN_TX.enqueue(
      { kind: EVIDENCE_PUSH_JOB, payload: { projectId, repositoryId, commit: head, before: null }, dedupeKey: `specs-evidence-push:${repositoryId}:named:${minute}`, runAt: new Date(minute * 60_000), maxAttempts: EVIDENCE_PUSH_MAX_ATTEMPTS, seesThis: true },
      tx,
    )
  }
}

interface Waiting extends NamedCode {
  sourceId: string
}

const sizeOf = (r: { from: number; to: number }) => r.to - r.from + 1

/** Checks what is still unchecked in a document; answers when the host is worth another try (`no`: not by itself). */
export async function checkWaitingEvidence(env: CodeCheckEnv, orgId: string, documentId: string): Promise<{ checked: number; wrong: number; waiting: number; later: TryLater }> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) =>
      tx.named('specs.rule_evidence.waiting')<Waiting & { projectId: string }>`
        select x.source_id as "sourceId", x.project_id as "projectId", x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.commit_sha as commit, x.lines as quote, x.routine, x.part
        from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
        where x.org_id = ${tx.orgId} and r.document_id = ${documentId} and x.state = 'unchecked' and r.removed_at is null order by x.source_id limit ${REQUIREMENT_SOURCE_LIMITS.perDocument}`,
    { name: 'specs.rule_evidence.waiting' },
  )
  const projectId = found[0]?.projectId
  if (!projectId) return { checked: 0, wrong: 0, waiting: 0, later: 'no' }
  // nobody is asked for: whoever named it could read the repository then. What was kept has its credentials masked
  const job: CodeCheckEnv = { ...env, access: null, budgetMs: JOB_BUDGET_MS, keepsTestsThatAreOff: true }
  const named = found.map((r) => ({ ...r, masked: true }))
  const outcomes: CodeOutcome[] = await checkCodeSources(job, { orgId, projectId, userId: null, documentId }, named)
  const moved = outcomes.flatMap((o, i) => {
    const place = 'refused' in o && o.refused.problem === 'lines_wrong' && o.refused.places?.length === 1 ? o.refused.places[0]! : null
    return place && sizeOf(place) <= REQUIREMENT_SOURCE_LIMITS.codeLines ? [{ i, place }] : []
  })
  const again = await checkCodeSources(job, { orgId, projectId, userId: null, documentId }, moved.map(({ i, place }) => ({ ...named[i]!, lineFrom: place.from, lineTo: place.to })))
  moved.forEach(({ i }, n) => (outcomes[i] = again[n]!))

  const at = new Date(env.now())
  let checked = 0
  let wrong = 0
  let waiting = 0
  const later: TryLater[] = []
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await lockSourcesOfCode(tx, found.map((f) => f.sourceId))
      await followNamedCode(tx, projectId, outcomes.flatMap((o) => ('refused' in o ? [] : [o.code])), env.now())
      for (const [i, o] of outcomes.entries()) {
        const id = found[i]!.sourceId
        if ('refused' in o) {
          // the repository was disconnected since: nothing can be said about its lines
          if (o.refused.problem === 'repository_not_connected') {
            waiting++
            continue
          }
          wrong++
          await tx.named('specs.rule_evidence.wrong')`
            update requirement_source_code set state = 'wrong', checked_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and source_id = ${id} and state = 'unchecked'`
        } else if (o.code.state === 'checked') {
          checked++
          await storeChecked(tx, id, o.code, at)
        } else {
          waiting++
          later.push(o.later ?? 'no')
        }
      }
    },
    { name: 'specs.rule_evidence.checked' },
  )
  env.logger.info('Evidence that was waiting has been checked', { event: 'specs.rule_evidence.checked', document_id: documentId, checked, wrong, waiting })
  const dates = later.filter((l): l is Date => l instanceof Date)
  return { checked, wrong, waiting, later: later.includes('backoff') ? 'backoff' : dates.length > 0 ? new Date(Math.min(...dates.map((d) => d.getTime()))) : 'no' }
}

/** Writes what the file said to a source's row, and to its lines. */
async function storeChecked(tx: OrgTx, sourceId: string, code: CheckedCode, at: Date): Promise<void> {
  const rows = await tx.named('specs.rule_evidence.store_checked')<{ id: string }>`
    update requirement_source_code set state = 'checked', checked_at = ${at}, updated_at = ${at}, repository_id = ${code.repositoryId}, repository = ${code.repository}, commit_sha = ${code.commit}, seen_commit_sha = ${code.seen ? code.commit : null}, blob_sha = ${code.blob},
      line_from = ${code.lineFrom}, line_to = ${code.lineTo}, routine = ${code.routine}, lines = ${code.text}, test_state = ${code.test ?? null}
    where org_id = ${tx.orgId} and source_id = ${sourceId} and state = 'unchecked' returning source_id as id`
  if (rows.length > 0) await tx.named('specs.rule_evidence.store_label')`update requirement_sources set label = ${codeLabel(code)}, quote_sha256 = ${codeIdentity(code)} where org_id = ${tx.orgId} and id = ${sourceId}`
}

export interface EvidenceJobDeps {
  env: () => CodeCheckEnv
  /** The kill switch `specs.rule_evidence` for an organisation. */
  enabled: (orgId: string) => boolean
}

export function registerEvidenceJobs(registry: JobRegistry, deps: EvidenceJobDeps): void {
  if (registry.has(EVIDENCE_CHECK_JOB)) return
  registry.register(EVIDENCE_CHECK_JOB, {
    samplePayload: { documentId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: EVIDENCE_CHECK_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const documentId = String(payload.documentId ?? '')
      if (!ctx.orgId || !documentId || !deps.enabled(ctx.orgId)) return
      const { later, waiting } = await checkWaitingEvidence(deps.env(), ctx.orgId, documentId)
      if (later instanceof Date) throw new RetryJobAt(later, `${waiting} pieces of evidence wait for the host`)
      if (later === 'backoff') throw new Error(`${waiting} pieces of evidence wait for the host`)
    },
  })
}
