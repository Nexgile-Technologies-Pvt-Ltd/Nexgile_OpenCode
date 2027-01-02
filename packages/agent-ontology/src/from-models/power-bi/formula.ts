/**
 * From the DAX of a measure to the formula of a number. https://learn.microsoft.com/en-us/dax/calculate-function-dax
 *
 * A measure is worked out over the rows that are left by the filters around it. `CALCULATE` changes them: a filter on a column takes the place of the one
 * that another `CALCULATE` has set on the same column, and comes beside all others.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { hasDivision, isSum } from '../formula.ts'
import { Work, type Columns, type Notes } from '../scope.ts'
import { differentIn } from '../sql/formula.ts'
import { all, call, changed, column, columnName, columnsOf, count, isYes, math, minus, not, number, placeAmong, same, shareOf, yes, ZERO } from '../tree.ts'
import { Untold } from '../why.ts'
import type { Dax } from './parse.ts'
import { casesOf, DaxRows, NO_VARIABLES, refuseCall, withVariables, type Model, type Term, type Variables } from './rows.ts'

interface Filter {
  /** The columns on which it stands, by their names in the model: `sales|state`. Null: on a whole table. */
  on: ReadonlySet<string> | null
  /** Of a whole table: the columns that its condition names. Null: nobody knows all of them. */
  names?: ReadonlySet<string> | null
  when: Expr
}
/** Where a value is worked out: under these filters, and with these variables. */
interface Place {
  filters: readonly Filter[]
  variables: Scope
}
/** A variable has the value that it had where it was written, whatever filter comes later. */
interface Scope extends Variables { at(name: string): { value: Dax; place: Place } | null }
const NOTHING: Scope = { ...NO_VARIABLES, at: () => null }

interface Rows {
  table: string
  when: Expr
  /** Only the different values of this column. */
  different?: Extract<Dax, { is: 'column' }>
}

const isTable = (dax: Dax): boolean => dax.is === 'name' || (dax.is === 'call' && /^(?:FILTER|CALCULATETABLE|VALUES|DISTINCT|ALL|ALLSELECTED|RELATEDTABLE|TOPN|SUMMARIZE|ADDCOLUMNS)$/.test(dax.name))

export class DaxFormula {
  private readonly model: Model
  private readonly columns: Columns
  private readonly notes: Notes
  private readonly begun: string[] = []
  private readonly work = new Work()
  private steps = 0
  /** The variables in which `lookFor` was already. One that names another one twice would double the work with each step. */
  private readonly lookedIn = new Set<Dax>()

  constructor(model: Model, columns: Columns, notes: Notes) {
    this.model = model
    this.columns = columns
    this.notes = notes
  }

  /** The formula of a measure. */
  whole(dax: Dax): Expr { return this.outside(dax, { filters: [], variables: NOTHING }) }

  private rows(table: string | null, { variables }: Place): DaxRows { return new DaxRows(this.model, this.columns, this.notes, table, this.work, variables) }
  private when({ filters }: Place, ...more: Expr[]): Expr { return all(...filters.map((filter) => filter.when), ...more) }

  private outside(dax: Dax, place: Place): Expr {
    // a measure of measures of measures can grow without an end
    if (++this.steps > 5_000) throw new Untold('too_large')
    switch (dax.is) {
      case 'number': { const value = number(dax.text); if (!value) throw new Untold('not_readable', dax.text); return value }
      case 'blank': throw new Untold('no_number')
      case 'minus': return minus(this.outside(dax.of, place))
      case 'math': {
        // "+ 0" shows 0 where there is nothing
        const other = dax.op === '+' ? (isZero(dax.right) ? dax.left : isZero(dax.left) ? dax.right : null) : null
        if (other) return this.orZero(this.outside(other, place))
        const [left, right] = [this.outside(dax.left, place), this.outside(dax.right, place)]
        // the average of nothing counts as 0 in a sum there, and makes the whole one nothing here
        if ((dax.op === '+' || dax.op === '-') && !(isSum(left) && isSum(right))) this.notes.add('empty_is_zero')
        return math(dax.op, left, right)
      }
      case 'vars': return this.outside(dax.result, { ...place, variables: this.withVars(dax, place) })
      case 'name': {
        const variable = place.variables.at(dax.name)
        if (!variable) throw this.model.tableOf(dax.name) === null ? new Untold('not_in_file', dax.name) : new Untold('list')
        return this.outside(variable.value, variable.place)
      }
      case 'column': return this.measure(dax, place)
      case 'call': return this.called(dax, place)
      case 'set': if (dax.rows.length === 1 && dax.rows[0]!.length === 1) return this.outside(dax.rows[0]![0]!, place); throw new Untold('list')
      default: throw new Untold('no_number')
    }
  }

