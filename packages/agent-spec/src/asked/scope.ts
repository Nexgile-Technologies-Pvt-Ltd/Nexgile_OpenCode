/** The names of a query: which table, column or number each of them is. A name that is two things is a question back, and never a guess. */
import { closest } from '../expr/problem.ts'
import type { Expr, MathOp, Spot } from '../expr/tree.ts'
import { isNever, isOpenUnit, type MadeTwice, madeTwice, mixedTax, mixedUnit, type RateAt, rateOf, rightsOf, sayMadeTwice, type TaxOf, type TaxSaid, type UnitOf, type UnitSide, unsaidTax, unsaidUnit } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { ColumnRight } from '../schema/questions.ts'
import { sameWord } from '../schema/questions.ts'
import { type CommonKey, namesOfKey } from './things.ts'
import { openColumns, queryName, type Askable, type AskableAcross, type AskableLink, type AskableNumber, type AskableTable } from './askable.ts'
import type { CheckedTable } from './check.ts'
import { TODAY } from './days.ts'
import { namesElsewhere, sayNames } from './names.ts'
import type { AskedTableName } from './parse.ts'
import { QueryError } from './problem.ts'
import { howToChoose } from './units.ts'
import { whomItCounts } from './whom.ts'

export interface UsedTable {
  /** Its name in the query that the program writes. Nothing that the model wrote stands there. */
  as: string
  /** What the model calls it. */
  called: string
  table: AskableTable
  isOptional: boolean
  /** It came along with a column that stands in front of it (`beside.ts`), so a name alone is never one of its columns. */
  isBeside?: true
}
export interface UsedColumn {
  used: UsedTable
  name: string
  field: ObjectField
  /** `t0.region`, as it stands in the trees. */
  path: string
}
export interface JoinedBy {
  link: AskableLink
  /** Of the new table and of the one before, in this order. */
  pairs: Array<readonly [own: string, other: string]>
  /** The one before. */
  other: UsedTable
  isManyOwn: boolean
  isManyOther: boolean
  /** Of a thing: what the two sides have in common. */
  keys?: { own: CommonKey; other: CommonKey }
  /** Who refers to the other side should find it there: the order its customer, and not the customer an order. */
  finds: 'own' | 'other'
}
/** What a question over several sources has to know of a link beside its columns. */
export const partnerOf = ({ isAcross }: Pick<Askable, 'isAcross'>, { link, finds }: JoinedBy): Pick<NonNullable<CheckedTable['on']>, 'finds' | 'link' | 'missing'> => (isAcross ? { finds, link: link.id, ...(link.missing && { missing: link.missing }) } : {})

/** No question of a person goes over more links than these. */
export const MOST_STEPS = 4
const wordOf = (text: string): string => sameWord(text).replace(/[\s-]+/g, '_')
const listOf = (names: readonly string[], most = 40): string => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '))
const fail = (code: ConstructorParameters<typeof QueryError>[0], message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }

/** What a name can be, the exact one first, and the other words that people use after it. */
export function found<T>(name: string, all: readonly T[], ways: ReadonlyArray<(one: T) => readonly string[]>): T[] {
  const wanted = wordOf(name)
  for (const way of ways) {
    const hits = all.filter((one) => way(one).some((word) => wordOf(word) === wanted))
    if (hits.length > 0) return hits
  }
  return []
}

/** Whether a thing brings this table together with others. */
const isPartOf = (table: AskableTable, { thing }: AskableTable): boolean => thing?.parts.some((part) => part.table.id === table.id) ?? false

export class Scope {
  readonly used: UsedTable[] = []
  readonly joins = new Map<UsedTable, JoinedBy>()
  readonly askable: Askable
  /** Nobody reads the lines, and only how many there are is wanted: there a line may also stand for a number of a customer, which the map lets nobody group by because each has a line of its own. */
  isCounted = false
  /** Of what was worked out of two numbers, and only of one the map says whether the tax is in it, or in what it is counted. */
  readonly unsaid = new Set<string>()
  /** One number may be worked out of all lines, behind FROM. */
  mayWorkOn = false
  /** So many tables of the query have a name already. */
  private readonly before: number

  constructor(askable: Askable, before = 0) {
    this.askable = askable
    this.before = before
  }

