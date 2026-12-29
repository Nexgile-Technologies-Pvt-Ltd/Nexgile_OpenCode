/**
 * RUL-4: what is stored of a rule that looks wrong, read together (docs/specs/open-points.md, A rule that looks wrong):
 * the point (`open_points`, kind `behaviour`, migration 0259), the rule as its document has it now, the lines of code it
 * rests on, and the bug of a rule that is to be fixed. Apart from the changes (behaviour.ts), so that the list of points
 * and the list of a feature's rules read them without a cycle.
 *
 * **Unchanged.** A decision holds while every piece of code it was taken with says the same: the piece's words without
 * spaces, wherever its lines stand by now (`evidenceKeys`). Of a rule without lines of code it holds while the rule has the
 * same words. What was decided once is not asked again until then, and a fix waits until the code is another one.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, testBugKey, testBugTitle, type FeatureRuleDecision, type OpenPointBug, type OpenPointState, type RequirementSourceCode, type RuleFixStage, type RuleVerdict, type TestBugStatus } from '@nexgile/platform-client'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { rulesOfNow, wordingKey, type RuleOfNow } from '../rule-certainty.ts'
import { codeOf } from '../rule-evidence/rows.ts'

const EVIDENCE_KEYS_MAX = 50
const ids = (values: readonly string[]) => ({ v: [...new Set(values)] })
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** What a point keeps of its rule. */
export interface RuleOfPoint {
  ruleId: string | null
  ruleRef: string | null
  ruleText: string | null
  ruleKey: string | null
  evidenceKeys: string[] | null
  verdict: RuleVerdict | null
  /** Of a decided one: what is right, or the rule's words. */
  decision: string | null
  bugId: string | null
  wordingStatus: string | null
}

/** Lines of code by what they say, wherever they stand. */
export const saysKey = (text: string): string => sha256Hex(codeSigns(text))

/** What each piece of code says now, as a decision about its rule is compared with it. */
export function evidenceKeys(code: readonly RequirementSourceCode[]): string[] {
  const keys = code.map((c) => {
    if (c.state === 'gone') return sha256Hex(`gone\n${c.repository}\n${c.path}\n${codeSigns(c.text ?? '')}`)
    const says = c.now?.text ?? c.text ?? ''
    // lines that nobody has read yet are known by their place
    return codeSigns(says) ? saysKey(says) : sha256Hex(`${c.repository}\n${c.path}\n${c.lineFrom}-${c.lineTo}`)
  })
  return [...new Set(keys)].sort().slice(0, EVIDENCE_KEYS_MAX)
}

/** The lines of code that rules rest on now, by the rule's id: those that turned out to be other lines are left out. */
export async function evidenceOf(tx: OrgTx, rules: readonly RuleOfNow[]): Promise<Map<string, RequirementSourceCode[]>> {
  const out = new Map<string, RequirementSourceCode[]>()
  const placed = rules.filter((r) => r.anchor !== null && !r.gone)
  if (placed.length === 0) return out
  const rows = await tx.named('specs.open_points.rule_evidence')<{ id: string; documentId: string; anchor: string }>`
    select id, document_id as "documentId", anchor from requirement_sources
    where org_id = ${tx.orgId} and kind = 'code' and removed_at is null and activated_at is not null and anchor_gone_at is null
      and document_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(placed.map((r) => r.documentId))}::jsonb) -> 'v')))
      and anchor = any(array(select value from jsonb_array_elements_text((${ids(placed.map((r) => r.anchor!))}::jsonb) -> 'v')))
    order by created_at, id`
  const code = await codeOf(tx, rows.map((r) => r.id))
  for (const rule of placed) {
    const mine = rows.flatMap((r) => (r.documentId === rule.documentId && r.anchor === rule.anchor ? (code.get(r.id) ?? []) : [])).filter((c) => c.state !== 'wrong')
    if (mine.length > 0) out.set(rule.id, mine)
  }
  return out
}

