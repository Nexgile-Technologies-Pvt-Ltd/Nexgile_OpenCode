/**
 * WIS-4 (#2366): what an agent wrote as a question to a warehouse becomes the statement that goes there, or a sentence that says why it does not.
 *
 * A real parser reads it, in the SQL of this warehouse. What goes there is written anew from what the parser understood, and never the text
 * that came: no comment, no second statement and no text in quotes can be read there in another way than here. In it
 *
 * - there is one statement, which only reads, made of parts that stand in `vocabulary.ts` and functions that stand in `functions.ts`;
 * - each table has its whole name, and is one that the connection shows;
 * - in the place of a table with hidden columns stands a list of the others, so nothing in the statement can reach a hidden one, whatever it is called there;
 * - where whoever asks may see only some rows, that list holds no others (rows.ts);
 * - a name of a `with` is one of ours (`nx1_…`), so it cannot be taken for a table.
 *
 * At the end the statement is read once more, and has to be exactly that (`proven`). The account that can only read is the second thing that
 * holds: this one is the first.
 */
import { createHash } from 'node:crypto'
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { isTangled, TANGLED } from '@nexgile/agent-ontology/from-sql'
import { OWN_ROWS } from '@nexgile/shared/databases/answer'
import { isAlike } from './alike.ts'
import { givesRows, isCall, mayCall } from './functions.ts'
import { PLACES, type Run, signOf, withoutLists } from './lists.ts'
import { conditionToCopy, copiesOf, listOfRows, type OnlyRows, ROWS, withoutCopies } from './rows.ts'
import { wide, WRITING, type SystemKind, type Writing } from './systems.ts'
import { UNSEEN_SIGN } from './values.ts'
import { EMPTY, FIELDS, NAMED_TYPES, STATEMENTS, TEXTS, TYPES, VARIANTS } from './vocabulary.ts'

export type Shown = 'nothing' | 'last_four' | 'behind_at' | 'whether'
export interface ShownTable {
  /** With the database or the project in front, where the system has one: `['sales', 'orders']`, `['acme', 'sales', 'orders']`. */
  path: readonly string[]
  columns: readonly string[]
  /** The columns that nobody sees, or sees in part. */
  hidden: ReadonlyMap<string, Shown>
  /** Its columns are listed also when none is hidden: a rule can hide a column that the table gets tomorrow. */
  isListed: boolean
  /** Only some of its rows. Without it, all of them. */
  rows?: OnlyRows
  /** The types of its columns, by their names, as the catalogue writes them. */
  types?: ReadonlyMap<string, string>
}
export interface Shows {
  system: SystemKind
  /** Every table that may be asked, and no other. */
  tables: readonly ShownTable[]
  /** Where a name without a schema is looked for first. */
  schema: string | null
  /** Every schema that the account can see, also those that the connection does not show. A name for a table is never one of them. */
  schemas: readonly string[]
}

export type WhyNot = 'not_read' | 'several' | 'writes' | 'hidden_column' | 'no_table' | 'no_column' | 'function' | 'unknown_part' | 'too_long'
export class StatementRefused extends Error {
  override readonly name = 'StatementRefused'
  constructor(
    readonly code: WhyNot,
    message: string,
    /** With `no_table`: how the table was written. */
    readonly table: readonly string[] | null = null,
  ) {
    super(message)
  }
}
export interface Checked {
  /** What goes to the warehouse. */
  sql: string
  /** The tables that it reads. */
  tables: ShownTable[]
  /** Columns that are left out or shown in part, for whoever reads the answer. */
  notes: string[]
}