  private withVars(dax: Extract<Dax, { is: 'vars' }>, place: Place): Scope {
    return dax.vars.reduce<Scope>((scope, { name, value }) => {
      const isIt = (wanted: string) => wanted.toLowerCase() === name.toLowerCase()
      const own = withVariables({ is: 'vars', vars: [{ name, value }], result: value }, scope)
      return { find: (wanted) => own.find(wanted), at: (wanted) => (isIt(wanted) ? { value, place: { filters: place.filters, variables: scope } } : scope.at(wanted)) }
    }, place.variables)
  }

  private measure(dax: Extract<Dax, { is: 'column' }>, place: Place): Expr {
    const table = dax.table === undefined ? null : this.model.tableOf(dax.table)
    if (table !== null && this.model.columnOf(table, dax.name)) throw new Untold('not_readable', `[${dax.name}] has another value in each row, and nothing says what to make of them`)
    const found = this.model.measureOf(dax.name)
    if (!found) throw new Untold('not_in_file', `[${dax.name}]`)
    if (this.begun.includes(found.name)) throw new Untold('circle', found.name)
    if (this.begun.length > 100) throw new Untold('too_large')
    this.begun.push(found.name)
    try { return this.outside(found.formula(), { filters: place.filters, variables: NOTHING }) } finally { this.begun.pop() }
  }

  private orZero(inside: Expr): Expr {
    if (!isSum(inside)) this.notes.add(hasDivision(inside) ? 'zero_instead' : 'empty_is_zero')
    return inside
  }

  private called(dax: Extract<Dax, { is: 'call' }>, place: Place): Expr {
    const { name, args } = dax
    const [first, second, third] = args
    const one = args.length === 1 ? first! : null
    const isColumn = one?.is === 'column'
    switch (name) {
      case 'SUM': if (isColumn) return this.sum(this.termsOf(one!, one!, place)); break
      case 'AVERAGE': if (isColumn) return this.average(this.termsOf(one!, one!, place), one!, place); break
      case 'MIN':
      case 'MAX': if (isColumn) return this.end(name, this.termsOf(one!, one!, place)); if (args.length === 2) throw new Untold('own_result'); break
      case 'MEDIAN': if (isColumn) return this.place('0.5', this.termsOf(one!, one!, place), name); break
      case 'PERCENTILE.INC': if (args.length === 2 && first!.is === 'column' && second!.is === 'number') return this.place(second!.text, this.termsOf(first!, first!, place), name); break
      case 'COUNT':
      case 'COUNTA': if (isColumn) { const table = this.tableIn(one!); return this.filled(one!, table, this.over(table, place), place) }; break
      case 'COUNTBLANK': if (isColumn) { const table = this.tableIn(one!); return count(all(this.over(table, place), this.rows(table, place).condition({ is: 'call', name: 'ISBLANK', args: [one!] })), this.idOf(table)) } break
      case 'DISTINCTCOUNT':
      case 'DISTINCTCOUNTNOBLANK': if (isColumn) return this.different(one as Extract<Dax, { is: 'column' }>, this.over(this.tableIn(one!), place), name === 'DISTINCTCOUNT', place); break
      case 'COUNTROWS': if (one) { const { table, when, different } = this.table(one, place); return different ? this.different(different, when, true, place) : count(when, this.idOf(table)) } break
      case 'SUMX':
      case 'AVERAGEX':
      case 'MINX':
      case 'MAXX':
      case 'COUNTX':
      case 'COUNTAX':
      case 'MEDIANX':
      case 'PERCENTILEX.INC': {
        if (args.length !== (name === 'PERCENTILEX.INC' ? 3 : 2) || (third && third.is !== 'number')) break
        const { table, when, different } = this.table(first!, place)
        // the values of a column one by one are another list than its rows
        if (different) throw new Untold('query_inside')
        this.noMeasure(second!, table)
        if (name === 'COUNTX' || name === 'COUNTAX') return this.filled(second!, table, when, place)
        const terms = this.rows(table, place).terms(second!, when)
        if (name === 'SUMX') return this.sum(terms, table)
        if (name === 'MEDIANX') return this.place('0.5', terms, name)
        if (third?.is === 'number') return this.place(third.text, terms, name)
        if (name === 'AVERAGEX') return this.average(terms, second!, place, table)
        return this.end(name === 'MINX' ? 'MIN' : 'MAX', terms)
      }
      case 'CALCULATE': if (first) return this.calculated(first, args.slice(1), place); break
      case 'DIVIDE': {
        if (args.length < 2 || args.length > 3) break
        const formula = math('/', this.outside(first!, place), this.outside(second!, place))
        if (third && third.is !== 'blank') { if (!isZero(third)) throw new Untold('own_result'); this.notes.add('zero_instead') }
        return formula
      }
      case 'ROUND': {
        if (args.length !== 2 || second!.is !== 'number') break
        this.notes.add('rounded', `${second!.text} places`)
        return this.outside(first!, place)
      }
      case 'COALESCE': if (args.length === 2 && isZero(second!)) return this.orZero(this.outside(first!, place)); break
      case 'IFERROR': {
        if (args.length !== 2 || (second!.is !== 'blank' && !isZero(second!))) break
        const inside = this.outside(first!, place)
        if (second!.is !== 'blank') this.notes.add('zero_instead')
        return inside
      }
      case 'INT':
      case 'CONVERT':
      case 'VALUE': throw new Untold('function', name)
      case 'VALUES':
      case 'DISTINCT': throw new Untold('chosen_filter')
    }
    const cases = casesOf(dax)
    if (cases) return this.chosen(cases, place)
    return refuseCall(dax)
  }

