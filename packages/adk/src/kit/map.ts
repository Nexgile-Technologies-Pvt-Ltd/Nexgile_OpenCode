/** The business map in code: objects, links, numbers, examples, reads, rules and actions (`ontology/` of a package). */
import { FIELDS_OF_FILE, type FileField } from '@nexgile/agent-spec/expr'
import type { GitAction, GitRead, KeptIn, Rate, Tax, WrittenDay } from '@nexgile/agent-spec/schema'
import { dataOf, list, objectOf, optional, text, type AnswerClock, type Day, type DecimalText, type Described, type Duration, type Fields, type FieldSpec, type HoldsOf, type Shape } from './data.ts'
import { approvedOf, CIRCLE, DescriptionError, fieldsOf, headOf, inWords, isGroup, makeEntry, needs, only, said, sourceOf, titleOf, type Compiler, type CopyFields, type Entry, type EntryFields, type Money, type Person, type Ref, type Role, type Sha256, type SourceSpec } from './entry.ts'
import { missingOf, readingOf, shapeOfThing, THING_FIELDS, type KeyReading, type MissingPartners, type ThingEntry } from './things.ts'
import { askingOf, type MailSpec, type NeverBy, type OutsideSpec } from './asks.ts'
import { conditionText, describing, expressionText, isExpr, numberNamed, ofRows, passedOn, pathOf, root, rowOf, rowOfTable, runRoot, schemaOfValue, templateText, touch, type AnyExpr, type BooleanExpr, type Condition, type DateExpr, type DecimalExpr, type ExprOf, type FixedOf, type IntegerExpr, type ObjectExpr, type ReferenceText, type RunExpr, type TextExpr, type TimeExpr, type UnknownExpr, type ValueFor } from './expr.ts'

const ENTRY_FIELDS = ['title', 'description', 'state', 'source', 'owner', 'valid', 'approved'] as const
/** Of the kinds that a project can take from the company map. */
const COPY_FIELDS = ['companyMap', ...ENTRY_FIELDS] as const

/** The names that the kit takes for each thing of the format. A test compares them with the schema, field by field. */
export const MAP_FIELDS = {
  object: ['table', 'key', 'fields', 'columns', 'personal', 'ignoreChanges', 'written', 'tax', 'keptIn', 'rate', 'unit', 'unitField', 'rates', 'questions', ...COPY_FIELDS],
  ratesOfObject: ['currency', 'since', 'rate', 'into', 'where'],
  questions: ['connection', 'also', 'columns', 'rows', 'timeZone'],
  asked: ['agentsMay', 'also', 'examples', 'valueWords'],
  valueWord: ['word', 'values'],
  roleRows: ['who', 'where', 'all'],
  link: ['from', 'to', 'many', 'when', 'inside', 'missing', ...COPY_FIELDS],
  linkEnd: ['object', 'thing', 'fields', 'keyRule'],
  linkWhen: ['field', 'equals'],
  number: ['object', 'thing', 'formula', 'where', 'unit', 'tax', 'rates', 'day', 'looksBack', 'also', 'known', ...COPY_FIELDS],
  ratesOfNumber: ['object', 'day'],
  known: ['from', 'to', 'where', 'is'],
  example: ['question', 'also', 'query', ...ENTRY_FIELDS],
  read: ['object', 'connection', 'call', 'use', 'needsAll', 'input', 'output', ...ENTRY_FIELDS],
  askTables: ['connection', 'about', 'things', 'across', 'givenTables', 'limit', 'person', 'behind', ...ENTRY_FIELDS],
  rule: ['input', 'output', 'expressions', 'table', 'decidedBy', 'version', ...ENTRY_FIELDS],
  table: ['fits', 'order', 'rows', 'otherwise', 'variants'],
  row: ['id', 'when', 'then', 'note'],
  variants: ['by', 'whenNone', 'of'],
  variant: ['id', 'title', 'values', 'note', 'cells', 'rows', 'without', 'otherwise', 'owner', 'source', 'state', 'approved'],
  changedRow: ['when', 'then', 'note', 'basis'],
  ofBasis: ['when', 'then'],
  ownRow: ['id', 'when', 'then', 'note', 'before'],
  changedOtherwise: ['then', 'basis'],
  cell: ['expr'],
  range: ['more', 'atLeast', 'less', 'atMost'],
  action: ['object', 'connection', 'call', 'input', 'output', 'effect', 'undo', 'key', 'keySentAs', 'check', 'limit', 'approval', 'dependsOn', 'unansweredLetter', ...ENTRY_FIELDS],
  check: ['read', 'with', 'expect', 'times', 'late', 'changedSince', 'same', 'mayDiffer'],
  sumLimit: ['sumOf', 'max', 'per', 'for'],
  countLimit: ['countOf', 'max', 'per', 'for'],
  noLimit: ['max', 'reason'],
  approval: ['when', 'by', 'people', 'deadline', 'standIn', 'giveUp', 'clock', 'inParts', 'asBefore', 'own', 'neverBy', 'together', 'mail', 'outside'],
  inParts: ['sumOf', 'over', 'within', 'same', 'name'],
  notInParts: ['over', 'reason'],
  asBefore: ['to', 'for', 'within', 'first', 'name'],
  anywhere: ['to', 'reason'],
  changedSince: ['then', 'reason'],
  noApproval: ['when', 'reason'],
  together: ['maxAmount', 'reason'],
  httpCall: ['method', 'path', 'query', 'headers', 'as', 'body', 'xml', 'soap', 'answer', 'isError'],
  soap: ['version', 'action', 'header', 'body'],
  answer: ['kind', 'namespaces', 'separator', 'columns', 'decimalSign', 'limit', 'name'],
  toolCall: ['tool', 'digest'],
  resourceCall: ['resource'],
  promptCall: ['prompt', 'digest', 'values'],
  skillCall: ['skill', 'digest', 'message', 'data', 'asksBack'],
  functionCall: ['function', 'version'],
  appCall: ['action', 'version', 'values', 'limit'],
  tableCall: ['table', 'columns', 'where', 'person', 'order', 'limit', 'wholeTable', 'behind'],
  condition: ['column', 'is', 'value'],
  queryCall: ['query', 'person', 'limit', 'behind'],
  questionCall: ['question', 'things', 'across', 'givenTables', 'person', 'limit', 'behind'],
  searchCall: ['search', 'by', 'where', 'age', 'holdsOn', 'limit', 'finds', 'since', 'until', 'country', 'language', 'things', 'across', 'about'],
  documentCondition: ['field', 'is', 'value', 'case', 'today', 'orEmpty'],
  searchAge: ['counts', 'halfAfterDays', 'neverBelow', 'day', 'field'],
  factsCall: ['facts', 'to', 'steps', 'limit'],
  askFactsCall: ['askFacts', 'limit'],
  askWebCall: ['askWeb', 'since', 'until', 'country', 'language'],
  pageCall: ['page', 'about', 'limit'],
  browseCall: ['browse', 'steps'],
  recordCall: ['table', 'change', 'record', 'values'],
  filesCall: ['filesIn', 'named', 'limit'],
  fetchCall: ['fetch', 'from'],
  putCall: ['put', 'into', 'name', 'whenThere'],
  makeFolderCall: ['makeFolder'],
  removeFileCall: ['removeFile', 'from'],
  gitCall: ['git', 'limit', 'newBranch'],
  recordPlace: ['table', 'record'],
} as const

// --- Objects and links --------------------------------------------------------------------------------------------------------------------

/** What agents may do with a column in an answer: show its values, group by it, add its amounts up, join two tables by it. */
export type ColumnRight = 'show' | 'group' | 'add_up' | 'join'

/** What a column means for a question in plain language. */
export interface AskedColumn {
  /** What agents may do with it. "never": no question ever touches it. Without this, agents may do nothing with it. */
  agentsMay: 'never' | readonly ColumnRight[]
  /** Other words that people use for it. */
  also?: readonly string[]
  /** A few values that it can have. A model reads them, so made-up ones are as good. Not for personal data. */
  examples?: readonly (string | number)[]
  /** Words that people use for one or several of its values: `{ word: 'DACH', values: ['DE', 'AT', 'CH'] }`. */
  valueWords?: readonly { word: string; values: readonly (string | number)[] }[]
}

/** Whoever asks, in a condition for rows: `row.sales_person.is(person.email)`. */
export type PersonExpr = ObjectExpr<{ id: 'text'; email: 'text' }>

/** Which rows a role sees. */
export type RoleRows<F extends Shape> = { who: Role } & (
  | {
      /** The rows for which this is true: `({ row }) => row.region.is('DE')`, or the condition as a text. */
      where: Condition | ((values: { row: ObjectExpr<F>; person: PersonExpr }) => Condition)
      all?: never
    }
  | {
      /** Every row. */
      all: true
      where?: never
    }
)

/** Agents may answer questions out of the table of this object. */
export interface QuestionsSpec<F extends Shape> {
  /** A database of the connections of the package. */
  connection: string
  /** Other words that people use for these rows. */
  also?: readonly string[]
  /** For each field what it means and what agents may do with it. A field that is not here is never in an answer. */
  columns: { readonly [Name in keyof F]?: AskedColumn }
  /** Which rows each role sees. Who has several of these roles sees the rows of all of them. A role that is not here sees none. */
  rows: readonly RoleRows<F>[]
  /** By which clock a day begins, for columns that hold a time: "Europe/Berlin". UTC when nothing stands here. */
  timeZone?: string
}

/** In a table of rates: one currency is worth so much of another one, from a day on. */
export interface RatesSpec<F extends Shape> {
  /** The field with the currency that is changed, such as USD. */
  currency: keyof F & string
  /** The field with the first day on which the rate holds. It holds until the day of the next one. */
  since: keyof F & string
  /** The field with the rate: how much one of this currency is worth in the currency of "into". */
  rate: keyof F & string
  /** The currency into which amounts are changed, such as EUR. */
  into: string
  /** Which rows are the ones that count, when the table has others too: `({ row }) => row.kind.is('M')`. */
  where?: Condition | ((values: { row: ObjectExpr<F> }) => Condition)
}

export interface ObjectSpec<F extends Shape> extends EntryFields, CopyFields {
  /** Where it lies in its source, exactly as it is written there: "finance.invoices". Of a table that came as a file: what `tableFile()` gave, or its id. */
  table?: string | Ref<Entry<'tables'>>
  /** The fields that make one of them different from all others. */
  key: readonly (keyof F & string)[]
  /** The fields by name. */
  fields: F
  /** For a field, its name in the source, such as "KUNNR". */
  columns?: { readonly [Name in keyof F]?: string }
  /** The fields that say something about a person, such as a name or an address: a list, or for each field true or false. */
  personal?: readonly (keyof F & string)[] | { readonly [Name in keyof F]?: boolean }
  /** The fields that change all the time and decide nothing, such as the time of the last look: a list, or for each field true or false. */
  ignoreChanges?: readonly (keyof F & string)[] | { readonly [Name in keyof F]?: boolean }
  /** For a day that the source does not keep as one, how it stands there: "yyyymmdd" for 20261104, as a text or as a whole number, "yyyy-mm-dd" for a text such as 2026-11-04. What is no day there is empty. */
  written?: { readonly [Name in keyof F]?: WrittenDay }
  /** For an amount, whether the tax is in it: "included" for what somebody pays, "excluded" for the price without it, "alone" for the tax itself. Both kinds are then never added up or compared as if they were the same. */
  tax?: { readonly [Name in keyof F]?: Tax }
  /** In what the source keeps a number that it does not keep in full: "hundredths" for whole cents, so that 4711 is 47.11, "thousands" for 12 that means 12,000, "minor_units" for the smallest coin of the currency of each row. Every question then has the number in full. */
  keptIn?: { readonly [Name in keyof F]?: KeptIn }
  /** For the exchange rate that stands in each row: { rate: { from: 'currency', to: 'EUR' } } says that one unit of the currency in the field "currency" is worth so many euros, so an amount times it is one in euros. Is it the other way round, { from: 'EUR', to: 'currency' }, an amount is divided by it. Invoices in several currencies can then be added up. */
  rate?: { readonly [Name in keyof F]?: Rate }
  /** In what a number is counted, when it is the same in every row: { weight: 'kg' }. Numbers in two units are then never added up or compared. */
  unit?: { readonly [Name in keyof F]?: string }
  /** The field with the unit of each row, when they have several: { quantity: 'uom' }, or one of another table with its name in front, 'material.unit'. A sum then takes one unit, or has one line for each. */
  unitField?: { readonly [Name in keyof F]?: string }
  /** This is a table of rates. A number that adds up amounts of several currencies names it, and each amount is changed with the rate of its day. */
  rates?: RatesSpec<F>
  /** Agents may answer questions in plain language out of its table: whose rows, which columns, and what people call them. */
  questions?: QuestionsSpec<F>
}
export interface ObjectEntry<F extends Shape = Shape> extends Entry<'objects'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'objects'
  readonly fields: F
}

