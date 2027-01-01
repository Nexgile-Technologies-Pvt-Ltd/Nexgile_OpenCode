/**
 * From a sentence to something that can be computed: what has to be known, what is decided, and a case for each condition.
 *
 * The model proposes the cases. Here each number is looked up in the sentence, with its unit and the side of the limit that the words name.
 * What does not fit the words is not computed: the rule keeps its sentence, and a person decides.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { FieldNameSchema, type Cell, type DataSchema, type Json, type ObjectData, type Range, type Row, type Rule } from '@nexgile/agent-spec/schema'
import { checkRule, sayCell } from '@nexgile/agent-spec/tables'
import type { OpenPoint } from '../entry/open.ts'
import { amountsIn, currenciesIn, plainNumber, UNITS, type WrittenAmount } from './amounts.ts'
import { inOneLine, signsOf, signsOfDocument, type FoundQuote } from './quotes.ts'
import type { ReadDocument } from './document.ts'
import type { ASK_KINDS, COMPARISONS, GIVES_KINDS } from './model.ts'
import { cutAt, cutOf, daysIn, type Cut } from './words.ts'

/** A sentence of a document that a rule comes from. */
export interface Statement {
  document: ReadDocument
  found: FoundQuote
}

export type Comparison = (typeof COMPARISONS)[number]

/** Something that has to be known, or that is decided. */
export interface Known {
  /** The name of the field. */
  name: string
  title: string
  kind: (typeof GIVES_KINDS)[number]
  /** A currency for an amount, a unit for a number. */
  unit: string | null
  /** It can be 12.5 and not only 12. */
  parts?: true
}

export interface Condition {
  ask: string
  is: Comparison
  /** Amounts as plain decimals, days as `2026-05-31`, words as they are. */
  values: (string | boolean)[]
}

export interface Case {
  /** All of them have to be true. */
  when: Condition[]
  gives: string | boolean
  /** The place of its sentence in the statements of the rule. */
  says: number
}

export interface Reading {
  asks: Known[]
  gives: Known
  cases: Case[]
  /** What holds in all other cases, or null when the text does not say it. */
  otherwise: string | boolean | null
}

/** What a model said about one value, as it came: nothing in it is checked yet. */
export interface SaidValue {
  name: string
  title: string
  kind: (typeof GIVES_KINDS)[number]
  unit: string | null
}
export interface SaidReading {
  asks: (SaidValue & { kind: (typeof ASK_KINDS)[number] })[]
  gives: SaidValue | null
  rows: { when: { ask: string; is: Comparison; values: string[] }[]; gives: string; quote: number }[]
  otherwise: string | null
}

/** Why a proposed reading is not used. */
export interface Misread {
  code: 'number_not_in_text' | 'other_limit' | 'two_ways' | 'not_in_text' | 'no_form'
  /** For the person: what was read, and what the words say. */
  text: string
}
export type ReadResult = { reading: Reading; points: OpenPoint[] } | { misread: Misread } | null

class Wrong extends Error {
  constructor(readonly misread: Misread) { super(misread.text) }
}

const YES = new Set(['yes', 'true', 'ja', 'wahr'])
const NO = new Set(['no', 'false', 'nein', 'falsch'])
const isCurrency = (unit: string | null): unit is string => unit !== null && /^[A-Z]{3}$/.test(unit)

/** The words of a role without the article in front: "the team lead". */
export const roleName = (words: string): string => words.replace(/^(?:the|an?|der|die|das|den|dem|des|eine?[mnrs]?)\s+(?=\S)/iu, '').replace(/\s+/g, ' ')

/** Whether a document names a role, also two together that it names in two places: "the manager and the system owner". */
export function namesRole(documentSigns: string, words: string): boolean {
  const isNamed = (one: string): boolean => { const signs = signsOf(roleName(one)); return signs.length > 2 && documentSigns.includes(signs) }
  if (isNamed(words)) return true
  const each = words.split(/(?:(?<!\s)\s+)?[,;&/+]\s*(?:and|und)?\s*|(?<!\s)\s+(?:and|und|sowie)\s+/iu).filter((one) => one.trim() !== '')
  return each.length > 1 && each.every(isNamed)
}

/** The words that count for a statement: for a row of a table with the words of its head, "Manager approves up to: 5,000". */
export function wordsOf({ document, found }: Statement): string {
  const head = found.block.head === undefined ? undefined : document.blocks[found.block.head - 1]
  if (found.block.kind !== 'row' || !head) return found.sentence
  const [names, cells] = [head.text, found.sentence].map((row) => inOneLine(row).replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim()))
  return cells!.map((cell, index) => (names![index] ? `${names![index]!.replace(/[:.]$/, '')}: ${cell}` : cell)).join('; ')
}

