/**
 * Does a number come out that is made of several sources (#2462)? It is held against its known answer like every other number, and then it is worked out a second time: as the sum of its groups.
 * What is a part of a whole has to add up to the whole. When it does not, rows are counted twice or left out on the way from one table to the next, and a number that looks right in total is wrong
 * in each answer that is split.
 *
 * Who asks the sources, and puts their rows together where a sum needs several of them, is given from outside (`AskSeveral`): that takes a closed process, and no small program has one.
 */
import { type Askable, type AskableTable, objectsOf, objectsOfNumber, objectsOnWay } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { type AcrossNumber, checkAcross, type FieldAt, isNever, type MapForNumbers, partsOf, type Split, splitsOf, type WantedOf } from '@nexgile/agent-spec/meanings'
import { NumberSchema, type PackageNumber } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import type { DatabaseEngine, TableDescription } from '../from-sql/describe.ts'
import { type Ask, NoNumber, notAddedUp, workOut, WHOLE, type WorkedLine } from '../numbers/index.ts'
import { type Exact, NotWritten, written } from '../questions/index.ts'
import { failed, notRun, passed, whatIsWrong, WHY_NOT, withoutPapers, type Checked } from './look.ts'
import { comparedWith, noNumber, type NumberLook } from './numbers.ts'
import type { NoAnswer, RowQuestions } from './rows.ts'
import { quote } from './say.ts'

/** The name of the second result: the same number, as the sum of its groups. */
export const SECOND_WAY = 'second way'

/** A table of the map where it lies. */
export interface TableThere {
  /** As the map describes it. `connection` is the name of its source, and every row of it counts. */
  asked: AskableTable
  engine: DatabaseEngine
  table: TableDescription
  /** By which clock the database writes a time without a zone. */
  clock: string
  lines: NonNullable<RowQuestions['lines']>
}
/** Asks the tables of several sources, each in its own database. `askSeveral` of `@nexgile/data-across/check` is the one that there is. */
export type AskSeveral = (given: { map: MapForNumbers; tables: readonly TableThere[]; today: string; signal: AbortSignal }) => Ask

/** A source did not answer, so nobody knows anything about the number. */
export class NotHeard extends Error {
  constructor(readonly source: string, readonly why: NoAnswer) {
    super(`${source}: ${WHY_NOT[why]}`)
  }
}

export interface ReadyAcross {
  content: EntryContent
  /** Null: `no` says why nothing can be asked. */
  number: AcrossNumber | null
  known: PackageNumber['known']
  no: Checked | null
  /** The tables that it goes over. */
  objects: string[]
  /** What it can be split by, the fields that lie furthest from its rows first: on a way through several tables a row is lost, or comes twice. Of those the ones with few values. */
  splits: readonly { split: Split; objects: string[] }[]
}

/** So many splits are tried, when the one before has too many groups. */
const TRIES = 3

/** What has to be asked, out of the map alone. `mayAsk`: whether somebody said where the table of an object is, and it is asked in SQL. Only then a number is split by something in it. */
export function readyAcross(content: EntryContent, { overThings }: Askable, mayAsk: (object: string) => boolean): ReadyAcross {
  const none = (no: Checked): ReadyAcross => ({ content, number: null, known: undefined, no, splits: [], objects: [] })
  const read = NumberSchema.safeParse(withoutPapers(content))
  if (!read.success) return none(failed('formula', [], whatIsWrong(read.error.issues)))
  const { map, reach } = overThings!
  const { number, problems } = checkAcross(content.id, map, reach)
  if (number === null) return none(failed('formula', [], whatIsWrong(problems.filter(({ severity }) => severity === 'error'))))
  const isAdded = number.parts.some(({ calls }) => calls.some(({ name }) => name === 'sum' || name === 'count'))
  const steps = ({ ways }: Split): number => Math.max(...[...ways.values()].map((way) => way.length))
  const isKey = ({ object, field }: Split): boolean => map.objects[object]!.key.includes(field)
  const isOfFew = ({ object, field }: Split): boolean => { const of = map.objects[object]!.fields[field]!; return of.type === 'boolean' || ('enum' in of && of.enum !== undefined) }
  const splits = isAdded ? splitsOf(map, number, reach).fields.filter((split) => !isKey(split)).map((split) => ({ split, objects: [...new Set([split.object, ...[...split.ways.values()].flatMap(objectsOnWay)])] })).filter(({ objects }) => objects.every(mayAsk))
    .sort(({ split: a }, { split: b }) => steps(b) - steps(a) || Number(isOfFew(b)) - Number(isOfFew(a))).slice(0, TRIES) : []
  return { content, number, known: read.data.known, no: null, objects: [...new Set(objectsOfNumber(number))], splits }
}

