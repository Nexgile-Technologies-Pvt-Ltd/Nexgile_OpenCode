/**
 * Links between tables: first those that the database declares, then those that names, types and values speak for.
 *
 * A guess is made in three steps, so that this file needs no database: `linkQuestions` says which columns could belong together, the
 * reader counts matching values (numbers only), and `decideLinks` keeps, drops, or asks a person.
 */
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { columnOf, isUnique, placeOf, tableIndex, tableKey, type ColumnDescription, type ColumnKind, type KeyAnswer, type KeyQuestion, type LinkQuestion, type Matches, type SearchAnswer, type SearchQuestion, type TableDescription, type TableName } from './describe.ts'
import { versionsIn } from './kept-days.ts'
import { TELLING } from './limits.ts'
import { GENERAL_WORDS, Names, columnPrefix, meaningsOf, meaningsOfColumn, sameName, sameWord, wordsOf, type NameStrength } from './names.ts'
import { isLogin, looksPersonal } from './personal.ts'
import type { TreeShape } from './trees.ts'

/**
 * Why a guess was made: the names, a comment, or the values alone.
 * - `key_name`: the name ends with the one of a key, as `by_login` does with `login`.
 * - `together`: both columns belong to the same two tables as the key of the other one.
 * - `key_part`: a part of the key of its table, and one other table has a column of that name.
 * - `same_number`: another table points to this column too, and the name is the same.
 * - `versions`: the other table has a row for each version of something, and this column has the name of its number.
 * - `texts`: the other table holds the names in several languages, and this column has the name of the other part of its key.
 */
export type Reason = NameStrength | 'columns' | 'comment' | 'key_name' | 'together' | 'key_part' | 'same_number' | 'versions' | 'texts' | 'values'

export interface LinkSide extends TableName {
  columns: string[]
}

/** One link between columns of tables, before it becomes an entry of the map. */
export interface TableLink {
  from: LinkSide
  to: LinkSide
  /** `both`: the columns of the other table are not different in each of its rows. */
  many: 'from' | 'none' | 'both'
  how: 'key' | 'match' | 'model'
  /** What the column is to the other table, when its name says so: "billing". */
  role?: string
  when?: { column: string; equals: string }
  matches?: Matches
  reason?: Reason
  /** Each row lies in the one that it points to, and what was counted for it (`trees.ts`). */
  inside?: TreeShape
}

export interface LinkGuess extends LinkQuestion {
  reason: Reason
  /** The column that the guess is about. Guesses about the same column stand against each other. The other columns of a longer key only come along. */
  about: string
  role?: string
  how?: 'match' | 'model'
  many?: 'both'
  /** The name says that a number of another thing stands here (`customer_id`), so it counts also where no row is there to compare. */
  clear?: boolean
}

/** Something that only a person can say. */
export interface OpenQuestion {
  code: 'two_targets' | 'two_meanings' | 'number_or_order' | 'not_unique' | 'some_rows_only' | 'masked' | 'unreadable' | 'maybe_copy'
  table: TableName
  /** `sales.orders.partner_id` */
  place: string
  text: string
  /** For `two_targets`: the links of which one is right. Each of them holds. */
  links?: TableLink[]
}

export interface LinkQuestions {
  guesses: LinkGuess[]
  questions: OpenQuestion[]
}

/** Numbers of something that is measured. They match every column that counts 1, 2, 3, so their values prove nothing. */
const MEASURES = new Set(['quantity', 'qty', 'menge', 'amount', 'betrag', 'total', 'sum', 'summe', 'count', 'anzahl', 'price', 'preis', 'cost', 'kosten', 'rate', 'percent', 'prozent', 'discount', 'rabatt', 'weight', 'gewicht', 'length', 'width', 'height', 'laenge', 'breite', 'hoehe', 'size', 'days', 'tage', 'hours', 'stunden', 'minutes', 'year', 'jahr', 'month', 'monat', 'week', 'woche', 'level', 'stock', 'bestand', 'min', 'max', 'minimum', 'maximum', 'sort', 'rank', 'priority', 'prioritaet', 'version', 'age', 'alter', 'score', 'points', 'punkte'])
const TYPE_WORDS = new Set(['type', 'typ', 'kind', 'art', 'class', 'klasse', 'kz', 'category', 'kategorie', 'entity', 'table', 'model'])

/** Links that the database holds by itself. Those to a table that nobody chose are named, and left out. */
export function keyLinks(tables: readonly TableDescription[]): { links: TableLink[]; outside: { place: string; to: string }[] } {
  const index = tableIndex(tables)
  const links: TableLink[] = []
  const outside: { place: string; to: string }[] = []
  const seen = new Set<string>()
  for (const table of tables) {
    for (const key of table.foreignKeys) {
      if (!index.has(tableKey(key.to))) { outside.push({ place: `${placeOf(table)}.${key.columns.join(', ')}`, to: placeOf(key.to) }); continue }
      const link: TableLink = { from: side(table, key.columns), to: side(key.to, key.toColumns), many: isUnique(table, key.columns) ? 'none' : 'from', how: 'key' }
      // Two keys for the same thing, as an old migration leaves them behind
      const name = linkName(link)
      if (!seen.has(name)) links.push(link)
      seen.add(name)
    }
  }
  return { links, outside }
}

const side = (table: TableName, columns: readonly string[]): LinkSide => ({ schema: table.schema, name: table.name, columns: [...columns] })
export const linkName = (link: Pick<LinkQuestion, 'from' | 'to' | 'when'>): string => JSON.stringify([tableKey(link.from), link.from.columns, tableKey(link.to), link.to.columns, link.when ?? null])
const columnsName = (table: TableName, columns: readonly string[]): string => JSON.stringify([tableKey(table), columns])

/** A database compares these without turning one into the other. A number in a text column is compared as text. */
export function comparable(left: ColumnDescription, right: ColumnDescription): boolean {
  // a day in digits leads to the table that has a row for each day, where it is written in the same way, and to no number
  if (left.written && right.written) return left.written.as === right.written.as
  const group = (kind: ColumnKind): string | null => (kind === 'integer' || kind === 'decimal' ? 'number' : kind === 'text' || kind === 'uuid' ? kind : null)
  const [a, b] = [group(left.kind), group(right.kind)]
  if (a === null || b === null) return false
  return a === b || a === 'text' || b === 'text'
}

/**
 * The keys of a table to which a link may point: the primary key, and each other key that a person would write down. An email address is one
 * only where the table has no other number for its people, and a login always.
 */
function targetKeys(table: TableDescription): string[][] {
  const keys = [...(table.primaryKey ? [table.primaryKey] : []), ...table.uniqueKeys]
  const personal = (key: string[]) => key.some((name) => { const column = columnOf(table, name); return !column || (looksPersonal(table, column) && !isLogin(column)) })
  return keys.filter((key) => key.length <= PACKAGE_LIMITS.keyParts && (!personal(key) || (key === table.primaryKey && key.length === 1 && columnOf(table, key[0]!) !== undefined)))
}

/** A table that a column can point at. */
interface Target {
  table: TableDescription
  words: string[]
  /** The column of its key that is its own. */
  key: string
  column: ColumnDescription
  /** The other columns of its key, which a table that points at it has under the same name: the client, the order of an order line. */
  shared: string[]
  primary: boolean
  prefix: string | null
}