  /** What comes out of two amounts, or a sentence about one with the tax in it and one without. */
  tax(op: MathOp | 'compare', a: TaxOf | null, b: TaxOf | null, spot: Spot, isRate = false): TaxOf | null {
    const { tax, wrong, unsaid } = mixedTax(op, a, b, isRate)
    if (wrong !== undefined) return fail('wrong_tax', `${wrong} ${this.sameTax(a!, b!)}`, spot)
    if (unsaid) this.unsaid.add(unsaidTax(unsaid))
    return tax
  }
  /** The exchange rates among the columns of the tables that stand here. */
  readonly ratesAt: RateAt = ([path = '']) => {
    const dot = path.indexOf('.')
    const [used, name] = [this.used.find(({ as }) => as === path.slice(0, dot)), path.slice(dot + 1)]
    const rate = used && Object.hasOwn(used.table.fields, name) ? rateOf(used.table.fields[name]!, used.table.fields) : null
    return rate && { rate, beside: (holder) => [`${used!.as}.${holder}`] }
  }

  /** `budget * 100`, of which only what stands around it says whether that is a percentage. */
  private doubtful: MadeTwice[] = []
  /** What comes in full is not made out of cents once more. */
  inFull<Of extends Expr>(expr: Of): Of {
    const all = madeTwice(expr, ([path]) => {
      const dot = path!.indexOf('.')
      const [used, name] = [this.used.find(({ as }) => as === path!.slice(0, dot)), path!.slice(dot + 1)]
      return used && Object.hasOwn(used.table.fields, name) ? { field: used.table.fields[name]!, name } : null
    })
    // what is found in the whole of it goes before what was found in its parts
    this.doubtful = [...this.doubtful.filter(({ from, to }) => from < expr.from || to > expr.to), ...all.filter(({ canBeShare }) => canBeShare)]
    const twice = all.find(({ canBeShare }) => !canBeShare)
    return twice ? fail('made_twice', sayMadeTwice(twice), twice) : expr
  }
  /** Behind everything that was written: what was no percentage. */
  allInFull(): void { for (const twice of this.doubtful) fail('made_twice', sayMadeTwice(twice), twice) }
  /** In what the result of two numbers is counted, or a sentence about kilograms and pieces. `isOneRow`: both stand in one row. */
  unit(op: MathOp | 'compare', left: UnitSide, right: UnitSide, spot: Spot, isOneRow: boolean): UnitOf | null {
    const { unit, wrong, unsaid } = mixedUnit(op, left, right)
    const open = [left.unit, right.unit].find(isOpenUnit)
    if (wrong !== undefined) return fail('wrong_unit', `${wrong} ${open ? howToChoose(this.used, open.holder, isOneRow) : 'Show both beside each other, each in a column of its own.'}`, spot)
    if (unsaid) this.unsaid.add(unsaidUnit(unsaid))
    return unit
  }
  /** What the map has of the other kind, in place of each of the two. */
  private sameTax(a: TaxOf, b: TaxOf): string {
    const { numbers, overThings } = this.askable
    const has = (one: TaxOf, tax: TaxSaid | null): string[] => {
      const used = this.used.filter(({ as, table }) => one.of.split(' ').some((of) => of === as || of === table.id))
      return [
        ...[...numbers, ...(overThings?.numbers ?? []).filter(({ number }) => number !== null)].filter((other) => ('number' in other ? other.number!.tax : other.tax) === tax && (other.table === null || used.length === 0 || used.some(({ table }) => table.id === other.table))).map(({ name }) => name),
        ...used.flatMap(({ called, table }) => Object.entries(table.fields).filter(([, field]) => field.type === 'string' && field.tax === tax && rightsOf(field).includes('add_up')).map(([name]) => `${called}.${name}`)),
      ]
    }
    const ways = ([[a, b.tax], [b, a.tax]] as const).flatMap(([one, tax]) => { const all = tax === null || tax === 'alone' ? [] : has(one, tax); return all.length === 0 ? [] : [`${listOf(all, 4)} in place of "${one.called}"`] })
    return ways.length > 0 ? `Take two of one kind: ${ways.join(', or ')}.` : 'The map has no other amount for one of them. Show both beside each other, each in a column of its own, and say that one has the tax in it.'
  }

