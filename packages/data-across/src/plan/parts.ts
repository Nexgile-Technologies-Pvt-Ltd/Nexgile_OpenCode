/**
 * What goes down into a source, and what is left for the last step. The result is always the one that the last step alone would have: it stays the question as it was asked, over the rows that
 * the sources give, and only what is certainly the same is done in a source.
 *
 * - **Conditions** about the rows of one source: that source looks at them, as it does for a question to it alone.
 * - **Groups and sums.** When the answer has groups, one part can give sums in place of rows: grouped by everything that the last step still needs of it, above all by the keys. All rows of such a
 *   group have the same partners, so a sum of the sums is the sum. That holds for `sum`, `count`, `min` and `max`. An average goes as a sum and a count. Different values are counted at the end,
 *   and so they are a group here. Only one part does so, because two of them would count the rows of each other.
 * - **Nothing else.** An order and a limit stay, except for the first lines of a list that no other part can make shorter.
 */
import { isChangedAmount } from '@nexgile/agent-ontology/questions'
import type { CheckedChoice, CheckedColumn, CheckedKey, CheckedQuestion, CheckedTable, CommonKey, DayPart, PairedBy } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf, columnsIn, type Columns, keptOf, RATE_IN_ROW, rightsOf } from '@nexgile/agent-spec/meanings'
import type { KeyReading } from '@nexgile/agent-spec/schema'
import { isAlone, isChosen, type UsedTable } from './expand.ts'
import type { Group, Grouped } from './groups.ts'
import { call, fieldOf, fitsWithout, formulasOf, functionsIn, type Gone, math, type OverRows, pathsOfKey, ref, renamed, tableOf, takes, together, withFunctions } from './trees.ts'
import type { PlanFirst, PlanKey } from './types.ts'

type Field = Columns[string]
/** How a part gives its rows: each of them, each different one once, or sums of them. */
export type Mode = 'rows' | 'different' | 'sums'

const TEXT: Field = { type: 'string' }
const DAY: Field = { type: 'string', format: 'date' }
const WHOLE: Field = { type: 'integer' }
const NUMBER: Field = { type: 'string', format: 'decimal' }
/** Parts of a day whose words have the order of time as texts. The others are numbers. */
const AS_TEXT: ReadonlySet<DayPart> = new Set(['year', 'quarter', 'month', 'week'])
const literal = (value: string): Expr => ({ kind: 'literal', type: 'whole', value, from: 0, to: 0 })
const textIs = (path: string, value: string): Expr => ({ kind: 'compare', op: '==', left: ref(path), right: { kind: 'literal', type: 'text', value, from: 0, to: 0 }, from: 0, to: 0 })
const same = (value: unknown): string => JSON.stringify(value, (key, inside: unknown) => (key === 'from' || key === 'to' ? undefined : inside))

export const idOfPairs = ({ match, side }: Pick<PairedBy, 'match' | 'side'>): string => `${side} ${match}`

/** The question to one source, while it is put together. */
export class Part {
  readonly group: Group
  readonly mode: Mode
  readonly fields: Record<string, Field> = {}
  readonly made: PlanKey[] = []
  /** The matches that know partners of its rows. */
  readonly pairedBy: PairedBy[] = []
  private readonly keys: CheckedKey[] = []
  private readonly columns: CheckedColumn[] = []
  private readonly known = new Map<string, string>()
  private readonly showsTime: ReadonlySet<string>
  /** Of each field that is a column of the source: this column. */
  private readonly paths = new Map<string, string>()

  /** `showsTime`: columns whose time of the day stands in the answer. Everywhere else a time counts by its day. */
  constructor(group: Group, mode: Mode, showsTime: ReadonlySet<string>) {
    this.group = group
    this.mode = mode
    this.showsTime = showsTime
  }