/**
 * A thing the company works with, such as an invoice: its fields and its key.
 *
 * @example
 * export const invoice = object('invoice', {
 *   key: ['id'],
 *   fields: { id: 'text', customerId: 'text', total: decimal({ currencyField: 'currency' }), currency: oneOf('EUR', 'USD') },
 *   state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 *
 * @example
 * export const order = object('order', {
 *   table: 'sales.orders', key: ['id'],
 *   fields: { id: 'text', day: 'date', region: 'text', netAmount: decimal({ currency: 'EUR' }), state: oneOf('open', 'shipped', 'cancelled') },
 *   questions: {
 *     connection: 'warehouse',
 *     columns: { day: { agentsMay: ['show', 'group'] }, region: { agentsMay: ['show', 'group'], also: ['country'] }, netAmount: { agentsMay: ['show', 'add_up'] } },
 *     rows: [{ who: role('sales-de'), where: ({ row }) => row.region.is('DE') }, { who: role('finance-lead'), all: true }],
 *   },
 *   state: 'approved', source: { kind: 'database', ref: 'warehouse' }, owner: role('sales-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function object<const F extends Shape>(id: string, spec: ObjectSpec<F>): ObjectEntry<F> {
  return makeEntry('objects', id, { fields: spec?.fields }, (compiler) => {
    needs(spec, 'key', 'fields')
    only(spec, 'An object', MAP_FIELDS.object)
    const fields = objectOf(spec.fields).properties as unknown as Record<string, Record<string, unknown>>
    const known = (name: string, list: string) => {
      if (!Object.hasOwn(fields, name)) throw new DescriptionError(`"${list}" names the field "${name}", and "fields" has no such field. Its fields are: ${Object.keys(fields).join(', ')}.`)
      return fields[name]!
    }
    for (const [name, column] of Object.entries(spec.columns ?? {})) if (column !== undefined) known(name, 'columns').column = column
    // a list names the fields for which it is true. By name, a "false" is written out too: it says that somebody looked.
    const marks = (given: readonly string[] | { readonly [name: string]: boolean | undefined } | undefined): [string, boolean][] =>
      Array.isArray(given) ? given.map((name: string) => [name, true]) : Object.entries(given ?? {}).filter((mark): mark is [string, boolean] => mark[1] !== undefined)
    for (const [name, mark] of marks(spec.personal)) known(name, 'personal').personal = mark
    for (const [name, mark] of marks(spec.ignoreChanges)) known(name, 'ignoreChanges').ignore_changes = mark
    for (const [name, way] of Object.entries(spec.written ?? {})) if (way !== undefined) known(name, 'written').written = way
    for (const [name, tax] of Object.entries(spec.tax ?? {})) if (tax !== undefined) known(name, 'tax').tax = tax
    for (const [name, way] of Object.entries(spec.keptIn ?? {})) if (way !== undefined) known(name, 'keptIn').kept_in = way
    for (const [name, rate] of Object.entries(spec.rate ?? {})) if (rate !== undefined) known(name, 'rate').rate = { from: rate.from, to: rate.to }
    for (const [name, unit] of Object.entries(spec.unit ?? {})) if (unit !== undefined) known(name, 'unit').unit = unit
    for (const [name, holder] of Object.entries(spec.unitField ?? {})) if (holder !== undefined) known(name, 'unitField').unit_field = holder
    const { rates } = spec
    if (rates) { only(rates, '"rates"', MAP_FIELDS.ratesOfObject); needs(rates, 'currency', 'since', 'rate', 'into') }
    const changing = rates && said({ currency: rates.currency, since: rates.since, rate: rates.rate, into: rates.into, where: rates.where === undefined ? undefined : ofRow(rates.where, spec.fields, `the object "${id}"`, 'rates.where') })
    const questions = spec.questions && questionsOf(spec.questions, spec.fields, `the object "${id}"`, (name) => known(name, 'questions.columns'))
    return { ...headOf(id, spec), ...said({ table: spec.table === undefined || typeof spec.table === 'string' ? spec.table : compiler.use(spec.table, 'table', 'tables').id }), key: [...spec.key], fields, ...said({ rates: changing, questions }), ...fieldsOf(spec) }
  })
}

/** Writes what is said about a column to its field, and gives the rest. */
function questionsOf<F extends Shape>(spec: QuestionsSpec<F>, shape: F, of: string, field: (name: string) => Record<string, unknown>) {
  only(spec, '"questions"', MAP_FIELDS.questions)
  needs(spec, 'connection', 'columns', 'rows')
  if (!isGroup(spec.columns)) throw new DescriptionError(`"questions.columns" says for each field what agents may do with it: { region: { agentsMay: ['show', 'group'] } }. This is ${inWords(spec.columns)}.`)
  for (const [name, column] of Object.entries(spec.columns as Record<string, AskedColumn | undefined>)) {
    if (column === undefined) continue
    const into = field(name)
    only(column, `questions.columns.${name}`, MAP_FIELDS.asked)
    needs(column, 'agentsMay')
    const words = column.valueWords?.map((one, at) => only(one, `questions.columns.${name}.valueWords[${at}]`, MAP_FIELDS.valueWord) ?? { word: one.word, values: [...one.values] })
    Object.assign(into, said({ also: column.also && [...column.also], agents_may: Array.isArray(column.agentsMay) ? [...column.agentsMay] : column.agentsMay, examples: column.examples && [...column.examples], value_words: words }))
  }
  if (!Array.isArray(spec.rows)) throw new DescriptionError(`"questions.rows" is a list that says which rows each role sees: [{ who: role('sales-de'), where: ({ row }) => row.region.is('DE') }]. This is ${inWords(spec.rows)}.`)
  const rows = (spec.rows as readonly RoleRows<F>[]).map((one, at) => {
    const where = `questions.rows[${at}]`
    only(one, where, MAP_FIELDS.roleRows)
    needs(one, 'who')
    return said({ who: one.who, where: one.where === undefined ? undefined : ofRow(one.where, shape, of, `${where}.where`), all: one.all })
  })
  return said({ connection: spec.connection, also: spec.also && [...spec.also], rows, time_zone: spec.timeZone })
}

/** A condition about one row, as a text of the format. */
function ofRow(given: unknown, shape: Shape, of: string, where: string, more: object = {}): string {
  if (typeof given !== 'function') return conditionText(given, where)
  const values = { ...more, row: rowOf(shape, of), person: root('person', { id: 'text', email: 'text' }, 'the person who asks') }
  return conditionText(describing(() => (given as (values: object) => unknown)(values), (value) => conditionText(value, where)), where)
}

export interface LinkEnd<F extends Shape = Shape> {
  /** The object on this side. */
  object: Ref<ObjectEntry<F>>
  /** Its fields that are equal to those of the other side, in the same order. */
  fields: readonly (keyof F & string)[]
  thing?: never
  /** How these fields become the common key, when the other side is a thing. */
  keyRule?: KeyReading<keyof F & string>
}
/** A side that is a thing: the link goes across the sources in which it lies. */
export interface ThingEnd {
  thing: Ref<ThingEntry>
  /** Its fields, by the names that the thing gives them. Without them, its common key is meant. */
  fields?: readonly string[]
  object?: never
  keyRule?: KeyReading
}
export interface LinkSpec<From extends Shape, To extends Shape> extends EntryFields, CopyFields {
  /** The object that holds the reference, such as the invoice with the number of its customer. */
  from: LinkEnd<From> | ThingEnd
  /** The object that is meant, such as the customer. */
  to: LinkEnd<To> | ThingEnd
  /** Which side can have several for one of the other: many invoices ("from") for one customer. */
  many: 'from' | 'to' | 'both' | 'none'
  /** The link holds only when this field of the side "from" has this value. */
  when?: { field: keyof From & string; equals: string | boolean | number }
  /**
   * Both sides are the same object, and each of its rows lies in the one that it points to: a product group in a larger one. Then a question can take a group with everything below it, and the
   * main group of each row. A Runtime from before refuses a package with it.
   */
  inside?: true
  /** What an answer does when rows of one side have no partner on the other, where the two lie in different sources. */
  missing?: MissingPartners
}

/**
 * How two business objects belong together, such as an invoice and its customer.
 *
 * @example
 * export const invoiceCustomer = link('invoice-customer', {
 *   from: { object: invoice, fields: ['customerId'] }, to: { object: customer, fields: ['id'] }, many: 'from',
 *   state: 'draft', source: { kind: 'database', ref: 'finance', foundBy: { method: 'key' } }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 *
 * @example
 * export const invoiceOfCustomer = link('invoice-of-customer', {
 *   from: { object: invoice, fields: ['customerId'], keyRule: { zeros: 'none' } }, to: { thing: oneCustomer }, many: 'from',
 *   state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
 * })
 *
 * @example
 * export const groupInGroup = link('group-in-group', {
 *   from: { object: productGroup, fields: ['parentId'] }, to: { object: productGroup, fields: ['groupId'] }, many: 'from', inside: true,
 *   state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2027-01-01', until: null },
 * })
 */
export function link<const From extends Shape, const To extends Shape>(id: string, spec: LinkSpec<From, To>): Entry<'links'> {
  return makeEntry('links', id, {}, (compiler) => {
    needs(spec, 'from', 'to', 'many')
    only(spec, 'A link', MAP_FIELDS.link)
    const end = (side: 'from' | 'to') => {
      only(spec[side], `The side "${side}" of a link`, MAP_FIELDS.linkEnd)
      const { object, thing, fields, keyRule } = spec[side]
      if (object && thing) throw new DescriptionError(`The side "${side}" of a link names an object or a thing, and not both.`)
      if (keyRule) only(keyRule, `"keyRule" of the side "${side}"`, THING_FIELDS.keyReading)
      const key_rule = keyRule && readingOf(keyRule, `the side "${side}"`)
      if (thing) return said({ thing: compiler.use(thing, `${side}.thing`, 'things').id, fields: fields && [...fields], key_rule })
      needs(spec[side], 'fields')
      return said({ object: compiler.use(object as Ref<ObjectEntry>, `${side}.object`, 'objects').id, fields: [...fields!], key_rule })
    }
    if (spec.when) only(spec.when, '"when" of a link', MAP_FIELDS.linkWhen)
    return { ...headOf(id, spec), from: end('from'), to: end('to'), many: spec.many, ...said({ when: spec.when && { ...spec.when }, inside: spec.inside, missing: missingOf(spec.missing, 'a link') }), ...fieldsOf(spec) }
  })
}

// --- Numbers ------------------------------------------------------------------------------------------------------------------------------

type Amount = IntegerExpr | DecimalExpr
/** What a formula can say about all rows that count. `only`: of these rows only those for which this is true. */
export interface FormulaWords {
  /** All values added up. Of no row it is 0. */
  sum(value: Amount, only?: BooleanExpr): DecimalExpr
  /** The sum divided by the number of rows that have a value. */
  average(value: Amount, only?: BooleanExpr): DecimalExpr
  /** The value in the middle: half of the rows have less. A few that lie for weeks do not change it, as they do an average. */
  median(value: Amount, only?: BooleanExpr): DecimalExpr
  /** The value that this share of the rows stay below: `percentile(row.hours, '0.9')` is what nine of ten stay below. */
  percentile(value: Amount, share: string, only?: BooleanExpr): DecimalExpr
  smallest(value: Amount, only?: BooleanExpr): DecimalExpr
  largest(value: Amount, only?: BooleanExpr): DecimalExpr
  /** How many rows there are. */
  count(only?: BooleanExpr): IntegerExpr
  /** How many different values a column has. An empty one does not count. */
  countDifferent(value: AnyExpr, only?: BooleanExpr): IntegerExpr
}
const FORMULA_WORDS: FormulaWords = {
  sum: (value, only) => ofRows('sum', 'decimal', value, only),
  average: (value, only) => ofRows('average', 'decimal', value, only),
  median: (value, only) => ofRows('median', 'decimal', value, only),
  percentile: (value, share, only) => ofRows('percentile', 'decimal', value, only, share),
  smallest: (value, only) => ofRows('min', 'decimal', value, only),
  largest: (value, only) => ofRows('max', 'decimal', value, only),
  count: (only) => ofRows('count', 'integer', undefined, only),
  countDifferent: (value, only) => ofRows('count_different', 'integer', value, only),
}