  tableNamed({ name, from, to }: Pick<AskedTableName, 'name'> & Spot): AskableTable {
    const { tables } = this.askable
    const hits = found(name, tables, [(one) => [one.name, one.id], (one) => [one.title, ...one.also]])
    if (hits.length === 1) return hits[0]!
    if (hits.length > 1) fail('two_meanings', `"${name}" can be ${hits.map((one) => one.name).join(' or ')}. Say which one.`, { from, to })
    const near = closest(name, tables.map((one) => one.name))
    return fail('unknown_table', `There is no table "${name}". ${near === null ? '' : `Did you mean ${near}? `}The tables are ${listOf(tables.map((one) => one.name))}.`, { from, to })
  }

  add(asked: AskedTableName & { isBeside?: true }, isOptional = false): UsedTable {
    const table = this.tableNamed(asked)
    const called = asked.as ?? asked.name
    if (this.used.some((one) => wordOf(one.called) === wordOf(called))) fail('two_meanings', `Two tables are called "${called}" here. Give each of them a name of its own: FROM ${table.name} AS a.`, asked)
    if (table.seen === null) fail('no_rows', `The person who asks may see no row of "${table.name}". Say so, and do not look for another way.`, asked)
    const used: UsedTable = { as: `t${this.before + this.used.length}`, called, table, isOptional, ...(asked.isBeside && { isBeside: true }) }
    this.used.push(used)
    return used
  }

