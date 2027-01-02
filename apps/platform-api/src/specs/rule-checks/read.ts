/**
 * RUL-3: what the pages about checks of rules read: a person's queue, and for who sends rules the features with their
 * rules and people, the progress, and the rules with every answer.
 *
 * The caller has brought the rules up to their texts (`syncProjectRules`). Everything is of rules in the text of a live
 * feature; what waits is counted only while the rule is not confirmed in its present words. The order is that of the
 * Features page, then of the document.
 */
import type { OrgTx } from '@nexgile/db'
import {
  RULE_CHECK_LIMITS,
  type CheckedRule,
  type CheckedRuleList,
  type MyRuleChecks,
  type MyRuleChecksQuery,
  type RuleCheck,
  type RuleCheckAreas,
  type RuleCheckCounts,
  type RuleCheckProgress,
  type RuleCheckRulesQuery,
} from '@nexgile/platform-client'
import { countRules } from '@nexgile/spec-model/rule-certainty'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { projectPeople, type ProjectPerson, type SpecsProjectRef } from '../authz.ts'
import { arrangeFeatures, liveFeatures, type ArrangedFeature } from '../feature-tree.ts'
import { checkableRules, HOLDS, type CheckableRule } from '../rule-certainty.ts'
import { samplesToGrade } from '../rule-samples/store.ts'
import { verdictOf, type Said } from './settle.ts'
import { answeredBy, answersOf, checksById, checksOfRules, confirmersOf, countAnswered, mayAnswer, noCounts, waitingCounts, waitingFor, type AnswerRow, type CheckRow } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

const L = RULE_CHECK_LIMITS

interface Order {
  features: ArrangedFeature[]
  /** Where a feature is in the tree. */
  at: Map<string, number>
}

async function orderOf(tx: OrgTx, projectId: string): Promise<Order> {
  const features = arrangeFeatures(await liveFeatures(tx, projectId))
  return { features, at: new Map(features.map((f, i) => [f.id, i])) }
}

type Placed = { documentId: string; position: number; ruleId: string }
const compare = (order: Order, a: Placed, b: Placed) => (order.at.get(a.documentId) ?? Infinity) - (order.at.get(b.documentId) ?? Infinity) || a.position - b.position || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0)

const featureJson = (f: Pick<ArrangedFeature, 'id' | 'name' | 'title'>) => ({ id: f.id, name: f.name, title: f.title })
const person = (id: string | null, name: string | null) => (id === null ? null : { id, name })

const answerJson = (a: Omit<AnswerRow, 'checkId'>) => ({ state: a.state, at: a.at.toISOString(), wording: a.wording, right: a.right, codeWrong: a.codeWrong })

// ── a person's queue ────────────────────────────────────────────────────────

/** Whether the rule is another one than the check was sent for, or answered about. */
function changedSince(check: CheckRow, rule: CheckableRule): RuleCheck['changed'] {
  const from = check.wordingKey === rule.textKey || (check.state === 'corrected' && check.rightKey === rule.textKey) ? null : check.wording
  const code = check.evidenceKey !== rule.evidenceKey
  return from === null && !code ? null : { from, code }
}

/** Checks as their person sees them, in the order of the ids; one whose rule is gone is left out. */
export async function viewChecks(tx: OrgTx, projectId: string, checkIds: readonly string[]): Promise<RuleCheck[]> {
  const checks = await checksById(tx, checkIds)
  const documents = [...new Set([...checks.values()].map((c) => c.documentId))]
  const rules = await checkableRules(tx, projectId, documents)
  const features = new Map((await liveFeatures(tx, projectId)).map((f) => [f.id, f]))
  const proposed = [...checks.values()].flatMap((c) => (c.proposal && c.answeredAt === null ? [c.ruleId] : []))
  const confirmed = new Map((await confirmersOf(tx, proposed)).map((c) => [c.ruleId, c.at]))
  return checkIds.flatMap((id): RuleCheck[] => {
    const check = checks.get(id)
    const at = check ? rules.findIndex((r) => r.id === check.ruleId) : -1
    const rule = rules[at]
    const feature = check && features.get(check.documentId)
    if (!check || !rule || !feature) return []
    // the rules of a document stand together
    const near = (i: number) => (rules[i]?.documentId === rule.documentId ? rules[i]!.text : null)
    return [
      {
        id,
        rule: { id: rule.id, ref: rule.ref, text: rule.text, section: rule.section, heading: rule.heading },
        feature: featureJson(feature),
        before: near(at - 1),
        after: near(at + 1),
        concluded: rule.state === 'concluded' ? rule.reason : null,
        observed: rule.state === 'observed' ? rule.reason : null,
        code: rule.pieces,
        changed: changedSince(check, rule),
        sentBy: person(check.sentBy, check.sentByName),
        sentAt: check.sentAt.toISOString(),
        passedBy: person(check.passedBy, check.passedByName),
        proposal: check.proposal && { ...check.proposal, confirmedAt: (check.answeredAt ?? confirmed.get(check.ruleId))?.toISOString() ?? null },
        answer: check.state === 'waiting' || check.answeredAt === null || check.proposal ? null : answerJson({ state: check.state, wording: check.wording, right: check.rightText, codeWrong: check.codeWrong, at: check.answeredAt }),
        suggestion: check.suggestionId && check.suggestionStatus ? { id: check.suggestionId, status: check.suggestionStatus } : null,
        openPoint: check.openPoint,
      },
    ]
  })
}

