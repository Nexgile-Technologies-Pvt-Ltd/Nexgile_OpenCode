/**
 * What two open specs share (IMP-6), worked out from what is there now: links of their criteria to the same rule of a
 * feature (`spec_rule_changes`, IMP-3), the same feature (`spec_feature_links`, DOC-1), and the same file in the
 * **Modules and Files** of their designs (`spec_design_files`), in the project or in a repository two projects are
 * connected to. `spec_overlaps` keeps a row for a pair that was found, with what a person agreed; a pair is shown only
 * while both specs are open (`specRuleState`) and still share something.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { OVERLAP_LIMITS, type OverlapRule, type OverlapRuleChange, type OverlapSpec, type SpecOverlap } from '@nexgile/platform-client'
import { ruleKey, specRuleState, type RuleChangeAction } from '@nexgile/spec-model/feature-rules'
import { currentPhase, isGatedFlow, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import type { FinishItemStatus } from '@nexgile/spec-model/spec-finish'
import { compareRuleChanges, RULE_CHANGE_VERDICTS, worstVerdict, type RuleChangeVerdict } from '@nexgile/spec-model/spec-overlaps'
import { readOnlyRow } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'
import { ofToday } from '../past-work/today.ts'
import { compareNames, nameOrder } from '../../text-search/name-order.ts'

const NAMED = OVERLAP_LIMITS.named

// ── the specs ───────────────────────────────────────────────────────────────

export interface OpenSpec {
  id: string
  slug: string
  title: string
  projectId: string
  projectKey: string
  projectName: string
  createdBy: string | null
  createdByName: string | null
  workflow: SpecWorkflowState
}

/** The specs among `ids` that are open: not deleted, finished or canceled, in a project that is not archived and can be changed (RPL-9): nobody builds them where the system was switched off. */
export async function openSpecs(tx: OrgTx, ids: readonly string[]): Promise<Map<string, OpenSpec>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.overlaps.specs')<OpenSpec & { finishCount: number; statuses: FinishItemStatus[] }>`
    select s.id, s.slug, s.title, s.project_id as "projectId", p.key as "projectKey", p.name as "projectName", s.created_by as "createdBy", left(u.display_name, 200) as "createdByName",
           s.workflow, s.finish_count as "finishCount",
           coalesce((select array_agg(distinct i.status) from work_items i where i.org_id = s.org_id and i.spec_id = s.id and ${ofToday(tx, 'i')}), '{}') as statuses
    from specs s
    join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
    left join users u on u.id = s.created_by
    where s.org_id = ${tx.orgId} and s.id = any(${uuidArray([...new Set(ids)])}::uuid[]) and s.deleted_at is null`
  const open = rows.filter((r) => {
    const state = specRuleState({ workflow: r.workflow, items: r.statuses.map((status) => ({ status })), deleted: false, finishCount: r.finishCount })
    return state === 'planned' || state === 'in_work'
  })
  return new Map(open.map(({ finishCount: _, statuses: __, ...spec }) => [spec.id, spec]))
}

// ── what they share ─────────────────────────────────────────────────────────

interface Shared {
  rules: OverlapRule[]
  features: Array<{ name: string; title: string }>
  files: string[]
  counts: SpecOverlap['counts']
  key: string
}

interface RuleRow {
  otherId: string
  ruleId: string
  ref: string | null
  text: string
  name: string
  title: string
  isMine: boolean
  criterionId: string
  action: RuleChangeAction
  wording: string
}

const changeOf = ({ criterionId, action, wording }: RuleRow): OverlapRuleChange => ({ criterionId, action, wording })

/** The changes that both specs have accepted of the same rule, each row one criterion of one of the two. */
async function sharedRules(tx: OrgTx, specId: string, otherId: string | null): Promise<RuleRow[]> {
  return tx.named('specs.overlaps.rules')<RuleRow>`
    with change as (
      select c.spec_id, c.rule_id, c.criterion_id, c.action, c.criterion_text, c.created_at, c.id
      from spec_rule_changes c
      where c.org_id = ${tx.orgId} and c.status = 'active' and c.criterion_gone_at is null
        and c.rule_id in (select m.rule_id from spec_rule_changes m where m.org_id = ${tx.orgId} and m.spec_id = ${specId} and m.status = 'active' and m.criterion_gone_at is null)
    ), pair as (
      select distinct spec_id as other_id, rule_id from change where spec_id <> ${specId} and (${otherId}::uuid is null or spec_id = ${otherId}::uuid)
    )
    select pair.other_id as "otherId", pair.rule_id as "ruleId", r.ref, r.text, d.name, d.title, c.spec_id = ${specId} as "isMine",
           c.criterion_id as "criterionId", c.action, c.criterion_text as wording
    from pair
    join change c on c.rule_id = pair.rule_id and c.spec_id in (pair.other_id, ${specId})
    join feature_rules r on r.org_id = ${tx.orgId} and r.id = pair.rule_id
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    order by ${nameOrder(tx, tx.fragment`d.title`)}, r.position, r.id, c.created_at, c.id`
}

/** Which wordings of the shared rules an agreement is for: ids, actions and words, whatever their order, spaces and case. */
function keyOf(rows: readonly RuleRow[], specId: string): string {
  const said = rows.map((r) => [r.ruleId, r.isMine ? specId : r.otherId, r.action, ruleKey(r.wording)].join('\u0000')).sort()
  return createHash('sha256').update(JSON.stringify(said)).digest('hex')
}

function rulesOf(rows: readonly RuleRow[]): OverlapRule[] {
  const byRule = Map.groupBy(rows, (r) => r.ruleId)
  const rules = [...byRule].map(([id, of]): OverlapRule => {
    const { ref, text, name, title } = of[0]!
    const [mine, theirs] = [of.filter((r) => r.isMine), of.filter((r) => !r.isMine)]
    const verdict = worstVerdict(mine.flatMap((a) => theirs.map((b): RuleChangeVerdict => compareRuleChanges(a, b))))
    return { id, ref, text, feature: { name, title }, verdict, mine: mine.slice(0, NAMED).map(changeOf), theirs: theirs.slice(0, NAMED).map(changeOf) }
  })
  return rules.sort((a, b) => RULE_CHANGE_VERDICTS.indexOf(a.verdict) - RULE_CHANGE_VERDICTS.indexOf(b.verdict))
}

/** What the spec shares with every other one, or with `otherId` only, by the other's id. Others that are not open are in it too (`openSpecs`). */
export async function sharedWith(tx: OrgTx, specId: string, otherId: string | null = null): Promise<Map<string, Shared>> {
  const rules = Map.groupBy(await sharedRules(tx, specId, otherId), (r) => r.otherId)
  const features = await tx.named('specs.overlaps.features')<{ otherId: string; count: number; named: Array<{ name: string; title: string }> }>`
    select o.spec_id as "otherId", count(*)::int as count,
           jsonb_agg(jsonb_build_object('name', d.name, 'title', d.title) order by ${nameOrder(tx, tx.fragment`d.title`)}, d.id) as named
    from spec_feature_links m
    join spec_feature_links o on o.org_id = m.org_id and o.document_id = m.document_id and o.spec_id <> m.spec_id
    join spec_documents d on d.org_id = m.org_id and d.id = m.document_id and d.deleted_at is null and d.kind = 'feature'
    where m.org_id = ${tx.orgId} and m.spec_id = ${specId} and (${otherId}::uuid is null or o.spec_id = ${otherId}::uuid)
    group by o.spec_id`
  const files = await tx.named('specs.overlaps.files')<{ otherId: string; count: number; named: string[] }>`
    select o.spec_id as "otherId", count(*)::int as count, (array_agg(m.path order by m.position))[1:${NAMED}::int] as named
    from spec_design_files m
    join spec_design_files o on o.org_id = m.org_id and o.path = m.path and o.spec_id <> m.spec_id
      and (o.git_repository_id = m.git_repository_id
           or (o.git_repository_id is null and m.git_repository_id is null and o.project_id = m.project_id and lower(o.named_repository) is not distinct from lower(m.named_repository)))
    where m.org_id = ${tx.orgId} and m.spec_id = ${specId} and (${otherId}::uuid is null or o.spec_id = ${otherId}::uuid)
    group by o.spec_id`
  const featuresOf = new Map(features.map((f) => [f.otherId, f]))
  const filesOf = new Map(files.map((f) => [f.otherId, f]))
  return new Map(
    [...new Set([...rules.keys(), ...featuresOf.keys(), ...filesOf.keys()])].map((id): [string, Shared] => {
      const rows = rules.get(id) ?? []
      const all = rulesOf(rows)
      const [feature, file] = [featuresOf.get(id), filesOf.get(id)]
      return [
        id,
        {
          rules: all.slice(0, NAMED),
          features: feature?.named.slice(0, NAMED) ?? [],
          files: file?.named ?? [],
          counts: { rules: all.length, features: feature?.count ?? 0, files: file?.count ?? 0 },
          key: keyOf(rows, specId),
        },
      ]
    }),
  )
}

export const levelOf = (shared: Pick<Shared, 'counts'>): SpecOverlap['level'] => (shared.counts.rules > 0 ? 'conflict' : 'area')

// ── the pairs ───────────────────────────────────────────────────────────────

export interface PairRow {
  id: string
  otherId: string
  level: SpecOverlap['level']
  agreedAt: Date | null
  agreedBy: string | null
  agreedByName: string | null
  agreedHow: string | null
  agreedKey: string | null
  reopenedAt: Date | null
}

const PAIR_COLUMNS = (tx: OrgTx, specId: string) => tx.fragment`
  o.id, case when o.spec_a = ${specId} then o.spec_b else o.spec_a end as "otherId", o.level, o.agreed_at as "agreedAt", o.agreed_by as "agreedBy",
  (select left(u.display_name, 200) from users u where u.id = o.agreed_by) as "agreedByName", o.agreed_how as "agreedHow", o.agreed_key as "agreedKey", o.reopened_at as "reopenedAt"`

/** The pairs of the spec that were found, in one order for every reader, so that two that lock them never wait for each other. */
export function pairsOf(tx: OrgTx, specId: string, opts: { lock?: boolean; id?: string } = {}): Promise<PairRow[]> {
  return tx.named('specs.overlaps.pairs')<PairRow>`
    select ${PAIR_COLUMNS(tx, specId)} from spec_overlaps o
    where o.org_id = ${tx.orgId} and (o.spec_a = ${specId} or o.spec_b = ${specId}) and (${opts.id ?? null}::uuid is null or o.id = ${opts.id ?? null}::uuid)
    order by o.spec_a, o.spec_b ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
}