  /** The link along which the new table belongs to one before it. `pairs`: what stands in ON, as columns that are equal. */
  link(own: UsedTable, pairs: ReadonlyArray<readonly [UsedColumn, UsedColumn]> | null, spot: Spot): JoinedBy {
    const others = this.used.filter((one) => one !== own)
    const ways = others.flatMap((other) => this.askable.links.flatMap((link): JoinedBy[] => {
      const sides = [[link.from, link.to, true], [link.to, link.from, false]] as const
      return sides.flatMap(([mine, theirs, isFrom]): JoinedBy[] => {
        if (mine.table !== own.table.id || theirs.table !== other.table.id) return []
        const [isManyFrom, isManyTo] = [link.many === 'from' || link.many === 'both', link.many === 'to' || link.many === 'both']
        return [{ link, other, pairs: mine.fields.map((field, at) => [field, theirs.fields[at]!] as const), isManyOwn: isFrom ? isManyFrom : isManyTo, isManyOther: isFrom ? isManyTo : isManyFrom, finds: isFrom === (link.many === 'to') ? 'own' : 'other', ...(link.keys && { keys: isFrom ? { own: link.keys.from, other: link.keys.to } : { own: link.keys.to, other: link.keys.from } }) }]
      })
    }))
    const written = (way: JoinedBy) => way.pairs.map(([mine, theirs]) => `${own.called}.${mine} = ${way.other.called}.${theirs}`).join(' AND ')
    // of a thing that several sources have, the number in any of them names it
    const named = ({ table }: UsedTable, names: readonly string[]): Array<readonly string[]> => {
      const all = table.thing ? [table.key, ...namesOfKey(table)].filter((other) => other.length === names.length) : []
      return all.some((other) => other.every((name, at) => name === names[at])) ? [names, ...all] : [names]
    }
    const fitting = pairs === null ? ways : ways.filter((way) => way.pairs.length === pairs.length
      && named(own, way.pairs.map(([mine]) => mine)).some((mine) => named(way.other, way.pairs.map(([, theirs]) => theirs)).some((theirs) => mine.every((name, at) => pairs.some((pair) => {
        const [a, b] = pair[0].used === own ? pair : [pair[1], pair[0]]
        return a.used === own && a.name === name && b.used === way.other && b.name === theirs[at]
      })))))
    if (fitting.length === 1 || (fitting.length > 1 && pairs !== null)) {
      const way = fitting[0]!
      for (const [used, name] of way.pairs.flatMap(([mine, theirs]) => [[own, mine], [way.other, theirs]] as const)) {
        if (!rightsOf(used.table.fields[name]).includes('join')) fail('not_allowed', `Tables may not be brought together by ${used.called}.${name}: its table does not say "join" for it.`, spot)
      }
      return way
    }
    for (const { table, called } of others) {
      const [whole, part] = isPartOf(own.table, table) ? [table.name, own.called] : isPartOf(table, own.table) ? [own.table.name, called] : []
      if (whole !== undefined) return fail('unknown_link', `${whole} is made of ${part} and other tables, so a row of ${whole} has the columns of ${part} already. Leave ${part} out, and take its columns from ${whole}.${pairs === null || ways.length === 0 ? '' : ` To look for rows of ${part} that belong to no ${whole}, write NOT EXISTS with ${written(ways[0]!)}.`}`, spot)
    }
    if (fitting.length > 1) return fail('two_meanings', `There are several links between these tables. Say which one is meant with ON: ${fitting.map(written).join(', or ')}.`, spot)
    const known = ways.length > 0 ? `Known is ${[...new Set(ways.map(written))].join(', or ')}.` : `${own.table.name} has a link to ${listOf(this.partnersOf(own.table)) || 'no other table'}.`
    return fail('unknown_link', `No link of the map brings ${own.called} together with ${others.map((one) => one.called).join(' or ')} in this way. ${pairs === null ? known : (this.between(pairs) ?? known)}`, spot)
  }
  /** `claim.order_ref = parcel.order_no`: each of them names the order, and the map has a link from both to it, but none from one to the other. */
  private between(pairs: ReadonlyArray<readonly [UsedColumn, UsedColumn]>): string | null {
    const [pair, ...more] = pairs
    if (!pair || more.length > 0) return null
    const leadsTo = ({ used, name }: UsedColumn) => this.askable.links.flatMap(({ from, to, when }) => (when !== null ? [] : [[from, to], [to, from]] as const).flatMap(([mine, theirs]) => (mine.table === used.table.id && mine.fields.length === 1 && mine.fields[0] === name ? [{ table: theirs.table, field: theirs.fields[0]! }] : [])))
    const [one, other] = pair.map(leadsTo) as [ReturnType<typeof leadsTo>, ReturnType<typeof leadsTo>]
    const all = one.filter(({ table, field }) => other.some((to) => to.table === table && to.field === field)).flatMap(({ table: id, field }) => this.askable.tables.filter((table) => table.id === id && table.seen !== null).map((table) => ({ table, field })))
    // the customer, and not the table of one source that is a part of it
    const both = all.find(({ table }) => table.thing) ?? all[0]
    if (!both) return null
    const { table } = both
    if (pair[0].used.table === pair[1].used.table) {
      const { name, called } = { name: pair[0].used.table.name, called: pair[0].used.called }
      return `Both are rows of ${name}, and no link leads from one of them to another. Begin with what both lead to: FROM ${table.name}, with one EXISTS for each of them: EXISTS (SELECT 1 FROM ${name}${called === name ? '' : ` ${called}`} WHERE ${called}.${pair[0].name} = ${table.name}.${both.field} AND …).`
    }
    const [mine, theirs] = pair.map(({ used, name }) => `${used.called}.${name}`) as [string, string]
    const here = this.used.find((used) => used.table === table)?.called
    return `Both lead to ${table.name}. ${here === undefined ? `Bring it in between: JOIN ${table.name} ON ${table.name}.${both.field} = ${mine}, and then ${table.name}.${both.field} = ${theirs}` : `Write ${here}.${both.field} = ${mine} and ${here}.${both.field} = ${theirs}`} in place of ${mine} = ${theirs}.`
  }
  private partnersOf(table: AskableTable): string[] {
    return [...new Set(this.askable.links.flatMap(({ from, to }) => (from.table === table.id ? [to.table] : to.table === table.id ? [from.table] : [])))].map(queryName)
  }

  /** The tables that stand inside of EXISTS, by what they are called there. */
  readonly inside = new Map<string, string>()
  /** Those that the query names itself: a column without a table in front of it is one of these. */
  get named(): UsedTable[] { return this.used.filter(({ isBeside }) => isBeside !== true) }

