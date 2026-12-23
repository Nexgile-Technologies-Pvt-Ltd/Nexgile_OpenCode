/**
 * Which rules of the project's feature documents a test case checks (DBR-7, docs/specs/tests.md, "Cases and rules"): the rows
 * of `test_case_rules`. The agent proposes links, each with its reason, and a person accepts or declines them, many at once;
 * one that was declined or taken away is kept, so that it is not proposed again. A person links a rule at once.
 *
 * A link names the rule's row, so it stays when the rule gets other words or another place. While the rule is not in the text
 * of its document, or the document is deleted, the link is shown as gone, counts nowhere and waits for nobody.
 *
 * An accepted link counts where a criterion's cases do: what a change can touch (specs/impact/nexgile.ts), the test cases
 * connected to a feature (specs/feature-connected.ts) and what proves a control (specs/controls/chain.ts).
 *
 * Locks, always in this order: the feature documents, the cases, the links.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  TEST_RULE_LIMITS,
  testCaseKey,
  type CaseRules,
  type DecideTestRuleLinksResult,
  type FoundTestRules,
  type ProposedTestRuleLink,
  type TestRule,
  type TestRuleLinkList,
} from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../specs/activity.ts'
import { syncFeatureRules, syncProjectRules } from '../specs/feature-rules.ts'
import { pickRule } from '../specs/open-points/behaviour.ts'
import { checkableRules, type CheckableRule } from '../specs/rule-certainty.ts'
import { IS_THERE, RULE_OF, WITHOUT_RULE } from './rule-rows.ts'
import { clientRefOf, type TestsActor, type TestsEnv } from './service.ts'
import { uuidArray } from './store.ts'

/** The kill switch: no link is made, decided or shown; those there are count on. */
export const TEST_CASE_RULES_FLAG = 'specs.test_case_rules'

