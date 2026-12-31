/**
 * OLD-3: which rules a run checks (`rule_verdicts`).
 *
 * - **Of the documents its areas proposed**, once their area is over: from the proposal itself, for nobody created them yet. One
 *   that a person has the chat propose again is read again.
 * - **Of the project's features**, for a run of the kind `check`: every rule whose words, or whose lines of code, no agent has
 *   read yet. So a rule that stayed as it was is never paid for twice.
 *
 * What counts are the words without spaces and case, and what the lines say (`codeKey`), not where they stand: code that only
 * moved is the same code. A rule without a line of code is listed as skipped, for nobody can say whether it is right.
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_VERDICT_LIMITS } from '@nexgile/platform-client'
import { statementsOf } from '@nexgile/spec-model/feature-rules'
import { rulesWithValues } from '@nexgile/spec-model/rule-values'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { wordingKey } from '../rule-certainty.ts'
import { codeKey, decidingLines, lastVerdict, rulesWithCode, type EvidenceLines } from './evidence.ts'
import { insertVerdicts, verdictsByIds, verdictsOfWordings, writeVerdicts, type CodePlace, type NewVerdict, type VerdictRow } from './store.ts'

/** Rules that one run of the kind `check` takes. */
export const RULES_PER_RUN = 20_000
const L = RULE_VERDICT_LIMITS

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const underOf = (title: string, heading: string | null) => cut(heading ? `${title} › ${heading}` : title, 500)

const placeOf = ({ repositoryId, repository, path, from, to, commit }: EvidenceLines): CodePlace => ({ repositoryId, repository, path, from, to, commit })

function newVerdict(rule: Pick<NewVerdict, 'recoveryDocumentId' | 'documentId' | 'ruleId' | 'position' | 'anchor' | 'under' | 'text'>, evidence: readonly EvidenceLines[]): NewVerdict {
  const lines = decidingLines(evidence)
  const text = cut(rule.text, L.ruleChars)
  return { id: Bun.randomUUIDv7(), ...rule, text, beforeKey: wordingKey(text), code: lines.map(placeOf), codeKey: codeKey(lines), ...(lines.length > 0 ? { state: 'check', reason: null } : { state: 'skipped', reason: 'no_evidence' }) }
}

/** The rules of a proposed feature document, each with its place among all of them, its number and the lines that the answer named for it. A requirement whose criteria say what holds is none. */
export function rulesOfProposal(proposal: Pick<DocumentProposal, 'markdown' | 'sources'>): Array<{ position: number; anchor: string | null; heading: string | null; text: string; evidence: EvidenceLines[] }> {
  const anchors = new Map(sourceAnchorsOf(proposal.markdown, 'feature').filter((a) => a.kind !== 'heading').map((a) => [a.line - 1, a.id]))
  const code = Map.groupBy((proposal.sources ?? []).flatMap((s) => ('code' in s ? [s] : [])), (s) => s.anchor)
  const rules = rulesWithValues(proposal.markdown)
  const holding = new Set(statementsOf(rules))
  return rules.flatMap((r, position) => {
    if (!holding.has(r)) return []
    const anchor = anchors.get(r.line) ?? null
    const evidence = (anchor === null ? [] : (code.get(anchor) ?? [])).flatMap(({ code: c }): EvidenceLines[] => (c.state === 'wrong' || c.state === 'gone' ? [] : [{ repositoryId: c.repositoryId, repository: c.repository, path: c.path, from: c.lineFrom, to: c.lineTo, commit: c.commit, text: c.text, isTest: c.test != null }]))
    return [{ position, anchor, heading: r.heading, text: r.text, evidence }]
  })
}

interface ProposedRow {
  id: string
  title: string
  messageId: string
  proposalId: string
}

/** Features that ended areas of a run proposed, that nobody created and whose rules are not taken yet. */
const waitingDocuments = (tx: OrgTx, runId: string) => tx.named('specs.rule_verdicts.proposed')<ProposedRow>`
  select d.id, d.title, d.message_id as "messageId", d.proposal_id as "proposalId" from recovery_documents d join recovery_areas a on a.org_id = d.org_id and a.id = d.area_id
  where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.kind = 'feature' and d.document_id is null and a.state in ('done', 'failed') and d.rules_from is distinct from d.message_id::text || '/' || d.proposal_id
  order by d.created_at, d.id`