  /** A name that no field of this part has. */
  private free(wanted: string): string {
    const isTaken = (name: string): boolean => Object.hasOwn(this.fields, name) || this.made.some(({ field, paired }) => field === name || paired?.with === name)
    for (let at = 1; ; at++) { const name = at === 1 ? wanted : `${wanted}_${at}`; if (!isTaken(name)) return name }
  }
  private add(what: unknown, wanted: string, field: Field, make: () => Pick<CheckedColumn, 'from' | 'kind'>): string {
    const key = same(what)
    const known = this.known.get(key)
    if (known !== undefined) return known
    const name = this.free(wanted)
    this.known.set(key, name)
    this.fields[name] = field
    this.columns.push({ title: name, isOwnTitle: false, how: null, unit: null, digits: null, isPersonal: false, number: null, ...make() })
    return name
  }
  private key(key: CheckedKey): CheckedColumn['from'] {
    return { key: this.keys.push(key) - 1 }
  }

  /** A column as its source has it. What comes back is its path in the last step. */
  column(path: string): string {
    const field = this.fieldAt(path)
    const name = fieldOf(path)
    const isDay = field.type === 'string' && (field.format === 'date' || (field.format === 'date-time' && !this.showsTime.has(path)))
    const kind = field.type === 'integer' ? 'whole' : field.type === 'boolean' ? 'flag' : field.type !== 'string' ? 'text' : field.format === 'decimal' ? 'number' : field.format === 'date-time' ? 'time' : 'text'
    const own = isDay
      ? this.add(['column', path], name, { ...DAY, ...(field.title !== undefined && { title: field.title }) }, () => ({ from: this.key({ kind: 'part', part: 'day', field: path }), kind: 'day' }))
      : this.add(['column', path], name, field, () => ({ from: this.key({ kind: 'field', field: path }), kind }))
    this.paths.set(own, path)
    return this.path(own)
  }
  /** `2026-03` of a day, and the same for the other parts. */
  partOfDay(part: DayPart, path: string): { path: string; isText: boolean } {
    const isText = AS_TEXT.has(part)
    return { path: this.path(this.add(['part', part, path], `${fieldOf(path)}_${part}`, isText ? TEXT : WHOLE, () => ({ from: this.key({ kind: 'part', part, field: path }), kind: part }))), isText }
  }
  /** The number of the case, so that the order of the cases stays. Each row has one, also when it fits no case: what is empty in the last step is a line without a row of this part. */
  choice({ cases }: Extract<CheckedKey, { kind: 'choice' }>): string {
    const numbered: CheckedKey = { kind: 'choice', cases: cases.map(({ when }, at) => ({ when, then: String(at) })), otherwise: String(cases.length) }
    return this.path(this.add(['choice', cases.map(({ when }) => when)], 'choice', TEXT, () => ({ from: this.key(numbered), kind: 'text' })))
  }
  /** The main group of each row, where the source itself goes up to it. */
  level(key: Extract<CheckedKey, { kind: 'level' }>): string {
    const field = this.fieldAt(key.fields[0]!)
    const isWhole = field.type === 'integer'
    return this.path(this.add(['level', key.level, key.fields], `${fieldOf(key.fields[0]!)}_level`, isWhole ? WHOLE : TEXT, () => ({ from: this.key(key), kind: isWhole ? 'whole' : 'text' })))
  }
  /** A function over the rows of each group. */
  over(one: OverRows, name: string, isCount: boolean): string {
    return this.path(this.add(['over', one], name, isCount ? WHOLE : NUMBER, () => ({ from: { formula: one }, kind: isCount ? 'whole' : 'number' })))
  }
  /** A time as it is, and not only its day, to know which of two rows is the earlier one. */
  momentOf(path: string): string {
    const field = this.fieldAt(path)
    if (field.type !== 'string' || field.format !== 'date-time') return fieldOf(this.column(path))
    return this.add(['moment', path], `${fieldOf(path)}_time`, field, () => ({ from: this.key({ kind: 'field', field: path }), kind: 'time' }))
  }
  /** The minute of a time by the clock of UTC, as a number: by the clock of the company an hour is there twice in autumn. */
  minuteOf(path: string): string {
    return this.path(this.add(['minute', path], `${fieldOf(path)}_minute`, WHOLE, () => ({ from: this.key({ kind: 'number', expr: call('minute_of', [ref(path)]) }), kind: 'whole' })))
  }
  /** `own`: the column with the key of the record, where a match knows its partner. */
  common(paths: readonly string[], rule: KeyReading, movedTo?: string, paired?: { by: PairedBy; own: string }): string {
    // without a number of the others, what stands in its fields says nothing
    const of = paired?.by.isOnly ? [] : paths.map((path) => fieldOf(this.column(path)))
    const moved = movedTo === undefined ? undefined : fieldOf(this.column(movedTo))
    const own = paired && fieldOf(this.column(paired.own))
    const known = this.made.find((one) => same([one.of, one.rule, one.moved, one.paired?.by, one.paired?.own]) === same([of, rule, moved, paired && idOfPairs(paired.by), own]))
    if (known) return this.path(known.field)
    const field = this.free(`${of[0] ?? own!}_key`)
    this.made.push({ field, of, rule, ...(moved !== undefined && { moved }), ...(paired && { paired: { by: idOfPairs(paired.by), own: own!, with: this.free(`${field}_paired`) } }) })
    if (paired) this.pairedBy.push(paired.by)
    return this.path(field)
  }
  private path(name: string): string {
    return `${this.group.id}.${name}`
  }
  has(path: string): boolean {
    return this.group.tables.some(({ as }) => as === tableOf(path))
  }
  fieldAt(path: string): Field {
    return this.group.tables.find(({ as }) => as === tableOf(path))!.table.fields[fieldOf(path)]!
  }

