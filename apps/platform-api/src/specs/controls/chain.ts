/**
 * The chain from a control to what proves it (SCP-7): its accepted requirements, the Active test cases that check them,
 * the last result of each, and the proofs a person added. It is read for a whole list at once, and `state.ts` says what
 * follows; nothing here is stored.
 *
 * Which test cases check a requirement depends on what the control is linked to:
 *
 * - an acceptance criterion: the cases linked to it;
 * - a requirement: the cases of its criteria, and each criterion needs one;
 * - a rule of a feature (RUL-1): the cases of the criteria with which specs changed or made it, except specs that were
 *   canceled or deleted, and the cases a person linked to the rule itself (DBR-7). Each of those criteria needs one, also
 *   when the rule has a case of its own: that one may check what the rule was before;
 * - any other place (a heading of a design, a rule no spec changed and no case is linked to): none, so only a proof a person adds can prove it.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { kindOfAnchorId, normalizeCriterionId, sourceAnchorsOf, writtenAnchorId } from '@nexgile/spec-model'
import { ACCEPTED_LINKS } from '../../testing/rule-rows.ts'
import { productRun } from '../../testing/store.ts'
import type { ListOf } from '../demands/store.ts'
import { specProgress } from '../feature-rules.ts'
import { standingOf, TELLING_RESULTS, type ControlFacts, type ControlStanding, type ProofFacts, type RequirementFacts, type TellingResult } from './state.ts'

/** The demands of a list `l` that are controls: what the list says, without its explanations. */
export const CONTROL_DEMANDS = (tx: OrgTx) => tx.fragment`d.status = 'listed' and d.kind <> 'information'`

export interface ChainTest {
  caseId: string
  result: TellingResult | null
  resultAt: Date | null
  runId: string | null
}

export interface ChainRequirement extends RequirementFacts {
  linkId: string
  tests: ChainTest[]
}

/** A control as it stands in a project. */
export interface ChainControl extends ControlStanding {
  demandId: string
  position: number
  facts: Omit<ControlFacts, 'requirements'> & { requirements: ChainRequirement[] }
}