  /** `IF` outside of the rows decides by a result. Only the guard of a division says nothing of its own: `IF([b] = 0, BLANK(), [a] / [b])`. */
  private chosen({ when, otherwise }: NonNullable<ReturnType<typeof casesOf>>, place: Place): Expr {
    const [only, ...others] = when
    for (const { on } of when) this.lookFor(on, place)
    if (others.length > 0) throw new Untold('own_result')
    const { on, then } = only!
    const isNothing = (dax: Dax) => dax.is === 'blank' || isZero(dax)
    const guard = guardOf(on)
    const [value, instead] = guard?.isGone === true ? [otherwise, then] : [then, otherwise]
    if (!guard || !isNothing(instead) || isNothing(value)) throw new Untold('own_result')
    const [inside, guarded] = [this.outside(value, place), this.outside(guard.of, place)]
    if (same(inside, guarded)) return instead.is === 'blank' ? inside : this.orZero(inside)
    if (!dividesBy(inside, guarded)) throw new Untold('own_result')
    if (instead.is !== 'blank') this.notes.add('zero_instead')
    return inside
  }

  /** The reason that a person understands best stands in the condition: "depends on a filter that somebody chooses". */
  private lookFor(dax: Dax, place: Place): void {
    if (dax.is === 'call' && /^(?:SELECTEDVALUE|HASONEVALUE|HASONEFILTER|ISFILTERED|ISCROSSFILTERED|ISINSCOPE|VALUES|USERNAME|USERPRINCIPALNAME|SELECTEDMEASURE|ISSELECTEDMEASURE)$/.test(dax.name)) throw new Untold('chosen_filter')
    if (dax.is === 'name') { const variable = place.variables.at(dax.name); if (variable && !this.lookedIn.has(variable.value)) { this.lookedIn.add(variable.value); this.lookFor(variable.value, variable.place) } return }
    for (const value of Object.values(dax)) for (const part of Array.isArray(value) ? (value as unknown[]).flat() : [value]) if (typeof part === 'object' && part !== null && 'is' in part) this.lookFor(part as Dax, place)
  }