  asks({ today }: Pick<CheckedQuestion, 'today'>, limit: number, first?: { order: CheckedQuestion['order']; limit: number }): CheckedQuestion {
    const { tables: [lead, ...others], where, chosen } = this.group as Group & { tables: [UsedTable, ...UsedTable[]] }
    return {
      isPart: true,
      tables: [{ as: lead.as, id: lead.table.id, isOptional: false, on: null }, ...others.map((one) => inSource(one))], where: together(where),
      ...(chosen.length > 0 && { chosen: chosen.map(({ isNot, tables: [first, ...more], only, where }): CheckedChoice => ({ isNot, tables: [inSource({ ...first!, on: { ...first!.on!, only } }), ...more.map((one) => inSource(one))], where: together(where) })) }),
      keys: this.keys, isGrouped: this.mode !== 'rows', columns: this.columns, having: null, order: first?.order ?? [], limit: first?.limit ?? limit, today,
      used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
    }
  }
  /** The columns of the source that stand in its rows as they are. */
  get keyPaths(): ReadonlySet<string> {
    return new Set(this.paths.values())
  }
  pathOfField(name: string): string {
    return this.paths.get(name)!
  }
  /** The place of a column of this source among its keys, for an order. */
  keyAt(key: CheckedKey): number {
    const at = this.keys.findIndex((one) => same(one) === same(key))
    return at >= 0 ? at : this.keys.push(key) - 1
  }
}

/** As the question to its own source names it. */
export const inSource = ({ as, table, isOptional, on }: UsedTable): CheckedTable => ({ as, id: table.id, isOptional, on: { pairs: [...on!.pairs], only: together(on!.only) } })

export interface Divided {
  parts: Part[]
  /** Keys of which each value counts once. */
  once: Array<{ path: string; first: PlanFirst | null }>
  /** Who has no partner does not count. The order matters. */
  needs: Array<{ own: string; other: string }>
  last: CheckedQuestion
}

