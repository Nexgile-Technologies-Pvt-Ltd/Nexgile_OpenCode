/**
 * EAS-6: the words of a table of verdicts that came back from an expert (docs/specs/rule-checks.md, "Verdicts in Excel"): its numbers, what
 * becomes of each verdict, what is unclear and where it stands, and what the API refuses. Apart from React and requests.
 */
import {
  RULE_SAMPLE_FILE_LIMITS,
  VERDICT_ROW_SHOWS,
  type VerdictFile,
  type VerdictFileFault,
  type VerdictFileHead,
  type VerdictFileRow,
  type VerdictFileState,
  type VerdictRowDoes,
  type VerdictRowProblem,
  type VerdictRowShow,
  type VerdictSure,
} from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatBytes, formatList, formatNumber } from '../../../format'
import { codeOf, detailNumber, detailString, reasonOf } from '../../../shell/errors'
import type { SpecsProblem } from '../../specs-errors'
import { GRADED_KEYS, sampleProblem, type Words } from '../model'

const L = RULE_SAMPLE_FILE_LIMITS

// ---- the numbers of the file ----

/** What a colour says: it is right, somebody should look, it is not understood, something to know, nothing. */
export type Tone = 'good' | 'care' | 'bad' | 'info' | 'none'
export interface Tile {
  show: Exclude<VerdictRowShow, 'all'>
  key: string
  tone: Tone
}
const TILES: readonly Tile[] = [
  { show: 'take', key: 'specs.verdictFiles.tile.take', tone: 'good' },
  { show: 'differ', key: 'specs.verdictFiles.tile.differ', tone: 'care' },
  { show: 'changed', key: 'specs.verdictFiles.tile.changed', tone: 'care' },
  { show: 'problem', key: 'specs.verdictFiles.tile.problem', tone: 'bad' },
  { show: 'empty', key: 'specs.verdictFiles.tile.empty', tone: 'none' },
]
/** What most files have none of: they are there when this one has. */
const MORE_TILES: readonly Tile[] = [
  { show: 'changes', key: 'specs.verdictFiles.tile.changes', tone: 'info' },
  { show: 'same', key: 'specs.verdictFiles.tile.same', tone: 'none' },
  { show: 'left_out', key: 'specs.verdictFiles.tile.left_out', tone: 'none' },
]
/** `shown`: what the list is of now stays, also when its last row went. Of a file that was taken back nothing counts, so there is nothing to choose. */
export function tilesOf({ state, counts }: Pick<VerdictFile, 'state' | 'counts'>, shown: VerdictRowShow = 'all'): Tile[] {
  if (state === 'taken_back') return []
  const tiles = [...TILES, ...MORE_TILES.filter((t) => counts[t.show] > 0 || t.show === shown)]
  return state === 'read' ? tiles : tiles.map((t) => (t.show === 'take' ? { ...t, key: 'specs.verdictFiles.tile.taken' } : t))
}

export const STATE_KEYS = {
  read: 'specs.verdictFiles.state.read',
  taken: 'specs.verdictFiles.state.taken',
  taken_back: 'specs.verdictFiles.state.taken_back',
} as const satisfies Record<VerdictFileState, string>

// ---- who filled it in ----

/** So many experts are named; the others are a number. */
const NAMED = 3
export type Say = (key: string, values?: Record<string, string | number>) => string
/** The experts of a file: "Kim, Aisha and Jonas", or "Kim and 3 others"; null: nobody is named yet. */
export function namesOf(experts: readonly string[], t: Say): string | null {
  const more = experts.length - 1
  return experts.length === 0 ? null : experts.length <= NAMED ? formatList(experts) : t('specs.verdictFiles.names.more', { name: experts[0]!, count: more, number: formatNumber(more) })
}

// ---- one row ----

/** Where a row stands in the file: a file saved as `.csv` has no sheets. */
export const placeWords = ({ sheet, row }: Pick<VerdictFileRow, 'sheet' | 'row'>): Words =>
  sheet === null ? { key: 'specs.verdictFiles.row.only', values: { row } } : { key: 'specs.verdictFiles.row.sheet', values: { sheet, row } }

/** What a rule is called: its number in the requirements, or its place in the draw. */
export const ruleName = (rule: VerdictFileRow['rule'], t: Say): string => (rule === null ? t('specs.verdictFiles.row.noRule') : (rule.ref ?? t('specs.verdictFiles.row.nth', { number: rule.place })))

export const SURE_KEYS = {
  sure: 'specs.verdictFiles.sure.sure',
  fairly: 'specs.verdictFiles.sure.fairly',
  unsure: 'specs.verdictFiles.sure.unsure',
} as const satisfies Record<VerdictSure, string>

