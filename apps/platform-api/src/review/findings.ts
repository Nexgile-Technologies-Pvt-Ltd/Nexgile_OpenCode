/**
 * From an answer to findings that may be shown (PRQ-1): each one gets its place in the difference, loses every key and password, and is
 * held against the findings of earlier reviews, so that nothing is written twice and what a person closed stays closed. Pure.
 */
import { createHash } from 'node:crypto'
import { reviewKind, type ReviewCategory, type ReviewCertainty, type ReviewFinding, type ReviewSeverity } from '@nexgile/spec-model/agent-jobs-review'
import { linesAt, placeOf, plainLine, type Hunk, type Place } from './diff.ts'
import { isSameKind, type UnwantedKind } from './kinds.ts'
import { ruleNamed } from './rules.ts'

/** A finding with its place looked up and nothing secret in it. */
export interface SettledFinding {
  path: string
  /** Null: its lines are not in the difference, so no comment can stand beside them. The summary names it. */
  place: Place | null
  /** The line that the answer named, for a finding without a place. */
  saidLine: number
  /** The lines that it is about. */
  code: string
  /** Stands for the file's line, whatever number it has after the next commit. */
  anchor: string
  severity: ReviewSeverity
  category: ReviewCategory
  certainty: ReviewCertainty
  title: string
  reason: string
  failure: string
  suggestion: string | null
  /** PRQ-2: what kind of mistake it is, by which the answers of people are counted. */
  kind: string | null
  /** PRQ-2: the rule of the team that it breaks, as it stands in the file `rulePath`. */
  rule: string | null
  rulePath: string | null
}

/** What two findings are compared by. */
export type FindingKey = Pick<SettledFinding, 'path' | 'anchor' | 'category' | 'title' | 'kind'>

/** Why a finding of the first answer is not shown, besides what the second look says. */
export type DroppedWhy = 'no_file' | 'old_line' | 'twice' | 'known' | 'closed' | 'unwanted' | 'too_small'

export interface ChangedFileLines {
  path: string
  previousPath: string | null
  hunks: readonly Hunk[]
}

const anchorOf = (path: string, code: string): string => createHash('sha256').update(path).update('\0').update(code.split('\n').map(plainLine).join('\n')).digest('base64url').slice(0, 16)

/** The changed file that an answer means: by its name, its name before, or the only one that ends like it. */
export function fileOf<F extends Pick<ChangedFileLines, 'path' | 'previousPath'>>(files: readonly F[], said: string): F | null {
  const exact = files.find((f) => f.path === said) ?? files.find((f) => f.previousPath === said)
  if (exact) return exact
  // `a/src/x.ts` of a diff, or `x.ts` alone
  const inner = files.filter((f) => said.endsWith(`/${f.path}`) || f.path.endsWith(`/${said}`))
  return inner.length === 1 ? inner[0]! : null
}

/** A path that a program can show: no way out of the repository, no line break. */
const isPath = (path: string): boolean => path !== '' && !/[\0\r\n]/.test(path) && !path.split('/').includes('..')

/** One finding of the answer, or why it is left out. `isNew` says whether a line may have a finding (one that an earlier review read may not). */
export function settleFinding(said: ReviewFinding, files: readonly ChangedFileLines[], mask: (text: string) => string, isNew: (path: string, line: Hunk['lines'][number]) => boolean, rules: readonly { path: string; text: string }[] = []): SettledFinding | DroppedWhy {
  const file = fileOf(files, said.file)
  const path = file?.path ?? said.file
  if (!isPath(path)) return 'no_file'
  const place = file ? placeOf(file.hunks, { line: said.line, endLine: said.endLine, quote: said.code }) : null
  const lines = place ? linesAt(file!.hunks, place) : []
  if (lines.length > 0 && !lines.some((l) => isNew(path, l))) return 'old_line'
  const before = lines.map((l) => l.text).join('\n')
  // a proposed change is for exactly the lines that were named, in the file as it is now
  const covers = place !== null && place.side === 'new' && lines.length === (said.endLine === null ? 1 : said.endLine - said.line + 1)
  const suggestion = covers && said.suggestion !== null && said.suggestion !== before && mask(said.suggestion) === said.suggestion && mask(before) === before ? said.suggestion : null
  return {
    path,
    place,
    saidLine: said.line,
    code: mask(place ? before : said.code).slice(0, 2_000),
    anchor: anchorOf(path, place ? before : said.code),
    severity: said.severity,
    category: said.category,
    certainty: said.certainty,
    title: mask(said.title),
    reason: mask(said.reason),
    failure: mask(said.failure),
    suggestion,
    kind: said.kind === null ? null : reviewKind(mask(said.kind)),
    ...ruleOf(rules, path, said.rule),
  }
}

