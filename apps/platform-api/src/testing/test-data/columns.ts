/**
 * What the columns of uploaded tables hold (OLD-8), and what is proposed to be done with each before the rows are test data.
 * The finder of personal data (`@nexgile/shared/personal-data`) reads the headings and the values; the rest is seen from the values: dates
 * and how they are written, numbers, codes, a few values that come again and again, and texts.
 *
 * - Proposed: personal values and codes are replaced, dates are moved, numbers and lists of few values are kept. A free text is
 *   removed, since the finder does not find names in a text, and so is a column of which nothing is known.
 * - A column whose values are all found among the ids of another table belongs to it (`link`): both are treated the same way, or the
 *   rows no longer fit.
 * - Whose row it is (`person`): the dates of one person move by the same number of days, in all tables.
 *
 * It says kinds, counts and headings, never a value. A heading that could be a value is not said either.
 */
import type { TestDataColumn, TestDataColumnKind, TestDataColumnRule, TestDataTableFacts } from '@nexgile/platform-client/schemas/specs-test-data'
import { findInText, headingKind, judgeTable, personalColumn, type CellTable, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { dateFormatOf } from './dates.ts'

/** A table with its rows, as it was uploaded. */
export interface TableRows {
  name: string
  columns: string[]
  rows: string[][]
}

/** Throws away what one step left behind before the next one: some hundred MB for a large upload, more than the machine may have. */
export const tidy = (tables: readonly Pick<TableRows, 'columns' | 'rows'>[]): void => {
  if (tables.reduce((sum, t) => sum + t.rows.length * t.columns.length, 0) > 500_000) Bun.gc(true)
}

const words = (text: string): string[] =>
  text
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '')

const CODE_WORDS = new Set(['id', 'ids', 'nr', 'no', 'num', 'number', 'nummer', 'code', 'key', 'ref', 'reference', 'uuid', 'guid', 'kennung'])
const PERSON_WORDS = /^(?:customer|client|person|patient|member|employee|user|applicant|policyholder|insured|tenant|student|passenger|kunden?|patienten?|mitarbeiter|versicherte|mieter)/
/** What others can know about somebody: together they can point at one person. */
const KNOWN_WORDS = new Set(['age', 'alter', 'gender', 'sex', 'geschlecht', 'zip', 'plz', 'postcode', 'postleitzahl', 'city', 'town', 'ort', 'stadt', 'country', 'land', 'region', 'state', 'job', 'profession', 'beruf', 'nationality', 'year', 'jahr'])

