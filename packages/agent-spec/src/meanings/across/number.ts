/**
 * What a number over a thing means (#2462): `1000 * claims / orders`, or a turnover in the ERP that is split by the region of the CRM.
 *
 * Each sum and each count belongs to one table, whose rows it goes through: it is worked out there, by itself, and only the results are put together.
 * So nothing is ever joined before it is added up where one side has several. What a row needs from other tables, for its condition, its day or its
 * amount, has to be something to which it leads (reach.ts): the customer of an order, and never the orders of a customer.
 *
 * This file reads the map alone. It asks no source, and it says every mistake in words that a person can repair.
 */
import { closest, parseExpression, type Expr, type ExprProblem, type ExprType } from '../../expr/index.ts'
import type { PackageNumber } from '../../schema/numbers.ts'
import type { ObjectField, Rates } from '../../schema/objects.ts'
import { isSeveralRows, keyFields, leadingPart, type MapThing } from '../../schema/things.ts'
import { checkFormulaTree, checkNumber, NOT_OF_SEVERAL, unitLike, wrongTax, type NumberProblem } from '../number.ts'
import { checkRowsTree, columnOf, columnsIn, fixedIn, isNever, partsOf } from '../rows.ts'
import { taxOf, taxOfField, taxOfTree, type TaxOf, type TaxSaid } from '../tax.ts'
import { madeTwice, sayMadeTwice } from '../kept.ts'
import { type RateAt, rateOf, ratesFor, withRates } from '../rate.ts'
import { isMoneyField, unitOfField, unitOfNumber, type UnitOf } from '../units.ts'
import type { MapWord } from '../../schema/words.ts'
import { type SaidDays, workingDaysIn } from '../../working-days/index.ts'
import { withWorkingDays } from '../working-days.ts'
import { whyNoDays } from './days.ts'
import { fieldOfThing, isObjectPlace, isWay, placeId, Reach, thingPlace, whyIn, type MapForReach, type Place, type Step } from './reach.ts'

export interface MapForNumbers extends MapForReach {
  numbers: Readonly<Record<string, PackageNumber>>
  /** Those that are in use: one of them can say which days are working days. Left out: whoever asks has none, and a number that counts such days is worked out by nobody. */
  words?: Readonly<Record<string, Pick<MapWord, 'title' | 'working_days' | 'state' | 'valid'>>>
}

/** A field of an object, as it is called there. `over`: the thing by whose name it was found. An object can be a part of several, and then this one is meant. */
export interface FieldAt { object: string; field: string; over?: string }

/** How amounts are changed into one currency: with the rate that holds on their day. */
export interface ChangedWith {
  object: string
  rates: Rates
  where: Expr | null
  /** The day of an amount. */
  day: FieldAt
}

/** The sums and counts that go through the rows of one table. In their trees a column is `[object, field]`. */
export interface NumberPart {
  /** `p0`, as the formulas call it. */
  name: string
  /** The number of the map to which it belongs. */
  number: string
  /** Each of its rows counts once. */
  object: string
  /** Only those of its rows that stand for this thing: the map says that several can be one, and which of them counts. */
  once?: string
  /** `sum`, `count` and the others. The formulas call the first one `p0.0`. */
  calls: Extract<Expr, { kind: 'call' }>[]
  where: Expr | null
  /** By which day a row counts, for "last month" and for a split by months. Null: nobody has said one. */
  day: FieldAt | null
  /** `90 days`: the time that ends with the day which somebody asks for. Without it, its rows count on the days that are asked for. */
  looksBack?: string
  /** The other objects that it needs, each with the way that leads there. */
  ways: Map<string, readonly Step[]>
  /** For each call the field that names the currency of its amount, or the currency itself. Null: nothing of it is changed. */
  changed: (FieldAt | string | null)[]
  with: ChangedWith | null
}

/** What stands in a formula outside of its parts: numbers, `+ - * /`, a value of a part (`['p0', '1']`) and another number (`['number', 'orders']`). */
export interface AcrossNumber {
  id: string
  parts: NumberPart[]
  /** The numbers of which it is made, each after those that it needs. The last one is itself. */
  values: Array<{ name: string; formula: Expr }>
  unit: string | null
  currency: string | null
  /** Whether the tax is in it. Null: nobody has said it, or it is no amount. */
  tax: TaxSaid | null
  /** In what it is counted, as its fields say. Null: none of them says it, or it is an amount of money. */
  measure: UnitOf | null
  /** Ids of the numbers in it, without itself. */
  numbers: string[]
  /** Only the rows of the known answer, for each part. Empty without one. */
  known: Map<string, Expr>
  /** Why there is none of a month, of a year, or of last week. Null: there is. */
  noDays: string | null
  /** The words that say by which working days it counts, when it counts them. Null among them: nobody has said it. */
  days: Array<SaidDays | null>
}
export interface CheckedAcross {
  /** Null when there is an error. */
  number: AcrossNumber | null
  problems: NumberProblem[]
}

/** A number of numbers of numbers that goes deeper than this is one that nobody can check in their head any more. */
export const DEEPEST_NUMBER = 8
/** Each of them is a question to a source. */
export const MOST_PARTS = 12

