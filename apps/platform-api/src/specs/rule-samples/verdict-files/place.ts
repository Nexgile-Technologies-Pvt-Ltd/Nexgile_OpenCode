/**
 * EAS-6: which rule of a sample each row of a table that came back is about, and what it says (docs/specs/rule-checks.md, "Verdicts in
 * Excel"). Pure.
 *
 * - A row is about the rule whose words it has: they are what the expert read. Its key decides when somebody changed the words, or when two
 *   rules have the same. So a table that was sorted without its hidden column still puts every verdict at its rule.
 * - What is not certain is a problem that names the row, never a guess: a word that is on no list, two verdicts of one person, words of a
 *   rule that somebody changed, "right" beside something else that is right.
 * - How sure somebody is, in words that are on no list ("80 %"), stands in the remark: nobody is asked, and nothing is lost.
 */
import { RULE_SAMPLE_FILE_LIMITS, type RuleGrade, type VerdictRowProblem, type VerdictSure } from '@nexgile/platform-client'
import { expertKey, surenessOfCell, verdictOfCell } from '@nexgile/spec-model/verdict-words'
import { rightRule } from '../../rule-checks/correction.ts'
import type { FileRow } from './read-file.ts'

const L = RULE_SAMPLE_FILE_LIMITS

/** A drawn rule, as a table has it. */
export interface RuleOfFile {
  id: string
  ref: string | null
  text: string
}

export interface PlacedRow {
  sheet: string | null
  row: number
  sampleRuleId: string | null
  expert: string | null
  said: string
  /** Where they are others than those that went out, or belong to no rule. */
  words: string | null
  answer: RuleGrade | null
  right: string | null
  sure: VerdictSure | null
  remark: string | null
  problem: VerdictRowProblem | null
}

/** The words of a rule as a table shows them. */
export const wordsOfRule = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Two texts that a spreadsheet, or somebody who typed one again, writes in another way are the same. A sign that counts is not lost: "< 15" is not "15". */
const loose = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s"'`´‘’‚“”„«»‹›]+/gu, '')
    .replace(/[‐‑–—−]/gu, '-')
    .replace(/\.$/, '')

/**
 * Whether a text is another one of which a program saved the signs that it does not know as "?", as a CSV file of Windows has an emoji or
 * Greek. The words between them are all there, in their order, and nothing else is.
 */
function hasLostSigns(saved: string, text: string): boolean {
  const [now, before] = [loose(saved), loose(text)]
  const lost = now.match(/[?\uFFFD]/gu)?.length ?? 0
  if (lost === 0 || before.length > now.length + lost * 2) return false
  const parts = now.split(/[?\uFFFD]+/u)
  if (!before.startsWith(parts[0]!) || !before.endsWith(parts.at(-1)!)) return false
  let at = 0
  for (const part of parts) {
    const found = before.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return true
}

const cut = (text: string, max: number): string => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)
const orNull = (text: string): string | null => (text === '' ? null : text)

type Finder = (row: FileRow) => { rule: RuleOfFile; hasItsWords: boolean } | null

function finderOf(rules: readonly RuleOfFile[]): Finder {
  const byId = new Map(rules.map((r) => [r.id, r]))
  const byWords = Map.groupBy(rules, (r) => loose(wordsOfRule(r.text)))
  const byRef = Map.groupBy(rules, (r) => (r.ref === null ? '' : loose(r.ref)))
  return (row) => {
    const keyed = row.ruleId === null ? undefined : byId.get(row.ruleId)
    const same = row.words === '' ? [] : (byWords.get(loose(row.words)) ?? [])
    const named = row.ref === '' ? [] : (byRef.get(loose(row.ref)) ?? [])
    const [only] = same
    if (only && same.length === 1) return { rule: only, hasItsWords: true }
    if (same.length > 1) {
      const rule = same.find((r) => r === keyed) ?? (named.length > 0 ? same.filter((r) => named.includes(r)) : []).at(0)
      return rule ? { rule, hasItsWords: true } : null
    }
    // without the words nothing says that they are others
    if (keyed) return { rule: keyed, hasItsWords: row.words === '' || hasLostSigns(row.words, keyed.text) }
    const [ref] = named
    return ref && named.length === 1 ? { rule: ref, hasItsWords: row.words === '' } : null
  }
}

/** A verdict whose "How sure" is no word of the list has it in its remark, as it was written. */
const withOwnSureness = (row: FileRow): FileRow =>
  row.said === '' || row.sure === '' || surenessOfCell(row.sure) !== null ? row : { ...row, remark: [row.remark, `${row.sureHeading}: ${row.sure}`].filter((t) => t !== '').join('\n') }

