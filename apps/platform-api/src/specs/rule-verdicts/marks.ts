/**
 * OLD-3: what the last check says of the rules that stand in the documents: the mark at a rule, and the numbers of the project
 * (old-system). A check is of the words and of the lines that a rule had then: with others it says so, or counts for nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SYSTEM_LIMITS, type RuleCodeCheck } from '@nexgile/platform-client'
import { wordingKey } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import { codeKey, decidingLines, lastVerdict, rulesWithCode, type RuleWithCode } from './evidence.ts'
import type { StoredVersion, VerdictState } from './store.ts'

interface Outcome {
  runId: string
  wordingKey: string
  beforeKey: string
  codeKey: string
  state: VerdictState
  reason: string | null
  checkedAt: Date | null
  commit: string | null
  /** The words that an agent wrote wait in the document as a suggestion. */
  suggested: boolean
  /** The open point that asks about it, while it waits for somebody. */
  point: number | null
  hasPoint: boolean
  /** The last words as they were read; null when nobody asked for texts, unless they wait as a suggestion. */
  text: string | null
  /** All of them, null as well when nobody asked. */
  versions: StoredVersion[] | null
}

/** What was said of rules with these wordings, now or first, the last one first; without those that an agent has still to read. */
const outcomesOf = (tx: OrgTx, projectId: string, keys: readonly string[], versions: boolean): Promise<Outcome[]> => {
  const wanted = tx.fragment`any(${`{${[...new Set(keys)].join(',')}}`}::text[])`
  return tx.named('specs.rule_verdicts.outcomes')<Outcome>`
    select v.run_id as "runId", v.wording_key as "wordingKey", v.before_key as "beforeKey", v.code_key as "codeKey", v.state, v.reason, v.checked_at as "checkedAt", v.commit_sha as commit, coalesce(s.status = 'pending', false) as suggested, p.number as point, v.point_id is not null as "hasPoint",
      case when ${versions} or s.id is not null then v.rule_text end as text, case when ${versions} then v.versions end as versions
    from rule_verdicts v left join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and s.status in ('pending', 'outdated')
      left join open_points p on p.org_id = v.org_id and p.id = v.point_id and p.state in ('proposed', 'open')
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and (v.wording_key = ${wanted} or v.before_key = ${wanted}) and (v.checked_at is not null or v.state in ('person', 'decided', 'skipped'))
    order by coalesce(v.decided_at, v.checked_at, v.updated_at) desc, v.id desc`
}

interface Marked {
  rule: RuleWithCode
  hasCode: boolean
  last: { row: Outcome; isSame: boolean } | null
}

async function marked(tx: OrgTx, projectId: string, documentIds: readonly string[], versions: boolean, read?: readonly RuleWithCode[]): Promise<Marked[]> {
  const wanted = new Set(documentIds)
  const rules = documentIds.length === 0 ? [] : (read?.filter((r) => wanted.has(r.documentId)) ?? (await rulesWithCode(tx, projectId, documentIds)))
  const known = new Map<string, Outcome[]>()
  for (const o of rules.length === 0 ? [] : await outcomesOf(tx, projectId, rules.map((r) => r.textKey), versions)) for (const key of new Set([o.wordingKey, o.beforeKey])) known.set(key, [...(known.get(key) ?? []), o])
  return rules.map((rule) => {
    const lines = decidingLines(rule.evidence)
    return { rule, hasCode: lines.length > 0, last: known.has(rule.textKey) ? lastVerdict(known.get(rule.textKey)!, { textKey: rule.textKey, key: codeKey(lines) }) : null }
  })
}

/** What the last check says of each rule in the text of a feature, by the rule's id. */
export async function codeChecksOf(tx: OrgTx, projectId: string, documentId: string): Promise<Map<string, RuleCodeCheck>> {
  return new Map(
    (await marked(tx, projectId, [documentId], true)).flatMap(({ rule, last }): Array<[string, RuleCodeCheck]> => {
      if (!last) return []
      const { row } = last
      // of the texts that it had, the one that stands in the document, in the words that were read: a word can have been exchanged since (OLD-6)
      const had = wordingKey(row.wordingKey === rule.textKey ? row.text! : row.versions![0]!.text)
      const read = row.versions!.findLast((v) => v.verdict !== null && wordingKey(v.text) === had)
      if (!read) return []
      const suggested = row.suggested && row.wordingKey !== rule.textKey
      const chosen = row.state === 'decided' && last.isSame && (suggested || row.wordingKey === rule.textKey)
      return [[rule.id, { verdict: read.verdict!, says: read.says, why: read.why, at: read.at ?? row.checkedAt!.toISOString(), commit: row.commit, codeChanged: !last.isSame, suggested, chosen, point: row.point }]]
    }),
  )
}

/** The rules in the text of some features by what came of their check. */
export interface CodeCheckCounts {
  /** Those with lines of code: the others cannot be checked (`noCode`). */
  withCode: number
  /** The code bears them out; of them those that an agent wrote again. */
  agree: number
  again: number
  /** The document says something else than the code: new words, which the code bears out or a person chose, wait there. In which runs, as below, and in which documents. */
  toAccept: number
  toAcceptIn: Array<{ runId: string; rules: number; documentIds: string[] }>
  /** A person has to say something, and in which runs, the one with the last check first. */
  person: number
  personIn: Array<{ runId: string; rules: number }>
  /** A person did. */
  decided: number
  /** Agents may not read their code: a repository that whoever ran it may not open, or `.nexgileignore`. */
  hidden: number
  /** Nobody checked them as they are, with their code of now. */
  left: number
  /** Those without lines of code, which are in no other number here. */
  noCode: number
  /** Those whose lines of code are named for words they have no longer, in no other number either; and the first of them. */
  reworded: number
  rewordedFirst: Array<{ documentId: string; anchor: string }>
}