  private usedIfAny(name: string): UsedTable | undefined {
    const wanted = wordOf(name)
    return this.used.find((one) => wordOf(one.called) === wanted) ?? this.only(this.used.filter((one) => [one.table.name, one.table.title, ...one.table.also].some((word) => wordOf(word) === wanted)))
  }
  /** Whether a table of this query has this name there. Behind `FROM order a` that is "a", and "order" is the one around it, if there is one. */
  isCalled(name: string): boolean { return this.used.some((one) => wordOf(one.called) === wordOf(name)) }
  /** Whether this name, with its table in front or not, is one of this query. */
  has(table: string | null, name: string): boolean {
    return table === null ? this.columnsNamed(name, this.named).length > 0 : this.usedIfAny(table) !== undefined
  }
  usedNamed(name: string, spot: Spot): UsedTable {
    const inside = this.inside.get(wordOf(name))
    if (inside !== undefined && !this.usedIfAny(name)) fail('unknown_table', `"${name}" stands inside of EXISTS alone, where its rows only choose, and nothing outside can name it. For a count, a sum or an average of them, as in HAVING avg(${name}.…) < 3, bring ${inside} in with JOIN and leave the EXISTS out.`, spot)
    return this.usedIfAny(name) ?? fail('unknown_table', `"${name}" is no table of this query. It has ${this.used.map((one) => one.called).join(', ')}.${this.askable.tables.some((one) => wordOf(one.name) === wordOf(name)) ? ` Bring ${name} in with JOIN.` : ''}`, spot)
  }
  private only<T>(all: readonly T[]): T | undefined {
    return all.length === 1 ? all[0] : undefined
  }

  /** The columns that a name can be. More than one: they stand in several tables. */
  private columnsNamed(name: string, tables: readonly UsedTable[]): UsedColumn[] {
    const all = tables.flatMap((used) => Object.entries(used.table.fields).map(([id, field]): UsedColumn => ({ used, name: id, field, path: `${used.as}.${id}` })))
    const exact = all.filter((one) => one.name === name)
    return exact.length > 0 ? exact : found(name, all, [(one) => [one.name], (one) => (isNever(one.field) ? [] : [one.field.title ?? one.name, ...(one.field.also ?? [])])])
  }

  /** Null: no column has this name. */
  columnIfAny(table: string | null, name: string, spot: Spot): UsedColumn | null {
    const hits = this.columnsNamed(name, table === null ? this.named : [this.usedNamed(table, spot)])
    if (hits.length > 1) fail('two_meanings', `"${name}" can be ${hits.map((one) => `${one.used.called}.${one.name}`).join(' or ')}. Write the table in front of it.`, spot)
    const [hit] = hits
    // the sentence says nothing that the list of the columns does not say
    if (hit && isNever(hit.field)) fail('not_allowed', `No question may touch "${hit.name}", in no form. Ask without it, or say that this cannot be answered.`, spot)
    return hit ?? null
  }

  /** `how`: what was to be made of it, for the way that is shown when it is no column. */
  column(table: string | null, name: string, spot: Spot & { isQuoted?: boolean }, how = 'max'): UsedColumn {
    const hit = this.columnIfAny(table, name, spot)
    if (hit) return hit
    const number = this.numberInPlace(table, name, spot)
    const each = this.mayWorkOn && number ? outOfEach(this.askable, number.id, how) : ''
    if (number) return fail('not_allowed', `"${number.name}" is a number of the company and no column: it is worked out over the rows already. Write it alone, as in SELECT ${number.name}${number.table === null ? '' : ` FROM ${queryName(number.table)}`}, and never inside of sum() or another function. It is worked out for each line of GROUP BY, as in GROUP BY name HAVING ${number.name} > 1000. A condition over it stands in HAVING.${each === '' ? '' : ` One number out of each of them: ${each}, with the WHERE inside.`}${this.whom(number)}`, spot)
    const tables = table === null ? this.named : [this.usedNamed(table, spot)]
    const near = closest(name, tables.flatMap((one) => openColumns(one.table)))
    const elsewhere = this.askable.tables.filter((one) => !tables.some((used) => used.table === one) && openColumns(one).some((column) => wordOf(column) === wordOf(name)))
    return fail('unknown_field', [
      `There is no column "${name}" in ${tables.map((one) => one.called).join(' or ')}.${spot.isQuoted ? ' A text stands in single quotes, and a name in double ones.' : ''}${TODAY.has(wordOf(name)) ? ' The day of today is today().' : ''}`,
      ...(near === null ? [] : [`Did you mean ${near}?`]),
      ...(elsewhere.length > 0 ? [`There is ${elsewhere.map((one) => `${one.name}.${name}`).join(' and ')}.`] : []),
      ...(tables.some(({ called }) => wordOf(called) === wordOf(name)) ? [`${name} is the table here, and no column of it.`] : this.withItsTable(name, tables, elsewhere)),
      ...elsewhere.flatMap((whole) => tables.filter(({ table }) => isPartOf(table, whole)).map(({ called }) => `${whole.name} is made of ${called} and other tables: ask ${whole.name} in place of ${called}.`)),
      ...tables.map((one) => `${one.called} has ${listOf(openColumns(one.table))}.`),
    ].join(' '), spot)
  }

