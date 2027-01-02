/**
 * The pairs of a match (`ontology/matches/`, docs/agents/matching.md) for one question: two lists have no number in common, and the match finds the same ones in both by name, address, phone or
 * mail. A package holds no pair, so both lists are read for the question that needs them, with the rights of whoever asks and over the way of every other part, compared in a closed process and
 * forgotten. Whoever reads the very same lists in the next ten minutes, letter by letter, need not wait until they are compared again (`MadePairs`): of a pair its two keys stay in the memory so long.
 *
 * Nobody gets a pair out of a list that they may not see as a whole. Where there can be none, because of a right, of the map or of a limit, the question has its answer without them and says so.
 * A source that breaks, or a machine without room, is something else: the answer without the pairs would be another number than a moment before and a moment later. So there is none.
 */
import type { AskableTable } from '@nexgile/agent-spec/asked'
import { rightsOf } from '@nexgile/agent-spec/meanings'
import type { Match } from '@nexgile/agent-spec/schema'
import { bordersOf, type ClosedProcess, gistOfLists, MadePairs, MATCH_LIMITS, MATCH_PROCESS, matchClosed, matchRow, memoryFor, placesOf, RowsForMatch } from '@nexgile/data-across/match'
import type { SamePairs } from '@nexgile/data-across/run'
import { ownProcess, roomInContainer } from '../../own-process/index.ts'

/** For a test: what compares the lists, how many bytes this machine can still take, and what was compared a moment ago. */
export interface Matching { own?: ClosedProcess; room?: () => Promise<number | null>; made?: MadePairs }

/** One of the two lists, as it is asked for: the field that names a record, and behind it what is compared. */
export interface ListOfMatch { table: AskableTable; names: readonly string[] }
export interface ReadsLists {
  /** What the question was held against, with the rows that whoever asks may see. */
  table(object: string): AskableTable | null
  /** Whether everybody gets the same rows of this connection. */
  seesAll(connection: string): boolean
  /** About how many records are in it. Null: its source does not say it. */
  rowsOf(tables: readonly AskableTable[]): Promise<Array<number | null>>
  /** Every record of one list. Each row has the fields in the order of `names`, where the first one of two with the same name counts. */
  read(list: ListOfMatch, signal: AbortSignal): AsyncIterable<ReadonlyArray<ReadonlyArray<string | null>>>
  /** Why a list cannot be read, in words of ours, when its source has said no and will say it again. Null: it is a matter of this moment. */
  whyNever(error: unknown): string | null
}

/** There is no answer now, and a little later there can be one. */
export class NoPairsNow extends Error {}

const NOT_ALL = 'Whoever asks may not see all records of one of the two lists.'
const many = (count: number): string => count.toLocaleString('en-US')
const tooMany = ({ title }: AskableTable, rows: number | null): string =>
  `"${title}" has ${rows === null ? 'too many' : many(rows)} records: the two lists are read for each question, so each of them may have ${many(MATCH_LIMITS.rowsAnew)} at most.`

/** What stands in the way of a match before anything is read, or its two lists. */
function listsOf(match: Match, { table, seesAll }: ReadsLists): { why: string } | { from: ListOfMatch; to: ListOfMatch } {
  const [from, to] = [table(match.from.object), table(match.to.object)]
  // whoever sees some of the records only would hear of a pair who else is there
  if (!from || !to || [from, to].some(({ seen, connection }) => !seen || seen.where !== null || !seesAll(connection))) return { why: NOT_ALL }
  for (const [side, { title, fields, key }] of [['from', from], ['to', to]] as const) {
    // two lists are joined by what is compared, and by the field that names a record
    const closed = [...key, ...match.compare.flatMap((one) => one[side])].find((name) => !Object.hasOwn(fields, name) || !rightsOf(fields[name]).includes('join'))
    if (closed !== undefined) return { why: `Nothing may be joined by the field "${closed}" of "${title}", so nobody can compare it.` }
    if (key.length !== 1) return { why: `"${title}" has no single field that names a record.` }
  }
  const list = (side: 'from' | 'to', table: AskableTable): ListOfMatch => ({ table, names: [table.key[0]!, ...match.compare.flatMap((one) => one[side])] })
  return { from: list('from', from), to: list('to', to) }
}