/** `sums`: the part that gives sums in place of rows, if there is one. */
export function divide(question: CheckedQuestion, { groups, groupOf, where, ofChoice }: Grouped, sums: Group | null): Divided {
  const functions = formulasOf(question).flatMap(functionsIn)
  // of an answer with groups in which nothing is added up and no line is counted, a row that stands there twice says nothing new
  const isSame = question.isGrouped && functions.every(({ name }) => name === 'min' || name === 'max' || name === 'count_different')
  const showsTime = new Set(question.isGrouped ? [] : question.keys.flatMap((key) => (key.kind === 'field' ? [key.field] : [])))
  const parts = new Map(groups.map((group) => [group.id, new Part(group, group === sums ? 'sums' : (isSame || group.choice !== null) && !group.tables.some(isAlone) ? 'different' : 'rows', showsTime)]))
  const partAt = (path: string): Part => parts.get(groupOf.get(tableOf(path))!.id)!
  const column = (path: string): string => partAt(path).column(path)
  const inLast = (expr: Expr): Expr => overParts(expr, partAt)
  /** The one part that has all of these columns, and gives no single rows. */
  const oneOf = (paths: readonly string[]): Part | null => {
    const [first, ...others] = [...new Set(paths.map(partAt))]
    return first !== undefined && others.length === 0 && first.mode !== 'rows' ? first : null
  }

  // the keys come first: they are what every part has to give
  const tables = groups.map(({ id, tables: [lead], other, isOptional, isNot, isWith, only }): CheckedQuestion['tables'][number] => {
    const { on, as } = lead!
    if (on === null) return { as: id, id, isOptional: false, on: null }
    const [mine, theirs] = [parts.get(id)!, parts.get(other!)!]
    return { as: id, id, isOptional: isOptional && !isNot, ...(isWith && !isNot && { isWith }), on: { pairs: pairsIn(mine, as, theirs, on), only: together(only.map(inLast)) } }
  })
  const ofLines = tables.filter((_, at) => groups[at]!.choice === null)
  const chosen = (question.chosen ?? []).map(({ isNot }, choice): CheckedChoice => ({ isNot, tables: tables.filter((_, at) => groups[at]!.choice === choice), where: together(ofChoice[choice]!.map(inLast)) })).filter((one) => one.tables.length > 0)
  const commonOf = (as: string, key: CommonKey): string => commonIn(parts.get(groupOf.get(as)!.id)!, as, key)
  const needs = groups.flatMap(({ tables: [lead] }) => lead!.needs.map((one) => ({ own: commonOf(lead!.as, one.own), other: commonOf(one.as, one.other) })))
  const once = groups.flatMap(({ id }) => onceOf(parts.get(id)!, question.today) ?? [])

  const columns = question.columns.map((one) => one)
  const keys = question.keys.map((key, at): CheckedKey => {
    const whole = oneOf(pathsOfKey(key))
    if (whole && key.kind === 'part' && key.part !== 'day') {
      const { path, isText } = whole.partOfDay(key.part, key.field)
      columns.forEach((one, index) => { if ('key' in one.from && one.from.key === at) columns[index] = { ...one, kind: isText ? 'text' : 'whole' } })
      return { kind: 'field', field: path }
    }
    if (whole && key.kind === 'level') return { kind: 'field', field: whole.level(key) }
    const empty = whole?.group.isOptional && key.kind === 'choice' ? ofNothing(key, whole) : null
    if (whole && key.kind === 'choice' && empty !== 'nobody knows') {
      const path = whole.choice(key)
      const cases = key.cases.map(({ then }, index) => ({ when: index === empty ? either(textIs(path, String(index)), call('is_missing', [ref(path)])) : textIs(path, String(index)), then }))
      return { kind: 'choice', cases, otherwise: key.otherwise }
    }
    switch (key.kind) {
      case 'choice': return { ...key, cases: key.cases.map(({ when, then }) => ({ when: inLast(when), then })) }
      case 'number': return { ...key, expr: inLast(key.expr) }
      case 'level': return { ...key, fields: key.fields.map(column), keys: key.keys.map(column) }
      default: return { ...key, field: column(key.field) }
    }
  })

  const isChanged = (expr: Expr): boolean => isChangedAmount(expr, (path) => keptOf(partAt(path).fieldAt(path)) !== null)
  const formula = (expr: Expr): Expr => withFunctions(expr, (one) => (sums === null ? { ...one, args: one.args.map(inLast) } : ofSums(one, parts.get(sums.id)!, inLast)))
  return {
    parts: [...parts.values()], once, needs: fromTheEnd(needs),
    last: {
      tables: ofLines, where: together(where.map(inLast)), ...(chosen.length > 0 && { chosen }), keys, isGrouped: question.isGrouped,
      columns: columns.map((one) => ('formula' in one.from ? { ...one, from: { formula: formula(one.from.formula) }, ...(isChanged(one.from.formula) && { isChanged: true as const }) } : one)),
      having: question.having && formula(question.having),
      order: question.order.map((one) => ('formula' in one.by ? { ...one, by: { formula: formula(one.by.formula) } } : one)),
      limit: question.limit, today: question.today, used: question.used, notes: question.notes,
      // where the one in the middle lies is only known when all parts are there
      ...(question.near && { near: question.near }),
    },
  }
}