  private tableIn(dax: Dax): string {
    if (dax.is === 'column' && dax.table !== undefined) { const table = this.model.tableOf(dax.table); if (table !== null) return table }
    throw new Untold('not_in_file', dax.is === 'column' ? `${dax.table ?? ''}[${dax.name}]` : 'a table')
  }
  private idOf(table: string): string { return this.model.idOf(table) }
  /** The rows of a table under the filters, without the ones that the model does not load. */
  private over(table: string, place: Place): Expr {
    const { within, when, loadsPart } = this.model.rowsOf(table)
    if (loadsPart !== undefined) this.notes.add('loads_part', loadsPart)
    const loaded = this.rows(within, { filters: [], variables: NOTHING })
    return all(this.byLinks(table, this.when(place)), ...when.map((one) => loaded.condition(one)))
  }
  /** A filter on the day of a calendar reaches the rows over the link between them. */
  private byLinks(table: string, when: Expr): Expr {
    const own = new Map(columnsOf(when).flatMap((name) => { const link = this.model.linkTo(table, name); return link ? [[JSON.stringify([name.table, name.field]), link] as const] : [] }))
    if (own.size === 0) return when
    for (const { column: day, isByDay } of own.values()) {
      // a time that is not the first moment of a day finds no day there
      if (!isByDay && this.columns.kindOf(day) === 'moment') throw new Untold('time_of_day')
      this.notes.add('by_calendar', day.field)
    }
    return changed(when, (part) => { const name = columnName(part); const link = name && own.get(JSON.stringify([name.table, name.field])); return link ? column(link.column.table, link.column.field) : part })
  }

  private termsOf(dax: Dax, named: Dax, place: Place): Term[] { const table = this.tableIn(named); return this.rows(table, place).terms(dax, this.over(table, place)) }

  /** A measure inside of a row is worked out for this row alone. */
  private noMeasure(dax: Dax, table: string): void {
    if (dax.is === 'call' && (dax.name === 'CALCULATE' || dax.name === 'CALCULATETABLE')) throw new Untold('query_inside')
    if (dax.is === 'column' && (dax.table === undefined ? this.model.columnOf(table, dax.name) === null : this.model.columnOf(this.model.tableOf(dax.table) ?? '', dax.name) === null) && this.model.measureOf(dax.name)) throw new Untold('function', 'a measure for each row')
    for (const value of Object.values(dax)) for (const part of Array.isArray(value) ? (value as unknown[]).flat() : [value]) if (typeof part === 'object' && part !== null && 'is' in part) this.noMeasure(part as Dax, table)
  }

  private sum(terms: readonly Term[], table?: string): Expr {
    return terms.reduce<Expr>((whole, { sign, value, of, when }) => {
      if (isYes(when, false) || (of.length === 0 && isZeroValue(value))) return whole
      const part = of.length === 0 ? math('*', value, count(when, table === undefined ? '' : this.idOf(table))) : call('sum', value, ...(isYes(when, true) ? [] : [when]))
      return math(sign === 1 ? '+' : '-', whole, part)
    }, ZERO)
  }

  private average(terms: readonly Term[], dax: Dax, place: Place, table?: string): Expr {
    const [only, ...others] = terms
    if (!only) throw new Untold('no_number')
    if (others.length === 0 && only.of.length > 0) { const own = only.sign === 1 ? only.value : minus(only.value); return call('average', own, ...(isYes(only.when, true) ? [] : [only.when])) }
    const own = table ?? this.tableIn(dax)
    return math('/', this.sum(terms, own), count(this.rows(own, place).thereIn(terms), this.idOf(own)))
  }

  private end(name: 'MIN' | 'MAX', terms: readonly Term[]): Expr {
    const [only, ...others] = terms
    if (!only || others.length > 0) throw new Untold('changes_values', name)
    return call(name.toLowerCase(), only.sign === 1 ? only.value : minus(only.value), ...(isYes(only.when, true) ? [] : [only.when]))
  }

  /** Of all values the one in the middle, or the one below which nine of ten lie. */
  private place(share: string, terms: readonly Term[], name: string): Expr {
    const [only, ...others] = terms
    const at = shareOf(share)
    if (at === null) throw new Untold('function', name)
    if (!only || others.length > 0) throw new Untold('changes_values', name)
    return placeAmong(at, only.sign === 1 ? only.value : minus(only.value), only.when)
  }

  /** The rows in which a value is there. */
  private filled(dax: Dax, table: string, when: Expr, place: Place): Expr {
    return count(all(when, not(this.rows(table, place).condition({ is: 'call', name: 'ISBLANK', args: [dax] }))), this.idOf(table))
  }