/** The names of the tables of a database, to ask which of them a column names. */
class Directory {
  readonly targets: Target[]
  readonly #byLetter = new Map<string, Target[]>()
  readonly #byMeaning = new Map<number, Target[]>()
  readonly #byKey = new Map<string, Target[]>()
  /** Columns such as `customer_id` stand in hundreds of tables, and each asks the same. */
  readonly #known = new Map<string, { target: Target; strength: NameStrength; role?: string }[]>()

  constructor(tables: readonly TableDescription[], readonly names: Names) {
    this.targets = tables.flatMap((table) => {
      const words = names.tableWords(table)
      const prefix = columnPrefix(table.columns.map((column) => column.name))
      return targetKeys(table).filter((key) => key.length === 1).map((key) => ({ table, words, key: key[0]!, column: columnOf(table, key[0]!)!, shared: [], primary: table.primaryKey?.[0] === key[0], prefix }))
    })
    this.#index(this.targets)
  }

  /** Keys of more columns come later, because the names of all tables say which of their columns is their own. */
  add(targets: readonly Target[]): void {
    this.targets.push(...targets)
    this.#known.clear()
    this.#index(targets)
  }

  #index(targets: readonly Target[]): void {
    const add = <K>(map: Map<K, Target[]>, key: K, target: Target) => { const list = map.get(key); if (list) list.push(target); else map.set(key, [target]) }
    for (const target of targets) {
      for (const letter of new Set([...target.words, ...(target.prefix ? [target.prefix] : [])].map((word) => word[0]!))) add(this.#byLetter, letter, target)
      for (const group of meaningsOf(target.words.at(-1) ?? '')) add(this.#byMeaning, group, target)
      add(this.#byKey, wordsOf(target.key).join(''), target)
    }
  }

  /** The tables that these words name, each with one entry for each of its keys. */
  named(subject: readonly string[]): readonly { target: Target; strength: NameStrength; role?: string }[] {
    if (subject.length === 0) return []
    const key = subject.join(' ')
    const before = this.#known.get(key)
    if (before) return before
    const near = new Set([...[...new Set(subject.map((word) => word[0]!))].flatMap((letter) => this.#byLetter.get(letter) ?? []), ...meaningsOfColumn(subject.at(-1)!).flatMap((group) => this.#byMeaning.get(group) ?? [])])
    const found = [...near].flatMap((target): { target: Target; strength: NameStrength; role?: string }[] => {
      const named = this.names.match(subject, target.words, false)
      if (named.strength !== 'none') return [{ target, ...named }]
      // `cus` names the table in which every column begins with cus_
      if (target.prefix !== null && subject.at(-1) === target.prefix) return [{ target, strength: 'short', ...(subject.length > 1 ? { role: subject.slice(0, -1).join(' ') } : {}) }]
      return []
    })
    this.#known.set(key, found)
    return found
  }

  /** The tables whose key has this name: KUNNR and KUNNR. */
  withKey(column: string): readonly Target[] {
    return this.names.isTelling(column) ? (this.#byKey.get(wordsOf(column).join('')) ?? []) : []
  }

  /**
   * The tables with a key whose name stands at the end of this one, and what stands before it: `by_login` and `login`. When the words before
   * name a table, as in `project_slug`, it is the key of that one and of no other.
   */
  endingWithKey(column: string): { target: Target; role: string }[] {
    const words = wordsOf(column)
    for (let at = 1; at < words.length; at++) {
      const targets = this.withKey(words.slice(at).join('_'))
      if (targets.length === 0) continue
      const before = words.slice(0, at)
      const named = this.named(before)
      return (named.length > 0 ? targets.filter((target) => named.some((one) => one.target.table === target.table)) : targets).map((target) => ({ target, role: before.join(' ') }))
    }
    return []
  }

  /** True when the words name another table than this one, by its name and not by a meaning. */
  namesAnother(subject: readonly string[], table: TableDescription): boolean {
    return this.named(subject).some(({ target, strength }) => target.table !== table && strength !== 'meaning' && strength !== 'person')
  }
}

interface Held { table: TableName; column: string }

/**
 * What the declared keys say about one column of a longer key. `(org_id, project_id)` that points at the projects of a client says whose
 * number `project_id` is, as well as a key of one column would, and nothing else that has a similar name can be meant.
 */
class Declared {
  readonly #next = new Map<string, Held[]>()
  readonly #prefixes: ReadonlyMap<string, string | null>

  constructor(tables: readonly TableDescription[], known: readonly TableLink[], readonly directory: Directory) {
    this.#prefixes = new Map(tables.map((table) => [tableKey(table), columnPrefix(table.columns.map((column) => column.name))]))
    const add = (from: TableName, columns: readonly string[], to: TableName, toColumns: readonly string[]) => columns.forEach((column, index) => {
      const key = columnsName(from, [column])
      this.#next.set(key, [...(this.#next.get(key) ?? []), { table: to, column: toColumns[index]! }])
    })
    // also a key to a table that nobody chose: it still says what the column is not
    for (const table of tables) for (const key of table.foreignKeys) add(table, key.columns, key.to, key.toColumns)
    for (const { how, from, to } of known) if (how === 'key') add(from, from.columns, to, to.columns)
  }

  /** The column, and every column whose value it holds, from table to table. */
  reach(table: TableName, column: string): Map<string, Held> {
    const found = new Map<string, Held>([[columnsName(table, [column]), { table, column }]])
    for (const one of found.values()) for (const next of this.#next.get(columnsName(one.table, [one.column])) ?? []) {
      const key = columnsName(next.table, [next.column])
      if (!found.has(key)) found.set(key, next)
    }
    return found
  }

  /** `id` of the projects, or `project_no`: the number of a row of this table, and not one that only stands in it. */
  #isOwn({ table, column }: Held, asked: readonly string[]): boolean {
    const { names } = this.directory
    const subject = names.subject(column, this.#prefixes.get(tableKey(table)) ?? null)
    if (subject.length === 0 || names.match(subject, names.tableWords(table), false).strength !== 'none') return true
    return this.directory.named(asked).some(({ target }) => tableKey(target.table) === tableKey(table))
  }

  /** The tables at which a column can point, when a declared key says whose number it is. Null when none does. */
  tablesOf(table: TableName, column: string, asked: readonly string[]): ReadonlySet<string> | null {
    const [, ...ends] = this.reach(table, column).values()
    return ends.some((end) => this.#isOwn(end, asked)) ? new Set(ends.map((end) => tableKey(end.table))) : null
  }

  /** True when two columns of a guess hold numbers of different things: the project of a release, and the project of something else. */
  rulesOut(from: LinkSide, to: LinkSide): boolean {
    return from.columns.some((column, index) => {
      const [mine, theirs] = [this.reach(from, column), this.reach(to, to.columns[index]!)]
      if ([...mine.keys()].some((key) => theirs.has(key))) return false
      return [mine, theirs].every((reach) => [...reach.values()].slice(1).some((end) => this.#isOwn(end, [])))
    })
  }
}

/** The strongest reason first. */
const ORDER: Record<Reason, number> = { same: 0, role: 1, columns: 2, comment: 2, part: 3, short: 4, self: 4, meaning: 5, person: 5, key_name: 5, together: 6, key_part: 6, same_number: 6, versions: 6, texts: 6, values: 6, none: 7 }
/** How many values in a hundred have to be on the other side, by the reason. */
const NEEDED: Record<Reason, number> = { same: 50, role: 50, columns: 80, comment: 80, part: 80, short: 80, self: 80, meaning: 80, person: 80, key_name: 80, together: 95, key_part: 95, same_number: 95, versions: 95, texts: 95, values: 95, none: 100 }
/** Below this many different values, values alone say nothing. */
const ENOUGH_VALUES = 10
/** Targets that are looked at for one column. */
const TARGETS_OF_ONE = 5

export function linkQuestions(tables: readonly TableDescription[], known: readonly TableLink[]): LinkQuestions {
  const names = new Names(tables)
  const directory = new Directory(tables, names)
  const guesses: LinkGuess[] = []
  const questions: OpenQuestion[] = []
  const linked = new Set(known.map((link) => columnsName(link.from, link.from.columns)))
  const longer = addLongerKeys(tables, known, directory)
  /** A table that a declared link of this column already points at. */
  const pointed = new Set(known.flatMap((link) => link.from.columns.map((column) => JSON.stringify([tableKey(link.from), column, tableKey(link.to)]))))
  const declared = new Declared(tables, known, directory)
  const everywhere = columnsEverywhere(tables)

  for (const table of tables) {
    const own = names.tableWords(table)
    const prefix = columnPrefix(table.columns.map((column) => column.name))
    const twoMeanings = columnsWithTwoMeanings(table, names)
    const types = new Set([...twoMeanings.values()].map((double) => double.type.name))

    for (const column of table.columns) {
      if (linked.has(columnsName(table, [column.name])) || types.has(column.name)) continue
      const double = twoMeanings.get(column.name)
      if (double) {
        const found = guessByMeaning(table, column, double, directory)
        guesses.push(...found.guesses)
        if (found.question) questions.push(found.question)
        continue
      }
      const subject = names.subject(column.name, prefix)
      const words = names.columnWords(column.name)
      // The own number of a table is what others point to: orders.order_no is no link to order_archive
      const itself = isUnique(table, [column.name])
      if (itself && (subject.length === 0 || ['same', 'short'].includes(names.match(subject, own, false).strength))) continue
      if (column.kind === 'integer' || column.kind === 'decimal') if (words.some((word) => MEASURES.has(word)) || column.counted) continue

      // `created_by` with the type of a key is somebody's number, and as a text it is often only a name
      const who = names.saysWho(subject) && (column.kind === 'uuid' || column.kind === 'integer')
      const clear = names.saysNumber(column.name) || who
      const said = declared.tablesOf(table, column.name, subject)
      const best = new Map<string, LinkGuess & { primary: boolean }>()
      const offer = (target: Target, reason: Reason, role?: string) => {
        if (!comparable(column, target.column) || pointed.has(JSON.stringify([tableKey(table), column.name, tableKey(target.table)]))) return
        if (said && !said.has(tableKey(target.table))) return
        // `carrier_no` of a bill is `carrier_no` of the carriers, and not their `carrier_key`, although both are numbers from 1 on
        if (target.table !== table && ['same', 'short', 'meaning'].includes(reason) && !sameName(target.key, column.name) && sameNumberIn(target.table, column)) return
        // Letters that look like a short form are a weak witness, and a text for a table with whole numbers speaks against it
        if (reason === 'short' && !clear && column.kind === 'text' && target.column.kind === 'integer') return
        const ends = endsOf(table, column, target)
        if (!ends || declared.rulesOut(ends.from, ends.to)) return
        const guess = { ...ends, about: column.name, reason, primary: target.primary, ...(role ? { role } : {}), ...(clear && column.kind === target.column.kind ? { clear } : {}) }
        const before = best.get(tableKey(target.table))
        // One key of a table is enough: the one with the better reason, then with the same name, then of the same type, then the primary key
        const fits = (one: { to: LinkSide; primary: boolean }) => { const key = one.to.columns.at(-1)!; return Number(sameName(key, column.name)) * 4 + Number(columnOf(target.table, key)!.kind === column.kind) * 2 + Number(one.primary) }
        if (!before || ORDER[reason] < ORDER[before.reason] || (ORDER[reason] === ORDER[before.reason] && fits(guess) > fits(before))) best.set(tableKey(target.table), guess)
      }

      // The manager of a department is one of the employees and no other department. Where nobody else holds people, `manager_id` stays in its table
      const isOther = !names.holdsPeople(own) && directory.named(subject).some(({ strength }) => strength === 'person')
      for (const target of directory.targets.length > 0 && !isOther ? ownTargets(table, directory) : []) {
        const self = target.key === column.name ? { strength: 'none' as const } : names.match(subject, target.words, true)
        if (self.strength === 'self') offer(target, 'self', self.role)
      }
      // A role points to the own table and nowhere else: parent_category_id of categories
      if (best.size === 0) {
        // `second_person` as a whole number is somebody, because a number of people would be in the plural
        const somebody = names.saysOnePerson(subject) && !clear
        for (const { target, strength, role } of directory.named(subject)) if (target.table !== table) offer(target, who && column.kind === target.column.kind ? 'role' : somebody && strength === 'meaning' ? 'person' : strength, role)
        const another = directory.namesAnother(subject, table)
        for (const target of directory.withKey(column.name)) {
          if (target.table === table) continue
          // project_settings.project_id is the number of a project in another table, and not where projects live
          if (names.match(subject, target.words, false).strength === 'none' && (another || itself)) continue
          offer(target, another ? 'part' : 'same')
        }
        if (best.size === 0) for (const { target, role } of directory.endingWithKey(column.name)) offer(target, 'key_name', role)
        // "1 = person, 2 = company" says what the values mean, and not that a person stands here
        if (column.comment !== undefined && meaningsIn(column.comment).length === 0) for (const target of targetsInComment(column.comment, directory.targets, table)) offer(target, 'comment')
      }

      const found = [...best.values()].sort((a, b) => ORDER[a.reason] - ORDER[b.reason] || Number(b.from.schema === b.to.schema) - Number(a.from.schema === a.to.schema)).slice(0, TARGETS_OF_ONE)
      guesses.push(...found.map(({ primary: _, ...guess }) => guess))
    }
    guesses.push(...guessesOfMoreColumns(table, longer, names, linked, everywhere).filter((guess) => !declared.rulesOut(guess.from, guess.to)))
  }
  return { guesses, questions }
}

/** The columns of both ends, the own column last. Null when the table lacks one of the columns that come along. */
function endsOf(table: TableDescription, column: ColumnDescription, target: Target): { from: LinkSide; to: LinkSide } | null {
  const along = target.shared.map((name) => table.columns.find((other) => other !== column && sameName(other.name, name) && comparable(other, columnOf(target.table, name)!))?.name)
  if (along.includes(undefined)) return null
  return { from: side(table, [...(along as string[]), column.name]), to: side(target.table, [...target.shared, target.key]) }
}

const ownTargets = (table: TableDescription, directory: Directory): Target[] => directory.targets.filter((target) => target.table === table)

/** Tables in which the values of one column are looked for at once. */
const TARGETS_OF_A_SEARCH = 100
/** Values that a column has to share with a table before all of them are compared. */
const WORTH_COMPARING = 5

export interface ValueSearch {
  question: SearchQuestion
  /** What each table of the question would be linked by, in the same order. */
  ends: { from: LinkSide; to: LinkSide }[]
}

export interface ValueQuestions {
  searches: ValueSearch[]
  /** Columns that were not looked for, because there were too many. */
  notCompared: number
}

/** Columns that have no link after the names were asked, and whose values may say where they belong: `held_by`, `ref3`. */
export function valueQuestions(tables: readonly TableDescription[], known: readonly TableLink[], questions: readonly OpenQuestion[], maxColumns = 2_000): ValueQuestions {
  const directory = new Directory(tables, new Names(tables))
  addLongerKeys(tables, known, directory)
  // In a longer key only the last column was looked at. The others may have a link of their own
  const done = new Set([...known.map((link) => `${placeOf(link.from)}.${link.from.columns.at(-1)}`), ...known.filter((link) => link.how === 'key').flatMap((link) => link.from.columns.map((column) => `${placeOf(link.from)}.${column}`)), ...questions.map((question) => question.place)])
  // A column is not worth a look when nothing is in it
  const filled = tables.filter((table) => table.readable && table.rows.count !== 0)
  const targets = directory.targets.filter((target) => target.primary && target.table.readable && target.table.rows.count !== 0)
  const columns = filled.flatMap((table) => table.columns.filter((column) => couldBeKeyByValues(table, column) && !done.has(`${placeOf(table)}.${column.name}`) && !(table.primaryKey?.length === 1 && table.primaryKey[0] === column.name)).map((column) => ({ table, column })))
  // Those that are certain when they match come first
  columns.sort((a, b) => Number(b.column.kind === 'uuid') - Number(a.column.kind === 'uuid'))
  const searches = columns.slice(0, maxColumns).flatMap(({ table, column }) => {
    const possible = targets.flatMap((target) => {
      if (target.column.kind !== column.kind || !similarLength(column, target.column) || (target.table === table && target.column === column)) return []
      const ends = endsOf(table, column, target)
      return ends ? [{ target, ends }] : []
    })
    // One column of a longer key may have no index, so that looking for it takes long. It must not take the others with it
    return [possible.filter(({ target }) => target.shared.length === 0), possible.filter(({ target }) => target.shared.length > 0)].flatMap((part) =>
      Array.from({ length: Math.ceil(part.length / TARGETS_OF_A_SEARCH) }, (_, index): ValueSearch => {
        const some = part.slice(index * TARGETS_OF_A_SEARCH, (index + 1) * TARGETS_OF_A_SEARCH)
        return { question: { from: { schema: table.schema, name: table.name, column: column.name }, to: some.map(({ target }) => ({ schema: target.table.schema, name: target.table.name, column: target.key })) }, ends: some.map((one) => one.ends) }
      }),
    )
  })
  return { searches, notCompared: Math.max(0, columns.length - maxColumns) }
}

/** The tables in which every value was found, as guesses whose values are compared in full. */
export function guessesFromSearch(tables: ReadonlyMap<string, TableDescription>, { question, ends }: ValueSearch, { values, found, telling }: SearchAnswer): LinkGuess[] {
  const table = tables.get(tableKey(question.from))
  const kind = table ? columnOf(table, question.from.column)?.kind : undefined
  // One number of 16 random bytes that is in both tables is no accident. Ten equal words can be one
  if (values < (kind === 'uuid' ? 1 : telling === values ? TELLING : WORTH_COMPARING)) return []
  return ends.filter((_, index) => found[index] === values).slice(0, TARGETS_OF_ONE).map((one) => ({ ...one, about: question.from.column, reason: 'values', ...(kind === 'uuid' ? { clear: true } : {}) }))
}

/** Texts and unique numbers of 16 bytes that could be a key. A whole number is not one of them: 1, 2, 3 are in every table. */
function couldBeKeyByValues(table: TableDescription, column: ColumnDescription): boolean {
  if (column.kind === 'uuid') return true
  if (column.kind !== 'text' || column.choices !== undefined || (column.maxLength !== undefined && column.maxLength > 64)) return false
  if (looksPersonal(table, column)) return false
  return !wordsOf(column.name).some((word) => ['name', 'title', 'titel', 'description', 'beschreibung', 'bezeichnung', 'text', 'comment', 'note', 'notes', 'remark', 'bemerkung', 'message', 'url', 'path', 'status', 'unit', 'einheit'].includes(word))
}

const similarLength = (left: ColumnDescription, right: ColumnDescription): boolean => left.maxLength === undefined || right.maxLength === undefined || (left.maxLength <= right.maxLength * 2 && right.maxLength <= left.maxLength * 2)

/** Tables that a comment names: "the supplier who delivered it", "see KNA1". */
function targetsInComment(comment: string, targets: readonly Target[], own: TableDescription): Target[] {
  const said = wordsOf(comment)
  return targets.filter((target) => {
    if (!target.primary || target.table === own || target.words.join('').length < 4) return false
    return said.some((_, at) => target.words.every((word, index) => said[at + index] !== undefined && sameWord(said[at + index]!, word)))
  })
}

/** What tells the rows of one thing apart: the lines of an order, the versions of a document. */
const WITHIN = new Set(['pos', 'position', 'line', 'zeile', 'seq', 'version'])

interface LongerKey {
  table: TableDescription
  words: string[]
  key: string[]
  prefix: string | null
}

/**
 * Keys of more than one column that others could point at. One part has to be the table's own: a table whose whole key is made of numbers of
 * other tables only joins those, and a table with both numbers belongs to the two others and not to it.
 *
 * A key with one own part becomes a target like any other, and the other parts come along. Those with more own parts are given back.
 */
function addLongerKeys(tables: readonly TableDescription[], known: readonly TableLink[], directory: Directory): LongerKey[] {
  const { names } = directory
  const borrowed = new Set(known.flatMap((link) => link.from.columns.map((column) => columnsName(link.from, [column]))))
  const plain = (column: string) => wordsOf(column).join('')
  /** By the name of a column, the keys in which it stands, to see that KUNNR in KUNNR, BUKRS is the customer of KNA1. */
  const keysWith = new Map<string, { table: TableDescription; key: string[] }[]>()
  for (const table of tables) for (const key of targetKeys(table)) for (const column of key) { const list = keysWith.get(plain(column)); if (list) list.push({ table, key }); else keysWith.set(plain(column), [{ table, key }]) }
  const targets: Target[] = []
  const longer: LongerKey[] = []
  for (const table of tables) {
    const words = names.tableWords(table)
    const prefix = columnPrefix(table.columns.map((column) => column.name))
    // Others point at the primary key. Another key of more columns stands in only when there is none
    const main = table.primaryKey ? [table.primaryKey] : table.uniqueKeys
    for (const key of targetKeys(table).filter((one) => main.includes(one))) {
      // A key inside of this one is enough: org_id, id when id alone is unique
      if (key.length < 2 || key.some((_, index) => isUnique(table, key.filter((_, other) => other !== index)))) continue
      const inKey = new Set(key.map(plain))
      const own = key.filter((column) => {
        if (borrowed.has(columnsName(table, [column]))) return false
        const subject = names.subject(column, prefix)
        if (subject.length === 0) return true
        if (!names.isTelling(column)) return false
        if (words.some((word) => subject.some((mine) => sameWord(mine, word)))) return names.match(subject, words, false).strength !== 'none' || !directory.namesAnother(subject, table)
        if (directory.namesAnother(subject, table)) return false
        return !(keysWith.get(plain(column)) ?? []).some((other) => other.table !== table && other.key.length < key.length && other.key.every((part) => inKey.has(plain(part))))
      })
      if (own.length === 1) targets.push({ table, words, key: own[0]!, column: columnOf(table, own[0]!)!, shared: key.filter((column) => column !== own[0]), primary: true, prefix })
      // The key of an order line is the order and a plain `pos`. Nobody else has these two under the same names unless a line is meant
      else if (own.length > 1 || (key.some((column) => WITHIN.has(names.subject(column, prefix).join(' '))) && key.some((column) => borrowed.has(columnsName(table, [column])) || names.isTelling(column)))) longer.push({ table, words, key, prefix })
    }
  }
  directory.add(targets)
  return longer
}

/** From so many tables on, a column that more than half of them have says nothing about one of them: the client, the company. */
const MANY_TABLES = 10
function columnsEverywhere(tables: readonly TableDescription[]): ReadonlySet<string> {
  const counts = new Map<string, number>()
  for (const table of tables) for (const name of new Set(table.columns.map((column) => wordsOf(column.name).join('')))) counts.set(name, (counts.get(name) ?? 0) + 1)
  return new Set([...counts].filter(([, count]) => count >= MANY_TABLES && count * 2 > tables.length).map(([name]) => name))
}

/** For each of those keys, whether this table has a column for every part. */
function guessesOfMoreColumns(table: TableDescription, keys: readonly LongerKey[], names: Names, linked: ReadonlySet<string>, everywhere: ReadonlySet<string>): LinkGuess[] {
  const found: { guess: LinkGuess; rank: number }[] = []
  const own = names.tableWords(table)
  const about = table.columns.map((column) => ({ column, words: names.columnWords(column.name).join(' '), subject: names.subject(column.name) }))
  for (const target of keys) {
    if (target.table === table) continue
    const columns = target.key.map((name) => {
      const wanted = columnOf(target.table, name)!
      const fits = about.filter(({ column }) => comparable(column, wanted))
      const subject = names.subject(name, target.prefix)
      // `id` is not enough, and order_line_id or order_line_no is
      const byName = subject.length > 0 ? fits.find(({ column }) => sameName(column.name, name)) : undefined
      const byWords = fits.find((one) => one.words === [...target.words, ...names.columnWords(name)].join(' '))
      return (byName ?? byWords ?? (subject.length > 0 && names.isTelling(name) ? fits.find((one) => one.subject.join(' ') === subject.join(' ')) : undefined))?.column.name
    })
    if (columns.some((name) => name === undefined) || new Set(columns).size < columns.length) continue
    const from = columns as string[]
    if (linked.has(columnsName(table, from))) continue
    // Two tables with the same key: the one with the longer name belongs to the other. order_line_texts to order_lines
    const belongs = own.length > target.words.length && target.words.every((word) => own.some((mine) => sameWord(mine, word)))
    if (isUnique(table, from) && !belongs) continue
    // The texts and the pages of a version have its key too. `version` itself stands in the table of the versions
    const itself = target.key.some((name) => sameWord(names.subject(name).at(-1) ?? '', target.words.at(-1)!))
    // a client and a plain `version` stand together in many tables that have nothing to do with each other: only values can say it
    const isPlain = target.key.every((name) => WITHIN.has(names.subject(name, target.prefix).join(' ')) || everywhere.has(wordsOf(name).join('')))
    found.push({ guess: { from: side(table, from), to: side(target.table, target.key), about: from.join(' '), reason: 'columns', ...(isPlain && !belongs ? {} : { clear: true }) }, rank: belongs ? 0 : itself ? 1 : 2 })
  }
  return found.filter((one) => !found.some((other) => other.guess.about === one.guess.about && other.rank < one.rank)).map((one) => one.guess)
}

interface Double {
  type: ColumnDescription
  /** What each value of the type means, when a comment or the value itself says so. */
  values: { equals: string; means: string }[]
}

/** `party_id` beside `party_type`: the number of a person or of a company. */
function columnsWithTwoMeanings(table: TableDescription, names: Names): Map<string, Double> {
  const found = new Map<string, Double>()
  for (const type of table.columns) {
    const words = names.columnWords(type.name)
    const last = words.at(-1)
    if (last === undefined || !TYPE_WORDS.has(last) || words.length < 2) continue
    const about = words.slice(0, -1).join(' ')
    const partner = table.columns.find((column) => column !== type && names.subject(column.name).join(' ') === about && names.columnWords(column.name).length > names.subject(column.name).length)
    // The type of a job stands beside the number of the job itself: that number is no other thing's
    if (!partner || isUnique(table, [partner.name])) continue
    // customer_type beside customer_id is the type of the customer. It has two meanings only when the values name something else
    const said = [...meaningsIn(type.comment), ...meaningsIn(partner.comment)]
    const values = said.length > 0 ? said : (type.choices ?? type.examples ?? []).map((equals) => ({ equals, means: equals }))
    found.set(partner.name, { type, values })
  }
  return found
}

/** "1 = person, 2 = company", "P: Person; F: Firma". */
function meaningsIn(comment: string | undefined): { equals: string; means: string }[] {
  if (comment === undefined) return []
  const found = [...comment.matchAll(/(?:^|[\s,;(/|])['"]?([\p{L}\p{N}_-]{1,20})['"]?\s*(?:=|:|->|→|–|means|heißt|ist|is)\s*(?:an?\s+|the\s+|einer?\s+)?['"]?(\p{L}[\p{L} _-]{1,40})/gu)]
  const values = found.map((match) => ({ equals: match[1]!, means: match[2]!.trim() }))
  return values.length >= 2 ? values : []
}

function guessByMeaning(table: TableDescription, column: ColumnDescription, double: Double, directory: Directory): { guesses: LinkGuess[]; question?: OpenQuestion } {
  const { targets, names } = directory
  const direct = targets.filter((target) => target.primary && target.table !== table && comparable(column, target.column))
  const guesses = double.values.flatMap(({ equals, means }): LinkGuess[] => {
    const said = wordsOf(means)
    const best = direct
      .map((target) => ({ target, named: names.match(said.slice(0, Math.max(1, target.words.length)), target.words, false) }))
      .filter(({ named }) => named.strength !== 'none')
      .sort((a, b) => ORDER[a.named.strength] - ORDER[b.named.strength] || Number(b.target.table.schema === table.schema) - Number(a.target.table.schema === table.schema))[0]
    const ends = best ? endsOf(table, column, best.target) : null
    return best && ends ? [{ ...ends, about: column.name, reason: best.named.strength, clear: true, when: { column: double.type.name, equals } }] : []
  })
  if (new Set(guesses.map((guess) => tableKey(guess.to))).size >= 2) return { guesses }
  // One table for all types: the type belongs to that thing, and the column has one meaning
  const subject = names.subject(column.name)
  const plain = direct.map((target) => ({ target, named: names.match(subject, target.words, false) })).filter(({ named }) => named.strength === 'same' || named.strength === 'role')
  if (plain.length > 0 && !(subject.length === 1 && GENERAL_WORDS.has(subject[0]!))) return { guesses: plain.slice(0, TARGETS_OF_ONE).flatMap(({ target, named }) => { const ends = endsOf(table, column, target); return ends ? [{ ...ends, about: column.name, reason: named.strength, clear: true, ...(named.role ? { role: named.role } : {}) }] : [] }) }
  return { guesses: [], question: { code: 'two_meanings', table: { schema: table.schema, name: table.name }, place: `${placeOf(table)}.${column.name}`, text: `What "${column.name}" is the number of seems to depend on "${double.type.name}". Which value of "${double.type.name}" means which table?` } }
}

/** An answer of the reader to one guess. `null`: the database could not say it. */
export type Answered = { guess: LinkGuess; matches: Matches | null }

export interface DecidedLinks {
  links: TableLink[]
  questions: OpenQuestion[]
  /** Names spoke for it, and the values against it. */
  dropped: { guess: LinkGuess; share: number | null }[]
}

export const shareOf = (matches: Matches): number | null => (matches.values === 0 ? null : Math.floor((matches.found / matches.values) * 100))

/** Keeps for each column the target with the best reason and the most matching values. */
export function decideLinks(tables: readonly TableDescription[], known: readonly TableLink[], answers: readonly Answered[]): DecidedLinks {
  const index = tableIndex(tables)
  const groups = new Map<string, Answered[]>()
  for (const answer of answers) {
    const name = JSON.stringify([tableKey(answer.guess.from), answer.guess.about, answer.guess.when ?? null])
    groups.set(name, [...(groups.get(name) ?? []), answer])
  }
  const result: DecidedLinks = { links: [], questions: [], dropped: [] }
  const good = ({ guess, matches }: Answered, _index: number, all: readonly Answered[]): boolean => {
    const share = matches === null ? null : shareOf(matches)
    // Nothing to compare: a name that says it clearly is enough, or one that says it a little when no other table is meant
    if (share === null) return guess.clear === true && (['same', 'role', 'columns'].includes(guess.reason) || (['part', 'short', 'person'].includes(guess.reason) && all.length === 1))
    const { values, telling } = matches!
    if (['values', 'together', 'same_number'].includes(guess.reason) && !guess.clear && values < (telling === values ? TELLING : ENOUGH_VALUES)) return false
    return share >= NEEDED[guess.reason]
  }
  // Which table holds the numbers of which other one, for the choice between two tables with the same key
  const pointsTo = new Set([...known.map(linkName), ...[...groups.values()].flatMap((group) => group.filter(good)).map(({ guess }) => linkName(guess))])

  const linkOf = ({ guess, matches }: Answered): TableLink => {
    const table = index.get(tableKey(guess.from))
    return {
      from: guess.from,
      to: guess.to,
      many: guess.many ?? (table && isUnique(table, guess.from.columns) ? 'none' : 'from'),
      how: guess.how ?? 'match',
      reason: guess.reason,
      ...(guess.role ? { role: guess.role } : {}),
      ...(guess.when ? { when: guess.when } : {}),
      ...(matches ? { matches } : {}),
    }
  }

  for (const group of groups.values()) {
    const possible = group.filter(good)
    result.dropped.push(...group.filter((answer) => !possible.includes(answer)).map(({ guess, matches }) => ({ guess, share: matches === null ? null : shareOf(matches) })))
    if (possible.length === 0) continue
    const share = (answer: Answered) => (answer.matches === null ? -1 : (shareOf(answer.matches) ?? -1))
    const rank = (answer: Answered) => ORDER[answer.guess.reason]
    const strongest = Math.min(...possible.map(rank))
    let best = possible.filter((answer) => rank(answer) === strongest)
    const near = best.filter(({ guess }) => guess.from.schema === guess.to.schema)
    if (near.length > 0) best = near
    const most = Math.max(...best.map(share))
    best = best.filter((answer) => share(answer) === most)
    // KNA1 and KNKK both have KUNNR as their key. The one that the others point to is the customer
    if (best.length > 1) {
      const root = best.filter((one) => best.every((other) => other === one || pointsTo.has(linkName({ from: other.guess.to, to: one.guess.to }))))
      if (root.length === 1) best = root
    }
    if (best.length > 1) {
      const { guess } = best[0]!
      result.questions.push({ code: 'two_targets', table: { schema: guess.from.schema, name: guess.from.name }, place: `${placeOf(guess.from)}.${guess.about}`, text: `"${guess.about}" could belong to ${best.map((one) => `"${placeOf(one.guess.to)}"`).join(' or ')}. The names and the values fit all of them. Which one is it?`, links: best.map(linkOf) })
      continue
    }
    const { guess, matches } = best[0]!
    const table = index.get(tableKey(guess.from))
    // `order` can be the number of an order, or count the rows. Small whole numbers are in every table, so they do not say which
    if (guess.how !== 'model' && !guess.clear && ['part', 'short', 'meaning'].includes(guess.reason) && table && columnOf(table, guess.about)?.kind === 'integer') {
      result.questions.push({ code: 'number_or_order', table: { schema: guess.from.schema, name: guess.from.name }, place: `${placeOf(guess.from)}.${guess.about}`, text: `Is "${guess.about}" the number of a "${placeOf(guess.to)}", or does it only count? Its values are there, but small whole numbers are in every table.` })
      continue
    }
    result.links.push(linkOf(best[0]!))
  }
  return result
}

/**
 * `credit_limits.customer_no` is the key of its table and a number of customers at once. A guess that ended at such a table goes on to the one
 * where the thing itself lives. Each new guess names the link that it would replace.
 */
export function rootGuesses(links: readonly TableLink[], known: readonly TableLink[]): { instead: TableLink; guess: LinkGuess }[] {
  const next = new Map<string, TableLink>()
  for (const link of [...known, ...links]) if (link.many === 'none' && !link.when && tableKey(link.from) !== tableKey(link.to)) next.set(JSON.stringify([tableKey(link.from), link.from.columns.at(-1)]), link)
  return links.flatMap((link) => {
    if (link.how === 'key' || link.when) return []
    const further = next.get(JSON.stringify([tableKey(link.to), link.to.columns.at(-1)]))
    if (!further || further === link || tableKey(further.to) === tableKey(link.from)) return []
    const columns = further.from.columns.map((column) => link.from.columns[link.to.columns.indexOf(column)])
    if (columns.some((column) => column === undefined)) return []
    return [{ instead: link, guess: { from: { ...link.from, columns: columns as string[] }, to: further.to, about: link.from.columns.at(-1)!, reason: link.reason ?? 'values', clear: true, ...(link.role ? { role: link.role } : {}) } }]
  })
}

/**
 * A count of the stock has a warehouse and a product, and `stock_levels` has those two as its key: then the count belongs to one of its rows.
 * Asked when the single links are known, for tables whose whole key is made of links to different tables.
 */
export function togetherGuesses(tables: readonly TableDescription[], links: readonly TableLink[]): LinkGuess[] {
  const linked = new Set(links.map((link) => JSON.stringify([tableKey(link.from), tableKey(link.to)])))
  /** By table, and then by what it points at, the columns that do so. */
  const pointing = new Map<string, Map<string, string[]>>()
  const people = new Set<string>()
  for (const { from, to, role, reason } of links) {
    // `created_by` and the organisation are in every table, and no reviewer wants a link to the members from each
    if (from.columns.length !== 1 || (role && reason !== 'person')) continue
    // The same goes for `approver_id`. But beside it nobody can say whether `held_by` is the one person that is meant
    if (reason === 'person') people.add(columnsName(from, from.columns))
    const own = pointing.get(tableKey(from)) ?? new Map<string, string[]>()
    const target = columnsName(to, to.columns)
    own.set(target, [...(own.get(target) ?? []), from.columns[0]!])
    pointing.set(tableKey(from), own)
  }
  return tables.flatMap((to) => {
    const key = to.primaryKey
    if (!key || key.length < 2 || key.length > PACKAGE_LIMITS.keyParts) return []
    const targets = key.map((column) => [...(pointing.get(tableKey(to)) ?? [])].find(([, columns]) => columns.includes(column))?.[0])
    if (targets.includes(undefined) || new Set(targets).size < key.length) return []
    return tables.flatMap((from): LinkGuess[] => {
      if (from === to || linked.has(JSON.stringify([tableKey(from), tableKey(to)]))) return []
      const own = pointing.get(tableKey(from))
      const columns = targets.map((target) => own?.get(target!))
      // Two columns for the same thing: from warehouse, to warehouse
      if (columns.some((some) => some?.length !== 1)) return []
      const names = columns.map((some) => some![0]!)
      return isUnique(from, names) || names.some((name) => people.has(columnsName(from, [name]))) ? [] : [{ from: side(from, names), to: side(to, key), about: names.join(' '), reason: 'together' }]
    })
  })
}

/**
 * A part of the key of a table is mostly the number of something. When no table has it as its key, and one other table has a column of that
 * name, it is that one: the tax number of a supplier beside each price. Whether it is different in each row there has to be counted.
 */
export function keyPartGuesses(tables: readonly TableDescription[], links: readonly TableLink[]): { guess: LinkGuess; question: KeyQuestion }[] {
  const names = new Names(tables)
  const linked = new Set(links.flatMap((link) => link.from.columns.map((column) => columnsName(link.from, [column]))))
  const byName = new Map<string, { table: TableDescription; column: ColumnDescription }[]>()
  const plain = (column: string) => wordsOf(column).join('')
  for (const table of tables) for (const column of table.columns) if (['text', 'integer', 'uuid'].includes(column.kind) && !looksPersonal(table, column)) byName.set(plain(column.name), [...(byName.get(plain(column.name)) ?? []), { table, column }])
  return tables.flatMap((table) => (table.primaryKey && table.primaryKey.length > 1 ? table.primaryKey : []).flatMap((name) => {
    const column = columnOf(table, name)
    if (!column || linked.has(columnsName(table, [name])) || !names.isTelling(name) || names.columnWords(name).some((word) => MEASURES.has(word))) return []
    const others = (byName.get(plain(name)) ?? []).filter((one) => one.table !== table)
    const [other] = others
    if (!other || others.length > 1 || linked.has(columnsName(other.table, [other.column.name])) || other.table.primaryKey?.length !== 1) return []
    return [{ guess: { from: side(table, [name]), to: side(other.table, [other.column.name]), about: name, reason: 'key_part' as const }, question: { schema: other.table.schema, name: other.table.name, columns: [other.column.name] } }]
  }))
}

/**
 * Once a table points to the tax number of a supplier, that is a number that people write down, although it is not the key. A column of the same
 * name may hold it too, also when one of them leaves out the word for "number": `vat` and `vat_number`.
 */
export function sameNumberGuesses(tables: readonly TableDescription[], links: readonly TableLink[]): { guess: LinkGuess; question: KeyQuestion }[] {
  const names = new Names(tables)
  const index = tableIndex(tables)
  const linked = new Set(links.flatMap((link) => link.from.columns.map((column) => columnsName(link.from, [column]))))
  const targets = new Map(links.flatMap(({ to }) => {
    const [column, ...more] = to.columns
    const table = index.get(tableKey(to))
    return !table || more.length > 0 || table.primaryKey?.includes(column!) || !names.isTelling(column!) ? [] : [[columnsName(to, to.columns), { table, column: columnOf(table, column!)! }] as const]
  }))
  // Where it is different in each row, it is the number of that table itself: the customers in the archive
  return [...targets.values()].flatMap((to) => tables.filter((table) => table !== to.table).flatMap((table) => table.columns
    .filter((column) => comparable(column, to.column) && !linked.has(columnsName(table, [column.name])) && !isUnique(table, [column.name]) && names.subject(column.name).join(' ') === names.subject(to.column.name).join(' '))
    .map((column) => ({ guess: { from: side(table, [column.name]), to: side(to.table, [to.column.name]), about: column.name, reason: 'same_number' as const }, question: { schema: to.table.schema, name: to.table.name, columns: [to.column.name] } }))))
}

/**
 * A table has a key that nobody writes down, and beside it the number that everybody knows: `customer_id` and `customer_no`. Other tables hold the second one, and a list of tables that says nothing of
 * unique columns does not know that it is different in each row. So it is counted, but only where another table has a column with the same subject that is no copy of the key.
 */
export function secondNumberQuestions(tables: readonly TableDescription[], names: Names): KeyQuestion[] {
  const isNumber = (table: TableDescription, { name, kind }: ColumnDescription): boolean => ['text', 'integer', 'uuid'].includes(kind) && names.saysNumber(name) && names.subject(name).length > 0
    && !names.columnWords(name).some((word) => MEASURES.has(word))
  /** By the subject and then by the name, because a column such as `customer_id` stands in hundreds of tables. */
  const numbers = new Map<string, Map<string, { table: TableDescription; column: ColumnDescription }[]>>()
  const subjectOf = (column: string): string => names.subject(column).join(' ')
  const plain = (column: string): string => wordsOf(column).join('')
  for (const table of tables) for (const column of table.columns) {
    if (!isNumber(table, column)) continue
    const subject = subjectOf(column.name)
    const named = numbers.get(subject) ?? new Map<string, { table: TableDescription; column: ColumnDescription }[]>()
    numbers.set(subject, named.set(plain(column.name), [...(named.get(plain(column.name)) ?? []), { table, column }]))
  }
  return tables.flatMap((table) => {
    const own = names.tableWords(table)
    const key = new Set((table.primaryKey ?? []).map(plain))
    const isHeld = (column: ColumnDescription): boolean => [...numbers.get(subjectOf(column.name)) ?? []].some(([name, all]) => !key.has(name) && all.some((other) => other.table !== table && comparable(other.column, column)))
    return table.columns.filter((column) => isNumber(table, column) && !isUnique(table, [column.name]) && !looksPersonal(table, column) && isHeld(column) && ['same', 'short'].includes(names.match(names.subject(column.name), own, false).strength))
      .slice(0, SECOND_NUMBERS).map(({ name }) => ({ schema: table.schema, name: table.name, columns: [name] }))
  })
}
const SECOND_NUMBERS = 2

/** The column of another table that has the same number under the same name. */
const sameNumberIn = (table: TableDescription, column: ColumnDescription): ColumnDescription | undefined => table.columns.find((one) => sameName(one.name, column.name) && comparable(column, one))

/**
 * Each version of a carrier has a key of its own, which only that table uses, and beside it the number of the carrier. Other tables that have this number mean it, and find as many rows as there are
 * versions: whoever asks chooses one of them.
 */
export function versionGuesses(tables: readonly TableDescription[], links: readonly TableLink[]): LinkGuess[] {
  const linked = new Set(links.flatMap((link) => link.from.columns.map((column) => columnsName(link.from, [column]))))
  const about = new Map(tables.map((table) => [table, versionsIn(table)?.of ?? []]))
  return tables.flatMap((to) => {
    const [name, ...more] = about.get(to)!
    const number = name === undefined || more.length > 0 || isUnique(to, [name]) ? undefined : columnOf(to, name)
    if (!number) return []
    return tables.filter((table) => table !== to).flatMap((table): LinkGuess[] => {
      const column = sameNumberIn(table, number)
      if (!column || linked.has(columnsName(table, [column.name])) || looksPersonal(table, column) || isUnique(table, [column.name]) || about.get(table)!.includes(column.name)) return []
      return [{ from: side(table, [column.name]), to: side(to, [number.name]), about: column.name, reason: 'versions', many: 'both' }]
    })
  })
}

const LANGUAGE_WORDS = new Set(['language', 'lang', 'langu', 'locale', 'culture', 'sprache', 'sprachschluessel', 'spras', 'sprsl', 'langue', 'idioma', 'lingua', 'taal'])

/**
 * A table of names in several languages has the number of a thing and a language as its key. Where no table has that number alone as its key, nothing leads to these names: the product says `MATKL`,
 * and "Table lamps" stands in a table that is only about texts. The link finds one row for each language, and whoever asks chooses one.
 */
export function textTableGuesses(tables: readonly TableDescription[], links: readonly TableLink[]): LinkGuess[] {
  const names = new Names(tables)
  const isLinked = (table: TableName, column: string) => links.some(({ from }) => tableKey(from) === tableKey(table) && from.columns.includes(column))
  const isLanguage = (column: string) => wordsOf(column).some((word) => LANGUAGE_WORDS.has(word))
  const plain = (column: string) => wordsOf(column).join('')
  return tables.flatMap((texts) => {
    const key = texts.primaryKey ?? []
    const number = key.find((name) => !isLanguage(name))
    if (key.length !== 2 || number === undefined || !key.some(isLanguage) || !names.isTelling(number) || isLinked(texts, number)) return []
    const column = columnOf(texts, number)!
    const others = tables.filter((table) => table !== texts).flatMap((table) => table.columns.filter((one) => comparable(one, column) && plain(one.name) === plain(number)).map((one) => ({ table, one })))
    // the table of the thing itself is the one to which its texts belong
    if (others.some(({ table, one }) => isUnique(table, [one.name]))) return []
    return others.filter(({ table, one }) => !isLinked(table, one.name) && !looksPersonal(table, one))
      .map(({ table, one }): LinkGuess => ({ from: side(table, [one.name]), to: side(texts, [number]), about: one.name, reason: 'texts', many: 'both' }))
  })
}

/** Of a hundred rows with a value, how many values have to be different for the column to be a number of the rows. */
const NEARLY_ALL = 80

/** In each row that has a value it is another one. Rows without one are no reason against it: a prospect has no number yet. */
export function isDifferentInEach(answer: KeyAnswer | null): boolean {
  return answer !== null && answer.rows > answer.empty && answer.different - (answer.empty > 0 ? 1 : 0) === answer.rows - answer.empty
}

/** What the count of the other side makes of such a guess: nothing, a link to one row, or one that can find several rows. */
export function countedGuess(guess: LinkGuess, answer: KeyAnswer | null): { guess: LinkGuess; question?: OpenQuestion } | null {
  if (!answer) return null
  const filled = answer.rows - answer.empty
  const different = answer.different - (answer.empty > 0 ? 1 : 0)
  if (different * 100 < filled * NEARLY_ALL) return null
  if (different === filled) return { guess }
  return { guess: { ...guess, many: 'both' }, question: { code: 'not_unique', table: { schema: guess.from.schema, name: guess.from.name }, place: `${placeOf(guess.from)}.${guess.about}`, text: `"${guess.about}" fits "${placeOf(guess.to)}", but ${filled} rows there have only ${different} different values of "${guess.to.columns[0]}". Which row counts when there are two?` } }
}

/** Columns that could be the key of a table that has none. The first one that is different in each row is taken. */
export function keyQuestions(table: TableDescription, names: Names): KeyQuestion[] {
  if (table.list) return keysOfList(table, table.list, names)
  const own = names.tableWords(table)
  const possible = table.columns.filter((column) => ['integer', 'text', 'uuid', 'decimal'].includes(column.kind) && !looksPersonal(table, column) && !names.columnWords(column.name).some((word) => MEASURES.has(word)))
  const weight = (column: ColumnDescription): number => {
    const subject = names.subject(column.name)
    const hasIdWord = names.columnWords(column.name).length > subject.length
    if (column.counted || (subject.length === 0 && hasIdWord)) return 0
    const named = names.match(subject, own, false).strength
    return hasIdWord && named === 'same' ? 1 : hasIdWord && named !== 'none' ? 2 : 9
  }
  const single = possible.map((column) => ({ column, weight: weight(column) })).filter((one) => one.weight < 9).sort((a, b) => a.weight - b.weight).slice(0, 3)
  const base = { schema: table.schema, name: table.name }
  const numbers = possible.filter((column) => names.columnWords(column.name).length > names.subject(column.name).length)
  return [...single.map(({ column }) => ({ ...base, columns: [column.name] })), ...(numbers.length >= 2 ? [{ ...base, columns: numbers.slice(0, 2).map((column) => column.name) }] : [])]
}

/** Which item of a list it is says its document together with one field of the item: the order and the number of the line, or the article. */
function keysOfList(table: TableDescription, { path, keys: [key = []] }: NonNullable<TableDescription['list']>, names: Names): KeyQuestion[] {
  const base = { schema: table.schema, name: table.name }
  const words = (column: ColumnDescription) => names.columnWords(column.name)
  const inside = table.columns.filter((column) => column.name.startsWith(path) && ['integer', 'text', 'uuid'].includes(column.kind) && !looksPersonal(table, column) && !words(column).some((word) => MEASURES.has(word)))
  const isNumber = (column: ColumnDescription): boolean => words(column).length > names.subject(column.name).length
  return key.length === 0 ? [] : [...inside.filter(isNumber), ...inside.filter((column) => !isNumber(column))].slice(0, 5).map((column) => ({ ...base, columns: [...key, column.name] }))
}