type RowCondition<F extends Shape> = Condition | ((values: { row: ObjectExpr<F> }) => Condition)
export interface NumberSpec<F extends Shape> extends EntryFields, CopyFields {
  /** The object over whose rows it is worked out. It has "questions". */
  object: Ref<ObjectEntry<F>>
  thing?: never
  /** How it is worked out: `({ row, sum }) => sum(row.net_amount)`, or the formula as a text. */
  formula: string | ((values: { row: ObjectExpr<F> } & FormulaWords) => Amount | string)
  /** Which rows count, always. Without it, every row counts. */
  where?: RowCondition<F>
  /** What it is counted in: a currency such as "EUR", "days", "%". */
  unit?: string
  /** Whether the tax is in this amount. Only needed where the fields in the formula do not say it, or where the formula adds the tax. */
  tax?: Tax
  /** The field that says on which day a row counts, for "in 2025" or "last month". */
  day?: keyof F & string
  /** Other words that people use for it. */
  also?: readonly string[]
  /** One answer that somebody knows to be right, of a time that is over. The checks of the map work the number out and compare. */
  known?: { from?: Day; to?: Day; where?: RowCondition<F>; is: DecimalText }
}

/** A row of a thing: its fields come from several sources, by the names that the thing gives them. */
type ThingRow = { readonly [field: string]: any }
/** A row of another table that one of the thing leads to: `({ rowOf, sum }) => { const line = rowOf(orderLine); return sum(line.pieces.times(line.cost)) }`. */
type OtherRows = { rowOf(table: Ref<ObjectEntry> | Ref<ThingEntry>): ThingRow }
type ThingCondition = Condition | ((values: { row: ThingRow } & OtherRows) => Condition)
/** Another number of the map: `({ of }) => of(claims).times(1000).by(of(orders))`. Each is worked out in its own source first. */
type NumberWord = { of(number: Ref<NumberEntry>): DecimalExpr }
/** A number over a thing, whose rows lie in several sources. */
/** So many days, weeks, months, quarters or years: "90 days". */
export type LengthOfTime = `${number} ${'day' | 'week' | 'month' | 'quarter' | 'year'}${'s' | ''}`
export interface ThingNumberSpec extends Omit<NumberSpec<Shape>, 'object' | 'thing' | 'formula' | 'where' | 'day' | 'known'> {
  /** The thing over which it is worked out. */
  thing: Ref<ThingEntry>
  object?: never
  /** How it is worked out: `({ row, sum }) => sum(row.credit_limit)`, or the formula as a text. */
  formula: string | ((values: { row: ThingRow } & OtherRows & FormulaWords & NumberWord) => Amount | string)
  /** Which of them count, always. */
  where?: ThingCondition
  /** The table of rates with which amounts of other currencies are changed before they are added up, and the day whose rate counts: without one, `day`. */
  rates?: { object: Ref<ObjectEntry>; day?: string }
  /** The field that says on which day one counts, such as "ordered_on", or "order.ordered_on" when it is one of another table. */
  day?: string
  /** It counts over the time that ends with the day somebody asks for, that day too: "90 days" or "12 months" for the customers who have ordered in them. Needs `day`. */
  looksBack?: LengthOfTime
  /** One answer that somebody knows to be right, of a time that is over. */
  known?: { from?: Day; to?: Day; where?: ThingCondition; is: DecimalText }
}
export interface NumberEntry extends Entry<'numbers'> {
  // named again and first, as in `ObjectEntry`
  readonly part: 'numbers'
}

/**
 * A number that means one thing for the whole company, such as turnover.
 *
 * @example
 * export const turnover = number('turnover', {
 *   object: order, formula: ({ row, sum }) => sum(row.netAmount), where: ({ row }) => row.state.isNot('cancelled'),
 *   unit: 'EUR', day: 'day', also: ['sales', 'revenue'], known: { from: '2025-01-01', to: '2025-12-31', is: '4812330.10' },
 *   state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function number(id: string, spec: ThingNumberSpec): NumberEntry
export function number<const F extends Shape>(id: string, spec: NumberSpec<F>): NumberEntry
export function number<const F extends Shape>(id: string, spec: NumberSpec<F> | ThingNumberSpec): NumberEntry {
  return makeEntry('numbers', id, {}, (compiler) => {
    needs(spec, 'formula')
    only(spec, 'A number', MAP_FIELDS.number)
    if ((spec.object === undefined) === (spec.thing === undefined)) throw new DescriptionError(spec.thing ? 'A number goes over the rows of an object or over a thing, and not both.' : '"object" is missing: the business object over whose rows the number is worked out. Or write "thing" for one that lies in several sources.')
    const thing = spec.thing && compiler.use(spec.thing, 'thing', 'things')
    const object = thing ? { id: undefined, fields: shapeOfThing(thing, compiler) } : compiler.use(spec.object!, 'object', 'objects')
    const of = thing ? `the thing "${thing.id}"` : `the object "${object.id}"`
    const { formula, known } = spec
    const { rates } = spec as ThingNumberSpec
    if (rates) { only(rates, '"rates"', MAP_FIELDS.ratesOfNumber); needs(rates, 'object') }
    const otherRows = (at: string): OtherRows => ({
      rowOf: (table) => {
        const isThing = (typeof table === 'function' ? table() : table)?.part === 'things'
        const other = isThing ? compiler.use(table as Ref<ThingEntry>, at, 'things') : compiler.use(table as Ref<ObjectEntry>, at, 'objects')
        return rowOfTable(other.id, isThing ? shapeOfThing(other as ThingEntry, compiler) : (other as ObjectEntry).fields, `the ${isThing ? 'thing' : 'object'} "${other.id}"`) as ThingRow
      },
    })
    const ofOther: NumberWord & OtherRows = { of: (other) => numberNamed(compiler.use(other, 'formula', 'numbers').id), ...otherRows('formula') }
    const text = typeof formula !== 'function' ? expressionText(formula, 'formula') : describing(() => expressionText((formula as (values: object) => unknown)({ row: rowOf(object.fields, of), ...FORMULA_WORDS, ...(thing && ofOther) }), 'formula'), () => {})
    const where = (given: unknown, at: string) => (given === undefined ? undefined : ofRow(given, object.fields, of, at, thing && otherRows(at)))
    if (known) only(known, '"known"', MAP_FIELDS.known)
    return {
      ...headOf(id, spec),
      ...said({ object: object.id, thing: thing?.id }),
      formula: text,
      ...said({ where: where(spec.where, 'where'), unit: spec.unit, tax: spec.tax, rates: rates && said({ object: compiler.use(rates.object, 'rates.object', 'objects').id, day: rates.day }), day: spec.day, looks_back: (spec as ThingNumberSpec).looksBack, also: spec.also && [...spec.also], known: known && said({ from: known.from, to: known.to, where: where(known.where, 'known.where'), is: known.is }) }),
      ...fieldsOf(spec),
    }
  })
}

// --- Examples -----------------------------------------------------------------------------------------------------------------------------

export interface ExampleSpec extends EntryFields {
  /** What a person asked. */
  question: string
  /** The same question in other words. Each of them helps to find the example. */
  also?: readonly string[]
  /** The query that gave the right answer, over the names of the business map. */
  query: string
}

/**
 * A question whose answer was right, with its query. An agent that is asked something like it gets the query as a pattern.
 *
 * @example
 * export const byRegion = example('turnover-by-region', {
 *   question: 'Which countries brought us the most turnover last quarter?', also: ['Where did we sell the most in the last three months?'],
 *   query: "SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC",
 *   state: 'approved', source: { kind: 'person', ref: 'Olivia Owner' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function example(id: string, spec: ExampleSpec): Entry<'examples'> {
  return makeEntry('examples', id, {}, () => {
    needs(spec, 'question', 'query')
    only(spec, 'An example', MAP_FIELDS.example)
    return { ...headOf(id, spec), question: spec.question, ...said({ also: spec.also && [...spec.also] }), query: spec.query, ...fieldsOf(spec) }
  })
}

// --- Calls ----------------------------------------------------------------------------------------------------------------------------------

/** A value that is sent: fixed values, values of the case, and lists and objects of them. */
export type Sent = string | number | boolean | null | AnyExpr | readonly Sent[] | { readonly [name: string]: Sent }

interface SoapMessage {
  version: '1.1' | '1.2'
  /** The name of the operation, as the description of the service (WSDL) says it. */
  action?: string
  /** What stands inside of "Header", when the service asks for something there. */
  header?: string
  /** What stands inside of "Body". The program writes the envelope. */
  body: string
}
interface XmlAnswer {
  kind: 'xml'
  /** Short names of namespaces, for elements that have the same name in two of them: { bank: 'http://bank.example/2024' }. */
  namespaces?: { readonly [short: string]: string }
}
/** The answer is a file, such as a PDF. The output is `file()`, or an object with it in the field "file". */
interface FileAnswer {
  kind: 'file'
  /** What the file is called when the system does not say it: `Contract ${input.id}.pdf`. Without it, the end of the address. */
  name?: string | TextExpr
}
/** How a system answers. Without it: in XML when XML is sent, and else in JSON. */
type ReadAs = { kind: 'json' } | XmlAnswer | FileAnswer
interface TextAnswer {
  kind: 'text'
  /** The most characters. What comes after them is left out, and the answer says so. */
  limit: number
}
interface CsvAnswer {
  kind: 'csv'
  /** What stands between two columns: "," when nothing is written. */
  separator?: ',' | ';' | '|' | 'tab'
  /** For each field the title of its column. When the first line is a row already: the fields in the order of the columns. */
  columns?: { readonly [field: string]: string } | readonly string[]
  /** What stands before the cents in a number: "." when nothing is written. */
  decimalSign?: '.' | ','
  /** The most rows. What comes after them is left out, and the answer says so. */
  limit: number
}

