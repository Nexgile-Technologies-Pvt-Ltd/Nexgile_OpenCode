/**
 * "Stuttgart", "STUTTGART" and "stuttgart " are one town for whoever reads them, and three for a source (PRV-6, #2481). "How many customers in Stuttgart?" then finds the ones that were typed in well, and
 * a list by town has a line for each way of writing it. Which ways stand there only the source says: beside a condition it is asked for the other ways of the same text alone, and where values are counted,
 * or a list was cut, for the most frequent ones.
 */
import { typeOfData } from '../expr/index.ts'
import type { Expr } from '../expr/tree.ts'
import { partsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableLink, AskableTable } from './askable.ts'
import { type AskedBeside, both, fieldOf, needsItsTable, ofItsTable, pathOf, type Rows, sideOf } from './asked-beside.ts'
import type { CheckedKey, CheckedQuestion } from './check.ts'
import { conditionsIn } from './forgotten-codes.ts'
import { valuesOf } from './looks-past.ts'
import { namesItsRow } from './namesakes.ts'
import { placeOf, tablesOfSums } from './things.ts'
import { MOST_COLUMNS, titleOf } from './unexplained.ts'

/** In the notes of an answer with such values. */
export const OTHER_LETTERS = 'also has the same in other letters'
export const SEVERAL_WAYS = 'has the same in several ways of writing'
/** What each of these ways is in the answer. */
export const A_LINE = 'has a line of its own here'
export const ONE_MORE = 'counts here as one more'
/** How many there are when all ways of one count once. */
export const WRITTEN_ALIKE = 'Written alike, there are'
export const ONE_LINE = 'is in one line with the others here'

