/**
 * QAL-1: a push took back the change that a difference was found after, so the code says again what the text was written from. The values of
 * the sides do not always tell ("late from 91 days" and `> 90`), but the evidence of a rule does (docs/specs/rule-evidence.md): it keeps the
 * lines that the rule was read from.
 *
 * All of this has to hold; whatever cannot be told leaves the difference to a person (`wasTakenBack`):
 *
 * - Every place of the code stands in lines that a rule among the sides was read from with the words it has, as they were then.
 * - Every other side comes to the value of such a rule.
 * - The code said something else at every commit where a check found the difference: with the same words as then nothing was taken back.
 *
 * A check of a push also names lines that no rule was read from ("the paragraph is never performed now", in a program that is new). There the
 * whole change tells it (`isAsBefore`), and again all of this has to hold:
 *
 * - Every file that the push of the check touched reads as it did before that push.
 * - That push brought the words of a place, or took away the file that a place names: a mistake that was there before it is still there.
 * - The lines that the rules among the sides were read from stand in the code, no other side has another number or another name as its
 *   value, and no text got other words since the difference was found.
 * - The code said something else at every commit where a check found the difference.
 */
import type { OrgTx } from '@nexgile/db'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { codeSigns, codeText, findCode, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { differIn, sidesAgree } from '@nexgile/spec-model/differences'
import type { CommitChanges } from '../../modules/git/github/client.ts'
import { syncFeatureRules } from '../../specs/feature-rules.ts'
import { rulesWithCode } from '../../specs/rule-verdicts/evidence.ts'
import type { Files } from './code-now.ts'
import type { PlaceRow } from './store.ts'

/** Commits of findings that are looked at; a difference that was found at more of them waits for a person. */
const COMMITS = 5
/** Findings that are looked at: one commit may have several. */
const FINDINGS = 20
const MAX_PLACES = 50
/** Files of one push that are read again; a difference that a larger one brought waits for a person. */
const FILES_OF_CHANGE = 30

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

export interface FoundAt {
  commit: string
  /** The commit that the push which the check looked at came after; null when it looked at no push. */
  before: string | null
  at: Date
}

/** The commits at which checks found a difference; null: a person found it, or a check that did not say where. */
export async function foundAt(tx: OrgTx, differenceId: string): Promise<FoundAt[] | null> {
  const rows = await tx.named('drift.differences.found_at')<{ commit: string | null; before: string | null; at: Date }>`
    select f.commit_sha as commit, case when r.trigger_summary->>'type' = 'code_push' and r.trigger_summary->>'repositoryId' = f.repository_id::text and r.trigger_summary->>'before' ~ '^([0-9a-f]{40}|[0-9a-f]{64})$' then r.trigger_summary->>'before' end as before, f.found_at as at
    from drift_difference_findings f left join automation_runs r on r.org_id = f.org_id and r.id = case when f.source_key ~ '^automation:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then substr(f.source_key, 12)::uuid end
    where f.org_id = ${tx.orgId} and f.difference_id = ${differenceId} order by f.found_at desc, f.id desc limit ${FINDINGS}`
  return rows.length === 0 || rows.some((r) => r.commit === null) || new Set(rows.map((r) => r.commit)).size > COMMITS ? null : (rows as FoundAt[])
}

export interface TakenBack {
  /** The difference's places as they are at the head. */
  places: readonly PlaceRow[]
  /** The same as they were: a file may have got another name since. */
  was: readonly PlaceRow[]
  /** `repositories.id` of the repository that was pushed to. */
  repositoryId: string
  read: readonly ReadFrom[]
  found: readonly FoundAt[]
  head: Files
  filesAt: (commit: string) => Files
}

/** Whether the code says again what the rules of this difference were read from (see the head of the file). */
export async function wasTakenBack({ places, was, repositoryId, read, found, head, filesAt }: TakenBack): Promise<boolean> {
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
  for (const commit of new Set(found.map((f) => f.commit))) {
    for (const p of code) {
      let lines: string[] | null | 'unread' = null
      for (const path of names.get(p)!) if ((lines = await filesAt(commit).lines(path)) !== null) break
      if (lines === null || lines === 'unread' || standing(lines, cardCode(p.path!, lines).of(p.says!)).length > 0) return false
    }
  }
  return true
}

/** A file as it is compared: the same with other spaces, and with other numbers on its cards. */
const signsOf = (path: string, lines: readonly string[]) => codeSigns(cardCode(path, lines).lines.join('\n'))
const extension = /\.[^./]*$/
/** Whether these words name the file: `EXEC PGM=AGTCOMM1` and `cobol/AGTCOMM1.cbl`. */
const names = (says: string, path: string): boolean => {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(extension, '')
  return says.split(/[^\p{L}\p{N}_$@#-]+/u).includes(name)
}

/** Whether these values say two things by themselves: two numbers, or two names. Of two sentences nobody can tell. */
const tellsApart = (a: PlaceRow, b: PlaceRow): boolean => differIn([a, b]).size > 0 || ([a, b].every((p) => p.value !== null && !/\s/.test(p.value.trim())) && sidesAgree([a, b]) === false)

export interface AsBefore extends TakenBack {
  /** What one commit has that another before it had not; null when nobody can say all of it. */
  changesOf: (before: string, commit: string) => Promise<CommitChanges | null>
  /** The files that this push touched; null: nobody knows. */
  touched: ReadonlySet<string> | null
}

/** Whether the code is again what it was before the push that the check looked at (see the head of the file). */
export async function isAsBefore({ places, was, repositoryId, read, found, head, filesAt, changesOf, touched }: AsBefore): Promise<boolean> {
  const code = was.filter((p) => p.kind === 'code')
  const texts = places.filter((p) => p.kind !== 'code')
  const first = Math.min(...found.map((f) => f.at.getTime()))
  if (code.length === 0 || code.some((p) => p.says === null || p.repositoryId !== repositoryId)) return false
  if (texts.some((p) => p.goneAt !== null || (p.since !== null && p.since.getTime() > first))) return false
  // two rules may say two things of one question ("under 16", "over 65"): each of them is right by its own lines
  const isRead = (p: PlaceRow) => read.some((r) => r.documentId === p.documentId && r.anchor === p.anchor)
  const there = places.filter((p) => p.goneAt === null)
  if (texts.some((t) => there.some((p) => p !== t && !(isRead(t) && isRead(p)) && tellsApart(t, p)))) return false
  /** Whether a file reads the same at the head; null when it cannot be read. */
  const isSame = async (commit: string, path: string): Promise<boolean | null> => {
    const [then, now] = [await filesAt(commit).lines(path), await head.lines(path)]
    if (then === 'unread' || now === 'unread') return null
    return then === null || now === null ? then === now : signsOf(path, then) === signsOf(path, now)
  }
  const stands = async (files: Files, path: string, words: string): Promise<boolean> => {
    const lines = await files.lines(path)
    return lines !== null && lines !== 'unread' && standing(lines, cardCode(path, lines).of(words)).length > 0
  }
  for (const { before, commit } of found) {
    const change = before && (await changesOf(before, commit))
    if (!change || change.truncated || change.status !== 'ahead' || change.files.length > FILES_OF_CHANGE) continue
    const paths = [...new Set(change.files.flatMap((f) => [f.path, ...(f.previousPath ? [f.previousPath] : [])]))]
    if (touched && !paths.some((path) => touched.has(path))) continue
    let isBrought = false
    for (const p of code) {
      const file = change.files.find((f) => f.path === p.path)
      isBrought ||= change.files.some((f) => f.status === 'removed' && names(p.says!, f.path)) || (file !== undefined && (await stands(filesAt(commit), p.path!, p.says!)) && !(await stands(filesAt(before), file.previousPath ?? file.path, p.says!)))
    }
    if (!isBrought) continue
    let isBack = true
    for (const path of paths) isBack &&= (await isSame(before, path)) === true
    for (const r of read) {
      let isThere = false
      for (const path of new Set([r.path, ...paths])) isThere ||= await stands(head, path, r.text)
      isBack &&= isThere
    }
    // found at a commit where all of these files read as they do now: then the change did not bring it
    for (const other of new Set(found.map((f) => f.commit))) {
      let isOther = false
      for (const path of paths) isOther ||= (await isSame(other, path)) === false
      isBack &&= isOther
    }
    if (isBack) return true
  }
  return false
}