/** What a row says of its rule. */
function verdictOf(row: FileRow, rule: RuleOfFile, hasItsWords: boolean, handbook: string | undefined): Pick<PlacedRow, 'answer' | 'right' | 'remark' | 'problem' | 'words'> {
  const answer = row.said === '' ? null : verdictOfCell(row.said)
  const words = hasItsWords ? null : cut(row.words, L.rightChars)
  let remark = row.remark
  let typed = row.right
  if (typed !== '' && loose(typed) === loose(wordsOfRule(rule.text)) && answer !== 'nearly' && answer !== 'wrong' && answer !== 'handbook') typed = ''
  if (answer === 'unknown' && typed !== '') {
    remark = [remark, typed].filter((t) => t !== '').join('\n')
    typed = ''
  }
  // whoever wrote into the rule itself said there what is right
  if (typed === '' && words !== null && answer !== 'right' && answer !== 'unknown') typed = row.words
  if (typed === '' && answer === 'handbook' && handbook) typed = handbook
  const full = typed === '' ? '' : rightRule(typed, rule)
  const isTooLong = Array.from(full).length > L.rightChars
  const right = orNull(isTooLong ? cut(full, L.rightChars) : full)
  const says = { answer, right, remark: orNull(cut(remark, L.remarkChars)), words }
  if (answer === null) return { ...says, problem: row.said !== '' ? 'unknown_word' : words !== null || right !== null || remark !== '' ? 'no_verdict' : null }
  if (words !== null) return { ...says, problem: 'words_changed' }
  if (isTooLong) return { ...says, problem: 'too_long' }
  if (right !== null && (answer === 'right' || loose(right) === loose(rule.text))) return { ...says, problem: 'contradicts' }
  return { ...says, problem: null }
}

export interface PlaceOptions {
  /** Who filled in the rows that name nobody. */
  expert: string | null
  /** Drawn rules of other samples of the project, of those that the file names. */
  ofOthers: ReadonlySet<string>
  /** What the handbook says of a drawn rule, for who answers "The handbook is right" and nothing more. */
  handbook?: ReadonlyMap<string, { text: string }>
}

/** The rows of a file at the rules of a sample. `doubled`: rows that say again, or say nothing of, what another row of the same person says. */
export function placeRows(rows: readonly FileRow[], rules: readonly RuleOfFile[], { expert, ofOthers, handbook }: PlaceOptions): { rows: PlacedRow[]; doubled: number } {
  const find = finderOf(rules)
  const placed = rows.map(withOwnSureness).flatMap((row): PlacedRow[] => {
    const at = { sheet: row.sheet, row: row.row, expert: orNull(row.expert), said: row.said, sure: surenessOfCell(row.sure) }
    const isOther = row.ruleId !== null && ofOthers.has(row.ruleId)
    const found = isOther ? null : find(row)
    if (found) return [{ ...at, sampleRuleId: found.rule.id, ...verdictOf(row, found.rule, found.hasItsWords, handbook?.get(found.rule.id)?.text) }]
    const answer = row.said === '' ? null : verdictOfCell(row.said)
    if (row.said === '' && row.right === '' && row.remark === '' && (isOther || row.words === '')) return []
    return [{ ...at, sampleRuleId: null, answer, words: orNull(cut(row.words, L.rightChars)), right: orNull(cut(row.right, L.rightChars)), remark: orNull(cut(row.remark, L.remarkChars)), problem: isOther ? 'other_sample' : 'no_rule' }]
  })
  return onceEach(placed, expert)
}

const isEmpty = (r: PlacedRow) => r.answer === null && r.problem === null
const saysOf = (r: PlacedRow) => JSON.stringify([r.answer, r.right && loose(r.right), r.problem, r.answer === null ? r.said : null, r.words])

/** One row for each rule and person, or each of those that contradict one another with the question which of them holds. */
function onceEach(rows: readonly PlacedRow[], expert: string | null): { rows: PlacedRow[]; doubled: number } {
  const groups = Map.groupBy(rows, (r) => (r.sampleRuleId === null ? r : `${r.sampleRuleId} ${expertKey(r.expert ?? expert ?? '')}`))
  const keep = new Set<PlacedRow>()
  const conflicts = new Set<PlacedRow>()
  for (const group of groups.values()) {
    const said = group.filter((r) => !isEmpty(r))
    const [first] = said
    if (!first) {
      keep.add(group[0]!)
      continue
    }
    const distinct = [...Map.groupBy(said, saysOf).values()]
    for (const same of distinct) {
      const row = same.find((r) => r.remark !== null) ?? same[0]!
      keep.add(row)
      if (distinct.length > 1) conflicts.add(row)
    }
  }
  return { rows: rows.filter((r) => keep.has(r)).map((r) => (conflicts.has(r) ? { ...r, problem: 'two_verdicts' as const } : r)), doubled: rows.length - keep.size }
}
