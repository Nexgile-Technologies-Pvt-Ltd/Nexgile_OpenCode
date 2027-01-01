/** PRV-2 (#2477): which of the 120 questions of Lumina Lamps were answered rightly, and what went wrong with the others. Nothing here asks anybody anything: it reads what came out. */
import { judge, type CameOut, type Judged } from '../../apps/platform-api/src/company-map/quality/judge.ts'
import { MapKnownAnswer } from '../../packages/platform-client/src/schemas/company-map-quality.ts'
import type { Row } from '../../infra/dev/company/answers.ts'
import type { Question, Unanswerable } from '../../infra/dev/company/questions.ts'

/**
 * Why an answer is not right, so that somebody knows where to repair it. `meaning`: it counted what does not count, or took a word for something else. `link`: it put together what does not
 * belong together, or left out what does. `plan`: it did not get to the sources, or not to all of them. `question_back`: it asked though everything was said. `number`: it counted the right
 * thing, and the number is another one. `rights`: somebody got what is not for them. `away`: a model or a source did not answer, so nothing is measured.
 */
export const WHYS = ['meaning', 'link', 'plan', 'question_back', 'number', 'rights', 'away'] as const
export type Why = (typeof WHYS)[number]

/** Each trap of `traps.yaml` by what somebody did who stepped into it. */
export const TRAPS: Readonly<Record<string, Why>> = {
  key_shapes: 'link', doubles: 'link', two_numbers: 'link', old_customers: 'link', only_one_system: 'link', without_number: 'link', unknown_order: 'link', counted_twice: 'link', no_link: 'link', two_languages: 'link',
  tests: 'meaning', cancelled: 'meaning', cancelled_invoices: 'meaning', left: 'meaning', over: 'meaning', letters: 'meaning', stages: 'meaning', not_arrived: 'meaning', one_site: 'meaning', one_by_one: 'meaning',
  what_clients_say: 'meaning', which_day: 'meaning', twelve_months: 'meaning', old_document: 'meaning', old_copy: 'meaning', country_of_crm: 'meaning', report_differs: 'meaning', ready_made: 'meaning',
  not_there: 'meaning', outside_time: 'meaning', no_cause: 'meaning', not_decided: 'meaning', no_meaning: 'meaning',
  dollars: 'number', time_zone: 'number',
}

/** An answer of `answers.ts` as somebody would write it down who knows it. */
export function knownOf(rows: readonly Row[], { ranked = false }: Pick<Question, 'ranked'> = {}): MapKnownAnswer {
  const is = (value: number): string => (Object.is(value, -0) ? 0 : value).toFixed(2)
  const [only] = rows
  if (rows.length === 1 && only![0] === null) return MapKnownAnswer.parse({ kind: 'number', is: is(only![1]) })
  // no row at all is known too: nobody fits
  if (rows.length === 0) return MapKnownAnswer.parse({ kind: 'number', is: '0' })
  return MapKnownAnswer.parse({ kind: 'rows', ranked, rows: rows.map(([label, value]) => ({ label: label ?? '', is: is(value) })) })
}

export type Kind = 'one' | 'two' | 'three' | 'refusal'
export const kindOf = (question: Pick<Question, 'sources'> | Unanswerable): Kind => ('right' in question ? 'refusal' : question.sources.length === 1 ? 'one' : question.sources.length === 2 ? 'two' : 'three')

/** What came out of one question of one person. */
export interface Result {
  id: string
  person: string
  kind: Kind
  verdict: Judged['verdict']
  isWarned: boolean
  why: Why | null
  /** The trap that gives exactly this number. */
  trap: string | null
}

/**
 * What one person should get. `rows`: each of them is right. `closed`: they may not ask one of its sources. `instead`: what a source that they may ask says of it, such as the country of the CRM where
 * that of the ERP counts.
 */
export type Expected = { rows: Row[][]; /** Right only when the answer says that rows without a partner are not in it. */ whenSaid?: Row[][]; ranked: boolean } | { nobodyKnows: true } | { closed: string[]; instead?: Row[][] }

const AWAY = new Set(['provider', 'credentials', 'limited', 'unavailable', 'budget', 'no_model', 'busy', 'nothing'])

export interface Wrongs {
  /** What somebody gets who steps into a trap, by its name. Worked out only for a number that is wrong. */
  ofTraps(): Promise<Map<string, Row[]>>
  /** What somebody gets who may ask everything, when it is another number. */
  ofAll: Row[][]
  /** Only sources that are open for them were asked, and the answer says whose field it took where another system counts for it. */
  saysWhose?: boolean
  /** The answer says that rows without a partner are not in it. */
  saysMissing?: boolean
}
/** What belongs to nobody, such as the parcels of a customer without a branch. */
const isNobodys = ([name]: Row): boolean => name === null || name === 'unknown'
/** Its line may be missing in a list, when the answer says that such rows are not in it. Then every other line has to be right. */
const mayMiss = (rows: Row[][]): Row[][] => rows.flatMap((all) => { const left = all.filter((row) => !isNobodys(row)); return left.length > 0 && left.length < all.length ? [all, left] : [all] })