const L = TEST_RULE_LIMITS
const cut = (text: string, max: number) => {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`
}

// ── reading ─────────────────────────────────────────────────────────────────

interface LinkRow {
  id: string
  status: 'proposed' | 'accepted'
  reason: string
  createdAt: Date
  ruleId: string
  documentId: string
  feature: string
  featureName: string
  ref: string | null
  text: string
  gone: boolean
}
const LINK_COLUMNS = (tx: OrgTx) => tx.fragment`
  l.id, l.status, l.reason, l.created_at as "createdAt", l.rule_id as "ruleId", f.document_id as "documentId", d.title as feature, d.name as "featureName", f.ref, f.text, not (${IS_THERE(tx)}) as gone`

const ruleJson = (r: Pick<LinkRow, 'ruleId' | 'documentId' | 'feature' | 'featureName' | 'ref' | 'text' | 'gone'>): TestRule => ({
  id: r.ruleId,
  documentId: r.documentId,
  feature: r.feature,
  featureName: r.featureName,
  ref: r.ref,
  text: cut(r.text, L.textChars),
  gone: r.gone,
})
const linkJson = (r: LinkRow) => ({ id: r.id, status: r.status, rule: ruleJson(r), reason: r.reason || null, createdAt: r.createdAt.toISOString() })

/** The links of a case that are accepted or wait; the rules read up to the texts of their documents. */
export async function rulesOfCase(tx: OrgTx, caseId: string, at: Date): Promise<CaseRules> {
  const documents = await tx.named('tests.rule_documents_of_case')<{ id: string }>`
    select distinct f.document_id as id from test_case_rules l join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id
    where l.org_id = ${tx.orgId} and l.case_id = ${caseId} and l.status <> 'declined' order by 1`
  for (const { id } of documents) await syncFeatureRules(tx, id, at)
  const rows = await tx.named('tests.rules_of_case')<LinkRow>`
    select ${LINK_COLUMNS(tx)} from test_case_rules l ${RULE_OF(tx)}
    where l.org_id = ${tx.orgId} and l.case_id = ${caseId} and (l.status = 'accepted' or (l.status = 'proposed' and ${IS_THERE(tx)}))
    order by l.status, lower(d.title), d.id, f.position, f.id limit ${L.rulesPerCase}`
  return { items: rows.map(linkJson) }
}

/** What waits for a person in a project, by feature and rule, with how far its cases are linked. */
export async function ruleLinks(tx: OrgTx, projectId: string, documentId: string | null, at: Date): Promise<Omit<TestRuleLinkList, 'mayDecide'>> {
  await syncProjectRules(tx, projectId, at)
  const LIVE = tx.fragment`
    from test_case_rules l ${RULE_OF(tx)} join test_cases c on c.org_id = l.org_id and c.id = l.case_id and c.deleted_at is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and ${IS_THERE(tx)}`
  const rows = await tx.named('tests.rule_links')<LinkRow & { caseId: string; number: number; title: string; originKey: string | null }>`
    select ${LINK_COLUMNS(tx)}, c.id as "caseId", c.number, c.title,
      (select o.external_key from test_case_origins o where o.org_id = c.org_id and o.case_id = c.id) as "originKey"
    ${LIVE} and l.status = 'proposed' and (${documentId}::uuid is null or f.document_id = ${documentId}::uuid)
    order by lower(d.title), d.id, f.position, f.id, c.number limit ${L.listed}`
  const features = await tx.named('tests.rule_link_features')<TestRuleLinkList['features'][number]>`
    select d.id as "documentId", d.title, count(*) filter (where l.status = 'proposed')::int as proposed, count(*) filter (where l.status = 'accepted')::int as accepted
    ${LIVE} and l.status <> 'declined' group by d.id, d.title order by lower(d.title), d.id`
  const [cases] = await tx.named('tests.rule_link_cases')<{ cases: number; withoutRule: number }>`
    select count(*)::int as cases, count(*) filter (where ${WITHOUT_RULE(tx)})::int as "withoutRule"
    from test_cases c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null`
  const sum = (of: 'proposed' | 'accepted', which = features) => which.reduce((n, f) => n + f[of], 0)
  return {
    items: rows.map((r): ProposedTestRuleLink => ({ ...linkJson(r), case: { id: r.caseId, number: r.number, title: r.title, originKey: r.originKey } })),
    total: sum('proposed', documentId === null ? features : features.filter((f) => f.documentId === documentId)),
    features: features.slice(0, L.features),
    counts: { proposed: sum('proposed'), accepted: sum('accepted'), cases: cases!.cases, withoutRule: cases!.withoutRule },
  }
}

/** The rules of a project's features with all of the words in their text, their id or the title of their feature. */
export async function findRules(tx: OrgTx, projectId: string, q: string, at: Date): Promise<FoundTestRules> {
  await syncProjectRules(tx, projectId, at)
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 10)
  let has = tx.fragment``
  for (const word of words) {
    const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`
    has = tx.fragment`${has} and (f.text ilike ${like} or f.ref ilike ${like} or d.title ilike ${like})`
  }
  const rows = await tx.named('tests.rules_found')<Omit<LinkRow, 'id' | 'status' | 'reason' | 'createdAt'>>`
    select f.id as "ruleId", f.document_id as "documentId", d.title as feature, d.name as "featureName", f.ref, f.text, false as gone
    from feature_rules f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null and d.kind = 'feature'
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.gone_at is null ${has}
    order by lower(d.title), d.id, f.position, f.id limit ${L.found + 1}`
  return { items: rows.slice(0, L.found).map(ruleJson), isMore: rows.length > L.found }
}

// ── changing ────────────────────────────────────────────────────────────────

interface Changed {
  caseId: string
  /** The rule by its id, or by its first words when it has none. */
  rule: string
}
const HISTORY_CHARS = 200
const nameOf = (r: { ref: string | null; text: string }) => r.ref ?? cut(r.text, HISTORY_CHARS)