/**
 * `agrees`: the code bears the rule out. `to_accept`: it does not, and new words wait in the document; what the rule says there stays what it
 * says until somebody accepts them. `decided`: a person said something. `waits`: for a person. `hidden`: agents may not read its code.
 */
export type CodeCheckStand = 'agrees' | 'to_accept' | 'decided' | 'waits' | 'hidden' | 'not_checked'

/** Null for a rule without lines of code. */
function standOf({ rule, hasCode, last }: Marked): CodeCheckStand | null {
  if (!hasCode) return null
  const row = last?.isSame ? last.row : null
  if (row?.state === 'agrees' || row?.state === 'decided') {
    const isTaken = row.wordingKey === rule.textKey
    if (!isTaken && row.suggested) return 'to_accept'
    // somebody turned the new words down: that was a decision
    return isTaken && row.state === 'agrees' ? 'agrees' : 'decided'
  }
  // a person decided that the code is wrong about it
  if (row?.state === 'skipped' && row.reason === 'code_is_wrong') return 'decided'
  if (row?.state === 'person') return row.hasPoint && row.point === null ? 'decided' : 'waits'
  return row?.state === 'skipped' && (row.reason === 'hidden' || row.reason === 'no_access') ? 'hidden' : 'not_checked'
}

export interface CheckedRule {
  rule: RuleWithCode
  checked: CodeCheckStand | null
  /** The words that came of the check, while the document does not have them and nobody turned them down. */
  newWords: string | null
}

/** The rules in the text of some features with their code, and what came of their check (OLD-7). */
export async function checkedRules(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<CheckedRule[]> {
  return (await marked(tx, projectId, documentIds, false)).map((m) => {
    const row = m.last?.isSame ? m.last.row : null
    return { rule: m.rule, checked: standOf(m), newWords: m.hasCode && row && (row.state === 'agrees' || row.state === 'decided') && row.wordingKey !== m.rule.textKey ? row.text : null }
  })
}

/** The runs that read these, the one with the last check first. */
function byRun<T extends Outcome>(rows: readonly T[]): Array<[string, T[]]> {
  const last = (of: readonly T[]) => of.reduce((at, o) => Math.max(at, o.checkedAt?.getTime() ?? 0), 0)
  return [...Map.groupBy(rows, (o) => o.runId)].toSorted(([, a], [, b]) => last(b) - last(a))
}

const COUNTED = { decided: 'decided', hidden: 'hidden', not_checked: 'left' } as const satisfies Partial<Record<CodeCheckStand, keyof CodeCheckCounts>>

/** The rules in the text of some features that say something else than the code while new words for them wait there, each with those words: `to_accept`, for one that asks for nothing else. */
export async function newWordsOf(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<Map<string, string>> {
  if (documentIds.length === 0) return new Map()
  // to read all rules with their code takes seconds where there are many, and few documents hold such words
  const holding = await tx.named('specs.rule_verdicts.holding_words')<{ id: string }>`
    select distinct s.document_id as id from rule_verdicts v join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and s.status = 'pending'
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and s.document_id = any(${uuidArray(documentIds)}::uuid[])`
  return new Map((await checkedRules(tx, projectId, holding.map((d) => d.id))).flatMap(({ rule, checked, newWords }) => (checked === 'to_accept' && newWords !== null ? [[rule.id, newWords] as const] : [])))
}

/** `read`: the rules of these features and maybe of others, for a caller that has them already. */
export async function countChecked(tx: OrgTx, projectId: string, documentIds: readonly string[], read?: readonly RuleWithCode[]): Promise<CodeCheckCounts> {
  const n: CodeCheckCounts = { withCode: 0, agree: 0, again: 0, toAccept: 0, toAcceptIn: [], person: 0, personIn: [], decided: 0, hidden: 0, left: 0, noCode: 0, reworded: 0, rewordedFirst: [] }
  const waiting: Outcome[] = []
  const toAccept: Array<Outcome & { documentId: string }> = []
  for (const m of await marked(tx, projectId, documentIds, false, read)) {
    const stand = standOf(m)
    if (stand === null) {
      if (m.rule.earlier === null) n.noCode++
      else if (++n.reworded <= OLD_SYSTEM_LIMITS.rulesNamed) n.rewordedFirst.push({ documentId: m.rule.documentId, anchor: m.rule.anchor! })
      continue
    }
    n.withCode++
    if (stand === 'waits') waiting.push(m.last!.row)
    else if (stand === 'to_accept') toAccept.push({ ...m.last!.row, documentId: m.rule.documentId })
    else if (stand === 'agrees') {
      const { row } = m.last!
      n.agree++
      if (row.wordingKey !== row.beforeKey) n.again++
    } else n[COUNTED[stand]]++
  }
  return {
    ...n,
    person: waiting.length,
    personIn: byRun(waiting).map(([runId, rows]) => ({ runId, rules: rows.length })),
    toAccept: toAccept.length,
    toAcceptIn: byRun(toAccept).map(([runId, rows]) => ({ runId, rules: rows.length, documentIds: [...new Set(rows.map((r) => r.documentId))] })),
  }
}
