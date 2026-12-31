/**
 * The decision tables of a DMN file (1.1 to 1.5) as drafts of our own. A cell that says the same here is taken over. One that is not
 * understood stays empty, which keeps the table from being saved until a person has written it, and its words of the file go into the note of
 * the row. A decision that no table of ours can say is named and left out as a whole.
 */
import { fieldNameFrom, idFrom } from '../edit/index.ts'
import { DataSchemaSchema, type DataSchema } from '../schema/data.ts'
import { type Fits, givesList, hasOrder } from '../schema/fits.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { characterCount, fieldNameProblem, ID_PATTERN, idProblem } from '../schema/text.ts'
import { readCondition, readResult } from '../tables/cell-text.ts'
import type { Scalar, TableColumn, Whole } from '../tables/columns.ts'
import type { DraftRow, TableDraft } from '../tables/draft.ts'
import { fromView, newVariant, type VariantsDraft } from '../tables/variant-draft.ts'
import { canonical } from '../changes/values.ts'
import type { Json } from '../schema/values.ts'
import { cellOf, type FeelKind, readLiteral, readTests, resultOf, valueIn } from './feel.ts'
import { decodeXml } from '../xml/letters.ts'
import { OWN, OWN_CELLS, POLICIES, decisionName } from './own.ts'
import { attributeOf, readXml, type XmlElement } from '../xml/read.ts'

/** Something that a person has to know before the table counts. */
export type DmnNote =
  /** The cell is empty here, and the file says `text`. */
  | { about: 'cell'; row: string; column: string; text: string }
  /** The file calculates the value of this column. Here, whoever asks the rule gives it. */
  | { about: 'calculated'; column: string; text: string }
  /** Two columns of the file ask about the same thing. Here both have to be given. */
  | { about: 'twice'; column: string; text: string }
  /** The type is none of ours, or the file names none and the cells do not say it. */
  | { about: 'type'; column: string; text: string }
  /** The values that the column can have were not understood, so it takes every value of its type. */
  | { about: 'values'; column: string; text: string }
  /** So many rows give no value for this result. */
  | { about: 'no_result'; column: string; rows: number }
  | { about: 'otherwise'; column: string; text: string }
  /** The table needs what these other decisions say. */
  | { about: 'asks'; decisions: string[] }
  /** Several rows may fit when all of them give the same. Said with `oneRow`, which takes the first one. */
  | { about: 'any' }
  /** The rows are counted, so nobody reads what they give. It stands in the notes of the rows. */
  | { about: 'counted'; column: string }
  /** Studio wrote this table as a variant of `of`, and it cannot be one any more: the table is gone, or has other columns now. It is a table of its own. */
  | { about: 'alone'; of: string }
/** `variant`: the title of the variant in whose table this is. */
export type DmnNoteOfTable = DmnNote & { variant?: string }

export interface DmnTable {
  /** An id for the rule, out of its name. */
  id: string
  title: string
  description: string
  draft: TableDraft & { columns: readonly TableColumn[] }
  notes: DmnNoteOfTable[]
}

export type DmnLeftWhy = 'policy' | 'no_table' | 'no_rows' | 'no_results' | 'uneven' | 'too_many_rows' | 'too_many_columns'
/** A decision that is not taken over at all. `text`: how it joins its rows, or how it is decided. */
export interface DmnLeft { title: string; why: DmnLeftWhy; text: string }

export type DmnRead = { ok: true; tables: DmnTable[]; left: DmnLeft[] } | { ok: false; why: 'too_large' | 'letters' | 'doctype' | 'not_xml' | 'no_dmn' | 'no_decision'; line?: number }

/** More than a table with 200 rows and 200 variants needs, each of which is a whole table in the file. */
export const MOST_DMN_BYTES = 40 * 1024 * 1024
const MOST_ELEMENTS = 1_000_000

export interface DmnOptions {
  /** Only tables in which one row decides are taken over. */
  oneRow?: boolean
}