/** A line in the history of each case whose rules changed. */
async function writeHistory(tx: OrgTx, actor: TestsActor, projectId: string, changed: readonly Changed[], isLinked: boolean, at: Date): Promise<void> {
  if (changed.length === 0) return
  const rows = changed.map((c) => ({ id: Bun.randomUUIDv7(), case_id: c.caseId, rule: c.rule }))
  await tx.named('tests.rule_events')`
    insert into test_case_events (id, org_id, project_id, case_id, actor_user_id, source, source_ref, field, old, new, at)
    select r.id, ${tx.orgId}, ${projectId}, r.case_id, ${actor.userId}::uuid, ${actor.source}, ${clientRefOf(actor)}, 'rules',
      case when ${isLinked}::boolean then null else to_jsonb(r.rule) end, case when ${isLinked}::boolean then to_jsonb(r.rule) end, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, case_id uuid, rule text)`
}

const setStatus = (tx: OrgTx, actor: TestsActor, ids: readonly string[], status: 'accepted' | 'declined', at: Date) => tx.named('tests.rule_links_decide')`
  update test_case_rules set status = ${status}, decided_by = ${actor.userId}, decided_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`

/** Accepts or declines proposed links. One that somebody decided meanwhile, or whose case or rule is gone, is skipped. */
export async function decideRuleLinks(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, decision: 'accept' | 'decline', ids: readonly string[]): Promise<DecideTestRuleLinksResult> {
  const wanted = [...new Set(ids)]
  const at = new Date(env.now())
  await syncProjectRules(tx, projectId, at)
  const links = await tx.named('tests.rule_links_waiting')<{ id: string; caseId: string; ref: string | null; text: string }>`
    select l.id, l.case_id as "caseId", f.ref, f.text
    from test_case_rules l ${RULE_OF(tx)} join test_cases c on c.org_id = l.org_id and c.id = l.case_id and c.deleted_at is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.id = any(${uuidArray(wanted)}::uuid[]) and l.status = 'proposed' and ${IS_THERE(tx)}
    order by l.id for update of l`
  if (links.length > 0) {
    await setStatus(tx, actor, links.map((l) => l.id), decision === 'accept' ? 'accepted' : 'declined', at)
    if (decision === 'accept') await writeHistory(tx, actor, projectId, links.map((l) => ({ caseId: l.caseId, rule: nameOf(l) })), true, at)
    await recordSpecsEvent(tx, env, {
      projectId,
      verb: 'specs.test_case_rules.decided',
      objectType: 'spec_project',
      objectId: projectId,
      ...eventActor(actor),
      data: { projectId, decision, links: links.length },
      meta: actor.meta,
    })
  }
  return { decided: links.length, skipped: wanted.length - links.length }
}

interface CaseOf {
  id: string
  projectId: string
  number: number
}

async function lockCases(tx: OrgTx, which: SqlFragment): Promise<CaseOf[]> {
  return tx.named('tests.rule_cases_lock')<CaseOf>`
    select c.id, c.project_id as "projectId", c.number from test_cases c where c.org_id = ${tx.orgId} and c.deleted_at is null and ${which} order by c.id for no key update`
}

interface StoredLink {
  id: string
  caseId: string
  ruleId: string
  status: 'proposed' | 'accepted' | 'declined'
  there: boolean
}
const linksOf = (tx: OrgTx, caseIds: readonly string[]) => tx.named('tests.rule_links_of')<StoredLink>`
  select l.id, l.case_id as "caseId", l.rule_id as "ruleId", l.status, ${IS_THERE(tx)} as there from test_case_rules l ${RULE_OF(tx)}
  where l.org_id = ${tx.orgId} and l.case_id = any(${uuidArray(caseIds)}::uuid[])`
/** How many rules a case has, with those that wait. */
const countOf = (links: readonly StoredLink[], caseId: string) => links.filter((l) => l.caseId === caseId && l.status !== 'declined' && (l.there || l.status === 'accepted')).length

