/** OLD-3: what people see of the checks: the rules of a run with every text, what the last check says of a rule in its document, and a person's word. */
import type { OrgTx } from '@nexgile/db'
import { RULE_VERDICT_LIMITS, type RuleVerdictView, type RuleVerdictList, type RuleVerdictsQuery } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { peopleOf } from '../parity/reads.ts'
import { enqueueWork } from '../recovery/work-store.ts'
import { readRun, type RunRow } from '../recovery/store.ts'
import { codeLinesUrl, type CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import type { SpecsChangeActor } from '../store.ts'
import { withDecision } from './course.ts'
import type { RuleVerdictsEnv } from './env.ts'
import { placeVerdicts } from './place.ts'
import { countVerdicts, listVerdicts, NO_RULES, stateOf, verdictsByIds, writeVerdicts, type VerdictRow } from './store.ts'

const L = RULE_VERDICT_LIMITS
const json = (ids: readonly string[]) => ({ v: [...new Set(ids)] })

interface Around {
  documents: Map<string, string | null>
  /** The names of the features, by their document. */
  features: Map<string, string>
  addresses: Map<string, CodeRepositoryAddress>
  points: Map<string, { number: number; waits: boolean }>
  suggestions: Set<string>
}

/** What belongs to some rules in other tables. */
async function around(tx: OrgTx, rows: readonly VerdictRow[]): Promise<Around> {
  const proposed = rows.flatMap((r) => r.recoveryDocumentId ?? [])
  const repositories = rows.flatMap((r) => r.code.flatMap((c) => c.repositoryId ?? []))
  const points = rows.flatMap((r) => r.pointId ?? [])
  const suggestions = rows.flatMap((r) => r.suggestionId ?? [])
  const documents = proposed.length === 0 ? [] : await tx.named('specs.rule_verdicts.documents_of')<{ id: string; documentId: string | null }>`
    select id, document_id as "documentId" from recovery_documents where org_id = ${tx.orgId} and id in (select value::uuid from jsonb_array_elements_text((${json(proposed)}::jsonb) -> 'v'))`
  const created = [...rows.flatMap((r) => r.documentId ?? []), ...documents.flatMap((d) => d.documentId ?? [])]
  const features = created.length === 0 ? [] : await tx.named('specs.rule_verdicts.features_of')<{ id: string; name: string }>`
    select id, name from spec_documents where org_id = ${tx.orgId} and deleted_at is null and name is not null and id in (select value::uuid from jsonb_array_elements_text((${json(created)}::jsonb) -> 'v'))`
  const addresses = repositories.length === 0 ? [] : await tx.named('specs.rule_verdicts.addresses')<CodeRepositoryAddress & { id: string }>`
    select c.id, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.id in (select value::uuid from jsonb_array_elements_text((${json(repositories)}::jsonb) -> 'v'))`
  const numbers = points.length === 0 ? [] : await tx.named('specs.rule_verdicts.points_of')<{ id: string; number: number; waits: boolean }>`
    select id, number, state in ('proposed', 'open') as waits from open_points where org_id = ${tx.orgId} and id in (select value::uuid from jsonb_array_elements_text((${json(points)}::jsonb) -> 'v'))`
  const pending = suggestions.length === 0 ? [] : await tx.named('specs.rule_verdicts.pending')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and status in ('pending', 'outdated') and id in (select value::uuid from jsonb_array_elements_text((${json(suggestions)}::jsonb) -> 'v'))`
  return { documents: new Map(documents.map((d) => [d.id, d.documentId])), features: new Map(features.map((f) => [f.id, f.name])), addresses: new Map(addresses.map((a) => [a.id, a])), points: new Map(numbers.map((p) => [p.id, p])), suggestions: new Set(pending.map((p) => p.id)) }
}

async function checksJson(tx: OrgTx, rows: readonly VerdictRow[]): Promise<RuleVerdictView[]> {
  const near = await around(tx, rows)
  const names = await peopleOf(tx, rows.map((r) => r.decidedBy))
  return rows.map((r) => {
    const point = r.pointId === null ? undefined : near.points.get(r.pointId)
    const by = names(r.decidedBy)
    const documentId = r.documentId ?? (r.recoveryDocumentId === null ? null : (near.documents.get(r.recoveryDocumentId) ?? null))
    return {
      id: r.id,
      ref: r.anchor,
      text: r.text,
      under: r.under,
      documentId,
      feature: documentId === null ? null : (near.features.get(documentId) ?? null),
      // somebody decided its open point
      state: r.state === 'person' && point && !point.waits ? 'decided' : stateOf(r.state),
      reason: r.reason,
      versions: r.versions.slice(0, L.versions),
      code: r.code.map((c) => {
        const address = c.repositoryId === null ? undefined : near.addresses.get(c.repositoryId)
        return { repository: c.repository, path: c.path, lineFrom: c.from, lineTo: c.to, url: address ? codeLinesUrl(address, { path: c.path, lineFrom: c.from, lineTo: c.to, commit: c.commit }) : null }
      }),
      checkedAt: r.checkedAt?.toISOString() ?? null,
      commit: r.commitSha,
      point: point?.number ?? null,
      suggested: r.suggestionId !== null && near.suggestions.has(r.suggestionId),
      decidedBy: by && { id: by.id, name: by.name },
      decidedAt: r.decidedAt?.toISOString() ?? null,
    }
  })
}

export async function runOfProject(tx: OrgTx, projectId: string, runId: string): Promise<RunRow> {
  const run = await readRun(tx, runId, { projectId })
  if (!run) throw new ApiError('not_found')
  return run
}

/** The rules that a run checks, a page at a time. */
export async function ruleCheckList(tx: OrgTx, run: Pick<RunRow, 'id'>, query: RuleVerdictsQuery, mayDecide: boolean): Promise<RuleVerdictList> {
  const limit = query.limit ?? L.page
  const rows = await listVerdicts(tx, run.id, { state: query.state ?? null, after: query.after ?? null, limit: limit + 1 })
  const items = rows.slice(0, limit)
  return { items: await checksJson(tx, items), next: rows.length > limit ? items.at(-1)!.id : null, counts: (await countVerdicts(tx, [run.id])).get(run.id) ?? NO_RULES, mayDecide }
}

const refused = (reason: 'rule_verdict_state' | 'rule_verdict_point' | 'rule_verdict_waits_in_document' | 'rule_verdict_not_placed', message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

/**
 * A person says which of the texts a rule keeps. The first one leaves its document as it is; any other goes there: into the
 * proposal, or as a suggestion. When it cannot, nothing is decided, and the answer says why.
 */
export async function decideCheck(env: RuleVerdictsEnv, orgId: string, actor: SpecsChangeActor, o: { projectId: string; runId: string; verdictId: string; version: number }): Promise<RuleVerdictView> {
  const { userId } = actor
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { userId, name: `specs.rule_verdicts.${name}` })
  const own = async (tx: OrgTx) => {
    const [row] = await verdictsByIds(tx, [o.verdictId])
    if (!row || row.runId !== o.runId) throw new ApiError('not_found', 'The run has no such rule.')
    return row
  }
  await inOrg('decide', async (tx) => {
    const run = await readRun(tx, o.runId, { projectId: o.projectId, lock: true })
    if (!run) throw new ApiError('not_found')
    const row = await own(tx)
    if (row.pointId !== null) throw refused('rule_verdict_point', 'An open point asks about this rule: decide it there.')
    if (row.state !== 'person') throw refused('rule_verdict_state', 'Nobody is asked about this rule (any more).', { state: stateOf(row.state) })
    if (o.version >= row.versions.length) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.version', message: `must be one of the ${row.versions.length} texts of the rule` }] })
    await writeVerdicts(tx, [withDecision(row, o.version, userId, new Date(env.now()))], new Date(env.now()))
    // should this process end now, the run's work brings the words where they belong
    await enqueueWork(tx, o.runId, `decided:${row.id}`, new Date(env.now() + 60_000))
  })
  await placeVerdicts(env, { orgId, projectId: o.projectId, runId: o.runId, userId })
  return inOrg('decided', async (tx) => {
    const row = await own(tx)
    if (row.state === 'decided') return (await checksJson(tx, [row]))[0]!
    if (row.reason === 'created_meanwhile') throw refused('rule_verdict_waits_in_document', 'The words of this rule wait in its document as a suggestion. Change them there.')
    if (row.reason === 'changed_meanwhile') throw refused('rule_verdict_state', 'This rule has other words by now.', { state: stateOf(row.state) })
    throw refused('rule_verdict_not_placed', 'The words could not be written into the document of the rule.', { error: row.placeError })
  })
}