/** A condition of the question over what the parts give. */
export const overParts = (expr: Expr, partAt: (path: string) => Part): Expr => renamed(expr, (path) => partAt(path).column(path), (one) => {
  if (one.name !== 'minutes_between') return null
  const [from, to] = one.args.map((arg) => { const path = columnOf(arg)!; return ref(partAt(path).minuteOf(path)) })
  return math('-', to!, from!)
})

/** What is the same in both parts: paths of the first one, and of the other. */
export const pairsIn = (mine: Part, as: string, theirs: Part, on: NonNullable<UsedTable['on']>): Array<readonly [own: string, other: string]> =>
  on.keys
    ? [[commonIn(mine, as, on.keys.own), commonIn(theirs, on.other, on.keys.other)]]
    // a number in one source and a text in the other: both are read as keys are
    : on.pairs.map(([own, one]) => (sortOf(mine.fieldAt(own)) === sortOf(theirs.fieldAt(one)) ? [mine.column(own), theirs.column(one)] : [mine.common([own], {}), theirs.common([one], {})]))
export const commonIn = (part: Part, as: string, { fields, rule, moved, paired }: CommonKey): string =>
  part.common(fields.map((field) => `${as}.${field}`), rule, moved === undefined ? undefined : `${as}.${moved}`, paired && { by: paired, own: `${as}.${paired.own}` })
/** The key of which each value counts once in this part, if there is one. */
export function onceOf(part: Part, today: string): Divided['once'][number] | null {
  const lead = part.group.tables[0]!
  return lead.once ? { path: commonIn(part, lead.as, lead.once), first: isChosen(lead) ? firstOf(part, lead, today) : null } : null
}
/** Which row counts: the earlier one, and of two of the same time the one whose own key comes first. Of a table with a row for each time it is the one of today. */
function firstOf(part: Part, { as, once, table }: UsedTable, day: string): PlanFirst {
  const by = once!.firstBy === undefined ? undefined : part.momentOf(`${as}.${once!.firstBy}`)
  const then = table.key.filter((name) => rightsOf(table.fields[name]).length > 0).map((name) => fieldOf(part.column(`${as}.${name}`)))
  const now = once!.now && { from: part.momentOf(`${as}.${once!.now.from}`), until: part.momentOf(`${as}.${once!.now.until}`), day }
  return { ...(by !== undefined && { by }), ...(now && { now }), then }
}

const sortOf = (field: Field): string => (field.type === 'string' ? (field.format === 'decimal' ? 'number' : field.format === 'date' || field.format === 'date-time' ? 'day' : 'text') : field.type === 'integer' ? 'number' : field.type)

const goneOf = (part: Part): Gone => ({ isGone: (path) => part.has(path), isFlag: (path) => path !== '' && part.has(path) && part.fieldAt(path).type === 'boolean' })

/** Which case a line has for which the part has no row: what is empty fits `<>`, for example, and its source never sees that line. Null: none of them. */
function ofNothing({ cases }: Extract<CheckedKey, { kind: 'choice' }>, part: Part): number | 'nobody knows' | null {
  const gone = goneOf(part)
  for (const [at, { when }] of cases.entries()) if (fitsWithout(when, gone)) return fitsWithout(when, gone, false) ? 'nobody knows' : at
  return null
}
const either = (left: Expr, right: Expr): Expr => ({ kind: 'logic', op: 'or', left, right, from: 0, to: 0 })