async function insertLinks(tx: OrgTx, actor: TestsActor, projectId: string, rows: ReadonlyArray<{ id: string; caseId: string; ruleId: string; reason: string }>, by: 'agent' | 'person', at: Date): Promise<void> {
  if (rows.length === 0) return
  const isDecided = by === 'person'
  await tx.named('tests.rule_links_insert')`
    insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, reason, source, created_by, decided_by, decided_at, created_at)
    select r.id, ${tx.orgId}, ${projectId}, r."caseId", r."ruleId", ${isDecided ? 'accepted' : 'proposed'}, r.reason, ${by}, ${actor.userId}::uuid, ${isDecided ? actor.userId : null}::uuid, ${isDecided ? at : null}::timestamptz, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, "caseId" uuid, "ruleId" uuid, reason text)`
}

function limitReached(): ApiError {
  return new ApiError('limit_reached', `A test case can be linked to ${L.rulesPerCase} rules.`, { details: { limit: 'rules_per_case', max: L.rulesPerCase } })
}

async function recordLink(tx: OrgTx, env: TestsEnv, actor: TestsActor, of: CaseOf, documentId: string, isLinked: boolean): Promise<void> {
  await recordSpecsEvent(tx, env, {
    projectId: of.projectId,
    verb: isLinked ? 'specs.test_case.rule_linked' : 'specs.test_case.rule_unlinked',
    objectType: 'test_case',
    objectId: of.id,
    ...eventActor(actor),
    data: { projectId: of.projectId, caseId: of.id, case: testCaseKey(of.number), documentId },
    meta: actor.meta,
  })
}

/** A person says that a case checks a rule; a link that waits or was declined is accepted. Doing it twice changes nothing. */
export async function linkRule(tx: OrgTx, env: TestsEnv, actor: TestsActor, caseId: string, ruleId: string): Promise<CaseRules> {
  const at = new Date(env.now())
  const [named] = await tx.named('tests.rule_document')<{ documentId: string }>`select document_id as "documentId" from feature_rules where org_id = ${tx.orgId} and id = ${ruleId}`
  if (named) await syncFeatureRules(tx, named.documentId, at)
  const [of] = await lockCases(tx, tx.fragment`c.id = ${caseId}`)
  if (!of) throw new ApiError('not_found')
  const [rule] = await tx.named('tests.rule_read')<{ documentId: string; ref: string | null; text: string }>`
    select f.document_id as "documentId", f.ref, f.text from feature_rules f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null and d.kind = 'feature'
    where f.org_id = ${tx.orgId} and f.id = ${ruleId} and f.project_id = ${of.projectId} and f.gone_at is null`
  if (!rule) throw new ApiError('validation_failed', 'The project has no such rule in the text of a feature.', { details: [{ path: 'params.ruleId', code: 'custom', message: 'is not a rule of the project' }] })
  const links = await linksOf(tx, [caseId])
  const same = links.find((l) => l.ruleId === ruleId)
  if (same?.status === 'accepted') return rulesOfCase(tx, caseId, at)
  if (same?.status !== 'proposed' && countOf(links, caseId) >= L.rulesPerCase) throw limitReached()
  if (same) await setStatus(tx, actor, [same.id], 'accepted', at)
  else await insertLinks(tx, actor, of.projectId, [{ id: Bun.randomUUIDv7(), caseId, ruleId, reason: '' }], 'person', at)
  await writeHistory(tx, actor, of.projectId, [{ caseId, rule: nameOf(rule) }], true, at)
  await recordLink(tx, env, actor, of, rule.documentId, true)
  return rulesOfCase(tx, caseId, at)
}

/** A person says that a case does not check a rule, whether the link waits or was accepted; the agent does not propose it again. */
export async function unlinkRule(tx: OrgTx, env: TestsEnv, actor: TestsActor, caseId: string, ruleId: string): Promise<CaseRules> {
  const at = new Date(env.now())
  const [of] = await lockCases(tx, tx.fragment`c.id = ${caseId}`)
  if (!of) throw new ApiError('not_found')
  const [link] = await tx.named('tests.rule_link_read')<{ id: string; status: 'proposed' | 'accepted'; documentId: string; ref: string | null; text: string }>`
    select l.id, l.status, f.document_id as "documentId", f.ref, f.text from test_case_rules l join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id
    where l.org_id = ${tx.orgId} and l.case_id = ${caseId} and l.rule_id = ${ruleId} and l.status <> 'declined'`
  if (!link) throw new ApiError('not_found')
  await setStatus(tx, actor, [link.id], 'declined', at)
  if (link.status === 'accepted') await writeHistory(tx, actor, of.projectId, [{ caseId, rule: nameOf(link) }], false, at)
  await recordLink(tx, env, actor, of, link.documentId, false)
  return rulesOfCase(tx, caseId, at)
}