interface HttpCall<Method extends string, As = ReadAs> {
  method: Method
  /** The path behind the address of the connection. A field of the input stands in braces: "/invoices/{invoiceId}". */
  path: `/${string}`
  /** What stands behind "?" in the address. */
  query?: { readonly [name: string]: Sent }
  /** Headers with a fixed value. */
  headers?: { readonly [name: string]: string }
  /** How "body" is sent when it holds a file. "multipart": a form with a part for each field, where `{ file: input.letter }` is a file. "file": the bytes of one file, `body: input.letter`. */
  as?: 'multipart' | 'file'
  /** What is sent, as JSON. Without it and without "xml" and "soap", each input that is not in the path. */
  body?: Sent
  /** What is sent, as one element of XML. A field of the input stands where its value belongs: `<No>${input.no}</No>`. */
  xml?: string
  /** What is sent, as a message of SOAP. */
  soap?: SoapMessage
  /** How the system answers. */
  answer?: As
  /** True when an answer with a good code is an error all the same. Only the answer is known here. */
  isError?: Condition
}
interface ToolCall {
  /** The name of one tool of the MCP server. */
  tool: string
  /** The digest of the name, the description and both schemas of the tool. */
  digest: Sha256
}
interface ResourceCall {
  /** The address of one text of the MCP server. A field of the input stands in braces: "invoices://{invoiceId}". */
  resource: string
}
interface PromptCall {
  /** The name of one prompt of the MCP server. */
  prompt: string
  /** The digest of the prompt: its description, its values and its text. */
  digest: Sha256
  /** For each value of the prompt a fixed text, which the server gets, or a field of the input, which it never sees. Without it, each field of the input. */
  values?: { readonly [name: string]: string | AnyExpr }
}
interface SkillCall<By extends 'agent' | 'person' | 'nobody'> {
  /** The id of one skill on the card of an agent of another platform. */
  skill: string
  /** The digest of what the card says about the agent and about this skill. */
  digest: Sha256
  /** What the other agent is told. */
  message?: string | AnyExpr
  /** Values that go along with the text, for an agent that takes data. */
  data?: { readonly [name: string]: Sent }
  /** Who answers when the other agent asks something back. For a read, when nothing is written, the agent that has asked it; for an action, a person. */
  asksBack?: By
}
interface FunctionCall {
  /** The name of the function in the action worker. */
  function: string
  /** The version of the function, in quotes. */
  version: string
}
interface AppCall {
  /** The name of an action of the ready system: "make-task". The catalogue says which actions a system has. */
  action: string
  /** The version of this action, in quotes. */
  version: string
  /** What the system gets that no field of the input gives by its name: a fixed value, or a field of the input. */
  values?: { readonly [field: string]: Sent }
}
interface AppReadCall extends AppCall {
  /** The most entries, when the action answers a list. */
  limit?: number
}
type ComparedAs = 'equals' | 'not_equals' | 'less' | 'at_most' | 'more' | 'at_least' | 'one_of' | 'begins_with' | 'is_empty' | 'is_not_empty'
interface TableCall {
  /** The table or view, with its schema if there is one: "finance.invoices". */
  table: string
  /** For each field of the output, the column it comes from. */
  columns: { readonly [field: string]: string }
  /** Only the rows for which all of these are true. */
  where?: readonly { column: string; is: ComparedAs; value?: Sent }[]
  /** What gives a person only their own rows. */
  person?: 'row_rules' | { column: string }
  order?: readonly { column: string; direction: 'up' | 'down' }[]
  /** The most rows. */
  limit: number
  /** Yes, this read may go through a whole table. Only DynamoDB asks for it, for a read without the key of the table or of an index. */
  wholeTable?: true
  /** The database is a copy, and what stands in it can be this old. */
  behind?: Duration
}
interface QueryCall {
  /** A query that a person wrote and approved. A parameter is a colon and a field of the input: ":invoiceId". */
  query: string
  person?: 'row_rules' | 'in_query'
  limit: number
  behind?: Duration
}
interface QuestionCall {
  /** The business objects that a question can be about. Each of them says in "questions" which rows a role sees. `[]` beside `givenTables`. */
  question: readonly Ref<ObjectEntry>[]
  /** The things that a question can be about, with the numbers over them. They can lie in `connection` alone. Of each one the parts come along that lie in the connections of this read. */
  things?: readonly Ref<ThingEntry>[]
  /** The other connections that one question may ask, by their names. Without it a question goes to one database. */
  across?: readonly string[]
  /** The CSV, Excel and JSON files that somebody adds to a conversation can be asked too, by that person alone. Only with a connection of the kind "tables". */
  givenTables?: true
  /** The database has rules about rows of its own, and they hold beside those of the business map. */
  person?: 'row_rules'
  /** The most lines of an answer. */
  limit: number
  behind?: Duration
}
type DocumentValue = string | number | boolean
/** Which documents of a knowledge base are searched at all, by what is known about each beside its text. */
export interface DocumentCondition {
  /** A field of the documents, such as 'country'. Small and capital letters are the same. */
  field: string
  /** How it is compared. 'less', 'at_most', 'more' and 'at_least' compare numbers, and days such as '2027-01-31'. */
  is: ComparedAs
  /** A fixed value, or a list of which one is enough. */
  value?: DocumentValue | readonly DocumentValue[]
  /** In place of a fixed value: a field of the case, such as 'customer.country'. The case is the input of the step, and no model can change it. */
  case?: string
  /** In place of a fixed value: the day on which it is searched. */
  today?: true
  /** A document that does not have the field fits, too. */
  orEmpty?: true
}
/** How much newer documents of a knowledge base count more in one search. */
export interface SearchAge {
  /**
   * 'a_little': of two parts that fit alike, the one of the newer document comes first; what is new counts up to a tenth more. 'much': after two
   * years a document counts half as much, but never less than 0.3.
   * 'not_at_all': also when the settings of the knowledge base say something else.
   */
  counts?: 'not_at_all' | 'a_little' | 'much'
  /** In place of `counts`: after so many days, a document counts half as much. */
  halfAfterDays?: number
  /** Only beside `halfAfterDays`: however old a document is, it counts at least so much, from 0.05 to 0.95. 0.3 when nothing is written. */
  neverBelow?: number
  /** When the document was changed, or when it was made. Without this and without `field`, what the settings of the knowledge base say. */
  day?: 'changed' | 'made'
  /** In place of `day`: a field of the documents that holds a day, such as 'valid from'. Before that day has come, a document counts as an old one. */
  field?: string
}
/** What a search of the web hears beside its words. Each is a text, or a field of the input: then the agent chooses. */
interface SearchedOnTheWeb {
  /** Only what is not older: 'day', 'week', 'month', 'year', or a day such as '2027-01-31'. */
  since?: string | AnyExpr
  /** Only with a day in `since`: the last day that counts. */
  until?: string | AnyExpr
  /** The two letters of a country, such as 'DE'. Without it, that of the settings of the connection. */
  country?: string | AnyExpr
  /** The two letters of a language, such as 'de'. Without it, that of the settings of the connection. */
  language?: string | AnyExpr
}
/** `since`, `until`, `country`, `language` and `finds` are only for the web. */
interface SearchCall extends SearchedOnTheWeb {
  /** What is searched: a text, or a field of the input. */
  search: string | AnyExpr
  /**
   * What of the question is compared with the documents of the package or of the knowledge base. 'words', when nothing is written: the words.
   * 'meaning': what it says, also in other words and in another language. 'both': what stands high in one of the two comes first. Left out for
   * a knowledge base with settings of its own, these say it.
   */
  by?: 'words' | 'meaning' | 'both'
  /** Only for a knowledge base: only the documents for which all of these are true. */
  where?: readonly DocumentCondition[]
  /** Only for a knowledge base: how much newer documents count more. Left out, its settings say it. */
  age?: SearchAge
  /**
   * Only for documents, and not for the web: the day on which they have to hold, such as the day of the order, a field of the input. Documents that say that they do
   * not hold on that day are left out, and for a decision what its owner has approved for that day counts. Empty, or left out by whoever asks: as without it.
   */
  holdsOn?: string | AnyExpr
  /** The most parts of documents. It can be left out for a knowledge base: then its settings say it. */
  limit?: number
  /** Only for the web: what is looked for. 'pages', when nothing is written. Not every search finds news, pictures and videos. */
  finds?: 'pages' | 'news' | 'pictures' | 'videos'
  /**
   * Only for a knowledge base: the things of several sources that the documents may be about, such as [customer]. Each part of a document that is
   * found then says which ones it names, with the key in the source that leads. Only what the person may see there is said.
   */
  things?: readonly Ref<ThingEntry>[]
  /** The connections that lead one of `things`: the source in which the record lies. */
  across?: readonly string[]
  /** Only the documents about one thing: its key or its name, a text or a field of the input. */
  about?: string | AnyExpr
}
/** A question to the web that a service on the internet answers itself, with its sources. Its answer is a text of a stranger. */
interface AskWebCall extends SearchedOnTheWeb {
  /** The question, in plain words: a text, or a field of the input. */
  askWeb: string | AnyExpr
}
interface FactsCall {
  /** The name of a thing: a text, or a field of the input. */
  facts: string | AnyExpr
  /** The name of another thing. Then the answer is the shortest way from one to the other. */
  to?: string | AnyExpr
  /** How many links it goes from the thing: 1 gives only what is joined to it directly, and 4 is the most. */
  steps: number
  /** The most facts. */
  limit: number
}
interface AskFactsCall {
  /**
   * The question, in plain words: a text, or a field of the input. It names a thing as the documents write it, and asks for others that belong to it
   * over one or more links: "Which orders wait because of part P-20?"
   */
  askFacts: string | AnyExpr
  /** The most answers, 200 at most. Each comes with the facts that lead to it. */
  limit: number
}
interface PageCall {
  /** The address of one page of the web: a field of the input. Its site has to be allowed. */
  page: string | AnyExpr
  /** What of the page is wanted. Then only the parts that fit are given. Without it, the page from its beginning. */
  about?: string | AnyExpr
  /** The most parts of the page. */
  limit: number
}
interface BrowseCall {
  /** The address with which a browser begins. */
  browse: string | AnyExpr
  /** A field of the input with what it does there: a list of `{ do, on, with }`. Without it, the page is only opened, with its scripts. */
  steps?: string | AnyExpr
}
interface RecordCall {
  /** The table of the record: "incident". */
  table: string
  change: 'create' | 'update'
  /** For "update": the id of the record. */
  record?: string | AnyExpr
  /** The new value of each column. */
  values: { readonly [column: string]: Sent }
}
/** A folder below the one that the settings of the connection name, such as "Claims/2026"; "/" is that folder itself. For ServiceNow the record that has the files. */
type FilePlace = string | AnyExpr | RecordPlace
interface RecordPlace {
  /** The table of the record: "incident". */
  table: string
  /** The id of the record. */
  record: string | AnyExpr
}
interface FilesCall {
  /** Where the files are. */
  filesIn: FilePlace
  /** Only files with this name. "*" stands for any signs: "*.pdf". Small and capital letters are the same. */
  named?: string | AnyExpr
  /** The most files. The newest come first. */
  limit: number
}
interface FetchCall {
  /** One file: its "id", as a list or an action gives it, or for a folder its path: "Claims/2026/Contract.pdf". */
  fetch: string | AnyExpr
  /** Only for ServiceNow, and needed there: the record that the file belongs to. */
  from?: RecordPlace
}
interface PutCall {
  /** The file: a field of the input that is one. */
  put: AnyExpr
  /** Where it goes. A folder that is not there yet is made. */
  into: FilePlace
  /** What it is called there. Without it, as it is called here. */
  name?: string | AnyExpr
  /**
   * What happens when a file with this name is there already. 'refuse', when nothing is written: nothing is sent, and the step says so. 'rename': it is
   * called "Contract (2).pdf". 'replace': it takes the place of the other one. 'both': the two stand side by side, as ServiceNow does it.
   */
  whenThere?: 'refuse' | 'rename' | 'replace' | 'both'
}
interface MakeFolderCall {
  /** A folder below the one that the settings of the connection name. When it is there already, that is fine too. */
  makeFolder: string | AnyExpr
}
interface RemoveFileCall {
  /** The file that is taken away: its "id", or for a folder its path. When it is gone already, that is fine too. */
  removeFile: string | AnyExpr
  /** Only for ServiceNow, and needed there: the record that the file belongs to. */
  from?: RecordPlace
}
/** A server of Git repositories. What each call needs has fixed names in the input: `repository`, `branch`, `commit`, `pull_request`, `issue`. */
interface GitReadCall {
  /**
   * 'pull_requests' that are open for a branch, one 'branch' with its last commit, the 'comments' of a pull request, the 'checks' of a commit,
   * or an 'issue'.
   */
  git: GitRead
  /** The most entries, for one that gives a list. */
  limit?: number
}
interface GitActionCall {
  /**
   * 'open_pull_request' pushes the branch of the agent and opens a pull request for it. 'push' sends more commits to one that is open.
   * 'answer_review' writes a comment there. Nothing merges, and nothing is pushed with force. On a workbench the Runtime fills in the branch, the
   * commit and what has changed, and the agent writes only the title and the text.
   */
  git: GitAction
  /** Only for 'push': also a branch for which no pull request is open, for a server without pull requests. */
  newBranch?: true
}

export type ReadCall = HttpCall<'GET' | 'HEAD' | 'POST', ReadAs | TextAnswer | CsvAnswer> | ToolCall | ResourceCall | PromptCall | SkillCall<'agent' | 'person' | 'nobody'> | TableCall | QueryCall | QuestionCall | SearchCall | FactsCall | AskFactsCall | AskWebCall | PageCall | BrowseCall | FunctionCall | AppReadCall | FilesCall | FetchCall | GitReadCall
export type ActionCall = HttpCall<'POST' | 'PUT' | 'PATCH' | 'DELETE'> | ToolCall | SkillCall<'person' | 'nobody'> | RecordCall | FunctionCall | AppCall | PutCall | MakeFolderCall | RemoveFileCall | GitActionCall

/**
 * What is known about a file of the input, for a call: its `name`, `type`, `size` and `sha256`. `base64` is the whole file as a text, for a system
 * that takes it inside of JSON or XML. `link` is an address where the system fetches the file by itself for some minutes, when the area allows it. In a path it stands without this function: `/letters/{letter.name}`.
 *
 * @example
 * export const findLetter = read('find-letter', {
 *   object: invoice, connection: 'ledgerly', input: { letter: file({ title: 'Letter' }) }, output: { found: 'boolean' },
 *   call: ({ input }) => ({ method: 'GET', path: '/letters', query: { sha256: aboutFile(input.letter).sha256 } }),
 *   state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function aboutFile(file: TextExpr): Readonly<Record<FileField, ReferenceText>> {
  const path = pathOf(file)
  const schema = schemaOfValue(file)
  if (path === null || schema?.type !== 'string' || schema.format !== 'file') throw new DescriptionError('aboutFile() needs a field of the input that is a file: input: { letter: file() }, and then aboutFile(input.letter).name.')
  touch(file)
  return Object.fromEntries(Object.keys(FIELDS_OF_FILE).map((field) => [field, `\${${path}.${field}}`])) as Record<FileField, ReferenceText>
}

/** The call as it is, or a function that gets the input and gives the call, so that fields of the input can be sent. */
type CallOf<Call, I extends Shape> = Call | ((values: { input: ObjectExpr<I>; output: UnknownExpr }) => Call)