/** Takes the rules of the documents that ended areas proposed. The caller holds the run's row. */
export async function collectProposed(tx: OrgTx, run: { id: string; projectId: string }, at: Date): Promise<number> {
  let taken = 0
  for (const doc of await waitingDocuments(tx, run.id)) {
    const message = await readMessage(tx, doc.messageId)
    const proposal = message?.proposals.find((p): p is DocumentProposal => p.id === doc.proposalId && p.kind === 'document')
    // of one that was proposed before, what no agent has read yet is of a text that is gone
    await tx.named('specs.rule_verdicts.forget_proposed')`delete from rule_verdicts where org_id = ${tx.orgId} and recovery_document_id = ${doc.id}`
    const rows = proposal ? rulesOfProposal(proposal).map((r) => newVerdict({ recoveryDocumentId: doc.id, documentId: null, ruleId: null, position: r.position, anchor: r.anchor, under: underOf(doc.title, r.heading), text: r.text }, r.evidence)) : []
    await insertVerdicts(tx, run, rows, at)
    await tx.named('specs.rule_verdicts.taken')`update recovery_documents set rules_from = message_id::text || '/' || proposal_id where org_id = ${tx.orgId} and id = ${doc.id}`
    taken += rows.length
  }
  return taken
}

/** A check that no run finished: the next one goes on where it stopped, so that nothing is paid for twice. */
const isUnfinished = (v: VerdictRow): boolean => v.state === 'check' || v.state === 'rewrite'

/**
 * The rules of the project that no agent has read with these words and these lines yet, and those with which an earlier run did
 * not get to an end (`goesOn`, by the new rule's id). The project has one run at a time, so no agent works on them now.
 */
export async function rulesToCheck(tx: OrgTx, projectId: string, at: Date): Promise<{ rules: NewVerdict[]; goesOn: Map<string, VerdictRow> }> {
  await syncProjectRules(tx, projectId, at)
  const rules = await rulesWithCode(tx, projectId)
  const byKey = new Map<string, VerdictRow[]>()
  for (const v of await verdictsOfWordings(tx, projectId, rules.map((r) => r.textKey))) for (const key of new Set([v.wordingKey, v.beforeKey])) byKey.set(key, [...(byKey.get(key) ?? []), v])
  const goesOn = new Map<string, VerdictRow>()
  const out: NewVerdict[] = []
  for (const r of rules) {
    if (out.length >= RULES_PER_RUN) break
    const lines = decidingLines(r.evidence)
    const last = lines.length > 0 ? lastVerdict(byKey.get(r.textKey) ?? [], { textKey: r.textKey, key: codeKey(lines) }) : null
    // of one whose words changed meanwhile nothing was said that counts; where the code was decided to be wrong, it was read
    if (last?.isSame && !isUnfinished(last.row) && (last.row.state !== 'skipped' || last.row.reason === 'code_is_wrong')) continue
    const rule = newVerdict({ recoveryDocumentId: null, documentId: r.documentId, ruleId: r.id, position: r.position, anchor: r.anchor, under: underOf(r.title, r.heading), text: r.text }, r.evidence)
    out.push(rule)
    if (last?.isSame && isUnfinished(last.row)) goesOn.set(rule.id, last.row)
  }
  return { rules: out, goesOn }
}

/** Puts the rules of the project that wait for a check into a run of the kind `check`. Answers how many an agent will look at. */
export async function collectExisting(tx: OrgTx, run: { id: string; projectId: string }, at: Date): Promise<number> {
  const { rules, goesOn } = await rulesToCheck(tx, run.projectId, at)
  await insertVerdicts(tx, run, rules, at)
  if (goesOn.size > 0) {
    const added = await verdictsByIds(tx, [...goesOn.keys()])
    // what was written for them is of this rule's words, whichever of them the document has by now
    const sofar = ({ text, wordingKey: key, state, rounds, askedMore, needs, versions, verdict, commitSha, checkedAt }: VerdictRow) => ({ text, wordingKey: key, state, rounds, askedMore, needs, versions, verdict, commitSha, checkedAt })
    await writeVerdicts(tx, added.map((row) => ({ ...row, ...sofar(goesOn.get(row.id)!) })), at)
  }
  return rules.filter((r) => r.state === 'check').length
}