// ── answers ─────────────────────────────────────────────────────────────────

const phaseOf = (workflow: SpecWorkflowState): OverlapSpec['phase'] => (isGatedFlow(workflow.flow) ? (currentPhase(workflow) ?? 'approved') : 'quick')

function specJson(spec: OpenSpec, projectId: string): OverlapSpec {
  return {
    id: spec.id,
    slug: spec.slug,
    title: spec.title,
    project: spec.projectId === projectId ? null : { key: spec.projectKey, name: spec.projectName },
    createdBy: spec.createdBy,
    createdByName: spec.createdByName,
    phase: phaseOf(spec.workflow),
  }
}

const isQuiet = (o: SpecOverlap) => o.agreement?.current === true
const rank = (o: SpecOverlap) => (isQuiet(o) ? 2 : o.level === 'area' ? 1 : 0) * 10 + (o.rules[0] ? RULE_CHANGE_VERDICTS.indexOf(o.rules[0].verdict) : 0)

/**
 * The pairs of the open spec `specId` that share something now, in the order to look at them. `sees`: the projects the
 * reader may view, for the specs of other projects.
 */
export async function overlapsOf(tx: OrgTx, spec: { id: string; projectId: string }, sees: (projectIds: string[]) => Promise<ReadonlySet<string>>, id?: string): Promise<SpecOverlap[]> {
  const pairs = await pairsOf(tx, spec.id, { id })
  if (pairs.length === 0) return []
  const specs = await openSpecs(tx, [spec.id, ...pairs.map((p) => p.otherId)])
  if (!specs.has(spec.id)) return []
  const shared = await sharedWith(tx, spec.id, id ? pairs[0]!.otherId : null)
  const visible = await sees([...new Set([...specs.values()].map((s) => s.projectId))])
  return pairs
    .flatMap((pair): SpecOverlap[] => {
      const other = specs.get(pair.otherId)
      const what = shared.get(pair.otherId)
      if (!other || !what) return []
      const isSeen = other.projectId === spec.projectId || visible.has(other.projectId)
      const { key, ...rest } = what
      return [
        {
          id: pair.id,
          level: levelOf(what),
          other: isSeen ? specJson(other, spec.projectId) : null,
          ...rest,
          key,
          agreement: pair.agreedAt && {
            at: pair.agreedAt.toISOString(),
            by: isSeen ? pair.agreedBy : null,
            byName: isSeen ? pair.agreedByName : null,
            how: isSeen ? pair.agreedHow : null,
            current: pair.agreedKey === key,
          },
        },
      ]
    })
    .sort((a, b) => rank(a) - rank(b) || compareNames(a.other?.title, b.other?.title) || a.id.localeCompare(b.id))
}