  private different(dax: Extract<Dax, { is: 'column' }>, when: Expr, countsBlank: boolean, place: Place): Expr {
    const rows = this.rows(this.tableIn(dax), place)
    const found = rows.column(dax)
    if (found.formula) throw new Untold('changes_values', `[${dax.name}]`)
    // a whole number as a text is as different as before
    if (!(found.kind === 'text' && this.columns.kindOf(found.lies) === 'integer')) rows.kindOf(found)
    if (countsBlank && this.columns.canBeMissing(found.lies)) this.notes.add('blank_counts', found.lies.field)
    return differentIn(found.lies, when, this.columns, this.notes)
  }

  /** The rows over which a function goes. */
  private table(dax: Dax, place: Place): Rows {
    if (dax.is === 'name') {
      const variable = place.variables.at(dax.name)
      if (variable) return this.table(variable.value, variable.place)
      const table = this.model.tableOf(dax.name)
      if (table === null) throw new Untold('not_in_file', dax.name)
      return { table, when: this.over(table, place) }
    }
    if (dax.is === 'vars') return this.table(dax.result, { ...place, variables: this.withVars(dax, place) })
    if (dax.is !== 'call') throw new Untold('query_inside')
    const { name, args } = dax
    const [first, second] = args
    switch (name) {
      case 'FILTER': {
        if (!first || !second || args.length !== 2) break
        const { table, when, different } = this.table(first, place)
        this.noMeasureInFilter(second, table, place)
        return { table, when: all(when, this.rows(table, place).condition(second)), ...(different ? { different } : {}) }
      }
      case 'CALCULATETABLE': if (first) return this.table(first, this.changed(args.slice(1), place)); break
      case 'VALUES':
      case 'DISTINCT':
        if (first?.is === 'column') { const table = this.tableIn(first); if (name === 'VALUES' && this.model.rowsOf(table).isLookedUp) this.notes.add('blank_counts', first.name); return { table, when: this.over(table, place), different: first } }
        // the rows of a table with a key are all different
        if (first?.is === 'name' && name === 'VALUES') return this.table(first, place)
        break
      case 'KEEPFILTERS': if (first) return this.table(first, place)
    }
    return refuseCall(dax)
  }

  private noMeasureInFilter(dax: Dax, table: string, place: Place): void {
    this.lookFor(dax, place)
    this.noMeasure(dax, table)
  }

  private calculated(dax: Dax, filters: readonly Dax[], place: Place): Expr { return this.outside(dax, this.changed(filters, place)) }

  /** The filters of `CALCULATE`: each of them is worked out under the ones around it, and none sees the others. */
  private changed(args: readonly Dax[], place: Place): Place {
    const added: (Filter & { keeps: boolean })[] = args.map((arg) => this.filter(arg, place, false))
    let filters = [...place.filters]
    for (const { on, keeps } of added) {
      if (keeps || on === null) continue
      const isGone = ({ on: before }: Filter) => before !== null && [...before].every((name) => on.has(name))
      // a filter on a whole table stays for all columns but the one that gets another filter
      const touches = ({ on: before, names }: Filter) => { const all = before ?? names; return !all || [...all].some((name) => on.has(name)) }
      // a filter on two columns of which one gets another one
      if (filters.some((before) => touches(before) && !isGone(before))) throw new Untold('share_of_all')
      filters = filters.filter((before) => !isGone(before))
    }
    return { filters: [...filters, ...added.map(({ keeps: _, ...filter }) => filter)], variables: place.variables }
  }