// ── the agent ───────────────────────────────────────────────────────────────

/** A link as the agent names it: the case by its number, the rule by its id or its words. */
export interface NamedRuleLink {
  number: number
  documentId: string
  rule: string
  reason: string
}
export type RuleLinkProblem = 'case_not_found' | 'not_a_feature' | 'rule_not_found' | 'rule_repeated' | 'declined' | 'full'
export interface RuleLinkResult {
  /** `exists`: it is linked or proposed already. */
  result: 'added' | 'exists' | 'refused'
  problem: RuleLinkProblem | null
}

/** The agent proposes rules for cases; each link waits for a person. The caller checked who may do it. */
export async function proposeRuleLinks(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, named: readonly NamedRuleLink[]): Promise<RuleLinkResult[]> {
  const at = new Date(env.now())
  const features = new Map<string, CheckableRule[]>()
  for (const id of [...new Set(named.map((l) => l.documentId))].sort()) {
    const document = await syncFeatureRules(tx, id, at)
    if (document?.projectId === projectId) features.set(id, [])
  }
  for (const rule of await checkableRules(tx, projectId, [...features.keys()])) features.get(rule.documentId)!.push(rule)
  const cases = new Map((await lockCases(tx, tx.fragment`c.project_id = ${projectId} and c.number = any(${`{${[...new Set(named.map((l) => l.number))].join(',')}}`}::int[])`)).map((c) => [c.number, c]))
  const links = [...(await linksOf(tx, [...cases.values()].map((c) => c.id)))]
  const added: Array<{ id: string; caseId: string; ruleId: string; reason: string }> = []
  const results = named.map((l): RuleLinkResult => {
    const refused = (problem: RuleLinkProblem): RuleLinkResult => ({ result: 'refused', problem })
    const of = cases.get(l.number)
    if (!of) return refused('case_not_found')
    const rules = features.get(l.documentId)
    if (!rules) return refused('not_a_feature')
    const rule = pickRule(rules, l.rule)
    if ('problem' in rule) return refused(rule.problem === 'repeated' ? 'rule_repeated' : 'rule_not_found')
    const same = links.find((s) => s.caseId === of.id && s.ruleId === rule.id)
    if (same) return same.status === 'declined' ? refused('declined') : { result: 'exists', problem: null }
    if (countOf(links, of.id) >= L.rulesPerCase) return refused('full')
    const id = Bun.randomUUIDv7()
    links.push({ id, caseId: of.id, ruleId: rule.id, status: 'proposed', there: true })
    added.push({ id, caseId: of.id, ruleId: rule.id, reason: Array.from(l.reason).slice(0, L.reasonChars).join('') })
    return { result: 'added', problem: null }
  })
  if (added.length === 0) return results
  await insertLinks(tx, actor, projectId, added, 'agent', at)
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_case_rules.proposed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { projectId, links: added.length },
    meta: actor.meta,
  })
  return results
}

/** Whether the project has a test case that no rule is linked to, and a feature whose rules it could check. */
export async function hasCasesToLink(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('tests.cases_to_link')<{ yes: boolean }>`
    select exists (select 1 from test_cases c where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null and ${WITHOUT_RULE(tx)})
      and exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null) as yes`
  return row!.yes
}

/** How many links wait for a person in the project. */
export async function waitingRuleLinks(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('tests.rule_links_wait')<{ n: number }>`
    select count(*)::int as n from test_case_rules l ${RULE_OF(tx)} join test_cases c on c.org_id = l.org_id and c.id = l.case_id and c.deleted_at is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.status = 'proposed' and ${IS_THERE(tx)}`
  return row!.n
}