  /** `region` of a query over product groups: a small model writes the same again and again until it hears that the name of the table is all that is missing (`ways.ts` brings along those between). */
  private withItsTable(name: string, used: readonly UsedTable[], elsewhere: readonly AskableTable[]): string[] {
    const near = new Set(used.map(({ table }) => table.id))
    for (let step = 0; step < MOST_STEPS; step++) for (const { from, to } of this.askable.links.filter((one) => near.has(one.from.table) !== near.has(one.to.table))) { near.add(from.table); near.add(to.table) }
    const linked = elsewhere.filter(({ id }) => near.has(id))
    const one = linked.find(({ thing }) => thing !== undefined) ?? linked[0]
    return one === undefined ? [] : [`Write it with its table, such as ${one.name}.${name}, everywhere in the query. The tables between are brought along.`]
  }
  /** For whoever writes the number in the place of those that it counts. */
  private whom(number: AskableNumber | AskableAcross): string {
    // inside of EXISTS there is no place for another one
    const those = this.before > 0 ? null : whomItCounts(this.askable, number, this.used.map(({ table }) => table))
    return those === null ? '' : ` To take only those ${those.isThem ? 'that it counts' : 'for whom it is not 0'}, write this condition in WHERE in its place${this.used.some(({ table }) => table === those.whom) ? '' : `, with ${those.whom.name} in FROM or JOIN`}: ${those.condition}.`
  }
  numberNamed(name: string): AskableNumber | null {
    const hits = found(name, this.askable.numbers, [(one) => [one.name, one.id], (one) => [one.title, ...one.also]])
    return hits.length === 1 ? hits[0]! : null
  }

  /** A number that stands where a column has to: `turnover`, and `customer.turnover` for one that belongs to this table. */
  numberInPlace(table: string | null, name: string, spot: Spot): AskableNumber | AskableAcross | null {
    const number = this.numberNamed(name) ?? this.acrossNamed(name)
    return number !== null && (table === null || this.usedNamed(table, spot).table.id === number.table) ? number : null
  }

  /** One that is made of several sources. */
  acrossNamed(name: string): AskableAcross | null {
    const hits = found(name, this.askable.overThings?.numbers ?? [], [(one) => [one.name, one.id], (one) => [one.title, ...one.also]])
    return hits.length === 1 ? hits[0]! : null
  }

  /** A line for each month, quarter or weekday. Whoever may see each day may see how many there are of them in a month too; a day that belongs to a person needs the right to group. */
  mayByTime(column: UsedColumn, spot: Spot): UsedColumn {
    return column.field.personal !== true && rightsOf(column.field).includes('show') ? column : this.may(column, 'group', spot)
  }

  may(column: UsedColumn, right: ColumnRight, spot: Spot): UsedColumn {
    const rights = rightsOf(column.field)
    if (rights.includes(right) || (right === 'group' && this.isCounted && rights.includes('show'))) return column
    const { name } = column
    const can = rights.map((one) => CAN[one]).join(' and ')
    const what = { show: `The single values of "${name}" may not be shown`, group: `Nothing may be grouped by "${name}"`, add_up: `"${name}" may not be added up: a sum of it means nothing`, join: `Tables may not be brought together by "${name}"` }[right]
    return fail('not_allowed', `${what}. It may only ${can}.${right === 'group' ? this.insteadOf(column) : right === 'add_up' && hasAverage(this.askable, column.used.table, name) ? ` It has an average: avg(${name}).` : ''}${right === 'group' && isOfTime(column.field) && column.field.personal !== true && rights.includes('show') ? ` A line for each month of it is possible: GROUP BY date_trunc('month', ${column.used.called}.${name}), also day, week, quarter and year.` : right === 'group' && this.mayWorkOn && rights.includes('show') ? ` For one number out of all of them it may: SELECT max(turnover) FROM (SELECT ${column.used.called}.${name}, turnover FROM … GROUP BY ${column.used.called}.${name}), also avg, median and count(*).` : ''}`, spot)
  }