const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`
/** The day in UTC, as a proof is good until the end of one. */
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

interface AnswerRow {
  demandId: string
  position: number
  projectId: string
  isNotRelevant: boolean
  isNotRelevantForAll: boolean
  /** When the words of the control changed, and nobody looked at it since. */
  recheckAt: Date | null
}
interface LinkRow {
  id: string
  demandId: string
  projectId: string
  documentId: string
  kind: SpecDocumentKind
  specId: string | null
  anchor: string
  isGone: boolean
  /** When a person accepted it. */
  at: Date
}

interface Criterion {
  specId: string
  criterionId: string
}
/** A part of a requirement that a test case can check: a criterion, or a rule that cases are linked to. */
type Part = Criterion | { ruleId: string }
const keyOf = (p: Part) => ('ruleId' in p ? `rule ${p.ruleId}` : `${p.specId} ${p.criterionId}`)

/** The parts of each link; an empty one has none that a test can check. */
async function partsOf(tx: OrgTx, links: readonly LinkRow[]): Promise<Map<string, Part[]>> {
  const out = new Map<string, Part[]>()
  const [whole, rules]: [LinkRow[], LinkRow[]] = [[], []]
  for (const l of links) {
    const id = writtenAnchorId(l.anchor).id
    const kind = kindOfAnchorId(l.anchor)
    if (kind === 'heading') continue
    if (l.kind === 'feature') rules.push(l)
    else if (l.specId !== null && kind === 'criterion') out.set(l.id, [{ specId: l.specId, criterionId: normalizeCriterionId(id) }])
    else if (l.specId !== null) whole.push(l)
  }

  if (whole.length > 0) {
    const documents = await tx.named('specs.controls.requirement_texts')<{ id: string; kind: SpecDocumentKind; markdown: string }>`
      select id, kind, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(whole.map((l) => l.documentId))}::uuid[]) and deleted_at is null`
    const criteria = new Map<string, string[]>()
    for (const d of documents) {
      const anchors = sourceAnchorsOf(d.markdown, d.kind)
      for (const r of anchors) {
        if (r.kind !== 'requirement') continue
        criteria.set(`${d.id} ${r.id}`, anchors.flatMap((a) => (a.kind === 'criterion' && a.line >= r.line && a.line <= r.endLine ? [writtenAnchorId(a.id).id] : [])))
      }
    }
    for (const l of whole) out.set(l.id, [...new Set(criteria.get(`${l.documentId} ${l.anchor}`))].map((criterionId) => ({ specId: l.specId!, criterionId })))
  }

  if (rules.length > 0) {
    const documents = uuids(rules.map((l) => l.documentId))
    // DPH-1: a requirement whose criteria say what holds is tested when they are
    const criteriaOf = Map.groupBy(
      await tx.named('specs.controls.requirement_criteria')<{ ruleId: string; documentId: string; ref: string; of: string }>`
        select r.id as "ruleId", r.document_id as "documentId", r.ref, q.ref as "of" from feature_rules r join feature_rules q on q.org_id = r.org_id and q.id = r.requirement_id and q.ref is not null and q.gone_at is null
        where r.org_id = ${tx.orgId} and r.document_id = any(${documents}::uuid[]) and r.kind = 'criterion' and r.ref is not null and r.gone_at is null order by r.position, r.id`,
      (r) => `${r.documentId} ${r.of}`,
    )
    const rows = await tx.named('specs.controls.rule_criteria')<Criterion & { documentId: string; ref: string }>`
      select r.document_id as "documentId", r.ref, c.spec_id as "specId", c.criterion_id as "criterionId"
      from feature_rules r join spec_rule_changes c on c.org_id = r.org_id and c.rule_id = r.id and c.status = 'active' and c.action <> 'remove' and c.criterion_gone_at is null
      where r.org_id = ${tx.orgId} and r.document_id = any(${documents}::uuid[]) and r.ref is not null and r.gone_at is null`
    const linked = await tx.named('specs.controls.linked_rules')<{ ruleId: string; documentId: string; ref: string }>`
      select distinct f.id as "ruleId", f.document_id as "documentId", f.ref from ${ACCEPTED_LINKS(tx)}
      where l.org_id = ${tx.orgId} and f.document_id = any(${documents}::uuid[]) and f.ref is not null and c.status = 'active'`
    const progress = await specProgress(tx, rows.map((r) => r.specId))
    const criteria = Map.groupBy(rows.filter((r) => progress.get(r.specId)?.state !== 'canceled'), (r) => `${r.documentId} ${r.ref}`)
    for (const l of rules) {
      const ref = writtenAnchorId(l.anchor).id
      const own = (of: string): Part[] => [
        ...(criteria.get(`${l.documentId} ${of}`) ?? []).map(({ specId, criterionId }) => ({ specId, criterionId })),
        ...linked.filter((r) => r.documentId === l.documentId && r.ref === of).map(({ ruleId }) => ({ ruleId })),
      ]
      const below = (criteriaOf.get(`${l.documentId} ${ref}`) ?? []).flatMap((c) => {
        const parts = own(c.ref)
        return parts.length > 0 ? parts : [{ ruleId: c.ruleId }]
      })
      out.set(l.id, [...own(ref), ...below])
    }
  }
  return out
}

/** The Active test cases of each part, with their last result on the product that says something, in a run nobody deleted. */
async function testsOf(tx: OrgTx, parts: readonly Part[]): Promise<Map<string, ChainTest[]>> {
  if (parts.length === 0) return new Map()
  const wanted = new Set(parts.map(keyOf))
  const [specIds, ruleIds] = [parts.flatMap((p) => ('ruleId' in p ? [] : [p.specId])), parts.flatMap((p) => ('ruleId' in p ? [p.ruleId] : []))]
  const cases = [
    ...(await tx.named('specs.controls.cases')<Criterion & { caseId: string; number: number }>`
      select cc.spec_id as "specId", cc.criterion_id as "criterionId", c.id as "caseId", c.number
      from test_case_criteria cc join test_cases c on c.org_id = cc.org_id and c.id = cc.case_id and c.deleted_at is null and c.status = 'active'
      where cc.org_id = ${tx.orgId} and cc.spec_id = any(${uuids(specIds)}::uuid[])`),
    ...(await tx.named('specs.controls.rule_cases')<{ ruleId: string; caseId: string; number: number }>`
      select f.id as "ruleId", c.id as "caseId", c.number from ${ACCEPTED_LINKS(tx)}
      where l.org_id = ${tx.orgId} and f.id = any(${uuids(ruleIds)}::uuid[]) and c.status = 'active'`),
  ]
    .filter((c) => wanted.has(keyOf(c)))
    .sort((a, b) => a.number - b.number)
  if (cases.length === 0) return new Map()
  const results = await tx.named('specs.controls.results')<{ caseId: string; result: TellingResult; resultAt: Date; runId: string }>`
    select c.id as "caseId", e.result, e.finished_at as "resultAt", e.run_id as "runId"
    from unnest(${uuids(cases.map((c) => c.caseId))}::uuid[]) as c(id) cross join lateral (
      select x.result, x.finished_at, x.run_id from test_executions x join test_runs t on t.org_id = x.org_id and t.id = x.run_id and t.deleted_at is null and ${productRun(tx)}
      where x.org_id = ${tx.orgId} and x.case_id = c.id and x.result = any(${`{${TELLING_RESULTS.join(',')}}`}::text[])
      order by x.finished_at desc, x.id desc limit 1) e`
  const resultOf = new Map(results.map((r) => [r.caseId, r]))
  const out = new Map<string, ChainTest[]>()
  for (const c of cases) {
    const last = resultOf.get(c.caseId)
    const test = { caseId: c.caseId, result: last?.result ?? null, resultAt: last?.resultAt ?? null, runId: last?.runId ?? null }
    const same = out.get(keyOf(c))
    if (same) same.push(test)
    else out.set(keyOf(c), [test])
  }
  return out
}

/**
 * The controls of a list as they stand in each of the projects, by project and demand, in the order of the source.
 * `demandIds`: only these. `today`: a day in UTC.
 */
export async function loadControls(
  tx: OrgTx,
  of: { listId: string; projectIds: readonly string[]; demandIds?: readonly string[] },
  today: string,
): Promise<Map<string, Map<string, ChainControl>>> {
  const out = new Map<string, Map<string, ChainControl>>(of.projectIds.map((id) => [id, new Map<string, ChainControl>()]))
  const projects = uuids(of.projectIds)
  const only = of.demandIds === undefined ? tx.fragment`` : tx.fragment`and d.id = any(${uuids(of.demandIds)}::uuid[])`
  const answers = await tx.named('specs.controls.answers')<AnswerRow>`
    select d.id as "demandId", d.position, p.id as "projectId", coalesce(a.state = 'not_a_demand', false) as "isNotRelevant", coalesce(o.state = 'not_a_demand', false) as "isNotRelevantForAll", a.recheck_at as "recheckAt"
    from demands d
    join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    cross join unnest(${projects}::uuid[]) as p(id)
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = p.id
    left join demand_answers o on o.org_id = d.org_id and o.demand_id = d.id and o.project_id = l.project_id and l.project_id <> p.id
    where d.org_id = ${tx.orgId} and d.list_id = ${of.listId} and ${CONTROL_DEMANDS(tx)} ${only}
    order by d.position, d.id`
  if (answers.length === 0) return out

  const links = await tx.named('specs.controls.links')<LinkRow>`
    select r.id, r.demand_id as "demandId", r.project_id as "projectId", r.document_id as "documentId", t.kind, t.spec_id as "specId", r.anchor, r.anchor_gone_at is not null as "isGone", coalesce(r.decided_at, r.created_at) as at
    from demand_requirements r
    join demands d on d.org_id = r.org_id and d.id = r.demand_id
    join spec_documents t on t.org_id = r.org_id and t.id = r.document_id
    where r.org_id = ${tx.orgId} and r.project_id = any(${projects}::uuid[]) and r.status = 'accepted' and d.list_id = ${of.listId} ${only}
    order by r.created_at, r.id`
  const parts = await partsOf(tx, links.filter((l) => !l.isGone))
  const tests = await testsOf(tx, [...parts.values()].flat())
  const proofs = await tx.named('specs.controls.proofs')<ProofFacts & { demandId: string; projectId: string; at: Date }>`
    select p.demand_id as "demandId", p.project_id as "projectId", p.good_until::text as "goodUntil", ${PROOF_IS_THERE(tx)} as "isThere", p.updated_at as at
    from control_proofs p join demands d on d.org_id = p.org_id and d.id = p.demand_id
    where p.org_id = ${tx.orgId} and p.project_id = any(${projects}::uuid[]) and d.list_id = ${of.listId} ${only}
    order by p.created_at, p.id`

  const place = (r: { projectId: string; demandId: string }) => `${r.projectId} ${r.demandId}`
  const [linksOf, proofsOf] = [Map.groupBy(links, place), Map.groupBy(proofs, place)]
  for (const a of answers) {
    const [ownLinks, ownProofs] = [linksOf.get(place(a)) ?? [], proofsOf.get(place(a)) ?? []]
    const facts: ChainControl['facts'] = {
      notRelevant: a.isNotRelevantForAll ? 'organisation' : a.isNotRelevant ? 'project' : null,
      // what was accepted, added or renewed after the change was chosen for the new words
      isChanged: a.recheckAt !== null && [...ownLinks.filter((l) => !l.isGone), ...ownProofs].some((x) => x.at < a.recheckAt!),
      requirements: ownLinks.map((l) => requirementOf(l, parts.get(l.id) ?? [], tests)),
      proofs: ownProofs.map(({ goodUntil, isThere }) => ({ goodUntil, isThere })),
    }
    out.get(a.projectId)!.set(a.demandId, { demandId: a.demandId, position: a.position, facts, ...standingOf(facts, today) })
  }
  return out
}

function requirementOf(link: LinkRow, parts: readonly Part[], tests: ReadonlyMap<string, ChainTest[]>): ChainRequirement {
  const found = parts.map((p) => tests.get(keyOf(p)) ?? [])
  const all = [...new Map(found.flat().map((t) => [t.caseId, t])).values()]
  return { linkId: link.id, isGone: link.isGone, isTested: parts.length > 0 && found.every((of) => of.length > 0), results: all.map((t) => t.result), tests: all }
}

/** The document `x` and its spec are not deleted. */
export const IS_LIVE_DOCUMENT = (tx: OrgTx) => tx.fragment`x.deleted_at is null and not exists (select 1 from specs s where s.org_id = x.org_id and s.id = x.spec_id and s.deleted_at is not null)`

/** Whether what the proof `p` names is there: its file, uploaded and checked, or its document. */
export const PROOF_IS_THERE = (tx: OrgTx) => tx.fragment`case p.kind
  when 'link' then true
  when 'document' then exists (select 1 from spec_documents x where x.org_id = p.org_id and x.id = p.document_id and ${IS_LIVE_DOCUMENT(tx)})
  else exists (select 1 from spec_attachments x where x.org_id = p.org_id and x.target_type = 'control_proof' and x.target_id = p.id and x.status = 'ready' and x.deleted_at is null) end`