export async function queueCounts(tx: OrgTx, projectId: string, userId: string): Promise<MyRuleChecks['counts']> {
  return { waiting: (await waitingFor(tx, projectId, userId)).length, answered: await countAnswered(tx, projectId, userId) }
}

const invalidCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor' }] })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** `mayGrade`: samples are switched on, and the person may answer: what waits for them there is named beside their own queue. */
export async function myChecks(tx: OrgTx, projectId: string, userId: string, query: z.output<typeof MyRuleChecksQuery>, { mayGrade, now }: { mayGrade: boolean; now: Date }): Promise<MyRuleChecks> {
  const [at, id] = query.cursor?.split('_') ?? []
  if (query.cursor !== undefined && (!at || Number.isNaN(Date.parse(at)) || !UUID.test(id ?? ''))) throw invalidCursor()
  const samples = mayGrade ? (await samplesToGrade(tx, projectId, userId, now)).slice(0, L.samplesNamed).map(({ id: sampleId, systemId, systemName, waiting, size }) => ({ sampleId, systemId, systemName, waiting, size })) : []
  if (query.show === 'waiting') {
    const [waiting, order, answered] = [await waitingFor(tx, projectId, userId), await orderOf(tx, projectId), await countAnswered(tx, projectId, userId)]
    const front = (check: { id: string }) => (check.id === query.first ? 0 : 1)
    const page = waiting.sort((a, b) => front(a) - front(b) || compare(order, a, b)).slice(0, query.limit)
    return { items: await viewChecks(tx, projectId, page.map((c) => c.id)), nextCursor: null, counts: { waiting: waiting.length, answered }, samples }
  }
  const rows = await answeredBy(tx, projectId, userId, at && id ? { at: new Date(at), id } : null, query.limit + 1)
  const page = rows.slice(0, query.limit)
  const last = page.at(-1)
  return {
    items: await viewChecks(tx, projectId, page.map((r) => r.id)),
    nextCursor: rows.length > query.limit && last ? `${last.at.toISOString()}_${last.id}` : null,
    counts: await queueCounts(tx, projectId, userId),
    samples,
  }
}

// ── who sends ───────────────────────────────────────────────────────────────

/** RPO-12: the people behind the owners of each document's code, those with the most of it first (code-owners/service.ts); none while its switch is off. */
export type CodeOwnersOfDocuments = (people: ReadonlyMap<string, ProjectPerson>) => Promise<ReadonlyMap<string, readonly string[]>>
/** Owning a feature's code says less than an answer about one of its rules, and more than the approval of a spec that changed it. */
const OWNS_CODE = 4