  /** The average of a column: whoever may see each price may see the average price too, although a sum of prices means nothing (#2534). */
  mayAverage(column: UsedColumn, spot: Spot): void {
    if (hasAverage(this.askable, column.used.table, column.name)) return
    const rights = rightsOf(column.field)
    if (rights.includes('show') && !rights.includes('add_up')) fail('not_allowed', `There is no average of "${column.name}": it only says which row that is.`, spot)
    this.may(column, 'add_up', spot)
  }

  /** A model that hears only that it may not group by the number of a customer gives up. The name of the customer stands beside that number, or in the table to which it leads. */
  private insteadOf({ used, name }: UsedColumn): string {
    const groups = (table: AskableTable, called: string): string => listOf(openColumns(table).filter((one) => rightsOf(table.fields[one]).includes('group')).map((one) => `${called}.${one}`))
    const isKeyOf = (table: AskableTable, fields: readonly string[]): boolean => table.key.length === 1 && fields.length === 1 && fields[0] === table.key[0]
    const names = namesElsewhere(this.askable, used.table, name)
    if (names) return ` Write ${sayNames(names, used.called, name)}`
    if (isKeyOf(used.table, [name])) return groups(used.table, used.called) === '' ? '' : ` Group by another column of it: ${groups(used.table, used.called)}.`
    const ways = this.askable.links.flatMap(({ from, to }) => ([[from, to], [to, from]] as const).flatMap(([mine, theirs]) => {
      const table = mine.table === used.table.id && mine.fields.length === 1 && mine.fields[0] === name ? this.askable.tables.find(({ id }) => id === theirs.table) : undefined
      return table === undefined || !isKeyOf(table, theirs.fields) || groups(table, table.name) === '' ? [] : [`JOIN ${table.name} ON ${used.called}.${name} = ${table.name}.${theirs.fields[0]!}, and group by ${groups(table, table.name)}`]
    }))
    if (ways.length > 0) return ` Write ${ways.join('; or ')}.`
    const field = used.table.fields[name]!
    // the limit of a customer, beside what they owe: the same in all rows of a group
    return field.type === 'integer' || (field.type === 'string' && field.format === 'decimal') ? ` Leave it out of GROUP BY. When all rows of a group have the same one, write max(${used.called}.${name}), also in HAVING.` : ''
  }
}

const isOfTime = (field: ObjectField): boolean => field.type === 'string' && (field.format === 'date' || field.format === 'date-time')

/** Whether a column that may be shown has an average that means something. A number that says which row it is, or leads to another table, has none. */
export function hasAverage({ links }: Pick<Askable, 'links'>, table: AskableTable, name: string): boolean {
  const isOfLink = links.some(({ from, to }) => [from, to].some((side) => side.table === table.id && side.fields.includes(name)))
  return rightsOf(table.fields[name]).includes('show') && !table.key.includes(name) && !isOfLink
}

/** One number out of each order, by the key of the table to which a number of the company belongs. Empty: the table has no key of one column, or nobody may see it. */
export function outOfEach({ tables, overThings, numbers }: Askable, number: string, how: string): string {
  const known = overThings?.numbers.find(({ id }) => id === number) ?? numbers.find(({ id }) => id === number)
  const table = known && tables.find(({ id }) => id === known.table)
  const key = table?.key.length === 1 ? table.key[0]! : null
  if (!table || key === null || !['show', 'group'].some((right) => (rightsOf(table.fields[key]!) as readonly string[]).includes(right))) return ''
  return `SELECT ${how}(${known.name}) FROM (SELECT ${key}, ${known.name} FROM ${table.name} GROUP BY ${key})`
}

const CAN: Readonly<Record<ColumnRight, string>> = { show: 'be shown', group: 'group the rows', add_up: 'be added up', join: 'join two tables' }
export const refTo = (column: UsedColumn, { from, to }: Spot): Expr => ({ kind: 'reference', reference: { root: 'row', path: [column.path] }, from, to })
export { listOf, wordOf }