export const MOST_LETTERS = 50_000
/** Signs that end a name, or that one system reads in another way than the next one. No statement with such a name goes to a source. */
export const NEVER_IN_A_NAME = /[\p{Cc}"`[\]\\]/u
/** The shortest limit of a warehouse is a million letters. */
const MOST_TO_WAREHOUSE = 900_000
const refuse = (code: WhyNot, message: string): never => { throw new StatementRefused(code, message) }

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Part = { [key: string]: Json }
interface Ident { value: string; quote_style: string | null; span: Span }
interface Place { line: number; column: number }
interface Span { start: Place; end: Place }
const isPart = (value: Json | undefined): value is Part => typeof value === 'object' && value !== null && !Array.isArray(value)

let ready: Promise<unknown> | null = null

/** Rejects with a `StatementRefused`. */
export async function checkStatement(text: string, shows: Shows): Promise<Checked> {
  await (ready ??= init())
  const writing = WRITING[shows.system]
  if (text.length > MOST_LETTERS) refuse('too_long', `The statement has more than ${MOST_LETTERS.toLocaleString('en-US')} letters.`)
  if (!text.isWellFormed() || UNSEEN_SIGN.test(text.replace(/[\n\r\t]/g, ''))) refuse('not_read', 'The statement has a sign in it that nobody sees. Write it without such signs.')
  // a long list is no part of what has to be read, and the same question with other keys is the same one
  const { text: short, runs } = withoutLists(text, { isWide: writing.dialect === 'mssql', naming: 'by_place' })
  let made: Made
  let lists: ReadonlyMap<string, Run> = runs
  try {
    made = makeOnce(short, shows, writing)
  } catch (error) {
    if (runs.size === 0 || !(error instanceof StatementRefused)) throw error
    // what is said about a place in it has to be right for the text that came
    made = make(text, shows, writing)
    lists = new Map()
  }
  const sql = withLists(made.sql, lists, shows, writing)
  if (sql.length > MOST_TO_WAREHOUSE) refuse('too_long', 'With the rows that you may see, this statement is too long for a warehouse. Ask about fewer tables at once.')
  return { sql, tables: made.used.map((at) => shows.tables[at]!), notes: made.notes }
}

/** What becomes of a statement without its long lists. In the place of each one stands its sign. */
interface Made {
  sql: string
  /** Which of the tables that are shown it reads. */
  used: readonly number[]
  notes: string[]
}
/** Throws a `StatementRefused`. */
function make(text: string, shows: Shows, writing: Writing): Made {
  // one that takes the reader's memory ends the questions of everybody
  if (isTangled(text)) refuse('too_long', TANGLED)
  // the texts are taken out first, so that nothing that follows has to know how one is written
  const texts: Texts[] = []
  const withoutTexts = edited(text, textsIn(onlyOne(text, writing)).map(({ span, value }) => ({ span, by: `'${markOf(texts.push(value) - 1)}'` })))
  const plain = Parser.format(withoutTexts, writing.dialect)
  const made = new Rewriting(shows, writing, texts)
  const query = onlyOne(plain, writing)
  if (!isAlike(query, onlyOne(withoutTexts, writing))) refuse('unknown_part', 'Nexgile cannot write this statement again in the same words. Write it in a simpler way.')
  made.query(query, OUTSIDE)
  const sql = withTexts(edited(plain, made.edits), texts, writing)
  proven(sql, shows, writing)
  return { sql, used: [...made.used].map((table) => shows.tables.indexOf(table)), notes: made.notes() }
}

/**
 * A question over several sources is looked at before it is asked, asked in portions, and looked at once more before its answer is given: the same statement ten times, with other keys. What becomes
 * of it depends on nothing but its text and what is shown to whoever asks, so for a minute it is not made again.
 */
const MADE_MS = 60_000
/** Together so many letters. */
const MOST_MADE = 5_000_000
const madeBefore = new Map<string, Made>()
let letters = 0
let forget: ReturnType<typeof setTimeout> | null = null
function makeOnce(text: string, shows: Shows, writing: Writing): Made {
  const key = createHash('sha256').update(JSON.stringify([text, shows], (_, value: unknown) => (value instanceof Map ? [...value] : value))).digest('base64')
  const before = madeBefore.get(key)
  if (before) return before
  const made = make(text, shows, writing)
  letters += made.sql.length
  if (letters > MOST_MADE) forgetMade()
  madeBefore.set(key, made)
  forget ??= setTimeout(forgetMade, MADE_MS)
  forget.unref()
  return made
}
function forgetMade(): void {
  if (forget) clearTimeout(forget)
  forget = null
  letters = 0
  madeBefore.clear()
}

/** The long lists come back to their places, and nothing else changes in what was proven. */
function withLists(made: string, runs: ReadonlyMap<string, Run>, shows: Shows, writing: Writing): string {
  if (runs.size === 0) return made
  const runAt = (found: string, text: string | undefined): Run => runs.get(text ?? found)!
  const sql = made.replace(PLACES, (found, isWide: string | undefined, text: string | undefined) => {
    const { values, between, isNumbers } = runAt(found, text)
    return values.map((value) => (isNumbers ? value : (isWide ? wide : String)(writing.text(value)))).join(between)
  })
  const isWide = writing.dialect === 'mssql'
  const [asked, proved] = [withoutLists(sql, { isWide }), withoutLists(made, { isWide })]
  if (!asked.isClear || !proved.isClear) proven(sql, shows, writing)
  else if (asked.text !== proved.text.replace(PLACES, (found, _, text: string | undefined) => { const sign = signOf(runAt(found, text), 'by_content', 0); return text === undefined ? sign : `'${sign}'` })) throw new Error(ANOTHER)
  return sql
}
const ANOTHER = 'A statement that was checked is another one than it should be. It was not asked.'

// --- the text ---

/** What stands for the text with this number while the rest is worked on. */
const markOf = (at: number): string => `nx_text_${at}`
const MARK = /'nx_text_(\d+)'/g
const WIDE_MARK = /(?:(?<!\w)(N))?'nx_text_(\d+)'/g

function onlyOne(text: string, { dialect, language }: Writing): Part {
  let all: Part[]
  try {
    all = JSON.parse(Parser.parseToJson(text, dialect)) as Part[]
  } catch (error) {
    return refuse('not_read', `This is no statement in the SQL of this warehouse (${language}), or Nexgile cannot read it: ${sentenceOf(error)}`)
  }
  if (all.length === 0) refuse('not_read', 'There is no statement in it.')
  if (all.length > 1) refuse('several', `These are ${all.length} statements. Ask one at a time.`)
  const [[kind, query]] = Object.entries(all[0]!) as [[string, Json]]
  if (kind !== 'Query' || !isPart(query)) refuse('writes', `A question only reads: it begins with SELECT or WITH${STATEMENTS[kind] ? `, and never with ${STATEMENTS[kind]}` : ''}.`)
  return query as Part
}

/** The parser's own words, without the text of the statement that it can have in them. */
function sentenceOf(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error)
  const at = /at Line: (\d+), Column: (\d+)/.exec(said)
  const expected = /Expected: ([^,]{1,60}), found/.exec(said)?.[1]
  return [expected && `expected ${expected}`, at && `at line ${at[1]}, column ${at[2]}`].filter(Boolean).join(' ') || 'it does not follow the rules of this language'
}