/** What is wrong with this list will be wrong with it in a moment too. */
class Never extends Error {}

let here: ClosedProcess | undefined
/** One for each program: what it holds goes with it. */
const madeHere = new MadePairs()

/** Rejects with `NoPairsNow`, or with what `read` and `rowsOf` say, when there are no pairs only at this moment. */
export async function pairsOf(match: Match, lists: ReadsLists, signal: AbortSignal, { own = (here ??= ownProcess(MATCH_PROCESS)), room = roomInContainer, made = madeHere }: Matching = {}): Promise<SamePairs> {
  const both = listsOf(match, lists)
  if ('why' in both) return both
  const { from, to } = both
  const whyNever = (error: unknown): string | null => (signal.aborted ? null : lists.whyNever(error))
  const sizes = await lists.rowsOf([from.table, to.table]).catch((error: unknown) => {
    const why = whyNever(error)
    if (why === null) throw error
    return { why }
  })
  if ('why' in sizes) return sizes
  for (const [at, { table }] of [from, to].entries()) if ((sizes[at] ?? 0) > MATCH_LIMITS.rowsAnew) return { why: tooMany(table, sizes[at]!) }
  const noRoom = new NoPairsNow(`This machine has no memory left to compare "${from.table.title}" with "${to.table.title}". Ask again in a moment.`)
  const [free, records] = [await room(), sizes.reduce<number>((sum, size) => sum + (size ?? MATCH_LIMITS.rowsAnew), 0)]
  if (free !== null && free < memoryFor(records)) throw noRoom

  const [left, right] = [new RowsForMatch(), new RowsForMatch()]
  // when one of them fails, the other one is not read to its end
  const ends = new AbortController()
  const until = AbortSignal.any([signal, ends.signal])
  let failed: { why: unknown } | null = null
  const reading = async (side: 'from' | 'to', list: ListOfMatch, into: RowsForMatch): Promise<void> => {
    const at = [...new Set(list.names)]
    const places = placesOf((field) => (match.compare.find(({ as }) => as === field)?.[side] ?? []).map((name) => at.indexOf(name)))
    try {
      for await (const rows of lists.read(list, until)) {
        into.add(rows.map((row) => matchRow(row[0] ?? '', row, places)))
        if (into.count > MATCH_LIMITS.rowsAnew) throw new Never(tooMany(list.table, null))
      }
    } catch (error) {
      if (failed !== null) return
      const why = error instanceof Never ? null : whyNever(error)
      failed = { why: why === null ? error : new Never(why) }
      ends.abort()
    }
  }
  try {
    // both end before anything is said, so that no question goes on for which nobody waits
    await Promise.all([reading('from', from, left), reading('to', to, right)])
    signal.throwIfAborted()
    if (failed !== null) throw (failed as { why: unknown }).why
    const given = { borders: bordersOf(match) }
    const answer = await made.compare(gistOfLists('', given, left, right), (until) => matchClosed(own, { left, right, ...given }, until), Date.now, signal)
    if (answer.ok) return { pairs: answer.pairs.filter(({ result }) => result === 'same').sort((a, b) => b.sure - a.sure).map((pair) => ({ from: pair.left, to: pair.right })) }
    if (answer.why === 'too_much') return { why: 'Comparing the two lists took too long and was stopped.' }
    throw answer.why === 'no_room' ? noRoom : new NoPairsNow(`"${from.table.title}" and "${to.table.title}" could not be compared, because of a mistake of this machine. Ask again in a moment.`)
  } catch (error) {
    if (error instanceof Never) return { why: error.message }
    throw error
  } finally {
    left.forget()
    right.forget()
  }
}