const textsOf = (values: object, where: string): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, templateText(typeof value === 'number' || typeof value === 'boolean' ? String(value) : value, `${where}.${name}`)]))

/** What a search of the web, or a question to it, says beside its words. */
const ofTheWeb = (call: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries((['since', 'until', 'country', 'language'] as const).flatMap((name) => (call[name] === undefined ? [] : [[name, templateText(call[name], `call.${name}`)]])))

/** `compiler`: only a read has things of the map in its call, and they come into the package with it. */
function callOf(given: unknown, input: Fields, of: string, kind: 'read' | 'action', compiler?: Compiler): Record<string, unknown> {
  const call = typeof given === 'function' ? describing(() => (given as (values: object) => unknown)({ input: root('input', input, `the input of ${of}`), output: root('output', undefined, `the answer to ${of}`) }), touch) : given
  if (!isGroup(call)) throw new DescriptionError(`"call" says how the system is ${kind === 'read' ? 'read' : 'called'}: { method: 'GET', path: '/invoices/{invoiceId}' }, or a function that gets the input and gives that.`)
  const sent = (value: unknown, where: string) => (value === undefined ? undefined : passedOn(value, where))
  if ('method' in call) {
    only(call, 'A call with "method"', MAP_FIELDS.httpCall)
    const query = call.query === undefined ? undefined : textsOf(call.query as object, 'call.query')
    const text = (value: unknown, where: string) => (value === undefined ? undefined : templateText(value, where))
    const { soap, answer } = call
    if (isGroup(soap)) only(soap, '"soap" of a call', MAP_FIELDS.soap)
    if (isGroup(answer)) only(answer, '"answer" of a call', MAP_FIELDS.answer)
    return said({
      method: call.method, path: call.path, query, headers: call.headers, as: call.as, body: sent(call.body, 'call.body'), xml: text(call.xml, 'call.xml'),
      soap: isGroup(soap) ? said({ version: soap.version, action: soap.action, header: text(soap.header, 'call.soap.header'), body: text(soap.body, 'call.soap.body') }) : soap,
      answer: isGroup(answer) ? said({ kind: answer.kind, namespaces: answer.namespaces, separator: answer.separator, columns: answer.columns, decimal_sign: answer.decimalSign, limit: answer.limit, name: text(answer.name, 'call.answer.name') }) : answer,
      is_error: call.isError === undefined ? undefined : conditionText(call.isError, 'call.isError'),
    })
  }
  if ('tool' in call) return only(call, 'A call with "tool"', MAP_FIELDS.toolCall) ?? { tool: call.tool, digest: call.digest }
  if ('resource' in call) return only(call, 'A call with "resource"', MAP_FIELDS.resourceCall) ?? { resource: call.resource }
  if ('prompt' in call) {
    only(call, 'A call with "prompt"', MAP_FIELDS.promptCall)
    return said({ prompt: call.prompt, digest: call.digest, values: call.values === undefined ? undefined : textsOf(call.values as object, 'call.values') })
  }
  if ('skill' in call) {
    only(call, 'A call with "skill"', MAP_FIELDS.skillCall)
    return said({ skill: call.skill, digest: call.digest, message: call.message === undefined ? undefined : templateText(call.message, 'call.message'), data: sent(call.data, 'call.data'), asks_back: call.asksBack })
  }
  if ('function' in call) return only(call, 'A call with "function"', MAP_FIELDS.functionCall) ?? { function: call.function, version: call.version }
  if ('action' in call) {
    only(call, 'A call with "action"', MAP_FIELDS.appCall)
    return said({ action: call.action, version: call.version, values: sent(call.values, 'call.values'), limit: call.limit })
  }
  if ('change' in call || 'values' in call) {
    only(call, 'A call that changes a record', MAP_FIELDS.recordCall)
    return said({ table: call.table, change: call.change, record: call.record === undefined ? undefined : templateText(call.record, 'call.record'), values: sent(call.values, 'call.values') })
  }
  const place = (value: unknown, where: string) => {
    if (isExpr(value) || !isGroup(value)) return templateText(value, where)
    only(value, `"${where}"`, MAP_FIELDS.recordPlace)
    return { table: value.table, record: templateText(value.record, `${where}.record`) }
  }
  const maybe = (value: unknown, where: string) => (value === undefined ? undefined : templateText(value, where))
  if ('filesIn' in call) return only(call, 'A call with "filesIn"', MAP_FIELDS.filesCall) ?? said({ files_in: place(call.filesIn, 'call.filesIn'), named: maybe(call.named, 'call.named'), limit: call.limit })
  if ('fetch' in call) return only(call, 'A call with "fetch"', MAP_FIELDS.fetchCall) ?? said({ fetch: templateText(call.fetch, 'call.fetch'), from: call.from === undefined ? undefined : place(call.from, 'call.from') })
  if ('put' in call) {
    only(call, 'A call with "put"', MAP_FIELDS.putCall)
    return said({ put: templateText(call.put, 'call.put'), into: place(call.into, 'call.into'), name: maybe(call.name, 'call.name'), when_there: call.whenThere })
  }
  if ('makeFolder' in call) return only(call, 'A call with "makeFolder"', MAP_FIELDS.makeFolderCall) ?? { make_folder: templateText(call.makeFolder, 'call.makeFolder') }
  if ('removeFile' in call) return only(call, 'A call with "removeFile"', MAP_FIELDS.removeFileCall) ?? said({ remove_file: templateText(call.removeFile, 'call.removeFile'), from: call.from === undefined ? undefined : place(call.from, 'call.from') })
  if ('columns' in call) {
    only(call, 'A call with "table"', MAP_FIELDS.tableCall)
    const where = (call.where as { column: string; is: string; value?: unknown }[] | undefined)?.map((condition, index) => {
      only(condition, `call.where[${index}]`, MAP_FIELDS.condition)
      return said({ column: condition.column, is: condition.is, value: sent(condition.value, `call.where[${index}].value`) })
    })
    return said({ table: call.table, columns: call.columns, where, person: call.person, order: call.order, limit: call.limit, whole_table: call.wholeTable, behind: call.behind })
  }
  if ('query' in call) return only(call, 'A call with "query"', MAP_FIELDS.queryCall) ?? said({ query: call.query, person: call.person, limit: call.limit, behind: call.behind })
  if ('search' in call) {
    only(call, 'A call with "search"', MAP_FIELDS.searchCall)
    const where = (call.where as DocumentCondition[] | undefined)?.map((condition, index) => {
      only(condition, `call.where[${index}]`, MAP_FIELDS.documentCondition)
      const { orEmpty, ...rest } = condition
      return said({ ...rest, or_empty: orEmpty })
    })
    const { halfAfterDays, neverBelow, ...age } = (call.age ?? {}) as SearchAge
    if (call.age !== undefined) only(call.age as object, 'call.age', MAP_FIELDS.searchAge)
    return said({ search: templateText(call.search, 'call.search'), by: call.by, where, age: call.age === undefined ? undefined : said({ ...age, half_after_days: halfAfterDays, never_below: neverBelow }), holds_on: call.holdsOn === undefined ? undefined : templateText(call.holdsOn, 'call.holdsOn'), limit: call.limit, finds: call.finds, across: call.across,
      things: call.things === undefined ? undefined : thingsIn(call.things, compiler!), about: call.about === undefined ? undefined : templateText(call.about, 'call.about'), ...ofTheWeb(call) })
  }
  if ('askWeb' in call) {
    only(call, 'A call with "askWeb"', MAP_FIELDS.askWebCall)
    return said({ ask_web: templateText(call.askWeb, 'call.askWeb'), ...ofTheWeb(call) })
  }
  if ('facts' in call) {
    only(call, 'A call with "facts"', MAP_FIELDS.factsCall)
    return said({ facts: templateText(call.facts, 'call.facts'), to: call.to === undefined ? undefined : templateText(call.to, 'call.to'), steps: call.steps, limit: call.limit })
  }
  if ('askFacts' in call) {
    only(call, 'A call with "askFacts"', MAP_FIELDS.askFactsCall)
    return said({ ask_facts: templateText(call.askFacts, 'call.askFacts'), limit: call.limit })
  }
  if ('page' in call) {
    only(call, 'A call with "page"', MAP_FIELDS.pageCall)
    return said({ page: templateText(call.page, 'call.page'), about: call.about === undefined ? undefined : templateText(call.about, 'call.about'), limit: call.limit })
  }
  if ('browse' in call) {
    only(call, 'A call with "browse"', MAP_FIELDS.browseCall)
    return said({ browse: templateText(call.browse, 'call.browse'), steps: call.steps === undefined ? undefined : templateText(call.steps, 'call.steps') })
  }
  if ('git' in call) return only(call, 'A call with "git"', MAP_FIELDS.gitCall) ?? said({ git: call.git, limit: call.limit, new_branch: call.newBranch })
  // the format says which forms there are, with its own sentence
  return { ...call }
}

/** The tables of a question come into the package with the read that names them. */
function questionOf(call: QuestionCall, compiler: Compiler, place = 'call.question'): Record<string, unknown> {
  only(call, 'A call with "question"', MAP_FIELDS.questionCall)
  if (!Array.isArray(call.question)) throw new DescriptionError(`"${place}" is a list of business objects, such as [order, customer].`)
  if (call.things !== undefined && !Array.isArray(call.things)) throw new DescriptionError('"things" is a list of things that lie in several sources, such as [customer].')
  return said({
    question: (call.question as Ref<ObjectEntry>[]).map((object, index) => compiler.use(object, `${place}[${index}]`, 'objects').id),
    things: call.things?.map((thing, index) => compiler.use(thing, `${place === 'about' ? '' : 'call.'}things[${index}]`, 'things').id), across: call.across && [...call.across],
    given_tables: call.givenTables, person: call.person, limit: call.limit, behind: call.behind,
  })
}

/** The things of a search. */
function thingsIn(things: unknown, compiler: Compiler): string[] {
  if (!Array.isArray(things)) throw new DescriptionError('"things" is a list of things that lie in several sources, such as [customer].')
  return (things as Ref<ThingEntry>[]).map((thing, index) => compiler.use(thing, `call.things[${index}]`, 'things').id)
}

// --- Reads --------------------------------------------------------------------------------------------------------------------------------

export interface ReadSpec<I extends Shape, O extends FieldSpec> extends EntryFields {
  /** The business object that it gives. Left out when it gives something else, such as parts of documents. */
  object?: Ref<ObjectEntry>
  /** A name of the connections of the package. */
  connection: string
  /** How the system is read. */
  call: CallOf<ReadCall, I>
  /**
   * Only for "search". 'explain': every document that the person may read, for an answer that a person reads. 'decide': only pages that their
   * owner has approved, in exactly this version. 'explain' when nothing is written.
   */
  use?: 'explain' | 'decide'
  /**
   * Only the whole list is right here, as for a sum or for "is it there already?". When there is more than the limit lets through, the read is
   * refused, and nothing goes on with a part of it. For rows, entries of a ready connection and files of a folder.
   */
  needsAll?: true
  /** What the read needs, such as the number of the invoice. */
  input: Described<I>
  /** What it gives. Fields that are not named here are left out. */
  output: O
}
export interface ReadEntry<I extends Shape = Shape, O extends FieldSpec = FieldSpec> extends Entry<'reads'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'reads'
  readonly input: I
  readonly output: O
}

/**
 * One way to read from a business system. It changes nothing there.
 *
 * @example
 * export const getInvoice = read('get-invoice', {
 *   object: invoice, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' },
 *   input: { invoiceId: 'text' }, output: { id: 'text', status: oneOf('open', 'paid'), total: 'decimal' },
 *   state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function read<const I extends Shape, const O extends FieldSpec>(id: string, spec: ReadSpec<I, O>): ReadEntry<I, O> {
  return makeEntry('reads', id, { input: spec?.input as I, output: spec?.output }, (compiler) => {
    needs(spec, 'connection', 'call', 'input', 'output')
    only(spec, 'A read', MAP_FIELDS.read)
    const object = spec.object === undefined ? undefined : compiler.use(spec.object, 'object', 'objects').id
    const { call } = spec
    const asks = isGroup(call) && 'question' in call ? questionOf(call as unknown as QuestionCall, compiler) : callOf(call, spec.input, `the read "${id}"`, 'read', compiler)
    return { ...headOf(id, spec), ...said({ object }), connection: spec.connection, call: asks, ...said({ use: spec.use, needs_all: spec.needsAll }), input: objectOf(spec.input), output: dataOf(spec.output), ...fieldsOf(spec) }
  })
}

/** What a question about tables gets and gives. It is the same in every package. */
const QUERY = { query: text({ minLength: 1, maxLength: 10_000 }) }
const ANSWER = { columns: list({ title: 'text', kind: 'text', unit: optional('text'), number: optional('text'), how: optional('text') }), rows: list(list(text({ nullable: true }))), more: optional('boolean'), facts: optional(list('text')) } as const

