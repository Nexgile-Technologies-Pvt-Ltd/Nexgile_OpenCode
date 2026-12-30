/**
 * OLD-3: the lines of code that the rules of a project rest on, and what was said last of a rule with these words and these lines.
 * Read by the runs (collect.ts), by the documents and by the pages that count (marks.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_VERDICT_LIMITS } from '@nexgile/platform-client'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { HOLDS, RULES, wordingKey } from '../rule-certainty.ts'
import { storedLines } from '../rule-evidence/rows.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { CodePlace } from './store.ts'

const L = RULE_VERDICT_LIMITS

/** Lines of code as the evidence of a rule has them. */
export interface EvidenceLines extends CodePlace {
  /** What they say; null while nobody could compare them with their file. */
  text: string | null
  isTest: boolean
  /** When somebody named them for the rule; absent in a proposal. */
  addedAt?: Date
}

/** What the lines of a rule say, whatever their order and wherever they stand in their file. */
export function codeKey(lines: readonly Pick<EvidenceLines, 'repository' | 'path' | 'text' | 'from' | 'to'>[]): string {
  const parts = lines.map((l) => JSON.stringify([l.repository.toLowerCase(), l.path, l.text === null ? `${l.from}-${l.to}` : codeSigns(storedLines(l.text))])).toSorted()
  return new Bun.CryptoHasher('sha256').update([...new Set(parts)].join('\n')).digest('hex')
}

/** The same, whatever file they stand in. */
export const codeSays = (lines: readonly Pick<EvidenceLines, 'path' | 'text' | 'from' | 'to'>[]): string =>
  JSON.stringify([...new Set(lines.map((l) => (l.text === null ? `${l.path}:${l.from}-${l.to}` : codeSigns(storedLines(l.text)))))].toSorted())

/** The lines that say what the code does: those of a test say only what somebody expects, so they count when there are no others. */
export function decidingLines<T extends EvidenceLines>(lines: readonly T[]): T[] {
  const code = lines.filter((l) => !l.isTest)
  return (code.length > 0 ? code : [...lines]).slice(0, L.places)
}

export interface RuleWithCode {
  id: string
  documentId: string
  title: string
  anchor: string | null
  heading: string | null
  position: number
  text: string
  textKey: string
  evidence: EvidenceLines[]
  /**
   * While none are named for the words it has now: what it said when its code was read (null: not kept), and the lines of that code, until
   * somebody says that they still fit.
   */
  earlier: { text: string | null; evidence: EvidenceLines[] } | null
}

interface SourceRow {
  id: string
  documentId: string
  anchor: string
  /** The words that the lines were named for; null: of those that the rule had when it was read first. */
  key: string | null
  addedAt: Date
}

/**
 * The rules in the text of the project's live features, or of some of them, with the lines of code that are named for the
 * words they have. Lines that a push changed count as they are now; those that are gone, or turned out wrong, show nothing. `asKept`: all of them
 * count as they were when their source was last right, also those that are gone.
 *
 * Rules, sources and lines are put together here and not in one statement: PostgreSQL knows nothing yet of thousands of rows
 * that were just written, takes them for a few, and then goes through all of them for each rule.
 */