export function readDmn(file: Uint8Array | string, { oneRow = false }: DmnOptions = {}): DmnRead {
  if ((typeof file === 'string' ? file.length : file.byteLength) > MOST_DMN_BYTES) return { ok: false, why: 'too_large' }
  const text = typeof file === 'string' ? file : decodeXml(file)
  if (text === null) return { ok: false, why: 'letters' }
  const xml = readXml(text, { most: MOST_ELEMENTS })
  if (!xml.ok) return xml
  const { root } = xml
  if (root.name !== 'definitions' || !/^https?:\/\/www\.omg\.org\/spec\/DMN\//i.test(root.space)) return { ok: false, why: 'no_dmn' }
  const content = new DmnFile(root)
  const decisions = content.decisions()
  if (decisions.length === 0) return { ok: false, why: 'no_decision' }
  const ids = new Set<string>()
  const [tables, left]: [DmnTable[], DmnLeft[]] = [[], []]
  const marks = new Map<DmnTable, Mark | null>()
  for (const decision of decisions) {
    const read = content.table(decision, ids, oneRow)
    if ('why' in read) left.push(read)
    else {
      tables.push(read)
      marks.set(read, content.markOf(decision))
    }
  }
  return { ok: true, tables: withVariantsTogether(tables, marks), left }
}

/** What Studio wrote about a decision of a table with variants (`write.ts`). */
type Mark = { is: 'basis'; id: string; by: string; whenNone: VariantsDraft['whenNone'] } | { is: 'variant'; of: string; id: string; title: string; values: string[] }

/** The tables of the variants go back into the one that they belong to. What is the same as in its basis comes from there again. */
function withVariantsTogether(tables: readonly DmnTable[], marks: ReadonlyMap<DmnTable, Mark | null>): DmnTable[] {
  const found = new Map<string, DmnTable>()
  for (const table of tables) {
    const mark = marks.get(table)
    if (mark?.is === 'basis' && !found.has(mark.id)) found.set(mark.id, { ...table, draft: { ...table.draft, variants: { by: mark.by, whenNone: mark.whenNone, of: [] } } })
  }
  const bases = new Map([...found].map(([id, table]) => [id, table.title]))
  const alone = new Map<DmnTable, DmnTable>()
  for (const table of tables) {
    const mark = marks.get(table)
    if (mark?.is !== 'variant') continue
    const basis = found.get(mark.of)
    const next = basis && withVariant(basis, table, mark)
    if (next) found.set(mark.of, next)
    else alone.set(table, { ...table, notes: [...table.notes, { about: 'alone', of: bases.get(mark.of) ?? '' }] })
  }
  return tables.flatMap((table) => {
    const mark = marks.get(table)
    if (mark?.is === 'variant') return alone.get(table) ?? []
    const joined = mark?.is === 'basis' ? found.get(mark.id) : undefined
    // none of its variants is in the file any more: a table like any other one
    return joined && joined.draft.variants!.of.length > 0 ? [joined] : [table]
  })
}

function withVariant(basis: DmnTable, { draft, description, notes }: DmnTable, { id, title, values }: Extract<Mark, { is: 'variant' }>): DmnTable | null {
  const { columns, variants } = basis.draft
  const typeOf = ({ kind, name, schema }: TableColumn): string => canonical({ kind, name, schema } as unknown as Json)
  const places = columns.map((column) => draft.columns.findIndex((one) => typeOf(one) === typeOf(column)))
  if (draft.fits !== basis.draft.fits || draft.columns.length !== columns.length || places.includes(-1) || variants!.of.some((one) => one.id === id) || values.length === 0) return null
  const placed = (cells: readonly string[]): string[] => places.map((place) => cells[place] ?? '')
  const added = { ...basis.draft, variants: { ...variants!, of: [...variants!.of, { ...newVariant(id, title, values), note: description }] } }
  const next = fromView(added, id, { rows: draft.rows.map((row) => ({ ...row, cells: placed(row.cells) })), otherwise: draft.otherwise && placed(draft.otherwise) })
  const known = new Set(basis.notes.map((note) => JSON.stringify(note)))
  return {
    ...basis,
    // a result that one variant does not give is one that the table does not always give
    draft: { ...next, columns: columns.map((column, index) => (draft.columns[places[index]!]!.isRequired ? column : { ...column, isRequired: false })) },
    notes: [...basis.notes, ...notes.filter((note) => !known.has(JSON.stringify(note))).map((note) => ({ ...note, variant: title }))],
  }
}

const attribute = (of: XmlElement | undefined, name: string): string => (of && attributeOf(of, name)?.trim()) ?? ''
const oneLine = (text: string): string => text.replaceAll(/\s+/g, ' ').trim()
const cut = (text: string, most: number): string => (characterCount(text) <= most ? text : `${[...text].slice(0, most - 1).join('').trimEnd()}…`)

/** Words with blanks or points between them: a value that somebody gives, and no calculation. */
const PLAIN_NAME = /^[\p{L}_][\p{L}\p{N}_]*(?:[ .][\p{L}\p{N}_]+)*$/u
const WORDS_OF_FEEL = /(?:^|\s)(?:and|or|if|then|else|in|between|for|return|some|every|satisfies|instance|of|not|true|false|null)(?:\s|$)/
/** `COLLECT SUM` is `sum`. */
const WAYS: ReadonlyMap<string, Fits> = new Map(Object.entries(POLICIES).map(([fits, said]) => [said.join(' '), fits as Fits]))
const ONE_ROW: readonly Fits[] = ['one', 'first', 'any']
/** Where one number comes out of all rows, DMN takes one result. */
const ONE_NUMBER: readonly Fits[] = ['sum', 'smallest', 'largest', 'count']
const NO_TABLE = ['literalExpression', 'context', 'invocation', 'list', 'relation', 'functionDefinition', 'conditional', 'for', 'every', 'some', 'filter']
/** The names of the types, of FEEL and of the programs that write DMN. */
const TYPES: Readonly<Record<string, DataSchema>> = {
  string: { type: 'string' }, boolean: { type: 'boolean' }, integer: { type: 'integer' }, int: { type: 'integer' }, long: { type: 'integer' }, short: { type: 'integer' },
  number: { type: 'string', format: 'decimal' }, double: { type: 'string', format: 'decimal' }, float: { type: 'string', format: 'decimal' }, decimal: { type: 'string', format: 'decimal' },
  date: { type: 'string', format: 'date' }, datetime: { type: 'string', format: 'date-time' }, dateandtime: { type: 'string', format: 'date-time' },
}
const BY_KIND: Readonly<Partial<Record<FeelKind, DataSchema>>> = { text: TYPES.string, number: TYPES.number, yesNo: TYPES.boolean, day: TYPES.date, moment: TYPES.datetime }
const NO_VALUE_SAYS_IT = new Set(['', 'any'])
const kindOf = (schema: DataSchema): string => (schema.type !== 'string' ? (schema.type === 'integer' ? 'number' : schema.type) : schema.format === 'decimal' ? 'number' : schema.format === 'date' || schema.format === 'date-time' ? schema.format : 'text')

interface Column {
  column: TableColumn
  /** No cell of it can be read: it is a list, for example. */
  isClosed: boolean
}

class DmnFile {
  private readonly root: XmlElement
  private readonly names = new Map<string, string>()
  private readonly types = new Map<string, XmlElement>()

  constructor(root: XmlElement) {
    this.root = root
    for (const element of this.in(root)) {
      const [id, name] = [attribute(element, 'id'), attribute(element, 'name')]
      if (id !== '') this.names.set(id, oneLine(name || id))
      if (element.name === 'itemDefinition') this.types.set(name, element)
    }
  }

  /** Only what belongs to DMN: a program may put elements of its own beside them. */
  private in(of: XmlElement | undefined, name?: string): XmlElement[] {
    return of?.children.filter((one) => one.space === this.root.space && (name === undefined || one.name === name)) ?? []
  }
  private words(of: XmlElement | undefined): string {
    const text = this.in(of, 'text')[0]?.text.trim() ?? ''
    // the sum of no rows, which Studio wrote for the others. One of them may have put another value in its place
    return text === '0' && this.ownIn(of, 'nothing') ? '' : text
  }
  private isFeel(element: XmlElement | undefined): boolean {
    const said = attribute(element, 'expressionLanguage') || attribute(this.root, 'expressionLanguage')
    return said === '' || /feel/i.test(said)
  }

  /** Studio writes the title beside a name that others can calculate with. Whoever gives the decision another name there means that one. */
  private titleOf(decision: XmlElement): string {
    const [name, label] = [attribute(decision, 'name'), attribute(decision, 'label')]
    return label !== '' && name === decisionName(label, this.in(this.root, 'inputData').map((one) => attribute(one, 'name'))) ? label : name
  }

  markOf(decision: XmlElement): Mark | null {
    const [basis, variant] = [this.ownIn(decision, 'variants'), this.ownIn(decision, 'variant')]
    if (basis) return { is: 'basis', id: attribute(decision, 'id'), by: attribute(basis, 'by'), whenNone: attribute(basis, 'when_none') === 'refuse' ? 'refuse' : 'basis' }
    const [id, title] = [attribute(variant, 'id'), attribute(variant, 'title')]
    if (!variant || idProblem(id) !== null || title === '') return null
    return { is: 'variant', of: attribute(variant, 'of'), id, title, values: valuesIn(variant.text) }
  }

  decisions(): XmlElement[] {
    return this.in(this.root).filter(({ name }) => name === 'decision' || name === 'businessKnowledgeModel')
  }

  table(decision: XmlElement, ids: Set<string>, oneRow: boolean): DmnTable | DmnLeft {
    const title = cut(oneLine(this.titleOf(decision) || attribute(decision, 'id')) || 'DMN', PACKAGE_LIMITS.title)
    const left = (why: DmnLeftWhy, text = ''): DmnLeft => ({ title, why, text })
    const table = decision.name === 'decision' ? this.in(decision, 'decisionTable')[0] : undefined
    if (!table) return left('no_table', decision.name === 'decision' ? (this.in(decision).find(({ name }) => NO_TABLE.includes(name))?.name ?? '') : decision.name)
    const policy = (attribute(table, 'hitPolicy') || 'UNIQUE').toUpperCase().replaceAll('_', ' ')
    const way = [policy, policy === 'COLLECT' ? attribute(table, 'aggregation').toUpperCase() : ''].filter((one) => one !== '').join(' ')
    const inFile = WAYS.get(way)
    if (!inFile || (oneRow && !ONE_ROW.includes(inFile))) return left('policy', way)
    const fits = oneRow && inFile === 'any' ? 'first' : inFile
    const [inputs, outputs, rules] = [this.in(table, 'input'), this.in(table, 'output'), this.in(table, 'rule')]
    if (outputs.length === 0) return left('no_results')
    if (ONE_NUMBER.includes(fits) && outputs.length > 1 && !this.isOwnAmount(outputs)) return left('policy', way)
    if (rules.length === 0) return left('no_rows')
    if (rules.length > PACKAGE_LIMITS.rows) return left('too_many_rows', String(rules.length))
    if (Math.max(inputs.length, outputs.length) > PACKAGE_LIMITS.fields) return left('too_many_columns', String(Math.max(inputs.length, outputs.length)))
    const entries = rules.map((rule) => ({ when: this.in(rule, 'inputEntry'), then: this.in(rule, 'outputEntry') }))
    if (entries.some(({ when, then }) => when.length !== inputs.length || then.length !== outputs.length)) return left('uneven')

    const notes: DmnNote[] = fits === inFile ? [] : [{ about: 'any' }]
    const asks = this.in(decision, 'informationRequirement').flatMap((one) => this.in(one, 'requiredDecision')).map((one) => attribute(one, 'href').replace(/^.*#/, '')).map((id) => this.names.get(id) ?? id)
    if (asks.length > 0) notes.push({ about: 'asks', decisions: [...new Set(asks)] })
    const taken = { input: new Set<string>(), output: new Set<string>() }
    const asked = new Set<string>()
    const columns = [
      ...inputs.map((input, place) => {
        const expression = this.in(input, 'inputExpression')[0]
        const text = oneLine(this.words(expression))
        const label = oneLine(attribute(input, 'label'))
        const isName = text === '' || (PLAIN_NAME.test(text) && !WORDS_OF_FEEL.test(text))
        const said = this.column('input', input, { title: label || text, name: isName && text !== '' ? text : label, type: attribute(expression, 'typeRef'), values: this.in(input, 'inputValues')[0], cells: entries.map(({ when }) => when[place]!) }, taken.input, notes)
        if (!isName) notes.push({ about: 'calculated', column: said.column.title, text })
        else if (asked.has(text) && text !== '') notes.push({ about: 'twice', column: said.column.title, text })
        asked.add(text)
        return said
      }),
      ...outputs.map((output, place) => {
        const variable = this.in(decision, 'variable')[0]
        const only = outputs.length === 1 ? [attribute(variable, 'name') || title, attribute(variable, 'typeRef')] as const : ['', ''] as const
        const name = oneLine(attribute(output, 'name'))
        const label = oneLine(attribute(output, 'label') || (outputs.length === 1 ? attribute(table, 'outputLabel') : ''))
        const said = this.column('output', output, { title: label || name || only[0], name: name || label || only[0], type: attribute(output, 'typeRef') || only[1], values: this.in(output, 'outputValues')[0], cells: entries.map(({ then }) => then[place]!) }, taken.output, fits === 'count' ? [] : notes)
        return hasOrder(fits) ? { ...said, column: this.withOrder(said.column, output) } : said
      }),
    ]
    this.dropCurrencies(columns)

    const rowIds = new Set<string>()
    // no two elements of a file have the same id, so those of a variant have its name behind them
    const mark = this.markOf(decision)
    const ending = mark?.is === 'variant' ? `.${mark.id}` : ''
    const nothing = columns.map(() => 0)
    const isCounted = (place: number) => fits === 'count' && place >= inputs.length
    // Studio wrote the names of the rows there, for the programs that count what the rows give
    const isOwnCount = fits === 'count' && this.ownWhole(table) !== null
    const rows = rules.map((rule, index): DraftRow => {
      const own = withoutEnding(attribute(rule, 'id').replace(/^row_/, ''), ending)
      const isOwn = attribute(rule, 'id').startsWith('row_') && ID_PATTERN.test(own) && idProblem(own) === null && !rowIds.has(own)
      const id = isOwn ? own : `row-${index + 1}`
      rowIds.add(id)
      const unread: string[] = []
      const cells = columns.map((one, place) => {
        const element = [...entries[index]!.when, ...entries[index]!.then][place]!
        const text = this.words(element)
        if (isCounted(place)) {
          if (!isOwnCount && text !== '') unread.push(`${one.column.title}: ${text}`)
          return ''
        }
        const cell = this.cell(one, element, text)
        if (cell === undefined) nothing[place]!++
        if (cell !== null) return cell ?? ''
        notes.push({ about: 'cell', row: id, column: one.column.title, text })
        unread.push(`DMN, ${one.column.title}: ${text}`)
        return ''
      })
      const said = [...this.in(rule, 'annotationEntry').map((entry) => this.words(entry)), this.in(rule, 'description')[0]?.text.trim() ?? ''].filter((one) => one !== '')
      return { id, cells, note: cut([...said, ...unread].join('\n'), PACKAGE_LIMITS.reason) }
    })
    const complete = columns.map(({ column }, place) => {
      if (nothing[place] === 0 || !column.isRequired) return column
      notes.push({ about: 'no_result', column: column.title, rows: nothing[place]! })
      return { ...column, isRequired: false }
    })
    if (fits === 'count' && !isOwnCount && entries.some(({ then }) => then.some((one) => this.words(one) !== ''))) notes.push({ about: 'counted', column: columns[inputs.length]!.column.title })
    const defaults = outputs.map((output) => this.in(output, 'defaultOutputEntry')[0])
    const otherwise = defaults.every((one) => this.words(one) === '') ? null : [...inputs.map(() => ''), ...defaults.map((one, place) => {
      const [column, text] = [columns[inputs.length + place]!, this.words(one)]
      const cell = this.cell(column, one, text)
      if (cell === null) notes.push({ about: 'otherwise', column: column.column.title, text })
      return cell ?? ''
    })]
    const own = attribute(decision, 'id').replace(/^rule_/, '')
    const id = attribute(decision, 'id').startsWith('rule_') && ID_PATTERN.test(own) && idProblem(own) === null && !ids.has(own) ? own : idFrom(title, 'table', ids)
    ids.add(id)
    const description = cut(this.in(decision, 'description')[0]?.text.trim() ?? '', PACKAGE_LIMITS.description)
    const variable = attribute(this.in(decision, 'variable')[0], 'name')
    const draft = this.withBeside({ fits, rows, otherwise, ...withTitle(complete, this.wholeOf(fits, table, complete, variable || title).whole) }, outputs, inputs.length)
    return { id, title, description, draft: fits === 'count' ? withoutResults(draft) : draft, notes }
  }

  /** The list, or the number of rows, that the table gives. */
  private wholeOf(fits: Fits, table: XmlElement, columns: readonly TableColumn[], called: string): { whole?: Whole } {
    if (!givesList(fits) && fits !== 'count') return {}
    const own = this.ownWhole(table)
    if (own) return { whole: own }
    const results = columns.filter(({ kind }) => kind === 'output')
    const [first] = results
    if (fits === 'count') return { whole: { name: fieldNameFrom(first?.title || called, new Set()), schema: { type: 'integer', minimum: 0, ...(first && first.title !== first.name && { title: first.title }) }, isRequired: true } }
    const list: DataSchema = { type: 'array', items: { type: 'string' } }
    return { whole: results.length === 1 ? { name: first!.name, schema: list, isRequired: true, isPlain: true } : { name: fieldNameFrom(called, new Set()), schema: list, isRequired: true } }
  }

  private ownIn(of: XmlElement | undefined, name: string): XmlElement | undefined {
    return this.in(of, 'extensionElements')[0]?.children.find((one) => one.space === OWN && one.name === name)
  }

  /** What Studio wrote about it, as long as it is the list or the number that the table still gives. */
  private ownWhole(table: XmlElement): Whole | null {
    const said = this.ownIn(table, 'whole')
    const [name, title] = [attribute(said, 'name'), attribute(said, 'title')]
    const schema = said && fieldNameProblem(name) === null ? schemaOf(said.text) : null
    if (!said || !schema || schema.type !== (attribute(table, 'aggregation') === '' ? 'array' : 'integer')) return null
    return { name, schema: title === '' ? schema : { ...schema, title }, isRequired: attribute(said, 'required') !== 'false', ...(attribute(said, 'plain') === 'true' && { isPlain: true }) }
  }

  /** An amount with its currency in a second column, which is no single number for DMN. Studio wrote it like that because the rows have several. */
  private isOwnAmount(outputs: readonly XmlElement[]): boolean {
    const own = outputs.map((one) => this.ownColumn(one, attribute(one, 'typeRef')))
    return own.length === 2 && own.some((one) => one?.schema.type === 'string' && one.schema.currency_field !== undefined && own.some((other) => other?.name === (one.schema as { currency_field?: string }).currency_field))
  }

  /** The currency that all rows share stands beside the amount in the file, and here it is a column. */
  private withBeside(draft: DmnTable['draft'], outputs: readonly XmlElement[], inputs: number): DmnTable['draft'] {
    const said = this.ownIn(outputs[0], 'beside')
    const [name, title, value] = [attribute(said, 'name'), attribute(said, 'title'), attribute(said, 'value')]
    const amount = draft.columns[inputs]
    const schema = said && outputs.length === 1 && fieldNameProblem(name) === null && amount?.name !== name ? schemaOf(said.text) : null
    if (!said || !schema || !readResult(value, schema).ok) return draft
    const column: TableColumn = { kind: 'output', name, title: title || name, schema: title === '' ? schema : { ...schema, title }, isRequired: attribute(said, 'required') !== 'false' }
    const own = this.ownColumn(outputs[0]!, attribute(outputs[0], 'typeRef'))
    const back = own?.schema.type === 'string' && own.schema.currency_field === name && amount!.schema.type === 'string' ? { ...amount!, schema: { ...amount!.schema, currency_field: name } } : amount!
    return { ...draft, columns: [...draft.columns.with(inputs, back), column], rows: draft.rows.map((row) => ({ ...row, cells: [...row.cells, value] })), otherwise: draft.otherwise && [...draft.otherwise, value] }
  }

  /** The values of a result in the order in which they stand in the file: that is how DMN says what is more important. */
  private withOrder(column: TableColumn, output: XmlElement): TableColumn {
    const said = this.ownIn(output, 'column')
    const read = readTests(this.words(this.in(output, 'outputValues')[0]))
    if (!read || read.any || read.isNot) return column
    const values = read.tests.map((test) => ('is' in test ? valueIn(test.is, column.schema) : undefined))
    if (values.length === 0 || values.includes(undefined)) return column
    const count = said ? Number(attribute(said, 'order') || values.length) : values.length
    const order = [...new Set(values as Scalar[])].slice(0, count)
    return order.length === 0 ? column : { ...column, order }
  }

  /** The text of the cell here. Null: a person has to write it. `undefined`: the row gives no result. */
  private cell({ column: { kind, name, schema }, isClosed }: Column, element: XmlElement | undefined, text: string): string | null | undefined {
    if (attribute(element, 'expressionLanguage') === OWN_CELLS) {
      const read = kind === 'input' ? readCondition(name, text, schema) : readResult(text, schema)
      return read.ok ? text : null
    }
    if (kind === 'output') return text === '' ? undefined : isClosed ? null : resultOf(text, schema)
    if (text === '' || text === '-') return 'any'
    // of another language only a plain value is sure to mean the same
    return isClosed || (!this.isFeel(element) && readLiteral(text) === null) ? null : cellOf(text, name, schema)
  }

  private column(kind: TableColumn['kind'], clause: XmlElement, { title, name, type, values, cells }: { title: string; name: string; type: string; values: XmlElement | undefined; cells: readonly XmlElement[] }, taken: Set<string>, notes: DmnNote[]): Column {
    const own = this.ownColumn(clause, type)
    const free = own && !taken.has(own.name) ? own.name : fieldNameFrom(name || title, taken)
    taken.add(free)
    const shown = cut(title || free, PACKAGE_LIMITS.title)
    const found = own ? { schema: own.schema, isClosed: false, values: '' } : this.type(type, cells)
    let { schema } = found
    if (!own && found.isUnknown) notes.push({ about: 'type', column: shown, text: type })
    const allowed = this.words(values) || found.values
    // Studio wrote there what is more important, and the field itself takes any text
    const isOnlyOrder = attribute(this.ownIn(clause, 'column'), 'order') !== '' && own !== null && !('enum' in schema && schema.enum)
    if (allowed !== '' && !found.isClosed && !isOnlyOrder) {
      const next = withValues(schema, allowed)
      // the same values in the order of what is more important are no other type
      if (next) schema = own && hasSameValues(next, schema) ? schema : next
      else notes.push({ about: 'values', column: shown, text: allowed })
    }
    const { title: _title, ...plain } = schema
    const whole = (shown === free ? plain : { ...plain, title: shown }) as DataSchema
    return { column: { kind, name: free, title: shown, schema: whole, isRequired: own?.isRequired ?? true }, isClosed: found.isClosed }
  }

  /** What Studio wrote about the column into the file, as long as nobody gave the column another type since then. */
  private ownColumn(clause: XmlElement, type: string): { name: string; schema: DataSchema; isRequired: boolean } | null {
    const said = this.ownIn(clause, 'column')
    const name = attribute(said, 'name')
    if (!said || fieldNameProblem(name) !== null) return null
    const schema = schemaOf(said.text)
    if (!schema) return null
    const known = TYPES[plainType(type)]
    const isSame = known ? kindOf(known) === kindOf(schema) : NO_VALUE_SAYS_IT.has(plainType(type)) && (schema.type === 'array' || schema.type === 'object')
    return isSame ? { name, schema, isRequired: attribute(said, 'required') !== 'false' } : null
  }

  private type(said: string, cells: readonly XmlElement[]): { schema: DataSchema; isClosed: boolean; isUnknown?: boolean; values: string } {
    let [name, values] = [said, '']
    for (let depth = 0; depth < 10; depth++) {
      const known = TYPES[plainType(name)]
      if (known) return { schema: known, isClosed: false, values }
      const made = this.types.get(name) ?? this.types.get(name.replace(/^[^:]*:/, ''))
      if (!made) break
      if (attribute(made, 'isCollection') === 'true' || this.in(made, 'itemComponent').length > 0) return { schema: { type: 'string' }, isClosed: true, isUnknown: true, values: '' }
      values ||= this.words(this.in(made, 'allowedValues')[0])
      name = this.in(made, 'typeRef')[0]?.text.trim() ?? ''
    }
    const kinds = new Set(cells.flatMap((cell): FeelKind[] => {
      const tests = readTests(this.words(cell))
      if (!tests || tests.any) return []
      return tests.tests.flatMap((test) => ('is' in test ? [test.is.kind] : [test.from, test.to].flatMap((end) => (end ? [end.kind] : []))))
    }))
    kinds.delete('nothing')
    const [only, another] = kinds
    const schema = another === undefined && only !== undefined ? BY_KIND[only] : undefined
    return { schema: schema ?? { type: 'string' }, isClosed: false, isUnknown: schema === undefined || !NO_VALUE_SAYS_IT.has(plainType(said)), values }
  }

  /** An amount whose currency stood in a column that is gone. */
  private dropCurrencies(columns: Column[]): void {
    for (const one of columns) {
      const { schema, kind } = one.column
      if (schema.type !== 'string' || schema.currency_field === undefined || columns.some(({ column }) => column.kind === kind && column.name === schema.currency_field)) continue
      const { currency_field: _gone, ...rest } = schema
      one.column = { ...one.column, schema: rest }
    }
  }
}

const withoutEnding = (text: string, ending: string): string => (ending !== '' && text.endsWith(ending) ? text.slice(0, -ending.length) : text)

/** The values for which a variant holds. */
function valuesIn(text: string): string[] {
  try {
    const values: unknown = JSON.parse(text)
    return Array.isArray(values) ? values.filter((one) => typeof one === 'string' || typeof one === 'number' || typeof one === 'boolean').map(String) : []
  } catch {
    return []
  }
}

/** The type that Studio wrote into the file. */
function schemaOf(text: string): DataSchema | null {
  try {
    return checkedSchema(JSON.parse(text))
  } catch {
    return null
  }
}

const hasSameValues = (one: DataSchema, other: DataSchema): boolean => {
  const [values, others] = [one, other].map((schema) => ('enum' in schema && schema.enum ? new Set<unknown>(schema.enum) : null))
  return values != null && others != null && values.size === others.size && [...values].every((value) => others.has(value))
}

/** Of a list of plain values, the title is that of the list, and not once more that of its items. */
function withTitle(columns: TableColumn[], whole: Whole | undefined): Pick<DmnTable['draft'], 'columns' | 'whole'> {
  const last = columns.at(-1)
  if (!whole?.isPlain || last?.schema.title === undefined) return { columns, ...(whole && { whole }) }
  const { title, ...schema } = last.schema
  if (whole.schema.title !== undefined && whole.schema.title !== title) return { columns, whole }
  return { columns: columns.with(-1, { ...last, schema }), whole: { ...whole, schema: { ...whole.schema, title } } }
}

/** A table that counts its rows has conditions and nothing else. */
const withoutResults = (draft: DmnTable['draft']): DmnTable['draft'] => {
  const inputs = draft.columns.filter(({ kind }) => kind === 'input').length
  return { ...draft, columns: draft.columns.slice(0, inputs), rows: draft.rows.map((row) => ({ ...row, cells: row.cells.slice(0, inputs) })), otherwise: null }
}

const plainType = (type: string): string => type.replace(/^[^:]*:/, '').replaceAll(/[\s_-]+/g, '').toLowerCase()

/** The values that a column can have: a list of texts or whole numbers, or one range. Null: they say something else. */
function withValues(schema: DataSchema, text: string): DataSchema | null {
  const read = readTests(text)
  if (!read) return null
  if (read.any) return schema
  if (read.isNot || (schema.type !== 'string' && schema.type !== 'integer')) return null
  const { minimum: _minimum, maximum: _maximum, enum: _enum, ...rest } = schema as Extract<DataSchema, { type: 'string' }>
  const plain = rest as DataSchema
  const [first] = read.tests
  if (read.tests.length === 1 && first && !('is' in first)) {
    if (kindOf(schema) !== 'number' || first.isFrom === false || first.isTo === false) return null
    const [minimum, maximum] = [first.from, first.to].map((end) => end && valueIn(end, plain))
    if ((first.from && minimum === undefined) || (first.to && maximum === undefined)) return null
    return checkedSchema({ ...plain, ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }) })
  }
  if (kindOf(schema) !== 'text' && schema.type !== 'integer') return null
  const values = read.tests.map((test) => ('is' in test ? valueIn(test.is, plain) : undefined))
  return values.includes(undefined) ? null : checkedSchema({ ...plain, enum: [...new Set(values)] })
}
const checkedSchema = (value: unknown): DataSchema | null => DataSchemaSchema.safeParse(value).data ?? null