export interface AskTablesSpec extends EntryFields, Omit<QuestionCall, 'question'> {
  /** A name of the connections of the package. All the tables are in this one database, unless `across` names others. */
  connection: string
  /** The business objects that a question can be about. Each of them says in "questions" which columns agents may use, and which rows a role sees. */
  about: readonly Ref<ObjectEntry>[]
}

/**
 * Questions about tables in plain language. The model writes a query over the names of the business map, and a program checks it, puts the rows of the
 * person and the limit in, and writes the SQL of the database.
 *
 * @example
 * export const askSales = askTables('ask-sales', {
 *   title: 'Ask about sales', description: 'Works out figures about the orders of our customers.',
 *   connection: 'warehouse', about: [order], limit: 1000,
 *   state: 'approved', source: { kind: 'person', ref: 'The head of sales' }, owner: role('sales-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function askTables(id: string, spec: AskTablesSpec): ReadEntry<typeof QUERY, typeof ANSWER> {
  return makeEntry('reads', id, { input: QUERY, output: ANSWER }, (compiler) => {
    needs(spec, 'connection', 'about', 'limit')
    only(spec, 'A question about tables', MAP_FIELDS.askTables)
    const { connection, about, things, across, givenTables, limit, person, behind, ...entry } = spec
    return { ...headOf(id, entry), connection, call: questionOf({ question: about, things, across, givenTables, person, limit, behind } as QuestionCall, compiler, 'about'), input: objectOf(QUERY), output: dataOf(ANSWER), ...fieldsOf(entry) }
  })
}

// --- Rules --------------------------------------------------------------------------------------------------------------------------------

type Bound = DecimalText | number | string
/**
 * From one value to another: `{ more: '500.00', atMost: '5000.00' }`. One word for each end: "more" or "atLeast" below, "less" or
 * "atMost" above. Both words for one end do not compile.
 */
export type Range = ({ more?: Bound; atLeast?: never } | { more?: never; atLeast?: Bound }) & ({ less?: Bound; atMost?: never } | { less?: never; atMost?: Bound })
/** A value that a cell compares a field of this kind with: a word of a text, a whole number, an amount in quotes, yes or no, a day. */
type CellValue<What> = What extends { kind: 'text'; of: infer Of extends string }
  ? Of
  : What extends { kind: 'integer' }
    ? number
    : What extends { kind: 'decimal' }
      ? DecimalText | number
      : What extends { kind: 'boolean' }
        ? boolean
        : What extends { kind: 'date' | 'time' }
          ? string
          : never
/**
 * One condition of a row: a value, a list of values, a range, or an expression of its own. With the kind of the field, only what fits it
 * compiles: a yes or no for a boolean, a word of the list for a text with fixed values, a range for what has an order.
 */
export type Cell<I extends Shape, Spec = FieldSpec> =
  | CellValue<HoldsOf<Spec>>
  | readonly CellValue<HoldsOf<Spec>>[]
  | (HoldsOf<Spec> extends { kind: 'integer' | 'decimal' | 'date' | 'time' } ? Range : never)
  | { expr: Condition | ((values: { input: ObjectExpr<I> }) => Condition) }
/** What a row answers for a field of the output: a value of its kind, or a value of the case as "${input.country}". */
export type Answer<Spec> = FixedOf<HoldsOf<Spec>> | ReferenceText | null

/** What a row gives: for each field its value. */
type Results<O extends Shape> = { readonly [Name in keyof O]?: Answer<O[Name]> }
/** What a row gives of a list: the fields of one item, or for a list of plain values the item under the name of the list. */
type ItemOf<O extends Shape> = {
  [Name in keyof O]: HoldsOf<O[Name]> extends { kind: 'list'; of: infer Item extends FieldSpec }
    ? HoldsOf<Item> extends { kind: 'object'; of: infer Inside extends Shape }
      ? Results<Inside>
      : { readonly [Same in Name]?: Answer<Item> }
    : never
}[keyof O]
/** The values of a result, the most important first. */
type OrderOf<O extends Shape> = { readonly [Name in keyof O]?: readonly CellValue<HoldsOf<O[Name]>>[] }
type OrderOfItem<O extends Shape> = {
  [Name in keyof O]: HoldsOf<O[Name]> extends { kind: 'list'; of: infer Item extends FieldSpec }
    ? HoldsOf<Item> extends { kind: 'object'; of: infer Inside extends Shape }
      ? OrderOf<Inside>
      : { readonly [Same in Name]?: readonly CellValue<HoldsOf<Item>>[] }
    : never
}[keyof O]
interface RowOf<I extends Shape, Then> {
  /** The name of the row, so that a run can say which one decided. */
  id: string
  /** For each input that matters its condition. All of them have to be true. */
  when: { readonly [Name in keyof I]?: Cell<I, I[Name]> }
  /** What the rule gives when this row fits: its output, or one item of its list. */
  then: Then
  /** A sentence about this row for people. */
  note?: string
}
interface TableOf<I extends Shape, Then> {
  rows: readonly RowOf<I, Then>[]
  /** What a row would give when no row fits. Without it, that is an error, an empty list, or 0. */
  otherwise?: Then
  /** What is different for a region, a customer or a plan. The rows above are the basis of all of them. */
  variants?: VariantsSpec<I, Then>
}
/** The conditions that a variant has in place of those of the basis. null: it can be anything here. */
type CellsOf<I extends Shape> = { readonly [Name in keyof I]?: Cell<I, I[Name]> | null }
/** One variant of a decision table. It says only what is different from the basis. */
export interface VariantSpec<I extends Shape, Then> {
  /** The name of the variant, so that a run can say which one decided. */
  id: string
  /** A short name for people. Without it, the id with spaces. */
  title?: string
  /** The values of the field `by` for which it holds. Large and small letters are the same. */
  values: readonly (string | number | boolean)[]
  /** A sentence about this variant for people. */
  note?: string
  /** What is different in the rows of the basis, by the id of the row. */
  cells?: {
    readonly [row: string]: {
      /** The conditions that are different. null: it can be anything here. */
      when?: CellsOf<I>
      /** The results that are different. null: the row does not give it here. */
      then?: Then
      /** Why it is different, for people. */
      note?: string
      /** What the basis said in these cells when this was written. When it says something else now, the check names the cell, so that somebody looks. */
      basis?: { when?: CellsOf<I>; then?: Then }
    }
  }
  /** Rows that only this variant has. `before` is the row of the basis above which it stands. Without it, it stands at the end. */
  rows?: readonly (RowOf<I, Then> & { before?: string })[]
  /** The rows of the basis that this variant does not have. */
  without?: readonly string[]
  /** What is different when no row fits. null: this variant has no "otherwise". */
  otherwise?: { then: Then; basis?: { then: Then } } | null
  /** Who approves this variant. Without it, the owner of the rule. */
  owner?: Role | Person
  /** Where this variant comes from, when it is not where the rule comes from. */
  source?: SourceSpec
  /** Only an approved variant may lead to an action. */
  state: EntryFields['state']
  /** Who approved this variant. Written by the program, not by hand. */
  approved?: EntryFields['approved']
}
/** The variants of a decision table, and the field of the input that chooses one. */
export interface VariantsSpec<I extends Shape, Then> {
  /** The field of the input that chooses the variant: `region`, or `customer.plan` for a field inside another one. */
  by: (keyof I & string) | `${keyof I & string}.${string}`
  /** What happens when no variant has the value, and when the value is missing: the basis decides, or the table decides nothing. "basis" when nothing is written. */
  whenNone?: 'basis' | 'refuse'
  of: readonly VariantSpec<I, Then>[]
}
/** A decision table, by what happens when several of its rows fit. */
export type DecisionTable<I extends Shape, O extends Shape> =
  | (TableOf<I, Results<O>> & {
      /**
       * "one": exactly one row fits, and two are an error. "any": all rows that fit give the same. "first": the first row that fits. "sum",
       * "smallest" and "largest": one number out of those of all rows that fit. "one" when nothing is written.
       */
      fits?: 'one' | 'any' | 'first' | 'sum' | 'smallest' | 'largest'
      order?: never
    })
  | (TableOf<I, Results<O>> & {
      /** The row with the most important result. */
      fits: 'priority'
      /** What is more important: the values of a result, the most important first. */
      order: OrderOf<O>
    })
  | (TableOf<I, ItemOf<O>> & {
      /** A list of what all rows give that fit. "list_by_row": in the order of the rows. */
      fits: 'list' | 'list_by_row'
      order?: never
    })
  | (TableOf<I, ItemOf<O>> & {
      /** A list of what all rows give that fit, the most important first. */
      fits: 'list_by_priority'
      /** What is more important: the values of a result, the most important first. */
      order: OrderOfItem<O>
    })
  | (TableOf<I, Readonly<Record<string, never>>> & {
      /** How many rows fit. A row gives nothing: `then: {}`. */
      fits: 'count'
      order?: never
      otherwise?: never
    })

export interface RuleSpec<I extends Shape, O extends Shape> extends EntryFields {
  /** What the rule has to know. */
  input: Described<I>
  /** What the rule decides. */
  output: Described<O>
  /** For each field of the output its expression. */
  expressions?: { readonly [Name in keyof O]?: string | ((values: { input: ObjectExpr<I> }) => ExprOf<O[Name]> | string) }
  /** A decision table. What a row gives goes by `fits`: the output, one item of a list, or nothing when the rows are counted. */
  table?: DecisionTable<I, O>
  /** A person decides, because the rule cannot be written down exactly. The description holds its words. */
  decidedBy?: Role
  /** Which version of a table in the library of the organisation this is. The rule has the same id there. Without it, the rule is one of this package alone. */
  version?: number
}
export interface RuleEntry<I extends Shape = Shape, O extends Shape = Shape> extends Entry<'rules'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'rules'
  readonly input: I
  readonly output: O
}

/** The variants of a table, in the words of the format. */
function variantsOf<I extends Shape>(
  variants: VariantsSpec<I, unknown>,
  { whenOf, rowOf }: { whenOf: (when: object, where: string) => object; rowOf: (row: RowOf<I, unknown> & { before?: string }, where: string, fields: readonly string[]) => object },
) {
  only(variants, '"variants"', MAP_FIELDS.variants)
  needs(variants, 'by', 'of')
  if (!Array.isArray(variants.of)) throw new DescriptionError(`"of" is the list of the variants: [{ id: 'austria', values: ['AT'], cells: { small: { then: { allowed: false } } }, state: 'approved' }]. This is ${inWords(variants.of)}.`)
  const of: readonly VariantSpec<I, unknown>[] = variants.of
  const cellsOf = (given: { when?: object; then?: unknown }, where: string) => ({ when: given.when && whenOf(given.when, `${where}.when`), then: given.then === undefined ? undefined : passedOn(given.then, `${where}.then`) })
  return said({
    by: variants.by,
    when_none: variants.whenNone,
    of: of.map((variant, index) => {
      const where = `table.variants.of[${index}]`
      only(variant, 'A variant', MAP_FIELDS.variant)
      needs(variant, 'id', 'values', 'state')
      const { otherwise } = variant
      if (otherwise) only(otherwise, `"otherwise" of the variant "${variant.id}"`, MAP_FIELDS.changedOtherwise)
      return said({
        id: variant.id,
        title: variant.title ?? titleOf(variant.id),
        values: [...variant.values],
        note: variant.note,
        cells:
          variant.cells &&
          Object.fromEntries(
            Object.entries(variant.cells).map(([row, changed]) => {
              const at = `${where}.cells.${row}`
              only(changed, `What is different in the row "${row}"`, MAP_FIELDS.changedRow)
              if (changed.basis) only(changed.basis, '"basis"', MAP_FIELDS.ofBasis)
              return [row, said({ ...cellsOf(changed, at), note: changed.note, basis: changed.basis && said(cellsOf(changed.basis, `${at}.basis`)) })]
            }),
          ),
        rows: variant.rows?.map((row, at) => rowOf(row, `${where}.rows[${at}]`, MAP_FIELDS.ownRow)),
        without: variant.without && [...variant.without],
        otherwise: otherwise && said({ then: passedOn(otherwise.then, `${where}.otherwise.then`), basis: otherwise.basis && { then: passedOn(otherwise.basis.then, `${where}.otherwise.basis.then`) } }),
        owner: variant.owner,
        source: variant.source && sourceOf(variant.source),
        state: variant.state,
        approved: approvedOf(variant.approved),
      })
    }),
  })
}