const NUMBER = /^[-+−]?(?:\d+|\d{1,3}(?:[.,' \u00a0]\d{3})+)(?:[.,]\d+)?$/
const CODE = /^(?=.*\d)[\p{L}\d]+(?:[-_./:#][\p{L}\d]+)*$/u
/** A list of few values: `open`, `paid`, `in progress`. */
const FEW = { values: 50, share: 0.1, words: /^\S{1,40}(?: \S{1,40}){0,2}$/ } as const
/** `Anna Schmidt`, and `New York`: nobody can tell from the letters, so a list of such values is a text. */
const MAYBE_NAME = /^\p{Lu}\S*(?: \p{Lu}\S*)+$/u

export const isPersonal = (kind: TestDataColumnKind): kind is PersonalDataKind => !['number', 'date', 'code', 'list', 'text', 'empty'].includes(kind)
const isDates = (kind: TestDataColumnKind) => kind === 'date' || kind === 'birth_date'

/** What can be done with a column of this kind. */
export function rulesFor(column: Pick<TestDataColumn, 'kind' | 'format'>): TestDataColumnRule[] {
  if (column.kind === 'empty') return ['keep', 'remove']
  if (isDates(column.kind)) return column.format ? ['keep', 'mix', 'shift', 'round', 'remove'] : ['keep', 'mix', 'remove']
  return column.kind === 'number' ? ['keep', 'mix', 'replace', 'round', 'remove'] : ['keep', 'mix', 'replace', 'remove']
}

function proposed(kind: TestDataColumnKind, format: string | null): TestDataColumnRule {
  if (isDates(kind)) return format ? 'shift' : 'remove'
  if (kind === 'number' || kind === 'list') return 'keep'
  return kind === 'text' || kind === 'empty' ? 'remove' : 'replace'
}

export const cellTable = ({ columns, rows }: Pick<TableRows, 'columns' | 'rows'>): CellTable => ({
  sheet: null,
  rows: rows.length + 1,
  columns: columns.length,
  cell: (row, column) => (row === 0 ? columns[column]! : (rows[row - 1]![column] ?? '')),
})

/** Whether a first row can be a row of headings: words, each once, and nothing that the finder or a column of values would hold. */
export function isHeadings(first: readonly string[]): boolean {
  const filled = first.map((h) => h.trim()).filter((h) => h !== '')
  if (filled.length === 0 || filled.length * 2 < first.length) return false
  if (new Set(filled.map((h) => h.toLowerCase())).size < filled.length) return false
  return filled.every((h) => h.length <= 60 && /\p{L}/u.test(h) && !h.includes('@') && !NUMBER.test(h) && dateFormatOf([h]) === null && findInText(h).length === 0)
}

/** The headings as they are said: a gap or a second one of the same name gets its letter (`Column C`). */
export function headingsOf(first: readonly string[], count: number): string[] {
  const seen = new Set<string>()
  return Array.from({ length: count }, (_, i) => {
    const heading = (first[i] ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 60)
    let name = heading === '' || seen.has(heading.toLowerCase()) ? `Column ${i + 1}` : heading
    while (seen.has(name.toLowerCase())) name += '_'
    seen.add(name.toLowerCase())
    return name
  })
}

function columnFacts(table: TableRows, column: number, judged: PersonalDataKind | undefined): Omit<TestDataColumn, 'link' | 'known'> {
  const heading = table.columns[column]!
  const values = new Set<string>()
  let filled = 0
  for (const row of table.rows) {
    const value = row[column]!.trim()
    if (value === '') continue
    filled += 1
    values.add(value)
  }
  const isKey = filled > 0 && values.size === filled && filled === table.rows.length
  const every = (is: (value: string) => boolean, share = 1) => {
    let fits = 0
    for (const v of values) if (is(v)) fits += 1
    return fits >= values.size * share
  }
  let kind: TestDataColumnKind
  let format: string | null = null
  if (filled === 0) kind = 'empty'
  else {
    // `personalColumn` finds names without another personal column beside them, and it sees no more than 500 values
    const personal = judged ?? personalColumn(heading, values.values().take(2_000).toArray())
    if (!personal || personal === 'birth_date') format = dateFormatOf(values)
    const said = words(heading)
    // the column `payment` of a table of payments, with another number in each row, holds their numbers
    const isCode = CODE_WORDS.has(said.at(-1) ?? '') || CODE_WORDS.has(said[0] ?? '') || (isKey && speaksOf(heading, { table: table.name, column: '' }))
    if (personal) kind = personal
    else if (format) kind = headingKind(heading)?.kind === 'birth_date' ? 'birth_date' : 'date'
    else if (every((v) => NUMBER.test(v) && v.replace(/\D/g, '').length <= 15) && !every((v) => /^0\d/.test(v), 0.05)) kind = isCode ? 'code' : 'number'
    else if (!isCode && values.size <= FEW.values && (values.size <= Math.max(2, filled * FEW.share) || (values.size <= 10 && filled >= 20)) && every((v) => FEW.words.test(v)) && !every((v) => MAYBE_NAME.test(v), 0.2)) kind = 'list'
    else kind = every((v) => v.length <= 100 && (CODE.test(v) || (isCode && !/\s/.test(v))), 0.9) ? 'code' : 'text'
  }
  const facts = { name: heading, kind, format, filled, distinct: values.size, isKey }
  values.clear()
  tidy([table])
  return { ...facts, rules: rulesFor(facts), proposal: proposed(kind, format) }
}

/** Two headings that speak of the same thing: `customer_id` and `id` of the table `customers`. */
function speaksOf(child: string, parent: { table: string; column: string }): boolean {
  const [a, b, t] = [words(child), words(parent.column), words(parent.table)]
  if (a.join(' ') === b.join(' ')) return true
  const stem = (w: string) => w.replace(/(?:ies|es|en|e|n|s|y)$/, '')
  const own = [...b, ...t].filter((w) => !CODE_WORDS.has(w)).map(stem)
  return a.filter((w) => !CODE_WORDS.has(w)).some((w) => own.includes(stem(w)))
}

/** `boss_id`, `parent`: another row of the same table. */
const ABOVE = /boss|manager|supervisor|parent|vorgesetzt|[üu]bergeordnet/i
const CAN_LINK: readonly TestDataColumnKind[] = ['code', 'number', 'list', 'email', 'national_id']
/** Real tables have rows whose parent was deleted. */
const LINKED_SHARE = 0.9

/** The columns that hold the ids of another table (or of their own: whose boss is whose). */
function linkColumns(tables: readonly TableRows[], facts: TestDataTableFacts[]): void {
  const keys = facts.flatMap((table, t) => table.columns.flatMap((column, c) => (column.isKey && CAN_LINK.includes(column.kind) ? [{ t, c, column, ids: null as Set<string> | null }] : [])))
  // first what the headings say, then what the values alone say
  for (const bySaying of [true, false])
    for (const key of keys)
      for (const [t, table] of facts.entries())
        for (const [c, column] of table.columns.entries()) {
          if ((t === key.t && c === key.c) || column.link || !CAN_LINK.includes(column.kind) || column.filled === 0) continue
          // of two tables that have the same ids, the others belong to the first one
          if (column.isKey && t <= key.t) continue
          if (bySaying ? !speaksOf(column.name, { table: facts[key.t]!.name, column: key.column.name }) && !(t === key.t && ABOVE.test(column.name)) : column.kind !== key.column.kind || column.distinct < 3) continue
          key.ids ??= new Set(tables[key.t]!.rows.map((row) => row[key.c]!.trim()))
          let found = 0
          let isPlain = false
          for (const row of tables[t]!.rows) {
            const value = row[c]!.trim()
            if (value === '' || !key.ids.has(value)) continue
            found += 1
            isPlain ||= !/\p{L}/u.test(value)
          }
          // numbers from 1 on are found among any ids, so there the headings must say it
          if (found >= column.filled * LINKED_SHARE && (bySaying || !isPlain)) column.link = { table: key.t, column: key.c }
        }
}

/** The column that says whose row it is: the id of a table of people, or the way to one. */
function findPersons(facts: TestDataTableFacts[]): void {
  for (const table of facts) {
    const said = table.columns.findIndex((c) => c.kind === 'code' && words(c.name).some((w) => PERSON_WORDS.test(w)))
    if (said < 0 && !table.columns.some((c) => isPersonal(c.kind) && c.kind !== 'ip_address')) continue
    const key = table.columns.findIndex((c) => c.isKey && !c.link)
    const own = said >= 0 ? said : key >= 0 ? key : table.columns.findIndex((c) => ['national_id', 'email', 'person_name'].includes(c.kind))
    if (own >= 0) table.person = own
  }
  for (let changed = true; changed; ) {
    changed = false
    for (const table of facts) {
      if (table.person !== null) continue
      const way = table.columns.findIndex((c) => c.link !== null && facts[c.link.table] !== table && facts[c.link.table]!.person !== null)
      if (way < 0) continue
      table.person = way
      changed = true
    }
  }
}

/** The facts of all tables of a set, with what is proposed. */
export function factsOf(tables: readonly TableRows[]): TestDataTableFacts[] {
  const facts = tables.map((table): TestDataTableFacts => {
    const judged = new Map(judgeTable(cellTable(table)).columns.map((c) => [c.column, c.kind]))
    tidy([table])
    return {
      name: table.name,
      rows: table.rows.length,
      person: null,
      columns: table.columns.map((_, i) => ({ ...columnFacts(table, i, judged.get(i)), link: null, known: false })),
    }
  })
  linkColumns(tables, facts)
  for (const table of facts)
    for (const column of table.columns) {
      if (column.link) {
        const parent = facts[column.link.table]!.columns[column.link.column]!
        // what points at a row is its id, whatever it looks like
        for (const c of [column, parent]) if (c.kind === 'number' || c.kind === 'list') Object.assign(c, { kind: 'code', rules: rulesFor({ kind: 'code', format: null }), proposal: 'replace' })
      }
    }
  findPersons(facts)
  for (const table of facts) for (const column of table.columns) column.known = column.kind === 'list' || column.kind === 'birth_date' || (!isPersonal(column.kind) && words(column.name).some((w) => KNOWN_WORDS.has(w)))
  return facts
}