/** Whether what the point was made or decided about is as it was: its lines of code, or without any the rule's words. */
export function isUnchanged(point: Pick<RuleOfPoint, 'ruleKey' | 'evidenceKeys'>, rule: Pick<RuleOfNow, 'textKey'>, now: readonly string[]): boolean {
  const then = point.evidenceKeys ?? []
  return then.length > 0 ? then.every((k) => now.includes(k)) : point.ruleKey === rule.textKey
}

/** Whether a rule that was to stay is another one by now: its code (`isUnchanged`), or its words. An exchanged word that means the same is none: the point gets the new words with the rule. */
export const isOtherSinceKept = (point: Pick<RuleOfPoint, 'ruleKey' | 'evidenceKeys'>, rule: Pick<RuleOfNow, 'textKey'>, now: readonly string[]): boolean => !isUnchanged(point, rule, now) || point.ruleKey !== rule.textKey

/** Whether the rule was given other words since its lines of code were named: nothing shows that the code does what it says now. */
export const isAheadOfCode = (code: readonly Pick<RequirementSourceCode, 'earlier'>[]): boolean => code.length > 0 && code.every((c) => c.earlier === true)

// ── the bug of a fix ────────────────────────────────────────────────────────

/** The bugs that are there still, by their id. */
export async function bugsOf(tx: OrgTx, bugIds: readonly string[]): Promise<Map<string, OpenPointBug>> {
  if (bugIds.length === 0) return new Map()
  const rows = await tx.named('specs.open_points.bugs')<{ id: string; number: number; title: string; description: string; status: TestBugStatus }>`
    select id, number, title, left(description, 1000) as description, status from test_bugs
    where org_id = ${tx.orgId} and deleted_at is null and id = any(array(select value::uuid from jsonb_array_elements_text((${ids(bugIds)}::jsonb) -> 'v')))`
  const items = await tx.named('specs.open_points.bug_items')<{ bugId: string; id: string; key: string }>`
    select l.bug_id as "bugId", w.id, p.key || '-' || w.number as key
    from test_bug_work_items l join work_items w on w.org_id = l.org_id and w.id = l.work_item_id join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where l.org_id = ${tx.orgId} and l.bug_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(rows.map((r) => r.id))}::jsonb) -> 'v')))
    order by l.linked_at, w.id`
  return new Map(
    rows.map((b) => [b.id, { id: b.id, number: b.number, key: testBugKey(b.number), title: testBugTitle(b), status: b.status, workItems: items.flatMap((i) => (i.bugId === b.id ? [{ id: i.id, key: i.key }] : [])).slice(0, 20) }]),
  )
}

/** What a rule that is to be fixed waits for. `rule`: null once its row is gone. */
export function stageOf(point: RuleOfPoint, rule: Pick<RuleOfNow, 'textKey' | 'gone'> | null, evidence: readonly string[], bug: Pick<OpenPointBug, 'status'> | null): RuleFixStage {
  const there = rule !== null && !rule.gone
  // the text can say what is right before the code does it: that alone ends nothing while the bug is open or was declined
  if (bug?.status === 'declined') return 'declined'
  if (bug && bug.status !== 'resolved') return 'bug'
  // resolved, or without a bug: what counts is whether the code is another one
  const then = point.evidenceKeys ?? []
  const changed = there && then.length > 0 && !isUnchanged(point, rule, evidence)
  if (!there) return 'done'
  if (point.decision !== null && rule.textKey === wordingKey(point.decision)) {
    // the rule said it already when this was decided: only other code tells that it is done
    const waits = rule.textKey === point.ruleKey && then.length > 0 && !changed
    return waits ? (bug ? 'code' : 'no_bug') : 'done'
  }
  if (rule.textKey !== point.ruleKey && (bug !== null || changed || then.length === 0)) return 'done'
  if (!bug && !changed) return 'no_bug'
  if (bug && then.length > 0 && !changed) return 'code'
  return point.wordingStatus === 'pending' ? 'suggested' : 'wording'
}