/** A text, or the texts of a list: `in ('a', 'b')` stands as one of them while the rest is worked on, because a question for the keys of another source has thousands. */
type Texts = string | readonly string[]
interface TextAt { span: Span; value: Texts }

function textAt(part: Json): { span: Span; value: string } | null {
  if (!isPart(part) || !isPart(part.value) || !isPart(part.span)) return null
  const [[kind, value]] = Object.entries(part.value) as [[string, Json]]
  return TEXTS.has(kind) ? { span: part.span as unknown as Span, value: typeof value === 'string' ? value : String((value as Part).value) } : null
}
function textsIn(part: Json): TextAt[] {
  if (Array.isArray(part)) return part.flatMap(textsIn)
  if (!isPart(part)) return []
  const text = textAt(part)
  if (text) return [text]
  return Object.entries(part).flatMap(([kind, inside]) => (kind === 'List' && Array.isArray(inside) ? textsOfList(inside) : textsIn(inside)))
}
/** A list of texts and nothing else is one of them. */
function textsOfList(list: readonly Json[]): TextAt[] {
  const all = list.map((one) => (isPart(one) && Object.keys(one).length === 1 ? textAt(one.Value!) : null))
  const [first, last] = [all[0], all.at(-1)]
  return first && last && all.every((one) => one !== null) ? [{ span: { start: first.span.start, end: last.span.end }, value: all.map(({ value }) => value) }] : list.flatMap(textsIn)
}

interface Edit { span: Span; by: string }

/** The parser counts lines and signs from 1. */
function edited(text: string, edits: readonly Edit[]): string {
  const lines = text.split('\n').map((line) => [...line])
  const begins = [0]
  for (const line of lines) begins.push(begins.at(-1)! + line.length + 1)
  const signs = [...text]
  const at = ({ line, column }: Place): number => begins[line - 1]! + column - 1
  let end = signs.length
  const parts: string[] = []
  for (const { span, by } of [...edits].sort((a, b) => at(b.span.start) - at(a.span.start))) {
    const [from, to] = [at(span.start), at(span.end)]
    if (!(from < to && to <= end)) refuse('unknown_part', 'Nexgile cannot find a part of this statement again. Write it in a simpler way.')
    parts.push(signs.slice(to, end).join(''), by)
    end = from
  }
  parts.push(signs.slice(0, end).join(''))
  return parts.reverse().join('')
}