/** The verdict of a row, and that of whoever says something else: "Right / Wrong". */
export const verdictsOf = ({ answer, others }: Pick<VerdictFileRow, 'answer' | 'others'>): string[] => (answer === null ? [] : [...new Set([answer, ...others.map((o) => o.answer)])].map((a) => GRADED_KEYS[a]))
/** The same for the names. Somebody whose account is gone has none. */
export const peopleOf = ({ expert, others }: Pick<VerdictFileRow, 'expert' | 'others'>): Array<string | null> => [...new Set([expert, ...others.map((o) => o.name)])]

const DOES: Readonly<Record<VerdictRowDoes, { key: string; tone: Tone }>> = {
  confirm: { key: 'specs.verdictFiles.does.confirm', tone: 'good' },
  suggest: { key: 'specs.verdictFiles.does.suggest', tone: 'care' },
  question: { key: 'specs.verdictFiles.does.question', tone: 'care' },
  point: { key: 'specs.verdictFiles.does.point', tone: 'care' },
  mark: { key: 'specs.verdictFiles.does.mark', tone: 'none' },
  stays_open: { key: 'specs.verdictFiles.does.stays_open', tone: 'none' },
  counts: { key: 'specs.verdictFiles.does.counts', tone: 'none' },
}
const DID = { confirmed: DOES.confirm, suggested: DOES.suggest, point: DOES.point, marked: DOES.mark, none: null, taken_back: { key: 'specs.verdictFiles.does.takenBack', tone: 'none' } } as const

/** What happens with a row, or what happened; null: nothing is to say of it. `state`: that of the file. */
export function doesOf(row: Pick<VerdictFileRow, 'state' | 'does' | 'effect' | 'problem' | 'answer'>, state: VerdictFileState): { key: string; tone: Tone } | null {
  if (row.effect === 'taken_back') return DID.taken_back
  switch (row.state) {
    case 'empty':
      return null
    case 'problem':
      return needsAnswer(row) && state === 'read' ? { key: 'specs.verdictFiles.does.asked', tone: 'bad' } : { key: 'specs.verdictFiles.does.leftOut', tone: 'none' }
    case 'left_out':
      return { key: 'specs.verdictFiles.does.leftOut', tone: 'none' }
    case 'same':
      return { key: 'specs.verdictFiles.does.same', tone: 'none' }
    case 'taken':
      if (row.effect === null) return { key: 'specs.verdictFiles.does.writing', tone: 'none' }
      // both sides of a question say so, whatever was written at the rule beside it
      return row.does === 'question' ? DOES.question : (DID[row.effect] ?? (row.answer === 'unknown' ? DOES.stays_open : DOES.counts))
    case 'new':
    case 'changes':
      return row.does && DOES[row.does]
  }
}

// ---- what is unclear ----

const PROBLEM_KEYS = {
  unknown_word: 'specs.verdictFiles.problem.unknown_word',
  no_verdict: 'specs.verdictFiles.problem.no_verdict',
  two_verdicts: 'specs.verdictFiles.problem.two_verdicts',
  words_changed: 'specs.verdictFiles.problem.words_changed',
  contradicts: 'specs.verdictFiles.problem.contradicts',
  too_long: 'specs.verdictFiles.problem.too_long',
  no_rule: 'specs.verdictFiles.problem.no_rule',
  other_sample: 'specs.verdictFiles.problem.other_sample',
} as const satisfies Record<VerdictRowProblem, string>

export function problemWords({ problem, said, expert }: Pick<VerdictFileRow, 'problem' | 'said' | 'expert'>): Words | null {
  if (problem === null) return null
  if (problem === 'two_verdicts') return expert === null ? { key: 'specs.verdictFiles.problem.two_verdictsNobody' } : { key: PROBLEM_KEYS[problem], values: { name: expert } }
  return { key: PROBLEM_KEYS[problem], values: { said, max: formatNumber(L.rightChars) } }
}
/** Somebody has to say what the row means. A row of no rule of this sample cannot count, whatever it means. */
export const needsAnswer = ({ problem }: Pick<VerdictFileRow, 'problem'>): boolean => problem !== null && problem !== 'no_rule' && problem !== 'other_sample'

/** What is right by a row: a verdict that says "right" needs no other words. */
export const rightWords = ({ answer, right }: Pick<VerdictFileRow, 'answer' | 'right'>): string | null => (right === null || answer === 'right' || answer === 'unknown' ? null : ruleWords(right))

// ---- what the page can do with the file ----

/** Why a file cannot be taken over now; null: it can be. */
export function notNowKey(file: Pick<VerdictFile, 'needsExpert' | 'counts'>): string | null {
  if (file.counts.take === 0) return 'specs.verdictFiles.act.nothing'
  return file.needsExpert ? 'specs.verdictFiles.act.needsName' : null
}