/** A rule counts only as it stands in a file of the team: an answer may make one up, or repeat what the pull request says. */
function ruleOf(rules: readonly { path: string; text: string }[], path: string, said: string | null): Pick<SettledFinding, 'rule' | 'rulePath'> {
  const found = ruleNamed(rules, path, said)
  return { rule: found?.rule ?? null, rulePath: found?.path ?? null }
}

const RANK: Readonly<Record<ReviewSeverity, number>> = { must: 0, should: 1, note: 2 }
/** Whether a team that reads from this severity on wants to read it. */
export const isWanted = (severity: ReviewSeverity, strictness: ReviewSeverity): boolean => RANK[severity] <= RANK[strictness]

const SMALL = new Set(['the', 'and', 'for', 'with', 'not', 'when', 'that', 'this', 'from', 'are', 'can', 'has', 'its', 'der', 'die', 'das', 'und', 'nicht', 'wird', 'ist', 'ein', 'eine'])
const words = (text: string): Set<string> => new Set((text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? []).filter((w) => !SMALL.has(w)))

/** How much two titles have in common, 0 to 1. */
export function alike(a: string, b: string): number {
  const x = words(a)
  const y = words(b)
  if (x.size === 0 || y.size === 0) return plainLine(a).toLowerCase() === plainLine(b).toLowerCase() ? 1 : 0
  let same = 0
  for (const w of x) if (y.has(w)) same++
  return (2 * same) / (x.size + y.size)
}

/**
 * Whether two findings are the same mistake. On the same lines they are when they are of one kind and their titles touch, or when the
 * titles say about the same; elsewhere in the file only when the titles say the same. Two mistakes on one line stay two.
 */
export function isSame(a: FindingKey, b: FindingKey): boolean {
  if (a.path !== b.path) return false
  const titles = alike(a.title, b.title)
  if (a.anchor === b.anchor) return titles >= 0.5 || (a.category === b.category && titles >= 0.2)
  return titles >= 0.75
}

/**
 * Whether a finding was closed by a person before: on the same lines whatever words it has now, as long as it is of the same kind. A
 * comment that comes back after somebody closed it is worse than one that is missing.
 */
export const isClosedBefore = (a: FindingKey, closed: FindingKey): boolean => isSame(a, closed) || (a.path === closed.path && a.anchor === closed.anchor && (a.category === closed.category || isSameKind(a.kind, closed.kind)))

/** Whether it is of a kind that people of the repository closed again and again: by its name, or because it says the same as one of those. */
export const isUnwanted = (f: Pick<FindingKey, 'kind' | 'title'>, unwanted: readonly UnwantedKind[]): boolean =>
  unwanted.some((u) => isSameKind(f.kind, u.kind) || u.titles.some((title) => alike(f.title, title) >= 0.75))

/** The findings that are left when double ones, those that stand there already, those that a person closed and those that the team does not want are taken out. */
export function newFindings(found: readonly SettledFinding[], open: readonly FindingKey[], closed: readonly FindingKey[], team: { unwanted: readonly UnwantedKind[]; strictness: ReviewSeverity } = { unwanted: [], strictness: 'note' }): { kept: SettledFinding[]; dropped: DroppedWhy[] } {
  const kept: SettledFinding[] = []
  const dropped: DroppedWhy[] = []
  for (const f of found) {
    if (!isWanted(f.severity, team.strictness)) dropped.push('too_small')
    else if (isUnwanted(f, team.unwanted)) dropped.push('unwanted')
    else if (closed.some((c) => isClosedBefore(f, c))) dropped.push('closed')
    else if (open.some((o) => isSame(f, o))) dropped.push('known')
    else if (kept.some((k) => isSame(f, k))) dropped.push('twice')
    else kept.push(f)
  }
  return { kept, dropped }
}

/** The lines of the difference around a place, with their numbers: what the second look is shown. */
export function extractAround(hunks: readonly Hunk[], place: Place, around = 4): string {
  const first = place.startLine ?? place.line
  for (const h of hunks) {
    const at = h.lines.flatMap((l, i) => {
      const n = place.side === 'new' ? l.newLine : l.sign === '-' ? l.oldLine : null
      return n !== null && n >= first && n <= place.line ? [i] : []
    })
    if (at.length === 0) continue
    return h.lines
      .slice(Math.max(0, at[0]! - around), at.at(-1)! + around + 1)
      .map((l) => `${String((l.sign === '-' ? l.oldLine : l.newLine) ?? '').padStart(5)} ${l.sign} ${l.text}`)
      .join('\n')
  }
  return ''
}