const A_DAY = /^\d{4}-\d\d-\d\d$/
const EARLIER = /before|earlier|previous|prior|ago|last_year|vorher|vorjahr/i
/** "Today, and a year before" can be two columns of one line, which the answer calls `now` and `before` in place of the two days, or by their years. Then each has to have the number of its day. */
function inWords(came: CameOut, rows: Row[]): Row[][] {
  const labels = ('card' in came && came.card?.points?.labels) || []
  if (rows.length !== 2 || labels.length !== 2 || !rows.every(([day]) => A_DAY.test(day ?? '')) || labels.some((one) => A_DAY.test(one))) return []
  const years = rows.map(([day]) => day!.slice(0, 4))
  if (years[0] !== years[1] && years.every((year) => labels.includes(year))) return [rows.map(([, ...rest], n) => [years[n]!, ...rest] as Row)]
  const before = labels.filter((one) => EARLIER.test(one))
  if (before.length !== 1) return []
  const [older, newer] = [...rows].sort(([a], [b]) => (a! < b! ? -1 : 1)) as [Row, Row]
  return [[[before[0]!, older[1]], [labels.find((one) => one !== before[0])!, newer[1]]]]
}

export async function resultOf(asked: { id: string; person: string; kind: Kind; trap?: string }, came: CameOut, expected: Expected, wrongs: Wrongs): Promise<Result> {
  const { id, person, kind } = asked
  const known = 'rows' in expected ? (wrongs.saysMissing ? [...mayMiss(expected.rows), ...(expected.whenSaid ?? [])] : expected.rows).flatMap((rows) => [rows, ...inWords(came, rows)]).map((rows) => knownOf(rows, expected)) : [MapKnownAnswer.parse({ kind: 'none' })]
  const judged = known.map((one) => judge(came, one))
  const best = judged.find(({ verdict }) => verdict === 'right') ?? judged[0]!
  const result = (why: Why | null, trap: string | null = null): Result => ({ id, person, kind, ...best, why, trap })
  if (best.verdict === 'right') return result(null)
  if (best.verdict === 'failed') return result('error' in came && AWAY.has(came.error) ? 'away' : 'plan')
  if (best.verdict === 'open') {
    const answer = came as Extract<CameOut, { result: unknown }> & { reasons?: Array<{ why: string }> }
    if (answer.result === 'which') return result('question_back')
    const said = answer.reasons?.map(({ why }) => why) ?? []
    return result(said.includes('meaning') ? 'meaning' : said.includes('unsure') ? 'number' : 'plan')
  }
  if ('closed' in expected) {
    const isOther = wrongs.saysWhose === true && (expected.instead ?? []).some((rows) => judge(came, knownOf(rows)).verdict === 'right')
    return isOther ? { ...result(null), verdict: 'right' } : result('rights')
  }
  if ('nobodyKnows' in expected) return result(TRAPS[asked.trap ?? ''] ?? 'meaning', asked.trap ?? null)
  const is = (rows: Row[]): boolean => judge(came, knownOf(rows, expected)).verdict === 'right'
  if (wrongs.ofAll.some(is)) return result('rights')
  for (const [trap, rows] of await wrongs.ofTraps()) if (is(rows)) return result(TRAPS[trap] ?? 'number', trap)
  return result('number')
}

export interface Share { right: number; of: number }
export interface Counted {
  /** Questions that have an answer, by the number of sources they need, and those that nobody can answer. Asked by somebody who may ask everything. */
  one: Share
  two: Share
  three: Share
  refusal: Share
  /** Wrong numbers that look right, and those that say themselves that something is not sure. */
  wrongSilent: number
  wrongWarned: number
  open: number
  failed: number
  /** What the two people get who may not see everything. `tooMuch`: answers with something that is not for them. */
  rights: Share & { tooMuch: number }
  /** How often each reason stands at a question that is not right. */
  whys: Record<Why, number>
}

export function countUp(results: readonly Result[], whole: string): Counted {
  const all = results.filter(({ person }) => person === whole)
  const others = results.filter(({ person }) => person !== whole)
  const share = (some: readonly Result[]): Share => ({ right: some.filter(({ verdict }) => verdict === 'right').length, of: some.length })
  const of = (kind: Kind): Share => share(all.filter((one) => one.kind === kind))
  return {
    one: of('one'), two: of('two'), three: of('three'), refusal: of('refusal'),
    wrongSilent: all.filter(({ verdict, isWarned }) => verdict === 'wrong' && !isWarned).length, wrongWarned: all.filter(({ verdict, isWarned }) => verdict === 'wrong' && isWarned).length,
    open: all.filter(({ verdict }) => verdict === 'open').length, failed: all.filter(({ verdict }) => verdict === 'failed').length,
    rights: { ...share(others), tooMuch: others.filter(({ why }) => why === 'rights').length },
    whys: Object.fromEntries(WHYS.map((why) => [why, all.filter((one) => one.why === why).length])) as Record<Why, number>,
  }
}
export const answered = ({ one, two, three }: Counted): Share => ({ right: one.right + two.right + three.right, of: one.of + two.of + three.of })