/** Who may know the rules of each feature, the likeliest first: their answers and confirmations there, then owners of its code, reviews and approvals of specs that changed it, and decisions on its suggestions (once: "Accept all" on a new document decides one for each section). */
async function proposedPeople(tx: OrgTx, projectId: string, people: ReadonlyMap<string, ProjectPerson>, owners: ReadonlyMap<string, readonly string[]>): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.rule_checks.proposed')<{ documentId: string; userId: string; score: number }>`
    select x.document_id as "documentId", x.user_id as "userId", sum(x.score)::int as score from (
      select c.document_id, a.answered_by as user_id, 5 as score from rule_check_answers a join rule_checks c on c.org_id = a.org_id and c.id = a.check_id
        where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.state in ('confirmed', 'corrected', 'rejected')
      union all select r.document_id, r.confirmed_by, 5 from feature_rules r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.gone_at is null
      union all select l.document_id, v.user_id, 3 from spec_feature_links l join spec_phase_approvals v on v.org_id = l.org_id and v.spec_id = l.spec_id and v.withdrawn_at is null
        where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      union all select l.document_id, asked.id, 2 from spec_feature_links l join spec_review_requests q on q.org_id = l.org_id and q.spec_id = l.spec_id cross join lateral unnest(q.requested_of) as asked(id)
        where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
      union all select distinct s.document_id, s.decided_by, 1 from spec_suggestions s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.kind = 'feature'
        where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.status in ('accepted', 'rejected')
    ) x where x.user_id is not null group by 1, 2 order by 1, 3 desc, 2`
  const scores = new Map<string, Map<string, number>>()
  const add = (documentId: string, userId: string, score: number) => {
    if (!mayAnswer(people.get(userId))) return
    let of = scores.get(documentId)
    if (!of) scores.set(documentId, (of = new Map()))
    of.set(userId, (of.get(userId) ?? 0) + score)
  }
  // the owners first: of two with the same score the one with more of the code
  for (const [documentId, ids] of owners) for (const id of ids) add(documentId, id, OWNS_CODE)
  for (const r of rows) add(r.documentId, r.userId, r.score)
  return new Map([...scores].map(([id, of]) => [id, [...of].sort((a, b) => b[1] - a[1]).slice(0, L.proposed).map(([userId]) => userId)]))
}

/** The features with their rules and who may know them, and everybody rules can be sent to. */
export async function sendableAreas(tx: OrgTx, project: SpecsProjectRef, ownersOf: CodeOwnersOfDocuments): Promise<RuleCheckAreas> {
  const [order, rules, checks, everybody] = [await orderOf(tx, project.id), await checkableRules(tx, project.id), await lightChecks(tx, project.id), await projectPeople(tx, project)]
  const people = [...everybody.values()].filter(mayAnswer)
  const proposed = await proposedPeople(tx, project.id, everybody, await ownersOf(everybody))
  const waiting = await waitingCounts(tx, people.map((p) => p.id))
  const states = new Map<string, CheckableRule['state'][]>()
  for (const r of rules) states.set(r.documentId, [...(states.get(r.documentId) ?? []), r.state])
  const asked = new Map<string, Set<string>>()
  for (const c of checks) if (waits(c)) asked.set(c.documentId, (asked.get(c.documentId) ?? new Set()).add(c.ruleId))
  return {
    areas: order.features.map((f) => ({ feature: featureJson(f), parentId: f.treeParentId, level: f.level, counts: countRules(states.get(f.id) ?? []), waiting: asked.get(f.id)?.size ?? 0, proposed: proposed.get(f.id) ?? [] })),
    people: people.map((p) => ({ id: p.id, name: p.name, role: p.role, waiting: waiting.get(p.id) ?? 0 })).sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1)),
  }
}

/** A check with what the numbers need of its rule. */
interface LightCheck extends Said, Placed {
  expertName: string | null
  sentBy: string | null
  textKey: string
  confirmedKey: string | null
  confirmedBy: string | null
  confirmedExpert: string | null
  suggestionStatus: CheckRow['suggestionStatus']
  /** Its answer went into an open point, and that is decided or dismissed. */
  settled: boolean
  /** RUL-7: the agent proposes other words for the rule, and nobody has decided yet. */
  proposed: boolean
}

const lightChecks = (tx: OrgTx, projectId: string) => tx.named('specs.rule_checks.light')<LightCheck>`
  select c.document_id as "documentId", c.rule_id as "ruleId", c.expert_user_id as "expertId", c.expert_key as "expertKey", coalesce(c.expert_name, left(u.display_name, 200)) as "expertName", c.state, c.needed, c.wording_key as "wordingKey", c.right_key as "rightKey",
         c.sent_by as "sentBy", r.position, r.text_key as "textKey", r.confirmed_key as "confirmedKey", r.confirmed_by as "confirmedBy", r.confirmed_expert as "confirmedExpert", s.status as "suggestionStatus",
         coalesce(o.state not in ('proposed', 'open'), false) as settled,
         exists (select 1 from spec_suggestions p where p.org_id = c.org_id and p.id = c.proposal_id and p.status = 'pending') as proposed
  from rule_checks c
  join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id and r.gone_at is null and ${HOLDS(tx, tx.fragment`r`)}
  join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null and d.retired_at is null and d.kind = 'feature'
  left join users u on u.id = c.expert_user_id
  left join spec_suggestions s on s.org_id = c.org_id and s.id = c.suggestion_id
  left join open_points o on o.org_id = c.org_id and o.id = c.open_point_id
  where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by c.created_at, c.id`

const isConfirmed = (c: Pick<LightCheck, 'confirmedKey' | 'textKey'>) => c.confirmedKey === c.textKey
/** A rule that others confirmed waits for nobody any more, unless the agent proposes something else. */
const waits = (c: LightCheck) => c.proposed || (c.state === 'waiting' && !isConfirmed(c))

/** An answer about words that somebody changed since. It asks nothing of anybody while it waits as a correction or its open point was decided. */
const ofOtherWords = (rule: LightCheck, c: LightCheck) =>
  c.state !== 'waiting' && !waits(c) && !c.settled && c.suggestionStatus !== 'pending' && c.wordingKey !== rule.textKey && c.rightKey !== rule.textKey

interface AskedRule extends Placed {
  checks: LightCheck[]
  confirmed: boolean
  waiting: boolean
  nobody: boolean
  wrong: boolean
  disagree: boolean
}

/** The rules somebody was asked about, with what the sender has to know of each. */
async function askedRules(tx: OrgTx, projectId: string, by: 'me' | 'everyone', userId: string): Promise<AskedRule[]> {
  const byRule = new Map<string, LightCheck[]>()
  for (const c of await lightChecks(tx, projectId)) byRule.set(c.ruleId, [...(byRule.get(c.ruleId) ?? []), c])
  return [...byRule.values()].flatMap((checks): AskedRule[] => {
    if (by === 'me' && !checks.some((c) => c.sentBy === userId)) return []
    const rule = checks[0]!
    const verdict = verdictOf(rule, checks)
    const confirmed = isConfirmed(rule)
    // their open point is decided: nobody has to do anything until somebody answers anew
    const settled = [...verdict.right, ...verdict.wrong].every((c) => c.settled)
    return [
      {
        documentId: rule.documentId,
        ruleId: rule.ruleId,
        position: rule.position,
        checks,
        confirmed,
        waiting: checks.some(waits),
        // too few said right, and everybody else who was asked cannot say, or spoke of words that the rule no longer has
        nobody: !confirmed && !verdict.enough && checks.every((c) => c.state === 'unknown' || c.state === 'not_mine' || verdict.right.includes(c) || ofOtherWords(rule, c)),
        // nobody said what is right, or what they said is not waiting in the document
        wrong: !confirmed && !settled && verdict.wrong.length > 0 && !verdict.wrong.some((c) => c.suggestionStatus === 'pending'),
        disagree: verdict.disagree && !settled,
      },
    ]
  })
}

/** How far the experts are with the rules of these features: the same rules that the page of the checks counts. */
export async function askedAbout(tx: OrgTx, projectId: string, documentIds: ReadonlySet<string>): Promise<{ asked: number; confirmed: number; waiting: number; toRead: number }> {
  const rules = (await askedRules(tx, projectId, 'everyone', '')).filter((r) => documentIds.has(r.documentId))
  const count = (is: (r: AskedRule) => boolean) => rules.filter(is).length
  return { asked: rules.length, confirmed: count((r) => r.confirmed), waiting: count((r) => r.waiting), toRead: count((r) => r.nobody || r.wrong || r.disagree) }
}

function add(counts: RuleCheckCounts, c: LightCheck): void {
  if (waits(c)) counts.waiting++
  else if (c.state !== 'waiting') counts[c.state]++
}

export async function progressOf(tx: OrgTx, project: SpecsProjectRef, userId: string, by: 'me' | 'everyone'): Promise<RuleCheckProgress> {
  const [rules, order, people] = [await askedRules(tx, project.id, by, userId), await orderOf(tx, project.id), await projectPeople(tx, project)]
  const all = noCounts()
  const byPerson = new Map<string | null, { id: string | null; name: string | null; isOutside: boolean; counts: RuleCheckCounts }>()
  const byArea = new Map<string, { rules: number; confirmed: number; counts: RuleCheckCounts }>()
  for (const rule of rules) {
    const area = byArea.get(rule.documentId) ?? { rules: 0, confirmed: 0, counts: noCounts() }
    byArea.set(rule.documentId, area)
    area.rules++
    if (rule.confirmed) area.confirmed++
    for (const c of rule.checks) {
      const key = c.expertKey === null ? c.expertId : `outside ${c.expertKey}`
      const who = byPerson.get(key) ?? { id: c.expertId, name: c.expertName, isOutside: c.expertKey !== null, counts: noCounts() }
      byPerson.set(key, who)
      for (const counts of [all, area.counts, who.counts]) add(counts, c)
    }
  }
  const count = (is: (r: AskedRule) => boolean) => rules.filter(is).length
  return {
    rules: rules.length,
    confirmed: count((r) => r.confirmed),
    counts: all,
    people: [...byPerson.values()]
      .map(({ id, name, isOutside, counts }) => ({ id, name, active: id !== null && mayAnswer(people.get(id)), ...(isOutside ? { isOutside } : {}), counts }))
      .sort((a, b) => b.counts.waiting - a.counts.waiting || compareNames(a.name, b.name) || ((a.id ?? '') < (b.id ?? '') ? -1 : 1)),
    areas: order.features.flatMap((f) => (byArea.has(f.id) ? [{ feature: featureJson(f), ...byArea.get(f.id)! }] : [])),
    attention: { nobody: count((r) => r.nobody), wrong: count((r) => r.wrong), disagree: count((r) => r.disagree) },
  }
}

export async function rulesList(tx: OrgTx, project: SpecsProjectRef, userId: string, query: z.output<typeof RuleCheckRulesQuery>): Promise<CheckedRuleList> {
  const [asked, order, people] = [await askedRules(tx, project.id, query.by, userId), await orderOf(tx, project.id), await projectPeople(tx, project)]
  const personId = query.personId === 'deleted' ? null : query.personId
  const list = asked
    .filter((r) => (query.show === 'all' || r[query.show]) && (query.documentId === undefined || r.documentId === query.documentId))
    // who waits, when it is asked what waits for somebody
    .filter((r) => personId === undefined || r.checks.some((c) => c.expertId === personId && c.expertKey === null && (query.show !== 'waiting' || waits(c))))
    .sort((a, b) => compare(order, a, b))
  let from = 0
  if (query.cursor !== undefined) {
    const [documentId, position, ruleId] = query.cursor.split('_')
    if (!UUID.test(documentId ?? '') || !UUID.test(ruleId ?? '') || !/^\d{1,9}$/.test(position ?? '')) throw invalidCursor()
    const after: Placed = { documentId: documentId!, position: Number(position), ruleId: ruleId! }
    const next = list.findIndex((r) => compare(order, r, after) > 0)
    from = next < 0 ? list.length : next
  }
  const page = list.slice(from, from + query.limit)
  const last = page.at(-1)
  const checks = await checksOfRules(tx, page.map((r) => r.ruleId))
  const answers = await answersOf(tx, checks.map((c) => c.id), L.answersShown)
  const texts = new Map((await checkableRules(tx, project.id, [...new Set(page.map((r) => r.documentId))])).map((r) => [r.id, r]))
  const features = new Map(order.features.map((f) => [f.id, f]))
  return {
    items: page.flatMap((r): CheckedRule[] => {
      const rule = texts.get(r.ruleId)
      const feature = features.get(r.documentId)
      if (!rule || !feature) return []
      const mine = checks.filter((c) => c.ruleId === r.ruleId)
      const waiting = new Set(r.checks.filter(waits).map((c) => c.expertKey ?? c.expertId))
      return [
        {
          rule: { id: rule.id, ref: rule.ref, text: rule.text },
          feature: featureJson(feature),
          confirmed: r.confirmed,
          needed: Math.max(...mine.map((c) => c.needed)),
          openPoint: (mine.find((c) => c.openPointWaits) ?? mine.find((c) => c.openPoint !== null))?.openPoint ?? null,
          pointDecided: mine.some((c) => c.openPoint !== null) && !mine.some((c) => c.openPointWaits),
          checks: mine.slice(0, 200).map((c) => ({
            id: c.id,
            person: person(c.expertId, c.expertName),
            ...(c.expertKey === null ? {} : { outside: { name: c.expertName!, broughtBy: c.broughtBy } }),
            active: c.expertId !== null && mayAnswer(people.get(c.expertId)),
            state: c.state,
            waits: waiting.has(c.expertKey ?? c.expertId),
            sentAt: c.sentAt.toISOString(),
            earlierWording: c.state !== 'waiting' && c.wordingKey !== rule.textKey && c.rightKey !== rule.textKey,
            passedBy: person(c.passedBy, c.passedByName),
            suggestionId: c.suggestionId,
            answers: (answers.get(c.id) ?? []).map(answerJson),
          })),
        },
      ]
    }),
    nextCursor: from + query.limit < list.length && last ? `${last.documentId}_${last.position}_${last.ruleId}` : null,
    total: list.length,
  }
}