/**
 * A rule of the company. It is decided in exactly one way: by an expression for each field of the output, by a table, or by a person.
 *
 * @example
 * export const refundAllowed = rule('refund-allowed', {
 *   input: { amount: 'decimal', status: oneOf('open', 'paid') }, output: { allowed: 'boolean' },
 *   expressions: { allowed: ({ input }) => input.status.is('paid').and(input.amount.atMost('5000')) },
 *   state: 'approved', source: { kind: 'document', ref: 'refund-policy.pdf' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function rule<const I extends Shape, const O extends Shape>(id: string, spec: RuleSpec<I, O>): RuleEntry<I, O> {
  return makeEntry('rules', id, { input: spec?.input as I, output: spec?.output as O }, () => {
    needs(spec, 'input', 'output')
    only(spec, 'A rule', MAP_FIELDS.rule)
    const values = () => ({ input: root('input', spec.input, `the input of the rule "${id}"`) })
    const called = (given: unknown, where: string, as: 'condition' | 'value') => {
      const text = as === 'condition' ? conditionText : expressionText
      return typeof given === 'function' ? text(describing(() => (given as (values: object) => unknown)(values()), (value) => text(value, where)), where) : text(given, where)
    }
    const expressions = spec.expressions && Object.fromEntries(Object.entries(spec.expressions).map(([name, given]) => [name, called(given, `expressions.${name}`, 'value')]))
    const cell = (given: unknown, where: string): unknown => {
      if (!isGroup(given)) return Array.isArray(given) ? [...given] : given
      if ('expr' in given) only(given, 'A cell with "expr"', MAP_FIELDS.cell)
      if ('expr' in given) return { expr: called(given.expr, `${where}.expr`, 'condition') }
      only(given, 'A range', MAP_FIELDS.range)
      return said({ more: given.more, at_least: given.atLeast, less: given.less, at_most: given.atMost })
    }
    if (spec.table) {
      only(spec.table, 'A table', MAP_FIELDS.table)
      if (!Array.isArray(spec.table.rows)) throw new DescriptionError(`"rows" of a table is a list of rows: [{ id: 'small', when: { amount: { atMost: '500.00' } }, then: { allowed: true } }]. This is ${inWords(spec.table.rows)}.`)
    }
    const whenOf = (when: object, where: string) => Object.fromEntries(Object.entries(when).filter(([, given]) => given !== undefined).map(([name, given]) => [name, given === null ? null : cell(given, `${where}.${name}`)]))
    const rowOf = (row: RowOf<I, unknown> & { before?: string }, where: string, fields: readonly string[]) => {
      only(row, 'A row', fields)
      needs(row, 'id', 'when', 'then')
      return said({ id: row.id, when: whenOf(row.when, `${where}.when`), then: passedOn(row.then, `${where}.then`), note: row.note, before: row.before })
    }
    const table = spec.table && said({
      fits: spec.table.fits,
      order: spec.table.order,
      rows: spec.table.rows.map((row, index) => rowOf(row, `table.rows[${index}]`, MAP_FIELDS.row)),
      otherwise: spec.table.otherwise && passedOn(spec.table.otherwise, 'table.otherwise'),
      variants: spec.table.variants && variantsOf(spec.table.variants as VariantsSpec<I, unknown>, { whenOf, rowOf }),
    })
    return { ...headOf(id, spec), input: objectOf(spec.input), output: objectOf(spec.output), ...said({ expressions, table, decided_by: spec.decidedBy, version: spec.version }), ...fieldsOf(spec) }
  })
}

// --- Actions ------------------------------------------------------------------------------------------------------------------------------

type Window = 'hour' | 'day' | 'week' | 'month' | 'case'
type Holder = 'agent' | 'workflow' | 'person' | 'area'
type AmountNames<I extends Shape> = { [Name in keyof I]: HoldsOf<I[Name]> extends { kind: 'decimal' } ? Name : never }[keyof I] & string

export interface SumLimit<I extends Shape> {
  /** The amount of one action: the name of a field of the input that is an amount, or a function that calculates it. */
  sumOf: AmountNames<I> | ReferenceText | ((values: { input: ObjectExpr<I>; run: RunExpr }) => DecimalExpr | IntegerExpr | string)
  /** The most, with its currency: `money('5000.00', 'EUR')`. */
  max: Money
  /** The time after which the count begins again, in the time zone of the area. "case" is the whole life of a case. */
  per: Window
  /** Who has this limit: each agent, each workflow, each person, or the whole area together. */
  for: Holder
}
export interface CountLimit {
  /** This limit counts how often it happens. */
  countOf: 'actions'
  /** The most actions. */
  max: number
  per: Window
  for: Holder
}
export interface NoLimit {
  max: 'none'
  /** Why this action needs no limit. A person reads it at the release. */
  reason: string
}

export interface NeededApproval<I extends Shape> {
  /** "always", or what is true when a person has to say yes. */
  when: 'always' | ((values: { input: ObjectExpr<I>; run: RunExpr }) => Condition) | BooleanExpr | (string & {})
  /** Who decides. */
  by: Role
  /** How many different people have to say yes. 1 when nothing is written. */
  people?: 1 | 2
  /** After this time the stand-in is asked too. */
  deadline: Duration
  /** Who is asked when nobody decided before the deadline. Another role than "by". */
  standIn: Role
  /** After this time the step fails. Twice the deadline when nothing is written. No answer is never a yes. */
  giveUp?: Duration
  /** Which part of the time counts for these times: only working days, or only working hours. All of it when nothing is written. */
  clock?: AnswerClock
  /**
   * A person is also asked when several small ones are a large one together. With `when`, each action is looked at alone: five refunds of 499 euros go out where
   * one of 500 waits. When that is fine, say why: `{ over: 'none', reason: '…' }`.
   */
  inParts?: AddedUp<I> | { over: 'none'; reason: string }
  /**
   * A person is also asked when it goes somewhere else than before, however small it is: to another bank account of the same supplier, or another address of the
   * same customer. Together with `when: 'always'`, whoever is asked reads that it is another one. When it may go anywhere, say why: `{ to: 'anywhere', reason: '…' }`.
   */
  asBefore?: KnownPlace<I> | { to: 'anywhere'; reason: string }
  /** A person may approve what they started themselves, for this reason. With `only`, nobody else is asked about it, or reads it, before the deadline. It does not go together with two people. */
  own?: { reason: string; only?: true }
  /**
   * Who must not decide, because it is about them: `({ input }) => [input.employee]`. They are known by their email address. They are not asked, cannot say yes, and read nothing
   * of it. When nobody can tell who it is, nobody is asked, and the action is refused.
   */
  neverBy?: NeverBy | ((values: { input: ObjectExpr<I>; run: RunExpr }) => NeverBy)
  /** Several equal ones up to this amount may be decided together. */
  together?: { maxAmount: Money; reason: string }
  /** The email that says it waits, in your own words. Without it, the email says only that something waits, and where. */
  mail?: MailSpec | ((values: { input: ObjectExpr<I>; run: RunExpr }) => MailSpec)
  /** People outside the company who may answer, without an account. They need "mail". An action with the effect "final" needs a yes from inside too. */
  outside?: OutsideSpec | ((values: { input: ObjectExpr<I>; run: RunExpr }) => OutsideSpec)
}
/** What went out without a yes is added up: `{ sumOf: 'amount', over: money('500.00', 'EUR'), within: '30d', same: ({ input }) => [input.customerId] }`. */
export interface AddedUp<I extends Shape> {
  /** What is added up of each one: the name of a field, or a calculation. */
  sumOf: SumLimit<I>['sumOf']
  /** A person is asked when it is more than this together. Without a currency for what is no money, such as pieces. */
  over: Money | DecimalText
  /** What went out without a yes in this time is added up. An hour to 366 days. */
  within: Duration
  /** What belongs together, such as the number of the customer. All actions with the same values are added up, over all cases. */
  same: readonly string[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly KeyPart[])
  /** Actions of this package with the same name here are added up with each other, such as a refund and a voucher. Without it, each action by itself. */
  name?: string
}
/** What has to stay as it was, and for whom: `{ to: ({ input }) => [input.iban], for: ({ input }) => [input.supplierId], within: '366d' }`. */
export interface KnownPlace<I extends Shape> {
  /** Where it goes, such as the number of the bank account. When it is empty, a person is asked. */
  to: readonly string[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly KeyPart[])
  /** For whom it goes there, such as the number of the supplier. A place is known for these values alone, over all cases. */
  for: readonly string[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly KeyPart[])
  /** A place is known when something went there in this time. A day to 366 days. */
  within: Duration
  /** What happens when nothing went out for these values before: `ask` asks a person, and that is so when nothing is written. */
  first?: 'ask' | 'fine'
  /** Actions of this package with the same name here know the places of each other, such as a payment and a change of the bank account. Without it, each action by itself. */
  name?: string
}
export interface NoApproval {
  when: 'never'
  /** Why no person has to say yes. A person reads it at the release. */
  reason: string
}

type KeyPart = string | TextExpr | IntegerExpr | DecimalExpr | DateExpr | TimeExpr | UnknownExpr

interface ActionBase<I extends Shape, O extends Shape, RI extends Shape, RO extends FieldSpec> extends EntryFields {
  /** The business object that this action changes. */
  object: Ref<ObjectEntry>
  /** A name of the connections of the package. */
  connection: string
  /** How the system is called. */
  call: CallOf<ActionCall, I>
  /** What the action needs. A field that is not named here is refused. */
  input: Described<I>
  /** What the system answers. Fields that are not named here are left out. */
  output?: Described<O>
  /** What makes this order the same as another one. The same key is done only once. */
  key: readonly string[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly KeyPart[])
  /**
   * How the system gets the key, so that it can tell a repeat from a new order. With "none" nothing is repeated by the program. For a ready
   * connection write "connection": the catalogue knows how the system takes a key, and whether it does.
   */
  keySentAs: 'none' | 'connection' | { header: string } | { field: string }
  /** How the program sees afterwards that the action has happened. */
  check: {
    /** The read that looks at the result. */
    read: Ref<ReadEntry<RI, RO>>
    /** The input of this read, from the input of the action. Without it, fields of the same name are taken. */
    with?: { readonly [Name in keyof RI]?: ValueFor<RI[Name]> } | ((values: { input: ObjectExpr<I> }) => { readonly [Name in keyof RI]?: ValueFor<RI[Name]> })
    /** What is true when the action has happened. "output" is what the read gave. */
    expect: string | ((values: { input: ObjectExpr<I>; output: ExprOf<RO> }) => Condition)
    /** How often the read shows it: `({ output }) => output.items.length()`. Above 1 the operators get a loud entry. Without it nobody sees a second time. */
    times?: string | ((values: { input: ObjectExpr<I>; output: ExprOf<RO> }) => IntegerExpr | UnknownExpr)
    /** How long the system may need until the read shows the change. 5 minutes when nothing is written, or longer for a ready connection that needs it. */
    late?: Duration
    /**
     * What happens when somebody has changed in the other system what this action left there before, and it would change that back. `ask`: a person is asked. `do_it`: it
     * is done, and nobody hears of it, for this reason. When nothing is written, a person is asked about a value and about money, and an agent alone decides about a mere state.
     */
    changedSince?: { then: 'ask'; reason?: string } | { then: 'do_it'; reason: string }
    /**
     * What has to stand there afterwards as it was sent, by the names of the fields of the input: `({ output }) => ({ customerName: output.display_name })`. Fields of the same
     * name are compared without it, and then only clear signs count, such as a text that was cut.
     */
    same?: { readonly [Name in keyof I]?: string } | ((values: { input: ObjectExpr<I>; output: ExprOf<RO> }) => { readonly [Name in keyof I]?: unknown })
    /** Fields of the input that the system may keep otherwise than they were sent, each with the reason: `{ amount: 'The read shows the whole invoice.' }`. Nobody hears of them. */
    mayDiffer?: { readonly [Name in keyof I]?: string }
  }
  /** How much this action may do. Without a limit: `{ max: 'none', reason: '…' }`. */
  limit: SumLimit<I> | CountLimit | NoLimit | readonly (SumLimit<I> | CountLimit)[]
  /** When a person has to say yes before it happens. Without an approval: `{ when: 'never', reason: '…' }`. */
  approval: NeededApproval<I> | NoApproval
  /** The fields that must be the same as when they were read: "status", or "customer.country". Without it, all fields of the object. */
  dependsOn?: readonly string[]
  /**
   * What happens when whoever gets this has written to you, and nobody has answered yet. "ask": a person is asked each time. "send": it goes
   * out all the same. Without it, a person is asked when its text wants something from them, such as a reminder to pay, a demand with a day,
   * or an advertisement.
   */
  unansweredLetter?: 'ask' | 'send'
}

