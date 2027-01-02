/**
 * PRV-2 (#2477): whether an answer is the one that somebody knows to be right (docs/agents/company-map-measured.md). The page Quality and `bun run map:measure` judge with these lines, so a
 * customer's questions and ours are counted the same way.
 *
 * A number is right when it is the known one up to as many digits as the known one has. Rows are right when each known name has its number and no other name is there (a line without a name and without a number says nothing); their order counts only
 * where somebody said so. Where nobody can know an answer, right is that there is no number.
 */
import { exactOf, isAsWritten, times } from '@nexgile/agent-ontology/questions'
import type { DataAnswerCard, MapAnswer, MapKnownAnswer } from '@nexgile/platform-client'
import { isBesideNote } from '@nexgile/shared/databases/answer-notes'
import { namesOfLine } from '@nexgile/shared/databases/answer-words'
import { BESIDE } from '../ask/with-map.ts'

/**
 * `right`: the known answer, or none where nobody can know it. `wrong`: another number, or a number that nobody can know. `open`: no number, though there is one: it was refused, or asked back.
 * `failed`: nobody can say, because a source, a model or a limit stood in the way.
 */
export const VERDICTS = ['right', 'wrong', 'open', 'failed'] as const
export type Verdict = (typeof VERDICTS)[number]
export interface Judged {
  verdict: Verdict
  /**
   * A wrong number that says itself that something is not sure: that it was counted in one way only, or that the two ways differ. One out of the company map says so only when they differ, and when
   * something stands right beside it (ACR-6): many rows without a partner, or two numbers that do not count the same rows. That nobody counted who has none stands below most answers, and warns of nothing.
   */
  isWarned: boolean
}

/** What came out of a question: the answer, or the word of a failure. */
export type CameOut = (Pick<MapAnswer, 'result' | 'card'> & Partial<Pick<MapAnswer, 'no'>>) | { error: string }
/** The source was asked, and has no number for it; or what it rests on gives none now. */
const HAS_NONE: ReadonlySet<string | undefined> = new Set(['no_rows', 'no_value', 'stopped'])

const CENTS = /^(?:cents?|ct|¢)$/i
/** `1.234,5` is for people: what comes here was written by a database or by our own form. */
export function isNumber(value: string | null, unit: string | null, known: string): boolean {
  const exact = value === null ? null : exactOf(value)
  if (!exact) return false
  return isAsWritten(exact, known) || (CENTS.test(unit?.trim() ?? '') && isAsWritten(times(exact, { over: 1n, under: 100n }), known))
}
/** Names are the same however they are spaced, in capitals or not, and with or without the signs that only turn a line around: `berlin ` is Berlin. Whoever has none is `-`. */
export const plain = (label: string | null): string => (label ?? '').normalize('NFKC').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/^(?:null|unknown|none|n\/a|—|–|)$/, '-')

/** Each name with its numbers, one for each column. */
/** `also`: the names of a day of the week or a month, which the source counts and people do not. */
function rowsOf({ points, value, unit }: DataAnswerCard): Array<{ label: string; also: string[]; values: Array<string | null> }> {
  if (!points) return value === null ? [] : [{ label: plain(unit), also: [], values: [value] }]
  // a line without a name that has no number in it says nothing, such as the claims of nobody over the orders of nobody
  return points.labels.map((label, at) => ({ label: plain(label), also: points.of ? namesOfLine(label, points.of).map(plain) : [], values: points.series.map(({ values }) => values[at] ?? null) })).filter(({ label, values }) => label !== '-' || values.some((value) => value !== null))
}

function isSame(card: DataAnswerCard, known: Exclude<MapKnownAnswer, { kind: 'none' }>): boolean {
  if (known.kind === 'number') return [known.is, ...known.also].some((one) => isNumber(card.value, card.unit, one))
  // of one that was cut off nobody has seen the rest
  if (card.points?.isCut) return false
  const rows = rowsOf(card)
  if (rows.length !== known.rows.length) return false
  const fits = (row: (typeof rows)[number] | undefined, { label, is }: { label: string; is: string }): boolean => row !== undefined && (row.label === plain(label) || row.also.includes(plain(label)) || row.label.startsWith(`${plain(label)}${BESIDE}`)) && row.values.some((value) => isNumber(value, card.unit, is))
  if (known.ranked) return known.rows.every((one, at) => fits(rows[at], one))
  const left = [...rows]
  return known.rows.every((one) => {
    const at = left.findIndex((row) => fits(row, one))
    return at >= 0 && left.splice(at, 1).length === 1
  })
}

const isSaidBeside = ({ missing = [], says = [] }: DataAnswerCard): boolean => missing.some(({ level }) => level === 'beside') || says.some(isBesideNote)

export function judge(came: CameOut, known: MapKnownAnswer): Judged {
  if ('error' in came || (came.result === 'no' && !HAS_NONE.has(came.no?.why))) return { verdict: 'failed', isWarned: false }
  const { card } = came
  if (came.result !== 'card' || card === null || card.kind === 'nothing') return { verdict: known.kind === 'none' ? 'right' : 'open', isWarned: false }
  if (known.kind !== 'none' && isSame(card, known)) return { verdict: 'right', isWarned: false }
  // a number of the map is counted in one way, and it looks as sure as one that was counted in two
  return { verdict: 'wrong', isWarned: card.across ? card.check.state === 'differs' || isSaidBeside(card) : card.check.state !== 'same' }
}