/** So many different values are looked at, and of a column with more the most frequent ones. */
const MOST_VALUES = 1_000
/** And so many can be put together in one line each. */
export const MOST_TOGETHER = 300
const MOST_SAID = 3
/** Whoever writes the condition again needs all of them. */
const MOST_NAMED = 8
/** A source reads each row for each of them, and their capitals do not count. */
const MOST_COMPARED = 12
/** "M" and "m" can be two sizes and "Mg" and "mg" two units, and "Ulm" and "ULM" are one town. */
const SHORT = 3
const UMLAUTS: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ẞ: 'SS' }
const BACK: Readonly<Record<string, string>> = { ae: 'ä', oe: 'ö', ue: 'ü', ss: 'ß', Ae: 'Ä', Oe: 'Ö', Ue: 'Ü', AE: 'Ä', OE: 'Ö', UE: 'Ü' }
const plain = (text: string): string => text.normalize('NFKC').replace(/\s+/gu, ' ').trim()
const spelledOut = (text: string): string => text.replace(/[äöüßÄÖÜẞ]/gu, (one) => UMLAUTS[one]!)
/** Without the signs over Latin letters. Those of other scripts make another letter of it. */
const unsigned = (text: string): string => text.normalize('NFD').replace(/(?<=\p{Script=Latin})[\u0300-\u036f]+/gu, '').normalize('NFC')
/** "0015g00000ABCde" and "0015g00000ABCDe" are the keys of two customers, in which capitals count. "Kranbau24" and "KRANBAU24" are one name. */
const isKey = (word: string): boolean => /\p{N}/u.test(word) && word !== word.toLowerCase() && word !== word.toUpperCase() && !/^\P{L}*\p{Lu}\P{Lu}*$/u.test(word)
const inSmall = (text: string): string => text.replace(/[\p{L}\p{M}\p{N}]+/gu, (word) => (isKey(word) ? word : word.toLowerCase()))
/** What two ways of writing one thing have in common: capitals, blanks, umlauts, accents, and a hyphen or a point between two words do not count. */
export function alike(text: string): string {
  const one = plain(text)
  if ((one.match(/\p{L}/gu)?.length ?? 0) < SHORT) return one
  return unsigned(spelledOut(inSmall(one))).replace(/(?<=\p{L})(?:\s*[-–.'’/]\s*|\s+)(?=\p{L})/gu, ' ')
}
export const isSameWritten = (one: string, other: string): boolean => alike(one) === alike(other)
const capitals = (text: string): string[] => {
  const small = text.toLowerCase()
  return [text, small, text.toUpperCase(), small.replace(/(?<!\p{L})\p{L}/gu, (one) => one.toUpperCase()), small.replace(/\p{L}/u, (one) => one.toUpperCase())]
}
/** The ways in which people and programs write the same, without this one. */
export function otherWays(text: string): string[] {
  const one = plain(text)
  const all = [one, spelledOut(one), one.replace(/ae|oe|ue|ss/giu, (two) => BACK[two] ?? two), unsigned(one)]
    .flatMap((way) => [way, way.replace(/(?<=\p{L})[-–](?=\p{L})/gu, ' '), way.replace(/(?<=\p{L}) (?=\p{L})/gu, '-'), way.replace(/(?<=\p{L})\. ?(?=\p{L})/gu, ' ')])
    .flatMap(capitals).flatMap((way) => [way, `${way} `, ` ${way}`])
  return [...new Set(all)].filter((way) => way !== text && alike(way) === alike(text))
}

/** A condition that holds one column against texts: it is one of them, or none of them. */
interface Said { path: string; texts: string[]; isNot: boolean; isAnyCase: boolean }
function saidOf(expr: Expr): Said | null {
  if (expr.kind === 'not') { const of = saidOf(expr.of); return of && { ...of, isNot: !of.isNot } }
  if (expr.kind === 'logic') {
    const [left, right] = [saidOf(expr.left), saidOf(expr.right)]
    return expr.op === 'or' && left && right && left.path === right.path && !left.isNot && !right.isNot ? { ...left, texts: [...left.texts, ...right.texts], isAnyCase: left.isAnyCase && right.isAnyCase } : null
  }
  const isPair = expr.kind === 'compare' && (expr.op === '==' || expr.op === '!=')
  if (!isPair && !(expr.kind === 'call' && (expr.name === 'one_of' || expr.name === 'same_word'))) return null
  const args = expr.kind === 'call' ? expr.args : expr.kind === 'compare' ? (pathOf(expr.left) === null ? [expr.right, expr.left] : [expr.left, expr.right]) : []
  const path = pathOf(args[0])
  const texts = args.slice(1).flatMap((one) => (one.kind === 'literal' && one.type === 'text' ? [one.value] : []))
  return path === null || texts.length === 0 || texts.length < args.length - 1 ? null : { path, texts, isNot: expr.kind === 'compare' && expr.op === '!=', isAnyCase: expr.kind === 'call' && expr.name === 'same_word' }
}

/** A column of texts that people fill in. Where the map lists the values, somebody has looked at them, and a person's name is not read out beside an answer. */
const isFree = (field: ObjectField | undefined): field is ObjectField => field !== undefined && typeOfData(field).kind === 'text' && !('enum' in field && field.enum) && field.personal !== true
/** A column by which a link of the map goes is a key, whatever stands in it: "aBcDeF" and "AbCdEf" are two accounts. */
const isOfLink = (links: readonly AskableLink[], { id }: AskableTable, field: string): boolean => links.some(({ from, to }) => [from, to].some((end) => end.table === id && end.fields.includes(field)))
/** `isOfMany`: many rows can have the same. Two ways of writing the name of a customer can be two customers (`namesakes.ts`). */
function columnAt(question: CheckedQuestion, path: string, { tables, links }: Pick<Askable, 'tables' | 'links'>, isOfMany = false): { table: AskableTable; of: string } | null {
  const asked = question.tables.find(({ as }) => as === sideOf(path))
  const table = tables.find(({ id }) => id === asked?.id)
  const name = fieldOf(path)
  const field = table?.fields[name]
  return asked && table && isFree(field) && !table.key.includes(name) && !isOfLink(links, table, name) && !(isOfMany && namesItsRow(table, name)) ? { table, of: `"${titleOf(name, field)}" of "${table.title}"` } : null
}
const columnOf = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, from: 0, to: 0 })
const textOf = (value: string): Expr => ({ kind: 'literal', type: 'text', value, from: 0, to: 0 })
const shown = (text: string): string => `"${text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 60)}"`
const list = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`)

/** As most people would write it. */
const isWell = (one: string): boolean => one === plain(one) && /\p{Lu}/u.test(one) && /\p{Ll}/u.test(one)
const bySigns = (one: string, other: string): number => (one < other ? -1 : one > other ? 1 : 0)
/** The ways that are found among these values, the one that most people would write first, and how many different ones there are when each counts once. */
function foundIn(values: readonly string[]): { ways: string[]; isAlike: number } | null {
  const each = Map.groupBy(new Set(values), alike)
  const ways = [...each.values()].find((all) => all.length > 1)
  return ways === undefined ? null : { ways: ways.toSorted((one, other) => Number(isWell(other)) - Number(isWell(one)) || bySigns(one, other)), isAlike: each.size }
}
const severalWays = (of: string, ways: readonly string[], so: string): string => `${of} ${SEVERAL_WAYS}, such as ${list(ways.slice(0, MOST_SAID).map(shown))}, and each of them ${so}.`

/** Asks for the values of one column, of the rows that count or of its whole table. */
function asksValues(question: CheckedQuestion, table: AskableTable, path: string, rows: Expr | null, note: AskedBeside['note']): AskedBeside {
  const made = (from: CheckedQuestion, column: string, where: Expr | null): Omit<AskedBeside, 'alone'> => ({ asks: { ...valuesOf(from, column, where), limit: MOST_VALUES }, among: null, note })
  const itself = ofItsTable(question, table, path, rows)
  const alone = made(itself.question, itself.path, itself.rows)
  return question.tables.some((each) => each.once !== undefined) ? { ...alone, alone: null } : { ...made(question, path, rows), alone: needsItsTable(question, table) ? alone : null }
}
const valuesIn = (rows: Rows): string[] => rows.flatMap(([value]) => (value?.trim() ? [value] : []))

/** What is to be asked beside a question that holds a column of texts against one of them, or counts its different ones. `sums`: as in `mayStandForNothing`. */
export function writtenWays(question: CheckedQuestion, askable: Askable, sums: readonly CheckedQuestion[] = []): AskedBeside[] {
  const of = { tables: question.across ? tablesOfSums(askable.tables) : askable.tables, links: askable.links }
  const seen = new Set<string>()
  const isNew = (one: CheckedQuestion, path: string): boolean => { const key = `${one.tables.find(({ as }) => as === sideOf(path))?.id} ${fieldOf(path)}`; return !seen.has(key) && seen.add(key) !== undefined }
  return (question.across ? sums.filter(({ isFirstDay }) => !isFirstDay) : [question]).flatMap((one) => {
    const calls = one.columns.flatMap(({ from }) => ('formula' in from ? [...partsOf(from.formula)] : [])).flatMap((part) => (part.kind === 'call' ? [part] : []))
    const among = (conditions: readonly Expr[], beside: Expr | null): AskedBeside[] => {
      const every = conditions.map(saidOf)
      return every.flatMap((said, place): AskedBeside[] => {
        const column = said && columnAt(one, said.path, of)
        if (!said || !column) return []
        const asked = every.flatMap((other) => (other?.path === said.path ? other.texts : []))
        // lower(town) = 'frankfurt am main' says nothing of its capitals, so the source looks at the others in the same way
        const small = said.texts.map((text) => text.toLowerCase())
        const texts = said.isAnyCase ? [...new Set(said.texts.flatMap(otherWays).map((way) => way.toLowerCase()))].filter((way) => !small.includes(way)).slice(0, MOST_COMPARED)
          : [...new Set(said.texts.flatMap(otherWays))].filter((way) => !asked.includes(way))
        if (texts.length === 0 || !isNew(one, said.path)) return []
        // where capitals or a blank at the end do not count for the source itself, its rows are in the answer already
        const rows = both([beside, ...conditions.map((each, at): Expr => (at === place && !said.isNot ? { kind: 'not', of: each, from: 0, to: 0 } : each))])
        const note = (found: Rows): string | null => {
          const ways = found.flatMap(([value, many]) => (value && many ? [`${shown(value)} ${many}`] : [])).slice(0, MOST_NAMED)
          return ways.length === 0 ? null : `${column.of} ${OTHER_LETTERS}, ${list(ways)}, and these rows ${said.isNot ? 'count here all the same' : 'do not count here'}.`
        }
        const made = (from: CheckedQuestion, path: string, where: Expr | null): Omit<AskedBeside, 'alone'> => {
          if (!said.isAnyCase) return { asks: valuesOf(from, path, where), among: { column: path, texts }, note }
          const any = texts.map((way): Expr => ({ kind: 'call', name: 'same_word', args: [columnOf(path), textOf(way)], from: 0, to: 0 })).reduce((left, right) => ({ kind: 'logic', op: 'or', left, right, from: 0, to: 0 }))
          return { asks: valuesOf(from, path, both([where, any])), among: null, note }
        }
        const itself = ofItsTable(one, column.table, said.path, rows)
        const alone = made(itself.question, itself.path, itself.rows)
        return one.tables.some((each) => each.once !== undefined) ? [{ ...alone, alone: null }] : [{ ...made(one, said.path, rows), alone: needsItsTable(one, column.table) ? alone : null }]
      })
    }
    return [
      ...(one.where === null ? [] : among(conditionsIn(one.where), null)),
      ...calls.flatMap(({ name, args }): AskedBeside[] => {
        const only = args[name === 'count' ? 0 : 1]
        const path = name === 'count_different' ? pathOf(args[0]) : null
        const column = path === null ? null : columnAt(one, path, of, true)
        return [
          ...(only === undefined ? [] : among(conditionsIn(only), one.where)),
          ...(path === null || column === null || !isNew(one, path) ? [] : [asksValues(one, column.table, path, both([one.where, only]), (rows) => {
            const found = foundIn(valuesIn(rows))
            return found && `${severalWays(column.of, found.ways, ONE_MORE)}${rows.length < MOST_VALUES && one.keys.length === 0 ? ` ${WRITTEN_ALIKE} ${found.isAlike}.` : ''}`
          })]),
        ]
      }),
    ]
  }).slice(0, MOST_COLUMNS)
}

/** A column of texts by which the lines of an answer go. `object` and `field` say where it stands. */
interface ColumnOfLines { object: string; field: string; of: string }
/** The values by which the lines go: out of the lines themselves, and of a list that was cut a question to the one table that has the column, which is one of `tablesOfSums`. */
export function columnsOfLines(question: CheckedQuestion, askable: Askable, rows: Rows, isCut: boolean): Array<ColumnOfLines & { values: string[]; asks: CheckedQuestion | null }> {
  return (question.isGrouped ? question.keys : []).flatMap((key, index) => {
    const column = key.kind === 'field' ? columnAt(question, key.field, askable, true) : null
    if (key.kind !== 'field' || column === null) return []
    const place = question.columns.findIndex(({ from }) => 'key' in from && from.key === index)
    const itself = ofItsTable(question, column.table, key.field, question.where)
    return [{
      ...placeOf(column.table, fieldOf(key.field)), of: column.of, values: place < 0 ? [] : rows.flatMap((row) => (row[place]?.trim() ? [row[place]] : [])),
      asks: isCut || place < 0 ? { ...valuesOf(itself.question, itself.path, itself.rows), limit: MOST_VALUES } : null,
    }]
  }).slice(0, MOST_COLUMNS)
}
/** One column with its values, those that are written alike together and called as most people would write them. */
export interface AlikeColumn extends ColumnOfLines { ways: string[]; groups: Array<{ name: string; ways: string[] }> }
/** Null: no two of the values are the same. `groups` is empty when there are too many to put them together. `isAll`: the column has no others. Without them nothing is put together. */
export function alikeOf({ object, field, of }: ColumnOfLines, values: readonly string[], isAll: boolean): AlikeColumn | null {
  const found = foundIn(values)
  if (found === null) return null
  // the same name whichever line came first, and the order that the source has for texts
  const each = [...Map.groupBy([...new Set(values)].toSorted(bySigns), alike).values()].map((ways) => ({ name: ways.find(isWell) ?? plain(ways[0]!), ways }))
  const isWhole = isAll && values.length < MOST_VALUES && new Set(values).size <= MOST_TOGETHER
  return { object, field, of, ways: found.ways, groups: isWhole ? each.toSorted((one, other) => bySigns(one.name, other.name)) : [] }
}
/** The same question with one line for all ways of writing one thing. */
export function writtenAlike(question: CheckedQuestion, askable: Askable, columns: readonly AlikeColumn[]): CheckedQuestion {
  const tables = [...askable.tables, ...tablesOfSums(askable.tables)]
  const keys = question.keys.map((key): CheckedKey => {
    const table = key.kind === 'field' ? tables.find(({ id }) => id === question.tables.find(({ as }) => as === sideOf(key.field))?.id) : undefined
    if (key.kind !== 'field' || table === undefined) return key
    const { object, field } = placeOf(table, fieldOf(key.field))
    const column = columns.find((one) => one.object === object && one.field === field && one.groups.length > 0)
    return column ? { kind: 'choice', cases: column.groups.map(({ name, ways }) => ({ when: { kind: 'call', name: 'one_of', args: [columnOf(key.field), ...ways.map(textOf)], from: 0, to: 0 }, then: name })), otherwise: null } : key
  })
  return { ...question, keys }
}
/** What the answer says of it. `isOneLine`: they were put together. */
export const sayAlike = ({ of, ways }: AlikeColumn, isOneLine: boolean): string => severalWays(of, ways, isOneLine ? ONE_LINE : A_LINE)