/** How far an action goes: nothing takes it back ("final"), or another action does. */
export type EffectKind = 'final' | 'reversible' | 'compensated'
/** The types ask for the action that takes it back. With "final" there is none. */
type Undo<E extends EffectKind> = E extends 'final' ? { undo?: null } : { undo: Ref<ActionEntry> }

export type ActionSpec<I extends Shape, O extends Shape, RI extends Shape, RO extends FieldSpec, E extends EffectKind = EffectKind> = ActionBase<I, O, RI, RO> & { effect: E } & Undo<E>

export interface ActionEntry<I extends Shape = Shape, O extends Shape = Shape> extends Entry<'actions'> {
  // named again and first: when an entry of another kind is given, TypeScript then says which kind it is and which one is asked for
  readonly part: 'actions'
  readonly input: I
  readonly output: O | undefined
}

/**
 * One change in a business system, with everything that the gateway has to know before it happens. Every field is needed, also when the
 * answer is "none": then a reason stands beside it. An action without its key, its check, its limit or its approval does not compile.
 *
 * @example
 * export const bookRefund = action('book-refund', {
 *   object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' },
 *   input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { refundId: 'text' },
 *   effect: 'final',
 *   key: ({ run, input }) => [run.caseId, input.invoiceId], keySentAs: { header: 'Idempotency-Key' },
 *   check: { read: getRefund, expect: ({ output }) => output.status.is('booked') },
 *   limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' },
 *   approval: { when: ({ input }) => input.amount.above('500'), by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') },
 *   state: 'approved', source: { kind: 'document', ref: 'refund-policy.pdf' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null },
 * })
 */
export function action<const I extends Shape, const O extends Shape = {}, const RI extends Shape = Shape, const RO extends FieldSpec = FieldSpec, const E extends EffectKind = EffectKind>(id: string, spec: ActionSpec<I, O, RI, RO, E>): ActionEntry<I, O> {
  return makeEntry('actions', id, { input: spec?.input as I, output: spec?.output as O | undefined }, (compiler) => {
    needs(spec, 'connection', 'call', 'input', 'effect', 'key', 'keySentAs', 'check', 'limit', 'approval')
    only(spec, 'An action', MAP_FIELDS.action)
    const of = `the action "${id}"`
    const input = () => root('input', spec.input, `the input of ${of}`) as never
    const known = () => ({ input: input(), run: runRoot() })

    const key = sameOf(spec.key, 'key', known, '"key" is a list of what makes this order the same as another one: ({ run, input }) => [run.caseId, input.invoiceId].')

    only(spec.check, '"check"', MAP_FIELDS.check)
    needs(spec.check, 'expect')
    const checker = compiler.use(spec.check.read as Ref<ReadEntry>, 'check.read', 'reads')
    const given = spec.check.with
    const checkWith = typeof given === 'function' ? describing(() => (given as (values: object) => unknown)({ input: input() }), (value) => passedOn(value, 'check.with')) : given
    const seen = () => ({ input: input(), output: root('output', dataOf(checker.output), `the output of the read "${checker.id}"`) })
    const { expect, times } = spec.check as { expect: unknown; times?: unknown }
    const written = (value: unknown, where: string, text: typeof expressionText) => (typeof value === 'function' ? text(describing(() => (value as (values: object) => unknown)(seen()), (given) => text(given, where)), where) : value)

    const limit = Array.isArray(spec.limit) ? (spec.limit as unknown[]).map((one, index) => limitOf(one, `limit[${index}]`, spec.input, known)) : limitOf(spec.limit, 'limit', spec.input, known)
    const { effect, undo: back } = spec as { effect: string; undo?: unknown }
    if (effect !== 'final' && (back === undefined || back === null)) {
      throw new DescriptionError(`An action with "effect: '${effect}'" names in "undo" the action that ${effect === 'compensated' ? 'makes up for it' : 'takes it back'}, and here it is ${back === null ? 'null' : 'undefined'}. Write "effect: 'final'" when nothing does.${back === undefined ? ` ${CIRCLE}` : ''}`)
    }
    const undo = spec.undo === undefined || spec.undo === null ? null : compiler.use(spec.undo, 'undo', 'actions').id
    return {
      ...headOf(id, spec),
      object: compiler.use(spec.object, 'object', 'objects').id,
      connection: spec.connection,
      call: callOf(spec.call, spec.input, of, 'action'),
      input: objectOf(spec.input),
      ...said({ output: spec.output && objectOf(spec.output) }),
      effect: spec.effect,
      undo,
      key,
      key_sent_as: spec.keySentAs,
      check: said({ read: checker.id, with: checkWith === undefined ? undefined : passedOn(checkWith, 'check.with'), expect: written(expect, 'check.expect', conditionText), times: written(times, 'check.times', expressionText), late: spec.check.late, changed_since: changedSinceOf(spec.check.changedSince), same: keptSame((spec.check as { same?: unknown }).same, seen), may_differ: spec.check.mayDiffer }),
      limit,
      approval: approvalOf(spec.approval, spec.input, known),
      ...said({ depends_on: spec.dependsOn && [...spec.dependsOn], unanswered_letter: spec.unansweredLetter }),
      ...fieldsOf(spec),
    }
  })
}

function limitOf(limit: unknown, where: string, input: Fields, known: () => object): unknown {
  if (!isGroup(limit)) throw new DescriptionError(`"${where}" says how much this action may do: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' }. Without a limit write { max: 'none', reason: '…' }.`)
  if (limit.max === 'none') return only(limit, 'A limit without a maximum', MAP_FIELDS.noLimit) ?? said({ max: 'none', reason: limit.reason })
  if ('countOf' in limit) return only(limit, 'A limit that counts', MAP_FIELDS.countLimit) ?? said({ count_of: limit.countOf, max: limit.max, per: limit.per, for: limit.for })
  only(limit, 'A limit', MAP_FIELDS.sumLimit)
  needs(limit, 'sumOf', 'max', 'per', 'for')
  const max = limit.max as Partial<Money>
  if (!isGroup(max) || typeof max.amount !== 'string' || typeof max.currency !== 'string') throw new DescriptionError(`"${where}.max" is an amount with its currency: money('5000.00', 'EUR').`)
  return { sum_of: sumOf(limit.sumOf, where, input, known), currency: max.currency, max: max.amount, per: limit.per, for: limit.for }
}

/** The amount of a limit or of an approval: the name of a field, or an expression. */
function sumOf(of: unknown, where: string, input: Fields, known: () => object): string {
  const names = Object.keys(objectOf(input).properties)
  return typeof of === 'function'
    ? expressionText(describing(() => (of as (values: object) => unknown)(known()), (value) => expressionText(value, `${where}.sumOf`)), `${where}.sumOf`)
    : typeof of === 'string' && !of.includes('${')
      ? names.includes(of) ? `\${input.${of}}` : (() => { throw new DescriptionError(`"${where}.sumOf" names the field "${of}", and the input has no such field. Its fields are: ${names.join(', ')}.`) })()
      : expressionText(of, `${where}.sumOf`)
}

/** What makes two of them the same: a list of texts, or a function that gives it. */
function sameOf(parts: unknown, where: string, known: () => object, wrong: string): string[] {
  const list = typeof parts === 'function' ? describing(() => (parts as (values: object) => unknown)(known()), (all) => Array.isArray(all) && all.map((part, index) => templateText(part, `${where}[${index}]`))) : parts
  if (!Array.isArray(list)) throw new DescriptionError(wrong)
  return list.map((part, index) => templateText(part, `${where}[${index}]`))
}

function inPartsOf(parts: unknown, input: Fields, known: () => object): unknown {
  const at = 'approval.inParts'
  if (!isGroup(parts)) throw new DescriptionError(`"${at}" says what is added up: { sumOf: 'amount', over: money('500.00', 'EUR'), within: '30d', same: ({ input }) => [input.customerId] }. When several small ones are fine, write { over: 'none', reason: '…' }.`)
  if (parts.over === 'none') return only(parts, `"${at}" that adds nothing up`, MAP_FIELDS.notInParts) ?? said({ over: 'none', reason: parts.reason })
  only(parts, `"${at}"`, MAP_FIELDS.inParts)
  needs(parts, 'sumOf', 'over', 'within', 'same')
  const over = (isGroup(parts.over) ? parts.over : { amount: parts.over }) as Partial<Money>
  if (typeof over.amount !== 'string') throw new DescriptionError(`"${at}.over" is an amount with its currency: money('500.00', 'EUR'). For what is no money it is a number as a text: '20'.`)
  return said({
    sum_of: sumOf(parts.sumOf, at, input, known), currency: over.currency, over: over.amount, within: parts.within,
    same: sameOf(parts.same, `${at}.same`, known, `"${at}.same" is a list of what belongs together: ({ input }) => [input.customerId].`), name: parts.name,
  })
}

function keptSame(given: unknown, seen: () => object): unknown {
  if (given === undefined) return undefined
  const at = 'check.same'
  const texts = (value: unknown): unknown => {
    if (!isGroup(value)) throw new DescriptionError(`"${at}" names fields of the input, and beside each what the read shows of it: ({ output }) => ({ customerName: output.display_name }).`)
    return said(Object.fromEntries(Object.entries(value).map(([name, one]) => [name, one === undefined || (typeof one === 'string' && typeof given !== 'function') ? one : expressionText(one, `${at}.${name}`)])))
  }
  return texts(typeof given === 'function' ? describing(() => (given as (values: object) => unknown)(seen()), texts) : given)
}

function changedSinceOf(since: unknown): unknown {
  if (since === undefined) return undefined
  const at = 'check.changedSince'
  if (!isGroup(since)) throw new DescriptionError(`"${at}" says what happens when it would change back what a person has changed: { then: 'ask' }, or { then: 'do_it', reason: 'The stock changes all day.' }.`)
  only(since, `"${at}"`, MAP_FIELDS.changedSince)
  needs(since, 'then')
  return said({ then: since.then, reason: since.reason })
}

function asBeforeOf(place: unknown, known: () => object): unknown {
  const at = 'approval.asBefore'
  if (!isGroup(place)) throw new DescriptionError(`"${at}" says what has to stay as it was: { to: ({ input }) => [input.iban], for: ({ input }) => [input.supplierId], within: '366d' }. When it may go anywhere, write { to: 'anywhere', reason: '…' }.`)
  if (place.to === 'anywhere') return only(place, `"${at}" that lets it go anywhere`, MAP_FIELDS.anywhere) ?? said({ to: 'anywhere', reason: place.reason })
  only(place, `"${at}"`, MAP_FIELDS.asBefore)
  needs(place, 'to', 'for', 'within')
  return said({
    to: sameOf(place.to, `${at}.to`, known, `"${at}.to" is a list of what says where it goes: ({ input }) => [input.iban].`),
    for: sameOf(place.for, `${at}.for`, known, `"${at}.for" is a list of what says for whom it goes there: ({ input }) => [input.supplierId].`), within: place.within, first: place.first, name: place.name,
  })
}

function approvalOf(approval: unknown, input: Fields, known: () => object): unknown {
  if (!isGroup(approval)) throw new DescriptionError(`"approval" says who approves: { when: 'always', by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') }. Without an approval write { when: 'never', reason: '…' }.`)
  if (approval.when === 'never') return only(approval, 'An approval that is never needed', MAP_FIELDS.noApproval) ?? said({ when: 'never', reason: approval.reason })
  only(approval, 'An approval', MAP_FIELDS.approval)
  needs(approval, 'when', 'by', 'deadline', 'standIn')
  const when = typeof approval.when === 'function' ? conditionText(describing(() => (approval.when as (values: object) => unknown)(known()), (value) => conditionText(value, 'approval.when')), 'approval.when') : conditionText(approval.when, 'approval.when')
  const together = approval.together as { maxAmount?: Money; reason?: string } | undefined
  if (together) only(together, '"together"', MAP_FIELDS.together)
  return said({
    when,
    by: approval.by,
    people: approval.people,
    deadline: approval.deadline,
    stand_in: approval.standIn,
    give_up: approval.giveUp,
    clock: approval.clock,
    in_parts: approval.inParts === undefined ? undefined : inPartsOf(approval.inParts, input, known),
    as_before: approval.asBefore === undefined ? undefined : asBeforeOf(approval.asBefore, known),
    own: approval.own,
    together: together && said({ max_amount: together.maxAmount && { ...together.maxAmount }, reason: together.reason }),
    ...askingOf(approval, false, known),
  })
}

export type { Compiler }
