/**
 * QAL-1: a push took back the change that a difference was found after, so the code says again what the text was written from. The values of
 * the sides do not always tell ("late from 91 days" and `> 90`), but the evidence of a rule does (docs/specs/rule-evidence.md): it keeps the
 * lines that the rule was read from.
 *
 * All of this has to hold; whatever cannot be told leaves the difference to a person:
 *
 * - Every place of the code stands in lines that a rule among the sides was read from with the words it has, as they were then.
 * - Every other side comes to the value of such a rule.
 * - The code said something else at every commit where a check found the difference: with the same words as then nothing was taken back.
 */
import type { OrgTx } from '@nexgile/db'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { codeSigns, codeText, findCode, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { sidesAgree } from '@nexgile/spec-model/differences'
import { syncFeatureRules } from '../../specs/feature-rules.ts'
import { rulesWithCode } from '../../specs/rule-verdicts/evidence.ts'
import type { Files } from './code-now.ts'
import type { PlaceRow } from './store.ts'

/** Commits of findings that are looked at; a difference that was found at more of them waits for a person. */
const COMMITS = 5
const MAX_PLACES = 50

/** Where these words are whole lines of the file, whatever their spaces. */
const standing = (lines: readonly string[], words: string): CodeRange[] => findCode(lines, words, MAX_PLACES).filter((r) => codeSigns(codeText(lines, r)) === codeSigns(words))
const overlap = (a: CodeRange, b: CodeRange) => a.from <= b.to && b.from <= a.to

export interface ReadFrom {
  documentId: string
  anchor: string
  path: string
  text: string
}

/** The lines that the rules among these sides were read from with the words they have, in the repository `connection` of the project. */
export async function linesReadFrom(tx: OrgTx, projectId: string, connection: string, places: readonly PlaceRow[], at: Date): Promise<ReadFrom[]> {
  const texts = places.filter((p) => p.kind !== 'code' && p.goneAt === null && p.documentId !== null)
  if (texts.length === 0) return []
  const documents = [...new Set(texts.map((p) => p.documentId!))]
  // a rule that somebody just changed has the words of now
  for (const id of documents) await syncFeatureRules(tx, id, at)
  const rules = await rulesWithCode(tx, projectId, documents, true)
  return rules.flatMap((r) => (texts.some((p) => p.documentId === r.documentId && p.anchor === r.anchor) ? r.evidence.flatMap((e) => (e.isTest || e.text === null || e.repositoryId !== connection ? [] : [{ documentId: r.documentId, anchor: r.anchor!, path: e.path, text: e.text }])) : []))
}

/** The commits at which checks found a difference; null: a person found it, or a check that did not say where. */
export async function foundAt(tx: OrgTx, differenceId: string): Promise<string[] | null> {
  const rows = await tx.named('drift.differences.found_at')<{ commit: string | null }>`
    select distinct commit_sha as commit from drift_difference_findings where org_id = ${tx.orgId} and difference_id = ${differenceId} limit ${COMMITS + 1}`
  return rows.length === 0 || rows.length > COMMITS || rows.some((r) => r.commit === null) ? null : rows.map((r) => r.commit!)
}

export interface TakenBack {
  /** The difference's places as they are at the head. */
  places: readonly PlaceRow[]
  /** The same as they were: a file may have got another name since. */
  was: readonly PlaceRow[]
  /** `repositories.id` of the repository that was pushed to. */
  repositoryId: string
  read: readonly ReadFrom[]
  /** `foundAt` */
  commits: readonly string[]
  head: Files
  filesAt: (commit: string) => Files
}

/** Whether the code says again what the rules of this difference were read from (see the head of the file). */
export async function wasTakenBack({ places, was, repositoryId, read, commits, head, filesAt }: TakenBack): Promise<boolean> {
  const there = places.filter((p) => p.goneAt === null)
  const code = places.filter((p) => p.kind === 'code')
  const texts = there.filter((p) => p.kind !== 'code')
  if (code.length === 0 || texts.length === 0 || code.some((p) => p.goneAt !== null || p.says === null || p.repositoryId !== repositoryId)) return false
  const right = new Set<PlaceRow>()
  /** The names that the file of each place may have had, the likeliest first. */
  const names = new Map<PlaceRow, string[]>()
  for (const p of code) {
    const lines = await head.lines(p.path!)
    if (!lines || lines === 'unread') return false
    const own = { from: p.lineFrom!, to: p.lineTo! }
    const from = read.filter((r) => standing(lines, cardCode(p.path!, lines).of(r.text)).some((range) => overlap(range, own)))
    if (from.length === 0) return false
    names.set(p, [...new Set([p.path!, ...was.flatMap((x) => (x.position === p.position && x.path !== null ? [x.path] : [])), ...from.map((r) => r.path)])])
    for (const t of texts) if (from.some((r) => r.documentId === t.documentId && r.anchor === t.anchor)) right.add(t)
  }
  if (texts.some((t) => !right.has(t) && ![...right].some((r) => sidesAgree([t, r]) === true))) return false
  for (const commit of commits) {
    for (const p of code) {
      let lines: string[] | null | 'unread' = null
      for (const path of names.get(p)!) if ((lines = await filesAt(commit).lines(path)) !== null) break
      if (lines === null || lines === 'unread' || standing(lines, cardCode(p.path!, lines).of(p.says!)).length > 0) return false
    }
  }
  return true
}