export interface AcrossAt {
  askable: Askable
  ask: Ask
  /** Whether a field says something about a person. */
  isPersonal(object: string, field: string): boolean
  /** `false`: no value of a row may stand in a sentence. */
  examples: boolean
  /** Whether the time of this entry is over. */
  isOver(): boolean
}

export async function checkNumberAcross({ content, number, known, splits }: ReadyAcross & { number: AcrossNumber }, { askable, ask, isPersonal, examples, isOver }: AcrossAt): Promise<NumberLook> {
  const { map } = askable.overThings!
  const whole: WantedOf = { ...WHOLE, days: known?.from !== undefined && known.to !== undefined ? [{ from: known.from, to: known.to }] : null, known: known !== undefined }
  const titleOf = (id: string): string => map.numbers[id]?.title ?? id
  const workedOut = async (wanted: WantedOf): Promise<WorkedLine[]> => (await workOut([number], [wanted], ask, titleOf)).lines
  // a sum over the rows of a few people says something about them
  const isShown = examples && !number.parts.flatMap(({ calls, where }) => [...calls, ...(where ? [where] : [])]).flatMap(fieldsIn).some(({ object, field }) => isPersonal(object, field) || isNever(map.objects[object]!.fields[field]))

  let total: WorkedLine
  try {
    total = (await workedOut(whole))[0]!
  } catch (error) {
    return noNumber(content, whyNone(error, examples))
  }
  const look = comparedWith(known, total.values[0]!.value, { unit: number.unit, isShown })
  const second = await asGroups()
  return second === null ? look : { ...look, results: [...look.results, second] }

  /** Null: nothing in it can be added up again, or it can be split by nothing with few enough groups. */
  async function asGroups(): Promise<Checked | null> {
    for (const { split } of splits) {
      try {
        const wrong = notAsWhole(await workedOut({ ...whole, splits: [split] }), total)
        if (wrong === null) return passed(SECOND_WAY)
        // somebody can have written into a source in between
        const again = (await workedOut(whole))[0]!
        if (notAsWhole([again], total) !== null) return notRun(SECOND_WAY, 'The rows changed while they were counted. Check it once more, at a time when less is written.')
        const says = isShown ? `: its groups come to ${written(wrong.groups, 6)}, and without groups it is ${written(wrong.whole, 6)}` : ''
        return failed(SECOND_WAY, [{ code: 'not_added_up', fields: [split.field], count: 1, of: 1, text: `Split by ${quote(split.title)}, ${quote(titleOf(wrong.number))} does not add up to the whole${says}. On the way to that field a row is counted twice, or left out.` }])
      } catch (error) {
        if (isOver()) return notRun(SECOND_WAY, 'The time was over before its groups were added up.')
        if (error instanceof NoNumber && error.why === 'too_much') continue
        return { ...whyNone(error, examples), name: SECOND_WAY, outcome: 'not_run' }
      }
    }
    return null
  }

  /** The first sum whose groups come to something else than the whole. */
  function notAsWhole(lines: readonly WorkedLine[], { sums }: WorkedLine): { number: string; groups: Exact; whole: Exact } | null {
    const wrong = notAddedUp(number, lines.map((line) => line.sums[0]!), sums[0]!).find((one) => !isNear(one.groups, one.whole))
    return wrong === undefined ? null : { ...wrong, number: number.parts.find(({ name }) => wrong.sum.startsWith(`${name}.`))!.number }
  }
}

/** In the trees of such a number a column is `[object, field]`. */
const fieldsIn = (expr: Expr): FieldAt[] => [...partsOf(expr)].flatMap((one) => { if (one.kind !== 'reference' || one.reference.root !== 'row') return []; const [object, field] = one.reference.path; return [{ object: object!, field: field! }] })

/** A database adds up columns of the sort `double` in any order, and each order has other last digits. */
const NEAR = 1_000_000_000n
function isNear(a: Exact, b: Exact): boolean {
  const difference = a.over * b.under - b.over * a.under
  const most = b.over * a.under
  return (difference < 0n ? -difference : difference) * NEAR <= (most < 0n ? -most : most)
}

function whyNone(error: unknown, examples: boolean): Checked {
  if (error instanceof NotHeard) return notRun('formula', `${quote(error.source)} did not answer. ${WHY_NOT[error.why]}`)
  if (error instanceof NotWritten) return failed('formula', [], error.message)
  // with fewer rows, or more time, there would be one. So nobody knows whether it is right
  if (error instanceof NoNumber && error.why === 'too_much') return notRun('formula', error.message)
  if (error instanceof NoNumber) return failed('formula', [], error.isOfRows && !examples ? 'With the rows that are there now it cannot be worked out. Why, this check says only where it may name values of a row.' : error.message)
  throw error
}
