/**
 * Rows of one source that found no partner in another one (#2461, docs/agents/questions-across.md). `@nexgile/data-across` counts them. Here stands what the record keeps of it, and what an agent
 * is told. Of too many there is no number, and the sentence says what can be asked in its place.
 */
import type { PlanPart } from '@nexgile/data-across/plan'
import type { PartnersFound as Counted } from '@nexgile/data-across/run'
import type { PartnersFound } from '../../contracts/index.ts'

/** Parts that are asked only to count them: so many for a question, and for each sum of a number that is made of several. */
export const EXTRA_PARTS = 6
export const EXTRA_PARTS_OF_SUM = 2

type Side = PartnersFound['of']
const LEVELS: ReadonlyArray<PartnersFound['level']> = ['none', 'not_counted', 'below', 'beside', 'no_number']
/** Above 0: `a` is the worse one. */
const worse = (a: PartnersFound, b: PartnersFound): number => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (a.share ?? 0) - (b.share ?? 0)

/** The worst one first, and each link once: a question about several sums looks for the same partners in each. */
export function foundOf(counted: readonly Counted[]): PartnersFound[] {
  const all = counted.map((one): PartnersFound => {
    const { kind, of, partner, link = null } = one
    return one.notCounted === undefined
      ? { kind, of, partner, link, rows: one.rows, without: one.without, keys: one.keys, share: one.share, level: one.level, why: null }
      : { kind, of, partner, link, rows: null, without: null, keys: null, share: null, level: 'not_counted', why: one.notCounted }
  })
  return once(all.sort((a, b) => worse(b, a)), ({ of, partner, link }) => [placeOf(of), placeOf(partner), link])
}
const placeOf = ({ connection, object }: Side): string[] => [connection, object]
function once(all: readonly PartnersFound[], keyOf: (one: PartnersFound) => unknown): PartnersFound[] {
  const seen = new Set<string>()
  return all.filter((one) => { const key = JSON.stringify(keyOf(one)); return !seen.has(key) && seen.add(key) })
}

const many = (count: number): string => count.toLocaleString('en-US')
const inWords = ({ connection, title }: Side): string => `"${title}" in the connection "${connection}"`
/** Never 0 where one is missing, nor 100 where one is there. */
function shareOf({ share, rows, without }: PartnersFound): string {
  if (share! > 0 && share! < 0.1) return '< 0.1 %'
  if (share! > 99 && without! < rows!) return '> 99 %'
  return `${share!.toLocaleString('en-US', { maximumFractionDigits: share! < 10 ? 1 : 0 })} %`
}
/** With as many digits as it takes to see that it is more. */
function shareAbove(one: PartnersFound, border: number): string {
  const digits = [0, 1, 2, 3].find((at) => Number(one.share!.toFixed(at)) > border)
  return one.share! > 99 || digits === undefined ? shareOf(one) : `${one.share!.toFixed(digits)} %`
}
const WHY: Readonly<Record<NonNullable<PartnersFound['why']>, string>> = {
  rights: 'the person who asks may see only some rows there', too_large: 'too much would be read for that alone', not_possible: 'a row counts here only together with others', failed: 'a source gave no answer to it in time',
}

/** For the agent, and for whoever reads its answer. */
export function notesOf(found: readonly PartnersFound[]): string[] {
  // two links between the same two objects are one sentence, because nobody could tell which of them it means
  const told = once(found, ({ of, partner }) => [placeOf(of), placeOf(partner)])
  const counted = told.filter(({ level }) => level !== 'none' && level !== 'not_counted').map((one) => {
    const { kind, of, partner, rows, without, keys, level } = one
    const isOne = without === 1
    return [
      `${many(without!)} of ${many(rows!)} rows of ${inWords(of)} (${shareOf(one)}) ${isOne ? 'has' : 'have'} no ${inWords(partner)}, so ${kind === 'lost' ? `${isOne ? 'it is' : 'they are'} not in this answer` : `what comes from there is empty for ${isOne ? 'it' : 'them'}`}.`,
      ...(keys! > 0 && keys! < without! ? [`They ask for ${many(keys!)} that ${keys === 1 ? 'is' : 'are'} not there.`] : []),
      ...(level === 'beside' ? ['Say this right beside the number.'] : []),
    ].join(' ')
  })
  const notCounted = [...Map.groupBy(told.filter(({ why }) => why !== null), ({ why }) => why!)].map(([why, some]) =>
    `Nobody counted ${new Intl.ListFormat('en-US').format(some.map(({ of, partner }) => `how many rows of ${inWords(of)} have no ${inWords(partner)}`))}, because ${WHY[why]}. They would not be in this answer, or stand in it without what comes from there.`)
  return [...counted, ...notCounted]
}

/** What the other sources hold of a question for which `failed` gave nothing. Null: nothing of it is left. */
export function withoutOf(parts: ReadonlyArray<Pick<PlanPart, 'connection' | 'title' | 'isExtra' | 'isForPairs' | 'isForKeys'>>, failed: string): string | null {
  const left = [...new Set(parts.filter(({ connection, isExtra, isForPairs, isForKeys }) => connection !== failed && !isExtra && !isForPairs && !isForKeys).map(({ connection, title }) => `"${title}" in the connection "${connection}"`))]
  return left.length === 0 ? null : `Without it can be asked: ${new Intl.ListFormat('en-US').format(left)}.`
}

/** Why there is no number, and what has one. Null: there is one. */
export function noNumberOf([worst]: readonly PartnersFound[], counted: readonly Counted[]): string | null {
  if (worst?.level !== 'no_number') return null
  const { of, partner, rows, without, share } = worst
  const { missing } = counted.find((one) => one.notCounted === undefined && one.level === 'no_number' && one.share === share)!
  const isNone = without === rows
  // two systems know the same customer, and both call it that
  const [own, other] = of.title === partner.title ? [inWords(of), inWords(partner)] : [`"${of.title}"`, `"${partner.title}"`]
  return [
    `${isNone ? 'None' : `Only ${many(rows! - without!)}`} of ${many(rows!)} rows of ${inWords(of)} ${isNone || rows! - without! === 1 ? 'has' : 'have'} a ${inWords(partner)}. ${shareAbove(worst, missing.no_number)} would be missing, and the map allows ${missing.no_number} % at most, so there is no number: it would look right and be wrong.`,
    `What has an answer is the same about ${own} alone, without anything of ${other}, or a list of the rows of ${own} that have no ${other}.`,
    'Say this, and do not work the number out in another way. Whoever looks after the map can correct the link between the two, or allow more.',
  ].join(' ')
}