export async function rulesWithCode(tx: OrgTx, projectId: string, documentIds: readonly string[] | null = null, asKept = false): Promise<RuleWithCode[]> {
  const documents = await tx.named('specs.rule_verdicts.features')<{ id: string; title: string }>`
    select id, title from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null
      and (${documentIds === null} or id = any(${uuidArray([...(documentIds ?? [])])}::uuid[]))`
  if (documents.length === 0) return []
  const ids = uuidArray(documents.map((d) => d.id))
  const titles = new Map(documents.map((d) => [d.id, d.title]))
  const rules = await tx.named('specs.rule_verdicts.rules')<Omit<RuleWithCode, 'title' | 'evidence' | 'earlier'> & { readText: string | null }>`
    select r.id, r.document_id as "documentId", r.anchor, r.heading, r.position, r.text, r.text_key as "textKey", r.read_text as "readText" from (${RULES(tx, tx.fragment`f.document_id = any(${ids}::uuid[])`)}) r
    where ${HOLDS(tx, tx.fragment`r`)}
    order by r.document_id, r.position, r.id`
  const sources = await tx.named('specs.rule_verdicts.sources')<SourceRow>`
    select id, document_id as "documentId", anchor, wording_key as key, created_at as "addedAt" from requirement_sources
    where org_id = ${tx.orgId} and document_id = any(${ids}::uuid[]) and kind = 'code' and removed_at is null and activated_at is not null and anchor_gone_at is null
    order by created_at, id`
  const lines = await tx.named('specs.rule_verdicts.lines')<EvidenceLines & { sourceId: string }>`
    select source_id as "sourceId", repository_id as "repositoryId", repository, ${asKept ? tx.fragment`path, line_from as "from", line_to as "to", commit_sha as commit, lines as text` : tx.fragment`coalesce(now_path, path) as path, coalesce(now_line_from, line_from) as "from", coalesce(now_line_to, line_to) as "to",
      coalesce(now_commit_sha, commit_sha) as commit, coalesce(now_lines, lines) as text`}, test_state is not null as "isTest"
    from requirement_source_code
    where org_id = ${tx.orgId} and source_id = any(${uuidArray(sources.map((s) => s.id))}::uuid[]) and state <> 'wrong' and (${asKept} or state <> 'gone') and test_state is distinct from 'off'`
  const linesOf = Map.groupBy(lines, (l) => l.sourceId)
  const at = (documentId: string, anchor: string | null) => `${documentId} ${anchor}`
  const sourcesOf = Map.groupBy(sources, (s) => at(s.documentId, s.anchor))
  const linesIn = (own: readonly SourceRow[]) => own.flatMap((s) => (linesOf.get(s.id) ?? []).map(({ sourceId: _, ...line }) => ({ ...line, addedAt: s.addedAt })))
  return rules.map(({ readText, ...r }) => {
    const named = (r.anchor === null ? [] : (sourcesOf.get(at(r.documentId, r.anchor)) ?? [])).filter((s) => linesOf.has(s.id))
    const evidence = linesIn(named.filter((s) => s.key === null || s.key === r.textKey))
    // of several earlier wordings the last one: `read_text` is what that said
    const earlier = evidence.length > 0 || named.length === 0 ? null : { text: readText, evidence: linesIn(named.filter((s) => s.key === named.at(-1)!.key)) }
    return { ...r, title: titles.get(r.documentId)!, textKey: r.textKey || wordingKey(r.text), evidence, earlier }
  })
}

/**
 * Whether the lines that a rule was read with say something else by now, or are gone (rule-evidence/pushes.ts). Lines that somebody named for it
 * later do not count: what was read is as it was. (Those of a proposal are all named later, when somebody creates its document.) Of lines that no
 * host had said when they were read nobody knows it.
 */
export function hasOtherCode(rule: Pick<RuleWithCode, 'evidence'>, read: { codeKey: string; code: readonly Pick<CodePlace, 'commit'>[]; createdAt: Date }): boolean {
  if (read.code.some((l) => l.commit === null)) return false
  const then = rule.evidence.filter((l) => l.addedAt !== undefined && l.addedAt <= read.createdAt)
  return codeKey(decidingLines(then.length > 0 ? then : rule.evidence)) !== read.codeKey
}

/** What was said last of a rule with these words and this code; `isSame`: also its lines are the ones that were read. */
export function lastVerdict<T extends { wordingKey: string; beforeKey: string; codeKey: string }>(known: readonly T[], rule: { textKey: string; key: string }): { row: T; isSame: boolean } | null {
  const mine = known.filter((v) => v.wordingKey === rule.textKey || v.beforeKey === rule.textKey)
  const same = mine.find((v) => v.codeKey === rule.key)
  if (same) return { row: same, isSame: true }
  return mine[0] ? { row: mine[0], isSame: false } : null
}