const CURRENCY = /^[A-Z]{3}$/
/** Three capitals can be a code for anything. One of these among the values of a field says that it holds currencies. */
const COMMON_CURRENCIES: ReadonlySet<string> = new Set(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CNY', 'INR', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'CAD', 'AUD', 'BRL', 'TRY', 'MXN', 'SGD', 'HKD', 'KRW', 'ZAR', 'AED'])
const own = <T>(record: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
const inNames = (id: string): string => id.replaceAll('-', '_')
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** What the formula of a number gives. */
interface Worked { type: ExprType; formula: Expr; tax: TaxSaid | null; measure: UnitOf | null }
interface Made { name: string; type: ExprType | null; formula: Expr | null; tax: TaxOf | null; measure: UnitOf | null }
/** Conditions of the numbers around this one, which hold for its rows too. */
interface Around { text: string; expr: Expr; number: string; over: Over }

/**
 * Whether somebody without a single row of a table fulfils a condition. "An order that was not cancelled" asks for an order, and so does one that was not sent yet, as people say it. What speaks of the
 * customer alone does not, unless the day is one of the order, and the key of an order is missing only where there is none.
 */
function fitsWithNone(expr: Expr, around: { fields: ReadonlyMap<string, FieldAt>; isFar(object: string): boolean; keyOf(object: string): readonly string[]; hasDay: boolean }, wanted = true): boolean {
  const far = (name: string | null): FieldAt | undefined => { const at = around.fields.get(name ?? ''); return at && around.isFar(at.object) ? at : undefined }
  if (expr.kind === 'not') return fitsWithNone(expr.of, around, !wanted)
  if (expr.kind === 'logic') {
    const [left, right] = [fitsWithNone(expr.left, around, wanted), fitsWithNone(expr.right, around, wanted)]
    return (expr.op === 'and') === wanted ? left && right : left || right
  }
  const asked = expr.kind === 'call' && expr.name === 'is_missing' ? far(columnOf(expr.args[0])) : undefined
  if (asked && around.keyOf(asked.object).includes(asked.field)) return wanted
  return !around.hasDay && !columnsIn(expr).some((name) => far(name) !== undefined)
}

/** For an object the thing over which a number reaches it. */
type Over = ReadonlyMap<string, string>
const overOf = (fields: Iterable<FieldAt>): Map<string, string> => new Map([...fields].flatMap(({ object, over }) => (over === undefined ? [] : [[object, over] as const])))

/** A column as somebody has written it, and where it stands. */
interface Named extends FieldAt { written: string; schema: ObjectField }

export function checkAcross(id: string, map: MapForNumbers, reach = new Reach(map)): CheckedAcross {
  return new Across(map, reach).check(id)
}

class Across {
  private readonly map: MapForNumbers
  private readonly reach: Reach
  private readonly problems: NumberProblem[] = []
  private readonly parts: NumberPart[] = []
  private readonly values: Array<{ name: string; formula: Expr }> = []
  private readonly made = new Map<string, Made>()
  private readonly used = new Set<string>()
  private readonly known = new Map<string, Expr>()
  /** What is wrong with several numbers together, so that no single file can say it alone: a circle. */
  private readonly together = new Set<string>()
  /** By the sentence, the number whose file says it too. */
  private readonly toldBy = new Map<string, string>()
  /** The number whose file is looked at. Mistakes of the others are said in their own files. */
  private top = ''
  private readonly said: readonly SaidDays[] | null
  private readonly days = new Set<SaidDays | null>()

  constructor(map: MapForNumbers, reach: Reach) {
    this.map = map
    this.reach = reach
    this.said = map.words ? workingDaysIn(map.words) : null
  }

  check(id: string): CheckedAcross {
    this.top = id
    const number = own(this.map.numbers, id)
    if (number === undefined) return { number: null, problems: [] }
    const { type, tax, measure } = this.number(id, [], [])
    const currency = type?.kind === 'money' ? type.currency : null
    if (currency !== null && number.unit !== undefined && number.unit !== currency) this.say(['unit'], 'wrong_currency', `This number comes out in ${currency}, and "unit" says "${number.unit}". Write ${currency}${CURRENCY.test(number.unit) ? `, or name a table of rates that changes into ${number.unit}` : ''}.`)
    if (type !== null && number.known?.from !== undefined && this.parts.every(({ day }) => day === null)) this.say(['day'], 'not_allowed', 'The known answer is about some days, and nobody knows on which day a row counts. Name the field with "day".')
    else if (type !== null && number.known?.from !== undefined) { const why = whyNoDays(this.map, this.parts); if (why !== null) this.say(['known', 'from'], 'not_allowed', `The known answer is about some days. ${why}`) }
    if (type !== null && number.looks_back !== undefined && !this.parts.some((part) => part.number === id)) this.say(['looks_back'], 'not_allowed', 'It is made of other numbers alone, and each of them looks back as its own file says. Take "looks_back" out here, and write it there.')
    if (type !== null && number.known?.where !== undefined) this.knownRows(number.known.where)
    const isGood = type !== null && !this.problems.some(({ severity }) => severity === 'error')
    this.used.delete(id)
    return {
      number: isGood ? { id, parts: this.parts, values: this.values, unit: number.unit ?? currency ?? measure?.unit ?? null, currency, tax: tax?.tax ?? null, measure, numbers: [...this.used], known: this.known, noDays: whyNoDays(this.map, this.parts), days: [...this.days] } : null,
      problems: this.problems,
    }
  }

  private say(path: string[], code: ExprProblem['code'], message: string, { from, to }: { from: number; to: number } = { from: 0, to: 0 }, severity: 'error' | 'warning' = 'error'): null {
    if (this.problems.some((one) => one.message === message)) return null
    const because = this.toldBy.get(message)
    this.problems.push({ path, code, message, from, to, severity, ...(because !== undefined && { because }) })
    return null
  }

  /** As a source can work it out: with the rate of its row, and with the working days of the company. */
  private ready(path: string[], expr: Expr): Expr {
    const made = withRates(expr, this.ratesAt)
    if (this.said === null) return made
    const counted = withWorkingDays(made, this.said)
    for (const one of counted.problems) this.say(path, one.code, one.message, one)
    for (const one of counted.by) this.days.add(one)
    return counted.expr
  }

  /** `above`: the numbers in whose formula this one stands, the outermost first. */
  private number(id: string, above: readonly string[], around: readonly Around[]): Made {
    const key = `${id}\n${around.map(({ number }) => number).join('\n')}`
    const before = this.made.get(key)
    if (before) return before
    const nothing: Made = { name: '', type: null, formula: null, tax: null, measure: null }
    this.used.add(id)
    const number = own(this.map.numbers, id)!
    const made = number.object !== undefined ? this.ofObject(id, number as PackageNumber & { object: string }, above, around) : this.ofThing(id, number, above, around)
    if (made === null) return nothing
    // "EUR" beside a sum of plain numbers: whoever wrote the number says what they are amounts of
    const isPlain = made.type.kind === 'whole' || made.type.kind === 'decimal'
    const type: ExprType = isPlain && number.unit !== undefined && CURRENCY.test(number.unit) ? { kind: 'money', currency: number.unit } : made.type
    const base = inNames(id)
    const same = this.values.filter((one) => one.name === base || one.name.startsWith(`${base}.`)).length
    // one number can stand in two others that have conditions of their own
    const name = same === 0 ? base : `${base}.${same + 1}`
    this.values.push({ name, formula: made.formula })
    const said = number.tax ?? made.tax
    const whole = { name, type, formula: made.formula, tax: taxOf({ tax: said, isAmount: type.kind === 'money' }, number.object ?? id, number.title), measure: type.kind === 'money' ? null : made.measure }
    this.made.set(key, whole)
    return whole
  }

  /** A number over the rows of one table, as it was before there were things. Its own check has said what is wrong with it. */
  private ofObject(id: string, number: PackageNumber & { object: string }, above: readonly string[], around: readonly Around[]): Worked | null {
    const object = own(this.map.objects, number.object)
    const checked = object && checkNumber(number, object, this.said ?? undefined)
    if (object === undefined || !checked?.formula || checked.problems.some(({ severity }) => severity === 'error')) return this.broken(id, above)
    const fields = new Map<string, Named>(Object.entries(object.fields).map(([field, schema]) => [field, { object: number.object, field, written: field, schema }]))
    for (const one of checked.days) this.days.add(one)
    const at = this.part(id, number.object, [checked.formula], [...(checked.where ? [checked.where] : [])], fields, number.day === undefined ? null : { object: number.object, field: number.day }, around, null)
    return at && { type: checked.currency === null ? { kind: 'decimal' } : { kind: 'money', currency: checked.currency }, formula: at[0]!, tax: checked.tax, measure: checked.measure }
  }
  private broken(id: string, above: readonly string[]): null {
    if (above.length === 0) return null
    const message = `The number "${id}" has a mistake of its own, so nothing can be made of it. Repair ontology/numbers/${id}.yaml first.`
    this.toldBy.set(message, id)
    return this.say(['formula'], 'not_allowed', message)
  }

  private ofThing(id: string, number: PackageNumber, above: readonly string[], around: readonly Around[]): Worked | null {
    const thing = own(this.map.things, number.thing ?? '')
    // names.ts says that it is not there
    if (thing === undefined) return above.length === 0 ? null : this.broken(id, above)
    const isTop = above.length === 0
    const mistakes = this.problems.length
    /** What is wrong in the file of another number is said there. Here it is one sentence about that number. */
    const end = (): null => {
      if (isTop) return null
      const all = this.problems.splice(mistakes).filter(({ message }) => this.together.has(message))
      if (all.length === 0) return this.broken(id, above)
      this.problems.push(...all.map((one) => ({ ...one, from: 0, to: 0 })))
      return null
    }
    const read = (text: string | undefined, path: string[]): Expr | null => {
      if (text === undefined) return null
      const parsed = parseExpression(text, { inRows: true, ofTables: true })
      if (parsed.ok) return parsed.expr
      return this.say(path, parsed.problem.code, parsed.problem.message, parsed.problem)
    }
    const [formula, where] = [read(number.formula, ['formula']), read(number.where, ['where'])]
    if (formula === null || (number.where !== undefined && where === null)) return end()

    const fields = new Map<string, Named>()
    const inRows = [...insideOf(formula), ...(where ? [where] : [])]
    for (const expr of inRows) {
      for (const part of partsOf(expr)) {
        const name = writtenOf(part)
        if (name === null || fields.has(name)) continue
        const path = where !== null && expr === where ? ['where'] : ['formula']
        const found = this.fieldNamed(thing, name, part, path)
        if (!found) continue
        const other = found.over === undefined ? undefined : [...fields.values()].find(({ object, over }) => object === found.object && over !== undefined && over !== found.over)
        if (other) this.say(path, 'not_allowed', `"${other.written}" and "${name}" lie in the same table, one as a field of "${other.over}" and the other of "${found.over}", and a row of it is either the one or the other. Make two numbers of it.`, part)
        fields.set(name, found)
      }
    }
    if (this.problems.slice(mistakes).some(({ severity }) => severity === 'error')) return end()
    const dayOf = (name: string | undefined, path: string[]): FieldAt | null => {
      if (name === undefined) return null
      const found = this.fieldNamed(thing, name, { from: 0, to: 0 }, path)
      if (found === null) return null
      const { schema } = found
      if (schema.type !== 'string' || (schema.format !== 'date' && schema.format !== 'date-time')) return this.say(path, 'wrong_type', `"${name}" holds no day and no time. Name a field with "format: date" or "format: date-time".`)
      if (isNever(schema)) return this.say(path, 'not_allowed', `Agents may never use "${name}", so nobody could ask for a day of it.`)
      return { object: found.object, field: found.field, ...(found.over !== undefined && { over: found.over }) }
    }
    const day = dayOf(number.day, ['day'])
    const changing = number.rates === undefined ? null : this.rates(number.rates.object, number.rates.day === undefined ? day : dayOf(number.rates.day, ['rates', 'day']), number.rates.day === undefined && number.day === undefined)
    if (number.rates !== undefined && changing === null) return end()

    // the same names, so that the sentences of the check have the words of whoever wrote the formula
    const table = { fields: {} as Record<string, ObjectField> }
    const added = { fields: {} as Record<string, ObjectField> }
    for (const [name, { object, schema: written }] of fields) {
      const schema = this.withSides(written, object, fields, table.fields)
      const holder = schema.type === 'string' ? schema.currency_field : undefined
      const at = holder === undefined ? undefined : this.holderOf(object, holder)
      if (at === null) { this.say(['formula'], 'unknown_field', `The amounts in "${name}" are in the currency that "${holder}" names, and the map has no such field. So nobody can add them up.`); return end() }
      const beside = at && ([...fields.values()].find((one) => one.object === at.object && one.field === at.field)?.written ?? (holder!.includes('.') ? holder! : `${inNames(object)}.${holder}`))
      const shown = beside === undefined ? schema : ({ ...schema, currency_field: beside } as ObjectField)
      table.fields[name] = shown
      if (at && beside !== undefined && !Object.hasOwn(table.fields, beside)) table.fields[beside] = own(this.map.objects, at.object)!.fields[at.field]!
      // whoever adds up several currencies hears which field has the rate
      for (const { rate } of at?.object === object ? ratesFor(at.field, own(this.map.objects, object)!.fields) : []) {
        const as = name.includes('.') ? `${name.slice(0, name.lastIndexOf('.'))}.${rate}` : rate
        if (!fields.has(as) && !Object.hasOwn(table.fields, as) && this.find(thing, as)?.object === object) table.fields[as] = this.withSides(own(this.map.objects, object)!.fields[rate]!, object, fields, table.fields)
      }
      const isAmount = schema.type === 'string' && (schema.currency !== undefined || holder !== undefined)
      added.fields[name] = changing && isAmount ? (({ currency_field: _, ...rest }) => ({ ...rest, currency: changing.rates.into }) as ObjectField)(schema as ObjectField & { currency_field?: string }) : shown
    }
    for (const [name, field] of Object.entries(table.fields)) added.fields[name] ??= field
    const flat = (expr: Expr): Expr => mapColumns(expr, (reference) => [reference.join('.')])
    const [whole, rows] = [flat(formula), where && flat(where)]
    const fixed = fixedIn([rows])
    const problemsOf = (path: string[], { errors, warnings }: { errors: readonly ExprProblem[]; warnings: readonly ExprProblem[] }) => {
      for (const one of errors) this.say(path, one.code, one.message, one)
      for (const one of warnings) this.say(path, one.code, one.message, one, 'warning')
    }
    if (rows) problemsOf(['where'], checkRowsTree(rows, number.where!, table, { fixed, isNumber: true }))

    const inner = [...around, ...(rows ? [{ text: number.where!, expr: this.ready(['where'], mapColumns(rows, ([name]) => [fields.get(name!)!.object, fields.get(name!)!.field])), number: id, over: overOf(fields.values()) }] : [])]
    const others = new Map<string, Made>()
    const checked = checkFormulaTree(whole, number.formula, table, {
      fixed, added,
      numbers: (name, at, say) => {
        const found = this.numberNamed(name, at, say, thing)
        if (found === null) return null
        if (found === id || above.includes(found)) {
          const circle = found === id ? [id] : [...above.slice(above.indexOf(found)), id]
          const message = circle.length === 1
            ? `The number "${id}" is made of itself, so it can never be worked out. Write how it comes out of the rows of its tables, such as count().`
            : `These numbers go round in a circle, so none of them can be worked out: ${[...circle, found].map((one) => `"${one}"`).join(' is made of ')}. Write one of them without the others.`
          this.together.add(message)
          // all of them say it, and whoever reads the whole package is told once
          const [first] = [...circle].sort()
          if (first !== this.top) this.toldBy.set(message, first!)
          return say('not_allowed', message, at)
        }
        if (above.length + 2 > DEEPEST_NUMBER) {
          const message = `This is a number of numbers, more than ${DEEPEST_NUMBER} deep, and nobody can follow it any more. Write the formula of "${above[0] ?? id}" with fewer steps.`
          this.together.add(message)
          return say('not_allowed', message, at)
        }
        const made = this.number(found, [...above, id], inner)
        if (made.type === null) return null
        if (this.parts.some((part) => part.number === found && part.calls.some((call) => call.name === 'percentile'))) return say('not_allowed', `"${found}" says which value lies at a place among all rows of one table, such as the one in the middle. ${NOT_OF_SEVERAL} So no other number is made of it.`, at)
        others.set(name, made)
        return made.type
      },
    })
    problemsOf(['formula'], checked)
    if (checked.expr === null || checked.type === null || this.problems.slice(mistakes).some(({ severity }) => severity === 'error')) return end()
    this.sharesAdded(whole, others)
    if (number.unit !== undefined && CURRENCY.test(number.unit)) this.unsaidCurrency(formula, number.unit, fields, fixed)
    if (this.problems.slice(mistakes).some(({ severity }) => severity === 'error')) return end()

    const { tax, problems: ofTax } = taxOfTree(formula, (path) => {
      const at = fields.get(path.join('.'))
      return at ? taxOfField(at.schema, at.object, at.schema.title ?? at.written) : (others.get(path[0]!)?.tax ?? null)
    })
    for (const one of ofTax) this.say(['formula'], 'wrong_tax', one.message, one, one.isWarning ? 'warning' : 'error')
    const ofSaid = wrongTax(number, tax?.tax ?? null, checked.type)
    if (ofSaid !== null) this.say(['tax'], 'wrong_tax', ofSaid)
    /** As the condition that chooses one writes it: the field beside this one, or one of another table. */
    const holders = new Map<string, ObjectField>()
    const holderAs = (object: string, holder: string): string => {
      const at = this.holderOf(object, holder)
      const as = (at && [...fields.values()].find((one) => one.object === at.object && one.field === at.field)?.written) ?? (holder.includes('.') ? holder : `${inNames(object)}.${holder}`)
      if (at) holders.set(as, own(this.map.objects, at.object)!.fields[at.field]!)
      return as
    }
    const inUnits = unitOfNumber({ formula: whole, where: rows, fixed, unit: number.unit, called: number.title }, ([name]) => {
      const at = fields.get(name!)
      if (at) return { unit: unitOfField(at.schema, at.schema.title ?? at.written, (holder) => holderAs(at.object, holder)), isMoney: isMoneyField(at.schema) }
      const other = others.get(name!)
      return other ? { unit: other.measure, isMoney: other.type?.kind === 'money' } : null
    }, (holder) => unitLike(holders.get(holder)))
    for (const { path, isWarning, ...one } of inUnits.problems) this.say(path, 'wrong_unit', one.message, one, isWarning ? 'warning' : 'error')
    for (const [path, expr] of [[['formula'], formula], [['where'], rows]] as const) {
      for (const one of expr === null ? [] : madeTwice(expr, (names) => { const at = fields.get(names.join('.')); return at ? { field: at.schema, name: at.written } : null })) this.say([...path], 'made_twice', sayMadeTwice(one), one)
    }
    if (this.problems.slice(mistakes).some(({ severity }) => severity === 'error')) return end()

    const made = this.place(id, thing, whole, rows, fields, day, around, changing, number)
    if (made === null) return end()
    return { type: checked.type, formula: mapColumns(made, (path) => (path.length > 1 ? path : ['number', others.get(path[0]!)!.name])), tax: tax?.tax ?? null, measure: inUnits.unit }
  }

  /** The rates in a tree whose columns are `[object, field]`. */
  private readonly ratesAt: RateAt = ([object, name]) => {
    const fields = object === undefined ? undefined : own(this.map.objects, object)?.fields
    const rate = fields === undefined || name === undefined || !Object.hasOwn(fields, name) ? null : rateOf(fields[name]!, fields)
    return rate && { rate, beside: (holder) => [object!, holder] }
  }

  /** A rate with its sides as they are called here: `invoice.waers`. They are fields beside it, and stand in `columns` from then on. */
  private withSides(schema: ObjectField, object: string, fields: ReadonlyMap<string, Named>, columns: Record<string, ObjectField>): ObjectField {
    if (schema.type !== 'string' || schema.rate === undefined) return schema
    const mine = own(this.map.objects, object)!.fields
    const side = (one: string): string => {
      if (!Object.hasOwn(mine, one)) return one
      const as = [...fields.values()].find((other) => other.object === object && other.field === one)?.written ?? `${inNames(object)}.${one}`
      if (!Object.hasOwn(columns, as)) columns[as] = mine[one]!
      return as
    }
    return { ...schema, rate: { from: side(schema.rate.from), to: side(schema.rate.to) } }
  }

  // names

  private numberNamed(name: string, at: Expr, say: (code: ExprProblem['code'], message: string, at: Expr) => null, thing: MapThing): string | null {
    // an id has no "_" in it
    const wanted = name.replaceAll('_', '-')
    if (!name.includes('-') && own(this.map.numbers, wanted)) return wanted
    const field = this.find(thing, name)
    if (field !== null) return say('not_allowed', `"${name}" has another value in each row. Say what to make of them, such as sum(${name}) or count_different(${name}).`, at)
    const near = closest(name, Object.keys(this.map.numbers).map(inNames))
    return say('unknown_field', `There is no number "${name}".${near === null ? '' : ` Did you mean "${near}"?`} A name outside of sum( ) and count( ) is another number of the map, with "_" in place of "-".`, at)
  }

  /**
   * Where a field with this name is. A name alone is a field of the thing: with the tables beside it, a link that somebody draws later could give the name another
   * meaning, and the number another value. Null: nothing has it.
   */
  private find(thing: MapThing | null, name: string): FieldAt | null {
    if (!name.includes('.')) return thing && this.inThing(thing, name)
    const [table, column] = name.split('.') as [string, string]
    const named = Object.values(this.map.things).find((one) => inNames(one.id) === table)
    const ofThing = named && this.inThing(named, column)
    if (ofThing) return ofThing
    const object = Object.values(this.map.objects).find((one) => inNames(one.id) === table)
    return object && Object.hasOwn(object.fields, column) ? { object: object.id, field: column } : null
  }

  /** Where the currency of an amount stands: beside it, or in the table that the map names, such as `order.currency` for the lines of an order. Null: nowhere in this map. */
  private holderOf(object: string, holder: string): FieldAt | null {
    const found = holder.includes('.') ? this.find(null, holder) : { object, field: holder }
    return found !== null && own(this.map.objects, found.object)?.fields[found.field]?.type === 'string' ? found : null
  }

  /** `article.cost` for `cost`, which the thing does not have: the nearest things and tables with such a field. */
  private beside(thing: MapThing, name: string): string[] {
    const seen = new Set<Place>([thingPlace(thing.id)])
    let edge = [...seen]
    for (let far = 0; far < 4 && edge.length > 0; far++) {
      edge = [...new Set(edge.flatMap((place) => this.reach.beside(place)))].filter((place) => !seen.has(place))
      for (const place of edge) seen.add(place)
      const things = edge.filter((place) => !isObjectPlace(place) && this.inThing(own(this.map.things, placeId(place))!, name) !== null)
      const hits = things.length > 0 ? things : edge.filter((place) => isObjectPlace(place) && Object.hasOwn(own(this.map.objects, placeId(place))!.fields, name))
      if (hits.length > 0) return hits.map((place) => `${inNames(placeId(place))}.${name}`)
    }
    return []
  }

  private inThing(thing: MapThing, name: string): FieldAt | null {
    const found = fieldOfThing(this.map, thing, name)
    return found ? { object: found.object, field: found.field, over: thing.id } : null
  }

  private fieldNamed(thing: MapThing, name: string, at: { from: number; to: number }, path: string[]): Named | null {
    const found = this.find(thing, name)
    if (found === null) {
      const [table, column] = name.includes('.') ? name.split('.') as [string, string] : [null, name]
      const beside = table === null ? this.beside(thing, name) : []
      if (beside.length > 0) return this.say(path, 'unknown_field', `The thing "${thing.id}" has no field "${name}". A table beside it has one: write ${beside.join(' or ')}.`, at)
      const other = table === null ? thing : Object.values(this.map.things).find((one) => inNames(one.id) === table)
      const object = table === null ? undefined : Object.values(this.map.objects).find((one) => inNames(one.id) === table)
      if (other === undefined && object === undefined) {
        const tables = [...Object.keys(this.map.things), ...Object.keys(this.map.objects)].map(inNames)
        const near = closest(table!, tables)
        return this.say(path, 'unknown_field', `There is no thing and no object "${table}" in the map.${near === null ? '' : ` Did you mean "${near}.${column}"?`}`, at)
      }
      const names = [...(other ? Object.values(other.in).flatMap((part) => Object.keys(own(this.map.objects, part.object)?.fields ?? {})) : []), ...Object.keys(object?.fields ?? {})]
      const near = closest(column, names)
      const holder = other ? `The thing "${other.id}"` : `The object "${object!.id}"`
      return this.say(path, 'unknown_field', `${holder} has no field "${column}".${near === null ? '' : ` Did you mean "${table === null ? '' : `${table}.`}${near}"?`}`, at)
    }
    const { object, field, over } = found
    const schema = own(this.map.objects, object)!
    if (schema.questions === undefined) return this.say(path, 'not_allowed', `"${name}" lies in "${object}", and agents may not be asked about this table. Write "questions" into ontology/objects/${object}.yaml.`, at)
    return { object, field, ...(over !== undefined && { over }), written: name, schema: schema.fields[field]! }
  }

  private rates(id: string, day: FieldAt | null, hasNoDay: boolean): ChangedWith | null {
    const object = own(this.map.objects, id)
    // names.ts says that it is not there
    if (object === undefined) return null
    const { rates } = object
    if (rates === undefined) return this.say(['rates', 'object'], 'not_allowed', `"${id}" is no table of rates: its file does not say which field holds the rate. Write "rates" into ontology/objects/${id}.yaml, such as rates: { currency: currency, since: month, rate: rate, into: EUR }.`)
    if (object.questions === undefined) return this.say(['rates', 'object'], 'not_allowed', `Agents may not be asked about "${id}", so nobody gets its rates. Write "questions" into ontology/objects/${id}.yaml.`)
    if (day === null) return hasNoDay ? this.say(['rates'], 'not_allowed', 'A rate holds for some days, and nobody says which day of an amount counts. Name its field with "day", here or for the whole number.') : null
    const where = rates.where === undefined ? null : parseExpression(rates.where, { inRows: true })
    return where !== null && !where.ok ? null : { object: id, rates, where: where && mapColumns(where.expr, ([name]) => [id, name!]), day }
  }

  // where each sum is worked out

  /** Puts each function of a formula at the table through whose rows it goes, and gives the formula with the places of their values. */
  private place(id: string, thing: MapThing, formula: Expr, where: Expr | null, fields: ReadonlyMap<string, Named>, day: FieldAt | null, around: readonly Around[], changing: ChangedWith | null, number: PackageNumber): Expr | null {
    const calls = callsIn(formula)
    const bases = new Map<string, { object: string; once: string | undefined; calls: Expr[]; places: Expr[] }>()
    const placed = new Map<Expr, Expr>()
    for (const call of calls) {
      const found = this.baseOf(call, thing, where, fields, day)
      if (found === null) return null
      const key = `${found.object}\n${found.once ?? ''}`
      const group = bases.get(key) ?? { object: found.object, once: found.once, calls: [], places: [] }
      bases.set(key, { ...group, calls: [...group.calls, found.call], places: [...group.places, call] })
    }
    for (const group of bases.values()) {
      const at = this.part(id, group.object, group.calls, where ? [where] : [], fields, day, around, changing, number, group.once)
      if (at === null) return null
      group.places.forEach((call, index) => placed.set(call, at[index]!))
    }
    return replaced(formula, placed)
  }

  /**
   * The table through whose rows a function goes: the one that has its amount, and for `count()` the part of the thing that leads. A value that counts
   * once however often it stands there, such as the region of the customer for the different regions of claims, is looked for in the rows of the thing first,
   * and at last in those of a condition or of the day: the different customers with an order, each of them once.
   */
  private baseOf(call: Extract<Expr, { kind: 'call' }>, thing: MapThing, where: Expr | null, fields: ReadonlyMap<string, Named>, day: FieldAt | null): { object: string; call: Expr; once?: string } | null {
    const at = (expr: Expr | undefined | null): string[] => (expr ? [...new Set([...partsOf(expr)].flatMap((part) => { const name = columnOf(part); return name === null ? [] : [fields.get(name)?.object ?? '']  }))].filter((one) => one !== '') : [])
    if (call.name === 'count') {
      const part = thing.in[leadingPart(thing)]!
      const object = own(this.map.objects, part.object)
      if (object === undefined) return null
      const key = keyFields(part)
      const isOwnKey = object.key.length > 0 && object.key.every((name) => key.includes(name))
      if (isSeveralRows(part)) {
        // a row without the key is no thing that can be counted
        const at = { from: call.from, to: call.to }
        const isThere = (name: string): Expr => ({ kind: 'not', of: { kind: 'call', name: 'is_missing', args: [{ kind: 'reference', reference: { root: 'row', path: [part.object, name] }, ...at }], ...at }, ...at })
        const only = [...call.args, ...(isOwnKey ? [] : key.map(isThere))]
        return { object: part.object, call: { ...call, args: only.length === 0 ? [] : [only.reduce((left, right) => ({ kind: 'logic', op: 'and', left, right, ...at }))] }, once: thing.id }
      }
      if (isOwnKey) return { object: part.object, call }
      // a claim has a row for each letter, and is one claim
      if (key.length > 1) return this.say(['formula'], 'not_allowed', `One ${nameOf(thing)} has several rows in "${part.object}", and its key has ${key.length} fields, so nobody can count how many there are. Count the different values of one field: count_different(${key[0]!}).`, call)
      const [name] = key as [string]
      return { object: part.object, call: { ...call, name: 'count_different', args: [{ kind: 'reference', reference: { root: 'row', path: [part.object, name] }, from: call.from, to: call.to }, ...call.args] } }
    }
    const over = new Map([...overOf(day === null ? [] : [day]), ...overOf(fields.values())])
    const leads = (from: string, to: string): boolean => isWay(this.reach.to(from, to, over.get(to)))
    const mine = at(call.args[0])
    const needs = [...new Set([...mine, ...at(call.args[1]), ...at(where)])]
    const first = own(this.map.objects, thing.in[leadingPart(thing)]!.object)
    const isSameTwice = call.name === 'count_different' || call.name === 'min' || call.name === 'max'
    const besides = (): { object: string; call: Expr; once?: string } | null => {
      const all = [...new Set([...needs, ...(day === null ? [] : [day.object])])]
      const object = isSameTwice ? all.find((one) => all.every((other) => leads(one, other))) : undefined
      return object === undefined ? null : { object, call, ...this.onceOf(object, over.get(object)) }
    }
    /** With a day to which its rows do not lead it is none, and then the rows that have the day can be. */
    const orWithDay = (one: { object: string; call: Expr; once?: string }) => (day === null || leads(one.object, day.object) ? one : besides() ?? one)
    if (isSameTwice && first !== undefined && needs.every((other) => leads(first.id, other))) return orWithDay({ object: first.id, call, ...this.onceOf(first.id, thing.id) })
    const fits = mine.filter((object) => needs.every((other) => leads(object, other)))
    if (fits.length > 0) {
      const [object] = fits as [string]
      const named = [...partsOf(call.args[0]!)].flatMap((part) => fields.get(columnOf(part) ?? '') ?? []).find((one) => one.object === object && one.over !== undefined)
      return orWithDay({ object, call, ...this.onceOf(object, named?.over) })
    }
    const beside = besides()
    if (beside !== null && first !== undefined) {
      const isFar = (object: string): boolean => !leads(first.id, object)
      const conditions = [where, call.args[1]].flatMap((one) => one ?? [])
      const none = needs.find((one) => isFar(one) && conditions.length > 0 && conditions.every((expr) => fitsWithNone(expr, { fields, isFar, keyOf: (object) => this.map.objects[object]!.key, hasDay: day !== null && isFar(day.object) })))
      return none === undefined ? beside : this.say(['formula'], 'not_allowed', this.whoHasNone(call, thing, none, fields, conditions), call)
    }
    const [amount] = mine as [string]
    const other = needs.find((one) => !mine.some((object) => leads(object, one))) ?? needs.find((one) => one !== amount)!
    return this.say(['formula'], 'not_allowed', `${this.whyNot(amount, other, over.get(other))} So "${call.name}" cannot be worked out with fields of both.`, call)
  }

  /** A field of a thing stands in the row that counts for it, and in no other one. */
  private onceOf(object: string, id: string | undefined): { once?: string } {
    const part = id === undefined ? undefined : Object.values(own(this.map.things, id)?.in ?? {}).find((one) => one.object === object)
    return part !== undefined && isSeveralRows(part) ? { once: id! } : {}
  }

  /** In the words of the map, why a row of one table does not lead to one row of another. */
  /** Over the orders nobody finds the customers who have none, and `is_missing(order.order_no)` would be 0 without a word. */
  private whoHasNone({ name, args }: Extract<Expr, { kind: 'call' }>, thing: MapThing, other: string, fields: ReadonlyMap<string, Named>, conditions: readonly Expr[]): string {
    const { title, key: [key] } = this.map.objects[other]!
    const start = `In ${nameOf(thing)} one without any "${title}" fulfils this condition too, and over the rows of "${title}" it would not count.`
    if (key === undefined) return start
    const isThere = `not is_missing(${inNames(other)}.${key})`
    const value = columnOf(args[0])
    const at = fields.get(value ?? '')
    const isOneEach = name === 'count_different' && Object.values(thing.in).some((part) => part.object === at?.object && keyFields(part).join('\n') === at.field)
    const isAsked = conditions.some((one) => [...partsOf(one)].some((part) => part.kind === 'call' && part.name === 'is_missing' && fields.get(columnOf(part.args[0]) ?? '')?.object === other))
    return `${start} When only those with one count, write "${isThere}" beside it, with "and".${isOneEach && isAsked ? ` Those without one are all of them less the ones that have one: count_different(${value}) - count_different(${value}, ${isThere}).` : ''}`
  }

  private whyNot(from: string, to: string, over?: string): string { return whyIn(this.map, this.reach, from, to, over) ?? '' }

  private part(number: string, object: string, calls: readonly Expr[], where: readonly Expr[], fields: ReadonlyMap<string, Named>, day: FieldAt | null, around: readonly Around[], changing: ChangedWith | null, file?: PackageNumber, once?: string): Expr[] | null {
    if (this.parts.length >= MOST_PARTS) {
      const message = `This number is made of more than ${MOST_PARTS} sums of different tables, and each of them is a question to a source. Make it of fewer.`
      this.together.add(message)
      return this.say(['formula'], 'not_allowed', message)
    }
    const isTop = number === this.top
    const placed = (expr: Expr): Expr => mapColumns(expr, (path) => { const found = path.length === 1 ? fields.get(path[0]!) : undefined; return found ? [found.object, found.field] : path })
    // an amount with the rate of its row needs its currencies too
    const conditions = [...where.map(placed), ...around.map(({ expr }) => expr)].map((expr) => this.ready(['where'], expr))
    const name = `p${this.parts.length}`
    const inside: Extract<Expr, { kind: 'call' }>[] = []
    // the functions of a number over one object stand in its formula still
    const formulas = calls.map((one) => {
      const own = this.ready(['formula'], placed(one))
      const places = new Map<Expr, Expr>()
      for (const call of callsIn(own)) places.set(call, { kind: 'reference', reference: { root: 'row', path: [name, String(inside.push(call) - 1)] }, from: call.from, to: call.to })
      return replaced(own, places)
    })
    const ways = new Map<string, readonly Step[]>()
    const mine = overOf(fields.values())
    const lead = (to: string, over: string | undefined, why: (reason: string) => null): boolean => {
      const way = this.reach.to(object, to, over)
      if (!isWay(way)) { why(this.whyNot(object, to, over)); return false }
      const before = ways.get(to)
      if (before && placesOn(before) !== placesOn(way)) { why(`"${own(this.map.objects, to)!.title}" is meant in two ways: as a part of two things. Make two numbers of it.`); return false }
      if (to !== object) ways.set(to, way)
      return true
    }
    for (const expr of [...inside, ...conditions]) {
      for (const one of partsOf(expr)) {
        if (one.kind !== 'reference' || one.reference.root !== 'row' || one.reference.path.length !== 2) continue
        const from = around.find((other) => [...partsOf(other.expr)].includes(one))
        const isGood = lead(one.reference.path[0]!, (from?.over ?? mine).get(one.reference.path[0]!), (reason) => {
          const message = from ? `"where" of "${from.number}" holds for each number in its formula, and "${number}" cannot be asked for it. ${reason}` : reason
          if (from?.number === this.top) this.together.add(message)
          return this.say(from ? ['where'] : ['formula'], 'not_allowed', message)
        })
        if (!isGood) return null
      }
    }
    if (day !== null && !lead(day.object, day.over, (reason) => this.say(['day'], 'not_allowed', `"${file?.day ?? day.field}" is no day of what is added up here. ${reason}`))) return null
    const changed = inside.map((call): FieldAt | string | null => {
      if (changing === null || call.name === 'count' || call.name === 'count_different') return null
      const amounts = [...partsOf(call.args[0]!)].flatMap((one): (FieldAt | string)[] => {
        if (one.kind !== 'reference' || one.reference.root !== 'row') return []
        const [of, field] = one.reference.path as [string, string]
        const schema = own(this.map.objects, of)!.fields[field]!
        if (schema.type !== 'string') return []
        return schema.currency_field !== undefined ? [this.holderOf(of, schema.currency_field)!] : schema.currency !== undefined ? [schema.currency] : []
      })
      const different = [...new Map(amounts.map((one) => [typeof one === 'string' ? one : `${one.object}\n${one.field}`, one])).values()]
      if (different.length > 1) this.say(['formula'], 'wrong_currency', `"${call.name}" puts amounts together here whose currencies stand in different places. Write a function for each of them: sum(one) + sum(other).`, call)
      const [one] = different
      if (one === undefined || one === changing.rates.into) return null
      if (typeof one !== 'string') lead(one.object, one.over, (reason) => this.say(['formula'], 'not_allowed', `The currency of these amounts stands in "${inNames(one.object)}.${one.field}", and nothing leads there from each of them. ${reason}`, call))
      return one
    })
    const isChanged = changed.some((one) => one !== null)
    if (changing && isChanged && !lead(changing.day.object, changing.day.over, (reason) => this.say(['rates', 'day'], 'not_allowed', `The day of the rate is no day of these amounts. ${reason}`))) return null
    if (this.problems.some(({ severity }) => severity === 'error') && isTop) return null
    const all = conditions.reduce<Expr | null>((left, right) => (left === null ? right : { kind: 'logic', op: 'and', left, right, from: 0, to: 0 }), null)
    this.parts.push({ name, number, object, ...(once !== undefined && { once }), calls: inside, where: all, day, ...(file?.looks_back !== undefined && { looksBack: file.looks_back }), ways, changed, with: isChanged ? changing : null })
    return formulas
  }

  /** The rows of the known answer. They hold for each part, as a condition of whoever asks does. */
  private knownRows(text: string): void {
    const number = own(this.map.numbers, this.top)!
    const thing = own(this.map.things, number.thing ?? '')
    const parsed = parseExpression(text, { inRows: true, ofTables: true })
    const path = ['known', 'where']
    if (thing === undefined) return
    if (!parsed.ok) { this.say(path, parsed.problem.code, parsed.problem.message, parsed.problem); return }
    const fields = new Map<string, Named>()
    for (const one of partsOf(parsed.expr)) {
      const name = writtenOf(one)
      const found = name === null || fields.has(name) ? null : this.fieldNamed(thing, name, one, path)
      if (name !== null && found) fields.set(name, found)
      else if (name !== null && !fields.has(name)) return
    }
    const flat = mapColumns(parsed.expr, (reference) => [reference.join('.')])
    const { errors } = checkRowsTree(flat, text, { fields: Object.fromEntries([...fields].map(([name, { schema }]) => [name, schema])) }, { isNumber: true })
    for (const one of errors) this.say(path, one.code, one.message, one)
    for (const part of this.parts) {
      for (const { object, over } of fields.values()) {
        const way = this.reach.to(part.object, object, over)
        if (!isWay(way)) { this.say(path, 'not_allowed', `The known answer names a field that "${part.number}" cannot be asked for. ${this.whyNot(part.object, object, over)}`); return }
        if (object !== part.object) part.ways.set(object, way)
      }
      this.known.set(part.name, this.ready(path, mapColumns(flat, ([name]) => [fields.get(name!)!.object, fields.get(name!)!.field])))
    }
  }

  /** A plain amount beside a field that holds EUR in one row and USD in the next: the map does not say that they belong together, and a sum would mix them. */
  private unsaidCurrency(formula: Expr, unit: string, fields: ReadonlyMap<string, Named>, fixed: ReadonlyMap<string, string>): void {
    for (const call of callsIn(formula)) {
      if (call.name === 'count' || call.name === 'count_different') continue
      for (const one of partsOf(call.args[0]!)) {
        const at = fields.get(writtenOf(one) ?? '')
        if (at === undefined || at.schema.type !== 'string' || at.schema.format !== 'decimal' || at.schema.currency !== undefined || at.schema.currency_field !== undefined) continue
        const beside = Object.entries(own(this.map.objects, at.object)!.fields).find(([, field]) => field.type === 'string' && field.enum !== undefined && field.enum.length > 1 && field.enum.every((value) => CURRENCY.test(value)) && field.enum.some((value) => COMMON_CURRENCIES.has(value)))
        if (beside === undefined || [...fixed.keys()].some((name) => { const found = fields.get(name); return found?.object === at.object && found.field === beside[0] })) continue
        const [holder, schema] = beside
        this.say(['formula'], 'wrong_currency', `"${at.written}" has no currency in the map, and "${holder}" of the same table says ${listed((schema as { enum: string[] }).enum.slice(0, 4))}, so this could add up two currencies and call them ${unit}. Write currency_field: ${holder} for "${at.field}" into ontology/objects/${at.object}.yaml.`, one)
      }
    }
  }

  /** `(late + lost) / 2` of two percentages: each has a whole of its own, and the sum of them is a part of nothing. */
  private sharesAdded(formula: Expr, others: ReadonlyMap<string, Made>): void {
    const isShare = (expr: Expr): string | null => {
      const name = columnOf(expr)
      const found = name === null ? undefined : others.get(name)
      if (found === undefined) return null
      const id = [...this.used].find((one) => inNames(one) === name)
      const unit = id === undefined ? undefined : this.map.numbers[id]!.unit
      return unit === '%' ? id! : null
    }
    for (const one of partsOf(formula)) {
      if (one.kind !== 'math' || one.op !== '+') continue
      const [left, right] = [isShare(one.left), isShare(one.right)]
      if (left !== null && right !== null) this.say(['formula'], 'not_allowed', `"${left}" and "${right}" are shares of two different wholes, so their sum and their average say nothing. Write one number over both, such as 100 * (late + lost) / parcels.`, one, 'warning')
    }
  }
}

const placesOn = (way: readonly Step[]): string => way.map(({ to }) => to).join(' ')
const nameOf = ({ title }: { title: string }): string => `"${title}"`

// trees

const writtenOf = (expr: Expr): string | null => (expr.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)

/** What stands inside of functions: there a name is a field. Outside of them it is another number. */
function insideOf(formula: Expr): Expr[] { return callsIn(formula).flatMap(({ args }) => args) }
function callsIn(expr: Expr): Extract<Expr, { kind: 'call' }>[] {
  switch (expr.kind) {
    case 'call': return [expr]
    case 'minus':
    case 'not': return callsIn(expr.of)
    case 'math':
    case 'compare':
    case 'logic': return [...callsIn(expr.left), ...callsIn(expr.right)]
    default: return []
  }
}
function replaced(expr: Expr, by: ReadonlyMap<Expr, Expr>): Expr {
  const other = by.get(expr)
  if (other) return other
  switch (expr.kind) {
    case 'minus':
    case 'not': return { ...expr, of: replaced(expr.of, by) }
    case 'math':
    case 'compare':
    case 'logic': return { ...expr, left: replaced(expr.left, by), right: replaced(expr.right, by) } as Expr
    default: return expr
  }
}
/** The tree with other names for its columns. */
export function mapColumns(expr: Expr, to: (path: string[]) => string[]): Expr {
  switch (expr.kind) {
    case 'reference': return expr.reference.root === 'row' ? { ...expr, reference: { root: 'row', path: to(expr.reference.path) } } : expr
    case 'minus':
    case 'not': return { ...expr, of: mapColumns(expr.of, to) }
    case 'math':
    case 'compare':
    case 'logic': return { ...expr, left: mapColumns(expr.left, to), right: mapColumns(expr.right, to) } as Expr
    case 'call': return { ...expr, args: expr.args.map((arg) => mapColumns(arg, to)) }
    default: return expr
  }
}