/** Checks what a model read out of the sentences. Null: it read nothing that can be computed, and says so. */
export function checkReading(said: SaidReading, statements: readonly Statement[]): ReadResult {
  if (said.rows.length === 0 || said.gives === null) return null
  try {
    return new Reader(said, statements).read()
  } catch (error) {
    if (error instanceof Wrong) return { misread: error.misread }
    throw error
  }
}

class Reader {
  readonly #points: OpenPoint[] = []
  readonly #words: { text: string; amounts: WrittenAmount[]; days: Set<string>; signs: string }[]
  /** The signs of the whole documents: a role can be named in another sentence. */
  readonly #documents: string[]
  readonly #asks = new Map<string, Known>()
  /** The currencies of an amount for which the model names none. They are only one, or each row of a table has its own. */
  readonly #currencies = new Map<Known, Set<string>>()
  constructor(readonly said: SaidReading, readonly statements: readonly Statement[]) {
    this.#words = statements.map((statement) => { const text = wordsOf(statement); return { text, amounts: amountsIn(text, statement.document.language), days: daysIn(text), signs: signsOf(text) } })
    this.#documents = [...new Set(statements.map(({ document }) => document))].map(signsOfDocument)
  }

  read(): ReadResult {
    const { said } = this
    const names = new Set<string>()
    const byName = new Map<string, Known>()
    for (const ask of said.asks) {
      if (byName.has(ask.name)) continue
      byName.set(ask.name, this.#known(ask, freeName(ask.name || ask.title, names)))
    }
    const gives = this.#known(said.gives!, freeName(said.gives!.name || said.gives!.title, new Set()))
    const cases = said.rows.map((row): Case => {
      const says = this.statements[row.quote] ? row.quote : 0
      const when = row.when.map(({ ask, is, values }) => {
        const known = byName.get(ask)
        if (!known) throw new Wrong({ code: 'no_form', text: `A condition asks for “${ask}”, which is described nowhere.` })
        this.#asks.set(ask, known)
        return this.#condition(known, is, values, says)
      })
      return { when, gives: this.#given(gives, row.gives, says), says }
    })
    // Nothing has to be known, so there is nothing to compute
    if (cases.every(({ when }) => when.length === 0)) return null
    const otherwise = said.otherwise === null ? null : this.#given(gives, said.otherwise, null)
    for (const [known, units] of this.#currencies) if (units.size === 1) known.unit = [...units][0]!
    const asks = [...byName.entries()].filter(([name]) => this.#asks.has(name)).map(([, known]) => known)
    return { reading: { asks, gives, cases, otherwise }, points: this.#points }
  }

  #known({ title, kind, unit }: SaidValue, name: string): Known {
    const words = title.trim() || name
    if (kind === 'amount') return { name, title: words, kind, unit: isCurrency(unit?.toUpperCase() ?? null) ? unit!.toUpperCase() : null }
    return { name, title: words, kind, unit: kind === 'number' ? (unit === null || unit.trim() === '' ? null : (UNITS.find((one) => one === unit.toLowerCase()) ?? unit.trim())) : null }
  }

  #condition(known: Known, is: Comparison, values: readonly string[], says: number): Condition {
    if (values.length === 0) throw new Wrong({ code: 'no_form', text: `A condition about “${known.title}” names no value.` })
    const isRange = is !== 'is' && is !== 'is_not'
    if (isRange && (values.length > 1 || !['amount', 'number', 'date'].includes(known.kind))) throw new Wrong({ code: 'no_form', text: `“${known.title}” cannot be compared with ${values.map((one) => `“${one}”`).join(', ')}.` })
    if (known.kind === 'amount' || known.kind === 'number') return { ask: known.name, is, values: values.map((value) => this.#number(known, value, says, isRange ? is : null)) }
    if (known.kind === 'yes_no') return { ask: known.name, is, values: values.map(yesNo) }
    if (known.kind === 'date') return { ask: known.name, is, values: values.map((value) => this.#day(value, says)) }
    for (const value of values) this.#numbersOf(value, known.title)
    return { ask: known.name, is, values: values.map((value) => startOf(inOneLine(value), 200)) }
  }

  /** Looks up a number in the sentence of its case, and then in the other ones of the rule. */
  #number(known: Known, value: string, says: number, is: 'more' | 'at_least' | 'less' | 'at_most' | null): string {
    const wanted = numberOf(value, this.statements[says]!.document.language)
    if (wanted === null) throw new Wrong({ code: 'no_form', text: `“${value}” for “${known.title}” is no number.` })
    const order = [says, ...this.#words.keys()].filter((index, at, all) => all.indexOf(index) === at)
    const places = order.flatMap((index) => this.#words[index]!.amounts.filter((amount) => amount.value === wanted).map((amount) => ({ words: this.#words[index]!, amount })))
    const named = `${wanted}${known.unit ? ` ${known.unit}` : ''}`
    if (places.length === 0) throw new Wrong({ code: 'number_not_in_text', text: `It was read as ${named} for “${known.title}”, and this number is not in the sentence.` })
    const fitting = places.filter(({ words, amount }) => fits(known, amount, words.text))
    if (fitting.length === 0) throw new Wrong({ code: 'other_limit', text: `It was read as ${named} for “${known.title}”, and the sentence says “${places[0]!.amount.text}”.` })
    if (fitting.every(({ amount }) => amount.unsure)) throw new Wrong({ code: 'two_ways', text: `“${fitting[0]!.amount.text}” can be read in two ways: ${sayTwoWays(fitting[0]!.amount)}. Which one is meant?` })
    // The text knows the unit better than the model
    const unit = fitting.find(({ amount }) => amount.unit !== null)?.amount.unit
    if (known.unit === null && known.kind === 'amount') {
      const units = this.#currencies.get(known) ?? new Set()
      for (const one of unit === undefined ? currenciesIn(fitting[0]!.words.text) : [unit]) if (isCurrency(one)) units.add(one)
      this.#currencies.set(known, units)
    } else if (known.unit === null && unit) known.unit = unit
    if (wanted.includes('.') || known.unit === 'percent') known.parts = true
    if (is !== null) this.#side(known, wanted, is, fitting)
    return wanted
  }

  #side(known: Known, wanted: string, is: 'more' | 'at_least' | 'less' | 'at_most', places: readonly { words: { text: string }; amount: WrittenAmount }[]): void {
    const cuts = places.map(({ words, amount }) => cutAt(words.text, amount))
    const own = cutOf(is)
    if (cuts.includes(own)) return
    const other = cuts.findIndex((cut): cut is Cut => cut === 'above' || cut === 'below')
    const says = `${COMPARED[is]} ${places[0]!.amount.text}`
    if (other !== -1) throw new Wrong({ code: 'other_limit', text: `It was read as “${says}” for “${known.title}”, and the words of the sentence put the limit itself on the other side.` })
    this.#points.push({
      kind: 'guess',
      code: 'at_the_limit',
      risk: 'middle',
      text: `Does exactly ${places[0]!.amount.text} belong to it? The words do not say it clearly. The draft takes “${says}”.`,
      value: { [known.name]: { [is]: wanted } },
      reason: 'It is the more common meaning of such a sentence.',
    })
  }

  #day(value: string, says: number): string {
    if (this.#words.some(({ days }) => days.has(value))) return value
    throw new Wrong({ code: 'number_not_in_text', text: `It was read as the day ${value}, and the sentence “${startOf(this.#words[says]!.text, 100)}” does not name it.` })
  }

  #given(known: Known, value: string, says: number | null): string | boolean {
    if (known.kind === 'yes_no') return yesNo(value)
    if (known.kind === 'amount' || known.kind === 'number') return this.#number(known, value, says ?? 0, null)
    if (known.kind === 'date') return this.#day(value, says ?? 0)
    const words = startOf(inOneLine(value), 200)
    if (words === '') throw new Wrong({ code: 'no_form', text: `A case has no value for “${known.title}”.` })
    if (known.kind === 'role' && !this.#documents.some((document) => namesRole(document, words))) throw new Wrong({ code: 'not_in_text', text: `It was read as decided by “${words}”, and the document does not name this role.` })
    this.#numbersOf(words, known.title)
    return known.kind === 'role' ? roleName(words) : words
  }

  /** Words of the model may not bring in a number that the sentences do not have. */
  #numbersOf(words: string, title: string): void {
    for (const amount of amountsIn(words)) if (!amount.article && !this.#words.some(({ amounts, signs }) => amounts.some((one) => one.value === amount.value) || signs.includes(signsOf(words)))) throw new Wrong({ code: 'number_not_in_text', text: `It was read as “${words}” for “${title}”, and the number ${amount.text} is not in the sentence.` })
  }
}

const COMPARED = { more: 'more than', at_least: 'at least', less: 'less than', at_most: 'at most' } as const

function yesNo(value: string): boolean {
  const word = value.trim().toLowerCase()
  if (YES.has(word)) return true
  if (NO.has(word)) return false
  throw new Wrong({ code: 'no_form', text: `“${value}” is neither yes nor no.` })
}

/** The number that a model wrote: "5000", "5,000.00", "5k", "five". */
function numberOf(value: string, language: 'de' | 'en' | null): string | null {
  if (/^\d+(?:\.\d+)?$/.test(value.trim())) return plainNumber(value.trim())
  const amounts = amountsIn(value, language).filter(({ article }) => !article)
  return amounts.length === 1 && !amounts[0]!.unsure ? amounts[0]!.value : null
}

/** Whether a number of the text can be this one: 5 days are not 5 working days, and 100 euros are not 100 pounds. */
function fits(known: Known, amount: WrittenAmount, words: string): boolean {
  if (amount.unit === null) return known.unit === null || !isCurrency(known.unit) || known.kind !== 'amount' || currenciesIn(words).size === 0 || currenciesIn(words).has(known.unit)
  if (known.kind === 'amount') return isCurrency(amount.unit) && (known.unit === null || known.unit === amount.unit)
  return !isCurrency(amount.unit) && (known.unit === null || known.unit === amount.unit)
}

const sayTwoWays = ({ value }: WrittenAmount): string => `${value}, or ${plainNumber(`${value.slice(0, -3)}.${value.slice(-3)}`)}`

/** A name for a field that no other one has, out of what a model called it. */
function freeName(wanted: string, taken: Set<string>): string {
  const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }
  let name = wanted
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1_$2')
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => letters[letter]!)
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 48)
    .replace(/^[_\d]+|_+$/g, '')
  if (!FieldNameSchema.safeParse(name).success) name = `value_${name}`.replace(/_+$/, '')
  let free = name
  for (let number = 2; taken.has(free); number++) free = `${name}_${number}`
  taken.add(free)
  return free
}

// ---------------------------------------------------------------- writing it as a rule

const UNIT_WORDS: Record<string, string> = { percent: 'In percent.', working_days: 'In working days.' }

function shapeOf(known: Known, choices?: readonly string[]): DataSchema {
  const title = startOf(known.title, 200)
  const description = known.unit !== null && known.kind === 'number' ? { description: UNIT_WORDS[known.unit] ?? `In ${known.unit.replaceAll('_', ' ')}.` } : {}
  switch (known.kind) {
    case 'amount': return { type: 'string', format: 'decimal', title, ...(known.unit === null ? {} : { currency: known.unit }) }
    case 'number': return known.parts ? { type: 'string', format: 'decimal', title, ...description } : { type: 'integer', title, ...description }
    case 'date': return { type: 'string', format: 'date', title }
    case 'yes_no': return { type: 'boolean', title }
    default: return { type: 'string', title, ...(choices ? { enum: [...choices] } : {}) }
  }
}

/** An amount in the form that people know: "5000.00". */
const money = (value: string): string => { const [whole, part = ''] = value.split('.'); return `${whole}.${part.padEnd(2, '0')}` }

/** A value in the form of its field. */
export function jsonOf(known: Known, value: string | boolean): Exclude<Json, null | Json[] | { [key: string]: Json }> {
  if (typeof value === 'boolean') return value
  if (known.kind === 'amount') return money(value)
  if (known.kind === 'number') return known.parts ? value : Number(value)
  return value
}

const quoted = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`

const OPPOSITE = { more: 'at_most', at_most: 'more', less: 'at_least', at_least: 'less', is: 'is_not', is_not: 'is' } as const

/** One condition as a piece of an expression. */
function expressionOf(known: Known, { is, values }: Condition): string {
  const field = `\${input.${known.name}}`
  if (known.kind === 'yes_no') return (values[0] === true) === (is === 'is') ? field : `not ${field}`
  const decimal = known.kind === 'amount' || (known.kind === 'number' && known.parts === true)
  const left = decimal ? `decimal(${field})` : field
  const literal = (value: string | boolean) => (known.kind === 'amount' || known.kind === 'number' || known.kind === 'date' ? String(value) : quoted(String(value)))
  if (is === 'is' || is === 'is_not') return values.length === 1 ? `${left} ${is === 'is' ? '==' : '!='} ${literal(values[0]!)}` : `${is === 'is' ? '' : 'not '}one_of(${left}, ${values.map(literal).join(', ')})`
  return `${left} ${{ more: '>', at_least: '>=', less: '<', at_most: '<=' }[is]} ${literal(values[0]!)}`
}

/** The conditions of a case about one input as the cell of a table. */
function cellOf(known: Known, conditions: readonly Condition[]): Cell {
  const ranges = conditions.filter(({ is }) => is !== 'is' && is !== 'is_not')
  if (ranges.length === conditions.length) {
    const range: Record<string, string | number> = {}
    for (const { is, values } of ranges) range[is] = jsonOf(known, values[0]!) as string | number
    const twice = ('more' in range && 'at_least' in range) || ('less' in range && 'at_most' in range) || Object.keys(range).length < ranges.length
    if (!twice) return range as Range
  }
  const [only] = conditions
  if (conditions.length === 1 && only!.is === 'is') { const values = only!.values.map((value) => jsonOf(known, value)) as (string | number | boolean)[]; return values.length === 1 ? values[0]! : values }
  if (conditions.length === 1 && known.kind === 'yes_no') return !(only!.values[0] as boolean)
  return { expr: conditions.map((condition) => expressionOf(known, condition)).join(' and ') }
}

/** The fields of a rule that say what it decides and how. */
export type RuleForm = Pick<Rule, 'input' | 'output'> & Partial<Pick<Rule, 'expressions' | 'table' | 'decided_by'>>

export const inputOf = (asks: readonly Known[]): ObjectData => ({ type: 'object', properties: Object.fromEntries(asks.map((known) => [known.name, shapeOf(known)])), required: asks.map(({ name }) => name) })

/** The reading as an expression or a table, or null when the format cannot hold it. `sentences` stand beside the rows. */
export function ruleForm(reading: Reading, sentences: readonly string[]): RuleForm | null {
  const { asks, gives, cases, otherwise } = reading
  const byName = new Map(asks.map((known) => [known.name, known]))
  const values = [...cases.map((one) => one.gives), ...(otherwise === null ? [] : [otherwise])]
  const input = inputOf(asks)
  const output: ObjectData = { type: 'object', properties: { [gives.name]: shapeOf(gives, gives.kind === 'role' || gives.kind === 'choice' ? [...new Set(values.map(String))] : undefined) }, required: [gives.name] }
  let form: RuleForm
  const [only] = cases
  if (cases.length === 1 && typeof only!.gives === 'boolean' && otherwise === !only!.gives) {
    const all = only!.when.map((condition) => expressionOf(byName.get(condition.ask)!, condition)).join(' and ')
    const [first] = only!.when
    form = { input, output, expressions: { [gives.name]: only!.gives ? all : only!.when.length === 1 ? expressionOf(byName.get(first!.ask)!, { ...first!, is: OPPOSITE[first!.is] }) : `not (${all})` } }
  } else {
    const rows = cases.map((one, index): Row => {
      const inputs = [...new Set(one.when.map(({ ask }) => ask))]
      return {
        id: `case-${index + 1}`,
        when: Object.fromEntries(inputs.map((name) => [name, cellOf(byName.get(name)!, one.when.filter(({ ask }) => ask === name))])),
        then: { [gives.name]: jsonOf(gives, one.gives) },
        ...(sentences[one.says] ? { note: startOf(sentences[one.says]!, 1_000) } : {}),
      }
    })
    form = { input, output, table: { fits: 'one', rows, ...(otherwise === null ? {} : { otherwise: { [gives.name]: jsonOf(gives, otherwise) } }) } }
  }
  return checkRule({ id: 'draft', ...form }).errors.length === 0 ? form : null
}

/** A rule in words, a line for each case, to show it beside its sentence. */
export function sayRule(form: RuleForm): string[] {
  const value = (json: Record<string, Json>) => Object.entries(json).map(([name, one]) => `${name} = ${typeof one === 'boolean' ? (one ? 'yes' : 'no') : String(one)}`).join(', ')
  if (form.expressions) return Object.entries(form.expressions).map(([name, expression]) => `${name} = ${expression}`)
  if (form.table) return [
    ...form.table.rows.map((row) => `${Object.entries(row.when).map(([name, cell]) => (typeof cell === 'object' && !Array.isArray(cell) && 'expr' in cell ? cell.expr : `${name} ${typeof cell === 'object' && !Array.isArray(cell) ? '' : 'is '}${sayCell(cell)}`)).join(' and ') || 'always'} → ${value(row.then as Record<string, Json>)}`),
    ...(form.table.otherwise ? [`otherwise → ${value(form.table.otherwise as Record<string, Json>)}`] : []),
  ]
  return [`a person decides: ${form.decided_by ?? 'nobody is named'}`]
}
