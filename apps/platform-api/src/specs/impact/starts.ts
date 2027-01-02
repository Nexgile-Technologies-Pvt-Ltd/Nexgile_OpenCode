/**
 * What an impact report starts from (IMP-1 step 1): the names a person added, the lines of code that the rules the spec
 * changes rest on (their evidence, RUL-1), the files its design names (IMP-6's `spec_design_files`), and, for a feature
 * the spec links without changing one of its rules, the evidence of all of them. In that order: a report has room for 200.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { IMPACT_LIMITS, type ImpactName, type ImpactStart } from '@nexgile/platform-client'
import type { CodeReachStart } from '@nexgile/shared/protocol'
import { CODE_OF_RULES, RULES } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** A start before the code was asked. */
export interface PlannedStart {
  origin: ImpactStart['origin']
  name: string
  /** The repository of the organisation it is in; null: every connected one (a name), or none that is connected (a file). */
  gitRepositoryId: string | null
  /** The repository's name as a source or a design wrote it. */
  repository: string | null
  rule: (NonNullable<ImpactStart['rule']> & { id: string }) | null
  lines: { from: number; to: number } | null
  ask: CodeReachStart
}

export interface Starts {
  planned: PlannedStart[]
  /** There were more than a report takes. */
  cut: boolean
  /** Rules the spec changes, and every feature it works on: linked, or with a rule it changes. */
  changedRules: Set<string>
  linkedFeatures: Set<string>
  /** Changes when the spec starts from something else: not when a push moves the lines of a source. */
  key: string
}

export interface EvidenceRow {
  sourceId: string
  ruleId: string
  documentId: string
  ref: string | null
  text: string
  feature: string
  gitRepositoryId: string | null
  repository: string
  path: string
  lineFrom: number
  lineTo: number
  routine: string | null
  /** `unchecked`: nobody could look at the repository yet. */
  state: 'unchecked' | 'checked' | 'changed'
}

const cut = (text: string) => (Array.from(text).length > IMPACT_LIMITS.textChars ? `${Array.from(text).slice(0, IMPACT_LIMITS.textChars - 1).join('')}…` : text)

export async function startsOf(tx: OrgTx, spec: { id: string }, names: readonly ImpactName[]): Promise<Starts> {
  const changed = await tx.named('specs.impact.changed_rules')<{ ruleId: string; documentId: string }>`
    select distinct r.id as "ruleId", r.document_id as "documentId"
    from spec_rule_changes c
    join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id and r.gone_at is null
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    where c.org_id = ${tx.orgId} and c.spec_id = ${spec.id} and c.status = 'active' and c.criterion_gone_at is null`
  const linked = await tx.named('specs.impact.linked_features')<{ documentId: string }>`
    select l.document_id as "documentId" from spec_feature_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null
    where l.org_id = ${tx.orgId} and l.spec_id = ${spec.id}`
  const files = await tx.named('specs.impact.design_files')<{ named: string | null; gitRepositoryId: string | null; fullName: string | null; path: string }>`
    select f.named_repository as named, f.git_repository_id as "gitRepositoryId", r.full_name as "fullName", f.path
    from spec_design_files f left join repositories r on r.org_id = f.org_id and r.id = f.git_repository_id
    where f.org_id = ${tx.orgId} and f.spec_id = ${spec.id} order by f.position`
  const changedRules = new Set(changed.map((c) => c.ruleId))
  const narrowed = new Set(changed.map((c) => c.documentId))
  const linkedFeatures = new Set([...linked.map((l) => l.documentId), ...narrowed])
  const evidence = (await evidenceOf(tx, [...linkedFeatures])).filter((e) => changedRules.has(e.ruleId) || !narrowed.has(e.documentId))

  const ofRule = (e: EvidenceRow): PlannedStart => ({
    origin: 'rule',
    name: e.path,
    gitRepositoryId: e.gitRepositoryId,
    repository: e.repository,
    rule: { id: e.ruleId, ref: e.ref, text: cut(e.text), feature: cut(e.feature), changed: changedRules.has(e.ruleId) },
    lines: { from: e.lineFrom, to: e.lineTo },
    ask: { file: e.path, from: e.lineFrom, to: e.lineTo, ...(e.routine ? { routine: e.routine } : {}) },
  })
  const all: PlannedStart[] = [
    ...names.map((n): PlannedStart => ({ origin: 'name', name: n.name, gitRepositoryId: null, repository: null, rule: null, lines: null, ask: { symbol: n.name, ...(n.match ? { match: n.match } : {}) } })),
    ...evidence.filter((e) => changedRules.has(e.ruleId)).map(ofRule),
    ...files.map((f): PlannedStart => ({ origin: 'file', name: f.path, gitRepositoryId: f.gitRepositoryId, repository: f.fullName ?? f.named, rule: null, lines: null, ask: { file: f.path } })),
    ...evidence.filter((e) => !changedRules.has(e.ruleId)).map(ofRule),
  ]
  const from = [names.map((n) => [n.name, n.match ?? null]), [...changedRules].sort(), [...linkedFeatures].sort(), files.map((f) => [f.gitRepositoryId ?? f.named, f.path]), evidence.map((e) => e.sourceId).sort()]
  return { planned: all.slice(0, IMPACT_LIMITS.starts), cut: all.length > IMPACT_LIMITS.starts, changedRules, linkedFeatures, key: createHash('sha256').update(JSON.stringify(from)).digest('hex') }
}

/** Where the rules of these features rest on code now, in the order of the features' text. Each table is read once (`CODE_OF_RULES` says why). */
export async function evidenceOf(tx: OrgTx, documentIds: readonly string[]): Promise<EvidenceRow[]> {
  if (documentIds.length === 0) return []
  return tx.named('specs.impact.evidence')<EvidenceRow>`
    with ${CODE_OF_RULES(tx, documentIds)},
      rules as materialized (${RULES(tx, tx.fragment`f.document_id = any(${uuidArray([...documentIds])}::uuid[])`)}),
      features as materialized (select id, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray([...documentIds])}::uuid[]))
    select s.id as "sourceId", r.id as "ruleId", r.document_id as "documentId", r.ref, r.text, d.title as feature, c.git_repository_id as "gitRepositoryId", x.repository,
           coalesce(x.now_path, x.path) as path, coalesce(x.now_line_from, x.line_from) as "lineFrom", coalesce(x.now_line_to, x.line_to) as "lineTo", x.routine, x.state
    from rules r join features d on d.id = r.document_id
    join sources s on s.document_id = r.document_id and s.anchor = r.anchor
    join code x on x.source_id = s.id and x.state in ('unchecked', 'checked', 'changed')
    left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
    order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id, r.position, r.id, path, "lineFrom", s.id`
}