/** Around the texts and names in quotes there is nothing that could begin a comment, a text or another statement. */
function withTexts(sql: string, texts: readonly Texts[], { text, nameQuotes, quoted }: Writing): string {
  const marks = [...sql.matchAll(MARK)]
  const around = sql.replace(MARK, ' ').replace(/'[^'\\\n]*'/g, ' ')
  const names = nameQuotes.reduce((rest, quote) => rest.replace(quote === '[' ? /\[(?:[^\][\\\n'"`]|\]\])+\]/g : new RegExp(`${quote}(?:[^${quote}\\\\\\n]|${quote}${quote})+${quote}`, 'g'), ' '), around)
  if (/--|\/\*|\*\/|\/\/|[;'"`\\]|\$\$/.test(names) || (quoted('a') === '`a`' && names.includes('#'))) refuse('unknown_part', 'Nexgile cannot be sure how the warehouse reads a sign in this statement. Write it in a simpler way.')
  if (new Set(marks.map(([, at]) => at)).size !== texts.length) refuse('unknown_part', 'A text in this statement stands at a place that Nexgile does not know. Write it in a simpler way.')
  // the N of a condition of ours stands before its mark, and the text brings one of its own when it needs it
  return sql.replace(WIDE_MARK, (_, isWide: string | undefined, at: string) => [texts[Number(at)]!].flat().map((one) => (isWide ? wide : String)(text(one))).join(', '))
}

// --- what may stand in it ---

/** A table of the statement, by the name that was written. */
interface Named {
  written: string[]
  path: readonly string[]
  as: Ident
  /** What it is, where it is a table of the connection. */
  table: ShownTable | null
}
interface Scope {
  /** What a `with` has named, and how it is called in the statement that goes to the warehouse. */
  ctes: ReadonlyMap<string, string>
  tables: Named[]
  outer: Scope | null
  /** Of the SELECT whose tables these are: its condition, where it is right for each of them alone. */
  copied?: { condition: Json; isAlone: boolean }
}
const OUTSIDE: Scope = { ctes: new Map(), tables: [], outer: null }
const low = (name: string): string => name.toLowerCase()
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((part, at) => low(part) === low(b[at]!))

class Rewriting {
  readonly edits: Edit[] = []
  readonly used = new Set<ShownTable>()
  private readonly names = new Set<string>()
  /** Names that the statement gives itself. */
  private readonly given = new Set<string>()
  private readonly marks = new Map<string, string>()
  private count = 0

  constructor(private readonly shows: Shows, private readonly writing: Writing, private readonly texts: Texts[]) {}

  notes(): string[] {
    const some = [...this.used].filter(({ rows }) => rows).map(({ path }) => path.at(-1)!)
    return [...(some.length > 0 ? [`${OWN_ROWS}: ${some.join(', ')}. There can be others, and nothing here counts them.`] : []), ...[...this.used].flatMap(({ path, hidden }) => {
      const of = (is: (shown: Shown) => boolean) => [...hidden].filter(([, shown]) => is(shown)).map(([name]) => `"${name}"`).join(', ')
      const [gone, inPart] = [of((shown) => shown === 'nothing'), of((shown) => shown !== 'nothing')]
      return [...(gone ? [`Hidden in ${path.at(-1)!}: ${gone}.`] : []), ...(inPart ? [`Shown only in part in ${path.at(-1)!}: ${inPart}.`] : [])]
    })]
  }

  query(query: Part, outer: Scope): void {
    const scope: Scope = { ctes: outer.ctes, tables: [], outer }
    const { with: withs, body, ...rest } = query
    if (isPart(withs)) this.ctes(withs, scope)
    this.body(body!, scope)
    this.fields(rest, scope)
    if (outer === OUTSIDE) this.saysHidden()
  }

  /** Each one is known to those behind it, and to itself where it may ask itself. */
  private ctes(withs: Part, scope: Scope): void {
    // these two do not need the word "recursive" for it, only a "union"
    const byItself = this.shows.system === 'sqlserver' || this.shows.system === 'snowflake'
    for (const cte of withs.cte_tables as Part[]) {
      const { name } = cte.alias as unknown as { name: Ident }
      const own = `nx${++this.count}_${low(name.value).replace(/[^a-z0-9_]/g, '').slice(0, 40)}`
      const after = new Map([...scope.ctes, [low(name.value), own]])
      this.edits.push({ span: name.span, by: own })
      const { alias, query, ...rest } = cte
      this.columnsNamed(alias as Part)
      const asksItself = withs.recursive === true || (byItself && isPart((query as Part).body) && 'SetOperation' in ((query as Part).body as Part))
      this.query(query as Part, { ...scope, ctes: asksItself ? after : scope.ctes })
      this.fields(rest, scope)
      scope.ctes = after
    }
  }

  private body(body: Json, scope: Scope): void {
    if (!isPart(body)) return refuse('unknown_part', unknown('nothing'))
    const [[kind, inside]] = Object.entries(body) as [[string, Part]]
    switch (kind) {
      case 'Select': {
        if ((inside.projection as Json[]).length === 0) refuse('not_read', 'Behind SELECT stands no column.')
        // the tables first: what the columns are called depends on them
        const own: Scope = { ...scope, tables: scope.tables, copied: { condition: conditionToCopy(inside), isAlone: (inside.from as Part[]).length === 1 && ((inside.from as Part[])[0]!.joins as Json[]).length === 0 } }
        for (const from of inside.from as Part[]) this.joined(from, own)
        const { from: _, ...rest } = inside
        // what an order behind the statement names stands in here too
        return this.fields(rest, own)
      }
      case 'SetOperation': {
        const { left, right, ...rest } = inside
        this.body(left!, { ...scope, tables: [] })
        this.body(right!, { ...scope, tables: [] })
        return this.fields(rest, scope)
      }
      case 'Query': return this.query(inside, scope)
      case 'Values': return this.fields(inside, scope)
      default: return refuse(['Insert', 'Update', 'Delete', 'Merge'].includes(kind) ? 'writes' : 'unknown_part', ['Insert', 'Update', 'Delete', 'Merge'].includes(kind) ? `A question only reads, and there is a ${kind.toUpperCase()} in this one.` : unknown(kind))
    }
  }

  private joined({ relation, joins, ...rest }: Part, scope: Scope): void {
    this.factor(relation as Part, scope, false)
    for (const { relation: joinedTo, ...join } of joins as Part[]) {
      this.factor(joinedTo as Part, scope, false)
      this.fields(join, scope)
    }
    this.fields(rest, scope)
  }

  /** What stands behind "from" and "join". `isTurned`: behind it comes a `pivot`, which has a name for both. */
  private factor(factor: Part, scope: Scope, isTurned: boolean): void {
    const [[kind, inside]] = Object.entries(factor) as [[string, Part]]
    const { alias, ...rest } = inside
    if (isPart(alias)) this.columnsNamed(alias)
    const as = isPart(alias) ? (alias as unknown as { name: Ident }).name : null
    if (as && kind !== 'Table') scope.tables.push({ written: [], path: [], as, table: null })
    switch (kind) {
      case 'Table': return this.table(rest, as, scope, isTurned)
      case 'Derived': {
        const { subquery, ...more } = rest
        // only behind "lateral" it knows the tables beside it. For all others this gives a sentence of the warehouse in the place of ours
        this.query(subquery as Part, scope)
        return this.fields(more, scope)
      }
      case 'NestedJoin': {
        const { table_with_joins: inner, ...more } = rest
        this.joined(inner as Part, scope)
        return this.fields(more, scope)
      }
      case 'Pivot': case 'Unpivot': case 'MatchRecognize': {
        const { table, ...more } = rest
        this.factor(table as Part, scope, true)
        return this.fields(more, scope)
      }
      case 'TableFunction': {
        const { expr, ...more } = rest
        this.givingRows(expr as Part, scope)
        return this.fields(more, scope)
      }
      case 'Function': {
        const { name, ...more } = rest
        if (!givesRows(this.shows.system, this.functionName(name as Json[]))) this.noFunction(this.functionName(name as Json[]))
        return this.fields(more, scope)
      }
      case 'UNNEST': case 'OpenJsonTable': return this.fields(rest, scope)
      default: return refuse('unknown_part', unknown(kind))
    }
  }

  private givingRows(expr: Part, scope: Scope): void {
    const called = isPart(expr.Function) ? expr.Function : null
    if (!called || !givesRows(this.shows.system, this.functionName(called.name as Json[]))) return this.noFunction(called ? this.functionName(called.name as Json[]) : '…')
    const { name: _, ...rest } = called
    this.fields(rest, scope)
  }

  private table(table: Part, alias: Ident | null, scope: Scope, isTurned: boolean): void {
    const { name, args, with_hints: hints, version, sample, ...rest } = table
    this.fields(rest, scope)
    const parts = identsIn(name as Json[])
    if (isPart(args)) {
      if (parts === null || !givesRows(this.shows.system, parts.map(({ value }) => low(value)).join('.'))) return this.noFunction(parts?.map(({ value }) => low(value)).join('.') ?? '…')
      return this.fields({ args }, scope)
    }
    if (parts === null) return refuse('no_table', 'A table is named by its name, and not by something that is worked out.')
    this.hints(hints as Json[], scope)
    this.fields({ version: version ?? null, sample: sample ?? null }, scope)
    const span: Span = { start: parts[0]!.span.start, end: parts.at(-1)!.span.end }
    const last = parts.at(-1)!
    // behind a table with a time or a sample the name for it stands after them, and some let it stand nowhere before a "pivot"
    const canHaveName = version === null && sample === null && (!isTurned || this.shows.system === 'sqlserver')
    const as = alias === null && canHaveName ? ` AS ${this.writtenAs(last)}` : ''
    const cte = parts.length === 1 ? scope.ctes.get(low(last.value)) : undefined
    if (cte !== undefined) {
      this.edits.push({ span, by: `${cte}${as}` })
      scope.tables.push({ written: [], path: [], as: alias ?? last, table: null })
      return
    }
    // "from orders o, o.items i": the list in a row, and no table
    if (parts.length > 1 && this.isInRow(parts, scope)) {
      if (alias) scope.tables.push({ written: [], path: [], as: alias, table: null })
      return
    }
    const found = this.find(parts.map(({ value }) => value))
    this.used.add(found)
    scope.tables.push({ written: parts.map(({ value }) => value), path: found.path, as: alias ?? last, table: found })
    if (!isInList(found)) {
      this.edits.push({ span, by: `${this.whole(found)}${as}` })
      return
    }
    if (version !== null || sample !== null) return refuse('unknown_part', `${found.rows ? 'You see only some of its rows' : 'Columns are hidden in this connection'}, so ${last.value} is read as it is now and whole: without a time and without a sample.`)
    const { copied } = scope
    const copies = found.rows && copied && !isTurned ? copiesOf(copied.condition, found, (alias ?? last).value, copied.isAlone, this.shows.system, this.writing) : []
    this.edits.push({ span, by: `(${projectionOf(found, this.shows.system, this.writing, (value) => this.marked(value), copies)})${as}` })
  }

  /** Only the one that waits for nobody. It changes nothing. */
  private hints(hints: Json[] | null, scope: Scope): void {
    for (const hint of hints ?? []) {
      const ident = isPart(hint) && isPart(hint.Identifier) ? (hint.Identifier as unknown as Ident).value : ''
      if (this.shows.system !== 'sqlserver' || low(ident) !== 'nolock') refuse('unknown_part', 'A question to this warehouse takes no hints behind a table.')
      this.fields(hint as Part, scope)
    }
  }

  /** A name that is one of a schema too is taken for the schema: which of the two the warehouse takes is nothing to rely on. */
  private isInRow([first, second]: Ident[], scope: Scope): boolean {
    if (!hasLists(this.shows.system) || isSchema(this.shows, first!.value)) return false
    const row = scope.tables.find(({ as }) => low(as.value) === low(first!.value))
    return row !== undefined && (row.table === null || row.table.columns.some((name) => low(name) === low(second!.value) && row.table!.hidden.get(name) === undefined))
  }

  private find(written: string[]): ShownTable {
    const { tables, schema } = this.shows
    const ends = tables.filter(({ path }) => path.length >= written.length && same(path.slice(-written.length), written))
    const exact = ends.filter(({ path }) => path.slice(-written.length).every((part, at) => part === written[at]))
    const inSchema = (all: ShownTable[]) => (written.length === 1 && schema !== null ? all.filter(({ path }) => low(path.at(-2) ?? '') === low(schema)) : [])
    for (const some of [inSchema(exact), inSchema(ends), exact, ends]) if (some.length === 1) return some[0]!
    const name = written.join('.')
    if (ends.length > 1) return refuse('no_table', `There are several tables with the name ${name}: ${ends.slice(0, 5).map(({ path }) => path.slice(-2).join('.')).join(', ')}. Write the schema too.`)
    throw new StatementRefused('no_table', `This connection shows no table ${name}. Look at the list of its tables.`, written)
  }

  private whole({ path }: ShownTable): string {
    return path.map((part) => this.writing.quoted(part)).join('.')
  }

  /** A text of ours, which goes into the statement as one of its own. */
  private marked(value: string): string {
    if (!this.marks.has(value)) this.marks.set(value, `'${markOf(this.texts.push(value) - 1)}'`)
    return this.marks.get(value)!
  }

  private writtenAs({ value, quote_style: quote }: Ident): string {
    return quote === null ? value : this.writing.quoted(value)
  }

  // --- everything else ---

  private fields(part: Part, scope: Scope): void {
    for (const [key, value] of Object.entries(part)) this.field(key, value, scope)
  }

  private field(key: string, value: Json, scope: Scope): void {
    if (/^[A-Z]/.test(key)) return this.variant(key, value, scope)
    if (!FIELDS.has(key)) refuse('unknown_part', unknown(key))
    const why = EMPTY[key]
    if (why && !isNothing(value)) refuse(why, why === 'writes' ? 'A question only reads. This one would write into a table or hold rows for itself (INTO, FOR UPDATE).' : unknown(key))
    // a mark says only where something stands
    if (key === 'span' || key === 'token' || key.endsWith('_token')) return
    if (key === 'data_type' || key === 'field_type' || key === 'type') return this.type(value)
    if (key === 'op' && typeof value !== 'string') refuse('unknown_part', 'A question uses the operators of the language, and none that somebody made in the warehouse.')
    if (key === 'flavor' && value !== 'Standard') refuse('unknown_part', 'Write SELECT first, and FROM behind it.')
    if (key === 'version' && isPart(value) && isPart(value.Function)) return this.atTime(value.Function, scope)
    this.walk(value, scope)
  }

  /** Snowflake: `at(timestamp => …)` behind a table. */
  private atTime(called: Part, scope: Scope): void {
    const { name, ...rest } = (isPart(called.Function) ? called.Function : called) as Part
    if (!['at', 'before'].includes(this.functionName(name as Json[]))) refuse('unknown_part', unknown('version'))
    this.fields(rest, scope)
  }

  /** What a value is turned into. */
  private type(value: Json): void {
    if (Array.isArray(value)) return value.forEach((one) => this.type(one))
    const known = (name: string): void => { if (!TYPES.has(name)) refuse('unknown_part', `The type ${name.slice(0, 60)} is not one that a question may use here. Use one of the language's own.`) }
    if (typeof value === 'string') return known(value)
    if (!isPart(value)) return
    for (const [key, inside] of Object.entries(value)) {
      known(key)
      if (key === 'Custom') {
        const [name, more] = inside as [Json[], Json[]]
        const parts = identsIn(name)
        const own = parts?.map((part) => low(part.value)).join('.') ?? ''
        if (parts?.some(({ quote_style: quote }) => quote !== null) || !NAMED_TYPES.has(own)) known(own || '…')
        if (!more.every((one) => isPart(one) && (Array.isArray(one.Number) || isPart(one.Identifier)))) refuse('unknown_part', unknown(own))
      } else if (key === 'field_name') {
        if (isPart(inside)) this.ident(inside as unknown as Ident)
      } else this.type(inside)
    }
  }

  private walk(value: Json, scope: Scope): void {
    if (Array.isArray(value)) return value.forEach((one) => this.walk(one, scope))
    if (!isPart(value)) return
    if ('body' in value && 'locks' in value) return this.query(value, scope)
    if ('relation' in value && 'joins' in value) return this.joined(value, scope)
    if (typeof value.value === 'string' && 'quote_style' in value) return this.ident(value as unknown as Ident)
    this.fields(value, scope)
  }

  private variant(kind: string, value: Json, scope: Scope): void {
    if (TEXTS.has(kind)) {
      if (kind !== 'SingleQuotedString') refuse('unknown_part', unknown(kind))
      return
    }
    if (!VARIANTS.has(kind)) refuse('unknown_part', kind === 'Placeholder' ? 'Write the values into the statement. It takes no places for them, such as ? or $1.' : unknown(kind))
    switch (kind) {
      case 'Function': {
        const { name, ...rest } = value as Part
        const called = this.functionName(name as Json[])
        if (!mayCall(this.shows.system, called)) this.noFunction(called)
        return this.fields(rest, scope)
      }
      case 'ExprWithAlias': {
        const { expr, alias } = value as unknown as { expr: Json; alias: Ident }
        const isNew = !this.names.has(low(alias.value))
        this.ident(alias)
        if (isNew) this.names.delete(low(alias.value))
        this.walk(expr, scope)
        // "count(*) as email" names no column. "email as email" does
        if (!this.names.has(low(alias.value))) this.given.add(low(alias.value))
        return
      }
      case 'Identifier': {
        const { value: name, quote_style: quote } = value as unknown as Ident
        if (quote === null && isCall(this.shows.system, low(name))) this.noFunction(low(name))
        return this.walk(value, scope)
      }
      case 'UnaryOp': {
        if (!['Plus', 'Minus', 'Not', 'BangNot', 'BitwiseNot', 'PGBitwiseNot'].includes((value as Part).op as string)) refuse('unknown_part', unknown(String((value as Part).op)))
        return this.walk(value, scope)
      }
      case 'Dot': {
        // there it can be a call of a function that somebody made
        if (this.shows.system === 'postgresql') refuse('unknown_part', 'Nexgile does not take a part out of a value with a point here, as in (address).city.')
        return this.walk(value, scope)
      }
      case 'CompoundIdentifier': return this.compound(value as unknown as Ident[], 1, scope)
      case 'QualifiedWildcard': {
        const [of, options] = value as [Part, Part]
        const parts = Array.isArray(of.ObjectName) ? identsIn(of.ObjectName) : null
        if (parts) this.compound(parts, 0, scope)
        else this.walk(of, scope)
        return this.walk(options, scope)
      }
      default: return this.walk(value, scope)
    }
  }

  private ident({ value, quote_style: quote }: Ident): void {
    if (NEVER_IN_A_NAME.test(value)) refuse('unknown_part', 'A name in this statement has a quote, a bracket or a backslash in it. Nexgile does not ask with such a name.')
    // variables, and columns of a file by their number
    if (quote === null && /^[@$:?]/.test(value)) refuse('unknown_part', 'A question has no variables. Write the values into the statement.')
    this.names.add(low(value))
  }

  /** "sales.orders.total": the table has only its last name in what goes to the warehouse. `own`: so many parts at the end are no name of a table. */
  private compound(parts: Ident[], own: number, scope: Scope): void {
    parts.forEach((part) => this.ident(part))
    // Snowflake: a number that is given once, so asking for it changes something
    if (this.shows.system === 'snowflake' && parts.slice(1).some(({ value }) => ['nextval', 'currval'].includes(low(value)))) refuse('writes', 'A question only reads. "nextval" takes the next number of a sequence.')
    for (let at: Scope | null = scope; at; at = at.outer) {
      for (const { written, path, as, table } of at.tables) {
        if (table && parts.length > own && low(as.value) === low(parts[0]!.value)) return this.columnOf(table, parts[1])
        for (let length = parts.length - own; length > 1; length--) {
          const begin = parts.slice(0, length).map(({ value }) => value)
          if (!same(begin, written) && !same(begin, path.slice(-length))) continue
          this.edits.push({ span: { start: parts[0]!.span.start, end: parts[length - 1]!.span.end }, by: this.writtenAs(as) })
          return this.columnOf(table!, parts[length])
        }
      }
    }
  }

  /** PostgreSQL reads "o.something" as a call of the function "something" where the table has no such column. */
  private columnOf({ path, columns, hidden }: ShownTable, column: Ident | undefined): void {
    if (!column) return
    const name = columns.find((one) => low(one) === low(column.value))
    if (name !== undefined && hidden.get(name) === 'nothing') this.isHidden(name, path)
    if (name === undefined && ['postgresql', 'redshift', 'sqlserver'].includes(this.shows.system)) {
      refuse('no_column', `${path.at(-1)!} has no column "${column.value.slice(0, 100)}". It has: ${columns.filter((one) => hidden.get(one) !== 'nothing').slice(0, 60).join(', ')}.`)
    }
  }

  private isHidden(name: string, path: readonly string[]): never {
    return refuse('hidden_column', `The column "${name}" of ${path.at(-1)!} is hidden in this connection, so it can neither be read nor compared. The warehouse was not asked.`)
  }

  private columnsNamed(alias: Part): void {
    const { name, columns } = alias as unknown as { name: Ident; columns: Array<{ name: Ident; data_type?: Json }> }
    for (const one of [name, ...(columns ?? []).map((column) => column.name)]) {
      this.ident(one)
      this.given.add(low(one.value))
    }
    for (const { data_type: type } of columns ?? []) this.type(type ?? null)
  }

  private functionName(name: Json[]): string {
    const parts = identsIn(name)
    if (parts === null || parts.some(({ quote_style: quote }) => quote !== null)) return refuse('function', 'A function is called by its plain name, without quotes.')
    return parts.map(({ value }) => low(value)).join('.')
  }

  private noFunction(name: string): never {
    return refuse('function', `The function ${name.slice(0, 100)} is not one that a question may use here. Those of ${this.writing.title} that only work out a value from what they are given are.`)
  }

  /** The statement could not reach it anyway. This says so before anybody asks the warehouse, in words that help. */
  private saysHidden(): void {
    const seen = new Set([...this.used].flatMap(({ columns, hidden }) => columns.filter((name) => hidden.get(name) !== 'nothing').map(low)))
    for (const { path, hidden } of this.used) {
      for (const [name, shown] of hidden) {
        if (shown !== 'nothing' || !this.names.has(low(name)) || seen.has(low(name)) || this.given.has(low(name))) continue
        this.isHidden(name, path)
      }
    }
  }
}

/** `part`: how the parser calls it, for whoever has to write it in another way. */
const unknown = (part: string): string => `The statement has a part that Nexgile does not know (${part.slice(0, 40)}). Write it in a simpler way, with SELECT, FROM, JOIN, WHERE, GROUP BY, HAVING, ORDER BY and LIMIT.`
/** Where a list in a row can stand behind "from", as in "from orders o, o.items". */
const hasLists = (system: SystemKind): boolean => system === 'redshift' || system === 'bigquery'
const isSchema = ({ tables, schemas }: Shows, name: string): boolean => [...schemas, ...tables.flatMap(({ path }) => path.slice(0, -1))].some((one) => low(one) === low(name))
const isInList = ({ hidden, isListed, rows }: ShownTable): boolean => isListed || hidden.size > 0 || rows !== undefined
const isNothing = (value: Json): boolean => value === null || value === false || value === 'None' || (Array.isArray(value) && value.length === 0)

/** The names in the name of a table or a function. Null: a part of it is worked out, as with `identifier('…')`. */
function identsIn(name: Json[]): Ident[] | null {
  const all = name.map((part) => (isPart(part) && isPart(part.Identifier) ? (part.Identifier as unknown as Ident) : null))
  return all.length > 0 && all.every((one) => one !== null) ? all : null
}

/** What stands in the place of a table with hidden columns, or of which whoever asks sees some rows. `literal`: how a text of ours stands in it. */
export function projectionOf({ path, columns, hidden, rows }: ShownTable, system: SystemKind, writing: Writing, literal: (value: string) => string = writing.text, copies: readonly string[] = []): string {
  const { quoted, asText, lengthOf, behindAt } = writing
  const listed = columns.flatMap((name) => {
    const [as, how] = [quoted(name), hidden.get(name)]
    const column = rows ? `${ROWS}.${as}` : as
    if (how === undefined) return [{ by: column, as }]
    if (how === 'nothing') return []
    const text = asText(column)
    const is = how === 'whether' ? "'yes'" : how === 'last_four' ? `CASE WHEN ${lengthOf(text)} > 7 THEN concat('...', right(${text}, 4)) ELSE '...' END` : `coalesce(concat('...@', ${behindAt(text)}), '...')`
    return [{ by: `CASE WHEN ${column} IS NULL THEN NULL ELSE ${is} END`, as }]
  })
  // a table of which nothing is shown still has its rows
  const all = listed.length > 0 ? listed : [{ by: '1 AS nothing_is_shown', as: null }]
  const from = path.map(quoted).join('.')
  if (rows) return listOfRows(from, all, rows, system, writing, literal, copies)
  return `SELECT ${all.map(({ by, as }) => (as === null || by === as ? by : `${by} AS ${as}`)).join(', ')} FROM ${from}`
}

// --- the proof ---

/** Reads what goes to the warehouse once more, without knowing how it was made. Each table is one of ours, and one with hidden columns or rows stands only in the list of the others. */
function proven(sql: string, shows: Shows, writing: Writing): void {
  // in a list of texts or numbers stands nothing that has to be proven, and the same one has the same sign. Either all of them are taken out, or none is
  const isWide = writing.dialect === 'mssql'
  const { text: short, isClear } = withoutLists(sql, { isWide })
  const read = (text: string): Part => onlyOne(isClear ? withoutLists(text, { isWide }).text : text, writing)
  const projections = new Map(shows.tables.filter(isInList).map((table) => [table.path.join('\0'), { table, list: read(projectionOf(table, shows.system, writing)) }]))
  // the list of one table, and with a condition of its own where it has to have one
  const isList = (part: Part): boolean => [...projections.values()].some(({ table, list }) => isAlike(part, list) || (table.rows !== undefined && isAlike(withoutCopies(part, table, table.rows.column !== null), list)))
  const known = new Set(shows.tables.map(({ path }) => path.join('\0')))
  const fail = (): never => { throw new Error(ANOTHER) }
  const look = (part: Json, ctes: ReadonlySet<string>): void => {
    if (Array.isArray(part)) return part.forEach((one) => look(one, ctes))
    if (!isPart(part)) return
    if ('body' in part && 'locks' in part) {
      if (isList(part)) return
      if (!isNothing(part.locks!)) fail()
      const own = isPart(part.with) ? new Set([...ctes, ...(part.with.cte_tables as Part[]).map((cte) => (cte.alias as unknown as { name: Ident }).name.value)]) : ctes
      return Object.values(part).forEach((one) => look(one, own))
    }
    if ('into' in part && !isNothing(part.into!)) fail()
    for (const [kind, inside] of Object.entries(part)) {
      if (kind === 'Table' && isPart(inside) && isNothing(inside.args ?? null)) {
        const parts = identsIn(inside.name as Json[]) ?? fail()
        const [first] = parts
        const path = parts.map(({ value }) => value).join('\0')
        const isOurs = parts.length === 1 && /^nx\d+_/.test(first!.value) && ctes.has(first!.value)
        const isInRow = parts.length > 1 && hasLists(shows.system) && !isSchema(shows, first!.value)
        if (!isOurs && !isInRow && (!known.has(path) || projections.has(path))) fail()
      }
      look(inside, ctes)
    }
  }
  look(onlyOne(isClear ? short : sql, writing), new Set())
}