  private filter(dax: Dax, place: Place, keeps: boolean): Filter & { keeps: boolean } {
    if (dax.is === 'name') {
      const variable = place.variables.at(dax.name)
      if (variable && isTable(variable.value)) return this.filter(variable.value, variable.place, keeps)
      if (!variable && this.model.tableOf(dax.name) !== null) return { on: null, names: new Set(), when: yes(true), keeps: true }
    }
    if (dax.is === 'call' && dax.name === 'KEEPFILTERS' && dax.args.length === 1) return this.filter(dax.args[0]!, place, true)
    if (dax.is === 'call' && dax.name === 'TREATAS' && dax.args.length === 2 && dax.args[0]!.is === 'set') return this.filter({ is: 'in', of: [dax.args[1]!], list: dax.args[0]! }, place, keeps)
    if (dax.is === 'call' && dax.name === 'FILTER' && dax.args.length === 2) {
      const [of, condition] = dax.args as [Dax, Dax]
      // FILTER(ALL(Sales[State]), …) is the long form of a filter on a column
      if (of.is === 'call' && /^(?:ALL|REMOVEFILTERS)$/.test(of.name) && of.args.length > 0 && of.args.every((arg) => arg.is === 'column')) {
        const names = new Set(of.args.map((arg) => this.nameOf(arg as Extract<Dax, { is: 'column' }>)))
        if ([...this.columnsIn(condition, place)].some((name) => !names.has(name))) throw new Untold('share_of_all')
        return this.filter(condition, place, keeps)
      }
      const rows = this.table(dax, { ...place, filters: [] })
      const on = rows.different ? new Set([this.nameOf(rows.different)]) : null
      return { on, names: this.namesIn(dax, place), when: rows.when, keeps: true }
    }
    if (dax.is === 'call' && !/^(?:AND|OR|NOT|ISBLANK|CONTAINSSTRING|CONTAINSSTRINGEXACT|IF|SWITCH)$/.test(dax.name)) {
      if (isTable(dax)) { const rows = this.table(dax, { ...place, filters: [] }); return { on: rows.different ? new Set([this.nameOf(rows.different)]) : null, names: this.namesIn(dax, place), when: rows.when, keeps: true } }
      refuseCall(dax)
    }
    this.lookFor(dax, place)
    const on = this.columnsIn(dax, place)
    if (on.size === 0) throw new Untold('not_readable', 'a filter without a column')
    if (!keeps) for (const name of on) this.notes.add('replaces_filter', name.split('|')[1]!)
    return { on, when: this.rows(null, place).condition(dax), keeps }
  }

  private nameOf(dax: Extract<Dax, { is: 'column' }>): string {
    const table = this.tableIn(dax)
    const found = this.model.columnOf(table, dax.name)
    if (!found) throw this.model.measureOf(dax.name) ? new Untold('own_result') : new Untold('not_in_file', `${table}[${dax.name}]`)
    return `${found.table}|${found.name}`
  }
  /** Every column that a table with its conditions names. Null when a part of it stands in a variable. */
  private namesIn(dax: Dax, place: Place): ReadonlySet<string> | null {
    const isHidden = (part: Dax): boolean => (part.is === 'name' && place.variables.at(part.name) !== null && isTable(place.variables.at(part.name)!.value)) || Object.values(part).some((value) => (Array.isArray(value) ? (value as unknown[]).flat() : [value]).some((one) => typeof one === 'object' && one !== null && 'is' in one && isHidden(one as Dax)))
    return isHidden(dax) ? null : this.columnsIn(dax, place)
  }
  private columnsIn(dax: Dax, place: Place, into = new Set<string>()): Set<string> {
    if (dax.is === 'column') {
      if (dax.table === undefined && this.model.measureOf(dax.name)) throw new Untold('own_result')
      into.add(this.nameOf(dax))
    }
    for (const value of Object.values(dax)) for (const part of Array.isArray(value) ? (value as unknown[]).flat() : [value]) if (typeof part === 'object' && part !== null && 'is' in part) this.columnsIn(part as Dax, place, into)
    return into
  }
}

const isZero = (dax: Dax): boolean => dax.is === 'number' && Number(dax.text) === 0
const isZeroValue = (expr: Expr): boolean => expr.kind === 'literal' && Number(expr.value) === 0

/** `[b] = 0`, `ISBLANK([b])` and `[b] <> 0`: a condition that only asks whether there is something. */
function guardOf(dax: Dax): { of: Dax; isGone: boolean } | null {
  if (dax.is === 'not') { const inside = guardOf(dax.of); return inside && { ...inside, isGone: !inside.isGone } }
  if (dax.is === 'call' && dax.name === 'ISBLANK' && dax.args.length === 1) return { of: dax.args[0]!, isGone: true }
  if (dax.is === 'compare' && (dax.op === '==' || dax.op === '!=') && (isZero(dax.right) || dax.right.is === 'blank')) return { of: dax.left, isGone: dax.op === '==' }
  return null
}
const dividesBy = (formula: Expr, by: Expr): boolean => formula.kind === 'math' ? (formula.op === '/' && same(formula.right, by)) || (formula.op !== '/' && (dividesBy(formula.left, by) || dividesBy(formula.right, by))) || (formula.op === '/' && dividesBy(formula.left, by)) : formula.kind === 'minus' && dividesBy(formula.of, by)