/** A function over all rows, made of what one part has added up already. `n` is how many rows of it stand behind a line. */
function ofSums(one: OverRows, part: Part, inLast: (expr: Expr) => Expr): Expr {
  const { value, when } = takes(one)
  const { isOptional } = part.group
  const gone = goneOf(part)
  const isOwn = [...(value ? columnsIn(value) : []), ...(when ? columnsIn(when) : [])].every((path) => part.has(path))
  // a line without a row of this part counts too when nothing keeps it away, and the part itself knows nothing of it
  const isSeen = !isOptional || (value !== null ? columnsIn(value).length > 0 : when !== null && !fitsWithout(when, gone))
  const over = (name: string, args: Array<Expr | null>): OverRows => call(name, args.filter((arg) => arg !== null)) as OverRows
  /** Its own value, for the lines that fit a condition of the others: all rows of a group have the same partners, so the condition takes all of them or none. */
  const isChosen = value !== null && when !== null && columnsIn(value).length > 0 && columnsIn(value).every((path) => part.has(path)) && !columnsIn(when).some((path) => part.has(path))
  const [ownWhen, lastWhen] = isChosen ? [null, inLast(when)] : [when, null]
  const sumOf = (path: string): Expr => over('sum', [ref(path), lastWhen])
  const named = value === null ? 'rows' : fieldOf(columnsIn(value)[0] ?? 'value')
  const there = value === null ? null : present(value)

  if (isChosen || (isOwn && isSeen)) {
    switch (one.name) {
      case 'count': return sumOf(part.over(over('count', [ownWhen]), 'rows', true))
      case 'sum': return sumOf(part.over(over('sum', [value, ownWhen]), `sum_${named}`, false))
      case 'min':
      case 'max': return over(one.name, [ref(part.over(over(one.name, [value, ownWhen]), `${one.name}_${named}`, false)), lastWhen])
      case 'average': if (there) return math('/', sumOf(part.over(over('sum', [value, ownWhen]), `sum_${named}`, false)), sumOf(part.over(over('count', [together([...(ownWhen ? [ownWhen] : []), ...there])]), `count_${named}`, true)))
    }
  }
  const last = { value: value && inLast(value), when: when && inLast(when) }
  // the largest, the smallest and the different ones do not ask how often something is there
  if (one.name !== 'count' && one.name !== 'sum' && one.name !== 'average') return over(one.name, [last.value, last.when])
  const counted = ref(part.over(over('count', []), 'rows', true))
  const n = isOptional ? call('value_or', [counted, literal('1')]) : counted
  if (one.name === 'count') return over('sum', [n, last.when])
  const sum = over('sum', [math('*', last.value!, n), last.when])
  if (one.name === 'sum') return sum
  // what is divided in each row can be empty without an empty column
  const isThere = there ?? []
  return math('/', sum, over('sum', [n, together([...(last.when ? [last.when] : []), ...isThere.map(inLast)])]))
}

/** Conditions that say that a value is there. Null: it can be missing although all of its columns are there, because something is divided in it, or nobody knows the rate of its row. */
function present(value: Expr): Expr[] | null {
  const divides = (expr: Expr): boolean => expr.kind === 'math' ? expr.op === '/' || divides(expr.left) || divides(expr.right) : expr.kind === 'minus' ? divides(expr.of) : expr.kind === 'call' && expr.name === RATE_IN_ROW
  return divides(value) ? null : columnsIn(value).map((path) => ({ kind: 'not', of: call('is_missing', [ref(path)]), from: 0, to: 0 }))
}

/** Whoever needs a part that needs another one itself comes after it: a row that is taken out there counts for nobody here. */
function fromTheEnd(needs: ReadonlyArray<{ own: string; other: string }>): Array<{ own: string; other: string }> {
  const behind = (part: string): number => Math.max(0, ...needs.filter(({ own }) => tableOf(own) === part).map(({ other }) => 1 + behind(tableOf(other))))
  return [...needs].sort((a, b) => behind(tableOf(a.other)) - behind(tableOf(b.other)))
}