// ── the marks beside a feature's rules ──────────────────────────────────────

interface MarkRow extends RuleOfPoint {
  ruleId: string
  number: number
  state: OpenPointState
  reason: string | null
  byName: string | null
  at: Date | null
}

/**
 * What the lists and the text of features say beside their rules, by the rule's id (the documents read up to their text by the
 * caller): the newest point about each that is open or decided. One that an agent proposed says nothing before a person
 * took it over, and nor does a fix that is done.
 */
export async function ruleDecisions(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, FeatureRuleDecision>> {
  const points = await tx.named('specs.open_points.of_feature')<MarkRow>`
    select distinct on (p.rule_id) p.rule_id as "ruleId", p.number, p.state, p.rule_ref as "ruleRef", p.rule_text as "ruleText", p.rule_key as "ruleKey", p.evidence_keys as "evidenceKeys", p.verdict,
           p.decision, p.bug_id as "bugId", s.status as "wordingStatus", p.reason, left(u.display_name, 200) as "byName", p.decided_at as at
    from open_points p join feature_rules r on r.org_id = p.org_id and r.id = p.rule_id
      left join spec_suggestions s on s.org_id = p.org_id and s.id = p.wording_suggestion_id left join users u on u.id = p.decided_by
    where p.org_id = ${tx.orgId} and p.kind = 'behaviour' and p.state in ('open', 'decided') and r.document_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(documentIds)}::jsonb) -> 'v'))) and r.gone_at is null
    order by p.rule_id, p.number desc`
  const out = new Map<string, FeatureRuleDecision>()
  if (points.length === 0) return out
  const rules = await rulesOfNow(tx, points.map((p) => p.ruleId))
  const evidence = await evidenceOf(tx, [...rules.values()])
  const bugs = await bugsOf(tx, points.flatMap((p) => (p.verdict === 'fix' && p.bugId ? [p.bugId] : [])))
  for (const p of points) {
    const rule = rules.get(p.ruleId)
    if (!rule) continue
    const now = evidenceKeys(evidence.get(p.ruleId) ?? [])
    const bug = (p.bugId && bugs.get(p.bugId)) || null
    const stage = p.verdict === 'fix' ? stageOf(p, rule, now, bug) : null
    if (stage === 'done') continue
    out.set(p.ruleId, {
      point: p.number,
      verdict: p.verdict,
      reason: p.reason,
      byName: p.byName,
      at: p.at ? new Date(p.at).toISOString() : null,
      changed: p.verdict === 'keep' && isOtherSinceKept(p, rule, now),
      right: p.verdict === 'fix' ? p.decision : null,
      stage,
      bug: p.verdict === 'fix' ? (bug?.number ?? null) : null,
    })
  }
  return out
}

/** The newest point about a rule, whatever became of it, and whether the rule and its code are as they were then. */
export async function pointOfRule(tx: OrgTx, rule: RuleOfNow, evidence: readonly string[]): Promise<{ id: string; number: number; state: OpenPointState; verdict: RuleVerdict | null; asBefore: boolean } | null> {
  const [p] = await tx.named('specs.open_points.of_rule')<{ id: string; number: number; state: OpenPointState; verdict: RuleVerdict | null; ruleKey: string; evidenceKeys: string[] }>`
    select id, number, state, verdict, rule_key as "ruleKey", evidence_keys as "evidenceKeys" from open_points where org_id = ${tx.orgId} and rule_id = ${rule.id} order by number desc limit 1`
  return p ? { id: p.id, number: p.number, state: p.state, verdict: p.verdict, asBefore: isUnchanged(p, rule, evidence) } : null
}

/** Pieces of code a point shows of its rule. */
export const shownEvidence = (code: readonly RequirementSourceCode[] | undefined): RequirementSourceCode[] => (code ?? []).slice(0, OPEN_POINT_LIMITS.ruleEvidence)