/** What is said below the numbers of the file, in the order in which it matters. */
export type Note = Words & { is: 'writing' | 'removing' | 'taken' | 'taken_back' | 'kept' | 'late' | 'doubled' | 'problems' }
export function notesOf(file: VerdictFile, dateTime: (iso: string) => string): Note[] {
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const by = (is: 'taken' | 'taken_back', words: [named: string, without: string], who: VerdictFileHead['takenBy'], at: string | null): Note[] =>
    at === null ? [] : [{ is, key: who?.name ? words[0] : words[1], values: { date: dateTime(at), ...(who?.name ? { name: who.name } : {}) } }]
  if (file.state === 'taken') {
    return [
      ...by('taken', ['specs.verdictFiles.note.takenBy', 'specs.verdictFiles.note.taken'], file.takenBy, file.takenAt),
      ...(file.waiting > 0 ? [{ is: 'writing', key: 'specs.verdictFiles.note.writing', values: n(file.waiting) } as const] : []),
    ]
  }
  if (file.state === 'taken_back') {
    return [
      ...by('taken_back', ['specs.verdictFiles.note.takenBackBy', 'specs.verdictFiles.note.takenBack'], file.takenBackBy, file.takenBackAt),
      ...(file.waiting > 0 ? [{ is: 'removing', key: 'specs.verdictFiles.note.removing', values: n(file.waiting) } as const] : []),
      ...(file.waiting === 0 && file.kept > 0 ? [{ is: 'kept', key: 'specs.verdictFiles.note.kept', values: n(file.kept) } as const] : []),
    ]
  }
  return [
    ...(file.isLate ? [{ is: 'late', key: 'specs.verdictFiles.note.late' } as const] : []),
    ...(file.doubled > 0 ? [{ is: 'doubled', key: 'specs.verdictFiles.note.doubled', values: n(file.doubled) } as const] : []),
  ]
}

// ---- the address ----

export const SHOWS = VERDICT_ROW_SHOWS

// ---- what the API refuses ----

/** `stale`: the page shows what is not there any more, so it reads it again. `field`: the sentence stands at the file, or at the name. `other`: the sample that the file is of. */
export type VerdictProblem = SpecsProblem & { stale?: boolean; at?: 'file' | 'expert'; other?: { systemId: string; sampleId: string; number: number } }

const FAULT_KEYS = {
  empty: 'specs.verdictFiles.fault.empty',
  unreadable: 'specs.verdictFiles.fault.unreadable',
  picture: 'specs.verdictFiles.fault.picture',
  not_verdicts: 'specs.verdictFiles.fault.not_verdicts',
  no_verdict_column: 'specs.verdictFiles.fault.no_verdict_column',
  old_excel: 'specs.verdictFiles.fault.old_excel',
  open_document: 'specs.verdictFiles.fault.open_document',
  locked: 'specs.verdictFiles.fault.locked',
  too_large: 'specs.verdictFiles.fault.too_large',
  too_many_rows: 'specs.verdictFiles.fault.too_many_rows',
  other_sample: 'specs.verdictFiles.fault.other_sample',
} as const satisfies Record<VerdictFileFault, string>
const REFUSED_KEYS: Readonly<Record<string, string>> = {
  file_state: 'specs.verdictFiles.error.file_state',
  file_changed: 'specs.verdictFiles.error.file_changed',
  file_nothing: 'specs.verdictFiles.error.file_nothing',
  file_busy: 'specs.verdictFiles.error.file_busy',
}

export const tooLarge = (): VerdictProblem => ({ key: FAULT_KEYS.too_large, values: { size: formatBytes(L.fileBytes) }, at: 'file' })

export function verdictProblem(error: unknown): VerdictProblem {
  const reason = reasonOf(error)
  if (reason !== undefined && Object.hasOwn(FAULT_KEYS, reason)) {
    if (reason === 'too_large') return tooLarge()
    const problem: VerdictProblem = { key: FAULT_KEYS[reason as VerdictFileFault], at: 'file' }
    if (reason === 'too_many_rows') return { ...problem, values: { max: formatNumber(L.rows) } }
    if (reason !== 'other_sample') return problem
    const [sampleId, systemId, number] = [detailString(error, 'sampleId'), detailString(error, 'systemId'), detailNumber(error, 'sample') ?? 0]
    return { ...problem, values: { number: formatNumber(number) }, ...(sampleId && systemId ? { other: { sampleId, systemId, number } } : {}) }
  }
  if (reason === 'file_expert') return { key: 'specs.verdictFiles.act.needsName', stale: true }
  if (reason === 'file_many') return { key: 'specs.verdictFiles.error.file_many', values: { max: formatNumber(L.files) } }
  if (reason !== undefined && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]!, stale: true }
  if (codeOf(error) === 'payload_too_large') return tooLarge()
  if (codeOf(error) === 'not_found') return { key: 'specs.verdictFiles.error.gone', stale: true, gone: true }
  return sampleProblem(error)
}
