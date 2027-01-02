/** Makes the plan of a question (`types.ts` says what a plan is, and docs/agents/questions-across.md how it is made). */
import { type AskableTable, type CheckedQuestion, type CheckedTable, everyTableOf, objectsOf } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn, RATE_IN_ROW } from '@nexgile/agent-spec/meanings'
import { expand, type Expanded, isAlone, isChosen, listed, sourceTable } from './expand.ts'
import { type Group, type Grouped, groupsOf } from './groups.ts'
import { type Extra, partnersOf } from './partners.ts'
import { commonIn, divide, type Divided, idOfPairs, inSource, Part } from './parts.ts'
import { about, canBeFew, dayOf, FEW, type Size, sizeOf } from './size.ts'
import { call, fieldOf, formulasOf, functionsIn, pathsOfKey, ref, tableOf, takes, together } from './trees.ts'
import { type KeysFrom, NoPlan, type Plan, PLAN_LIMITS, type PlanLimits, type PlanPairs, type PlanPart, type PlanResult, type PlanTable, type ToPlan } from './types.ts'

export function planQuestion(given: ToPlan): PlanResult {
  try {
    return { ok: true, plan: planned(given) }
  } catch (error) {
    if (error instanceof NoPlan) return { ok: false, why: error.why, message: error.message }
    throw error
  }
}

function planned({ question, tables, rowsOf = () => null, isOnce = () => false, canChoose = () => true, fits, limits: changed = {}, partners }: ToPlan): Plan {
  if (question.across) throw new NoPlan('not_possible', 'This question asks for numbers that are made of several sources. Each of their sums has a plan of its own, and `answerNumbers` of packages/data-across/src/numbers puts them together.')
  const limits: PlanLimits = { ...PLAN_LIMITS, ...changed }
  const expanded = expand(question, tables, isOnce)
  const notes = [...question.notes, ...expanded.notes]
  const grouped = groupsOf(expanded.tables, expanded.question, canChoose)
  const { groups } = grouped
  // a thing of which its source may have two rows is made one here, also when nobody else is asked
  if (groups.length === 1 && !isAlone(groups[0]!.tables[0]!)) return { parts: [alone(question, expanded, groups[0]!, rowsOf)], steps: [['p0']], needs: [], last: null, columns: question.columns, limits, notes }

  const made = divided(expanded.question, grouped)
  const { last, parts, once, needs } = made
  const sizes = new Map(groups.map((group) => [group.id, sizeOf(group, rowsOf, fits)]))
  const large = largeOnes(parts, grouped, rowsOf, limits)
  const tried = new Set([...sizes].flatMap(([id, { rows, fits, of }]) => (fits === null && canBeFew(large.get(id)?.few ?? rows, of) ? [id] : [])))
  for (const [id, { few }] of large) { const size = sizes.get(id)!; sizes.set(id, { ...size, fits: size.fits ?? few }) }
  const first = firstLines(expanded.question, grouped, last)
  const pairsOf = (id: string) => everyTableOf(last).find((one) => one.id === id)!.on!.pairs
  /** What is the same in this part and in the one from which it gets keys. Whoever gives the keys is the one by which this part is found, or the other way round. */
  const between = (to: Group, from: string): ReadonlyArray<readonly [own: string, other: string]> => {
    const all = from === to.other ? pairsOf(to.id).map(([own, other]) => [own, other] as const) : pairsOf(from).map(([own, other]) => [other, own] as const)
    // where one of several rows counts, all of them have to come, and they have nothing in common but this key
    const only = once.find(({ path, first }) => first !== null && tableOf(path) === to.id)
    return only === undefined ? all : all.filter(([own]) => own === only.path)
  }
  const { keys, steps } = ordered(groups, sizes, tried, limits, first !== null, (from, to) => between(to, from.id).length > 0)
  const before = [...large.values()].filter(({ of }) => !keys.has(of.group.id)).map((one, at) => keysOf(one, `p${groups.length + at}`, limits))
  for (const { of, part } of before) keys.set(of.group.id, part.group.id)
  tooLarge(parts, keys, sizes, limits)
  const only = new Map(parts.filter(({ group }) => [...keys.values()].includes(group.id)).map((part) => [part.group.id, givesKeys(part, grouped)]))
  // whoever reads the first lines of a list sees in them what is empty
  let objects: ReturnType<typeof objectsOf> | undefined
  const beside = partners && first === null ? partnersOf({ ...partners, parts: groups.length + before.length, named: new Set(everyTableOf(question).map(({ as }) => as)), ...(question.stays && { stays: new Set(question.stays) }), groups, left: (choice) => (choice === null ? grouped.where : grouped.ofChoice[choice]!), divided: made, keys, rowsOf, canChoose, seesSome: (object) => (objects ??= objectsOf(tables)).get(object)?.seen?.where != null }) : null
  const extra = (beside?.extra ?? []).map(({ part, from, once: which, isIfNeeded }: Extra): PlanPart => {
    const { rows } = sizeOf(part.group, rowsOf, fits)
    return {
      id: part.group.id, connection: part.group.connection, title: titleOf(part.group), tables: tablesOf(part.group), asks: part.asks(question, limits.rows), keys: from && lookedFor(part, from.id, from.pairs, rows, limits), ...fieldsOf(part),
      once: which && fieldOf(which.path), ...(which?.first && { first: which.first }), isFirstLines: false, expected: rows, isExtra: true, ...(isIfNeeded && { isIfNeeded }),
    }
  })
  const { pairs, asked } = pairsFor([...parts, ...before.map(({ part }) => part), ...(beside?.extra ?? []).map(({ part }) => part)], tables, question, rowsOf, limits)
  return {
    parts: [...parts.map((part): PlanPart => {
      const { group } = part
      const from = keys.get(group.id)
      const own = before.find((one) => one.of === part)
      const given = own ? null : from === undefined ? null : between(group, from)
      const which = once.find(({ path }) => tableOf(path) === group.id)
      const size = sizes.get(group.id)!
      return {
        id: group.id, connection: group.connection, title: titleOf(group), tables: tablesOf(group),
        asks: part.asks(question, limits.rows, first?.part === group.id ? { order: first.order(part), limit: question.limit + 1 } : undefined),
        keys: own ? own.keys : given === null ? null : { ...lookedFor(part, from!, given, size.rows, limits), ...(only.get(from!) && { only: only.get(from!)! }) },
        ...fieldsOf(part),
        once: which ? fieldOf(which.path) : null, ...(which?.first && { first: which.first }), isFirstLines: first?.part === group.id, expected: first?.part === group.id ? question.limit + 1 : size.rows,
      }
    }), ...before.map(({ part, few }): PlanPart => ({
      id: part.group.id, connection: part.group.connection, title: titleOf(part.group), tables: tablesOf(part.group), asks: part.asks(question, limits.keys), keys: null, ...fieldsOf(part), once: null, isFirstLines: false, expected: few, isForKeys: true,
    })), ...extra, ...asked],
    ...(pairs.length > 0 && { pairs }),
    steps: [asked.map(({ id }) => id), ...stepsWith(before.map(({ of, part }) => [of.group.id, part.group.id]), steps, keys)].filter((step) => step.length > 0), needs: needs.map(({ own, other }) => ({ part: tableOf(own), field: fieldOf(own), other: { part: tableOf(other), field: fieldOf(other) } })), last, ...(beside && beside.partners.length > 0 && { also: beside.also, partners: beside.partners, ...(beside.instead.length > 0 && { instead: beside.instead }) }), columns: question.columns, limits, notes,
  }
}
const fieldsOf = (part: Part): Pick<PlanPart, 'fields' | 'made'> => ({ fields: { ...part.fields, ...Object.fromEntries(part.made.map(({ field }) => [field, { type: 'string' as const }])) }, made: part.made })

function rowsOfTable(id: string, table: AskableTable, names: readonly string[], { today, limit, rowsOf, where }: { today: string; limit: number; rowsOf: (object: string) => number | null; where: Group['where'] }): PlanPart {
  const group: Group = {
    id, connection: table.connection, tables: [{ as: 't0', table: sourceTable(table), isOptional: false, on: null, own: [], choice: null, once: null, needs: [] }], other: null, isOptional: false, isWith: false, choice: null, chosen: [], isNot: false, only: [], where,
  }
  const part = new Part(group, 'rows', new Set())
  for (const name of names) part.column(`t0.${name}`)
  return { id, connection: group.connection, title: table.title, tables: tablesOf(group), asks: part.asks({ today }, limit), keys: null, fields: part.fields, made: [], once: null, isFirstLines: false, expected: sizeOf(group, rowsOf).rows }
}
/**
 * Every row of one table with these fields of it: one of the two lists of a match, for whoever has them compared for a question (`Plan.pairs`). A name that stands there twice is one column, and
 * the columns have the order in which the names stand there first. `limit`: more rows are asked for by nobody.
 */
export const planList = (id: string, table: AskableTable, names: readonly string[], { today, limit }: { today: string; limit: number }): PlanPart => rowsOfTable(id, table, names, { today, limit, rowsOf: () => null, where: [] })

/**
 * The matches that know partners of the rows of these parts, each once. A pair names two records, and the common key of the partner is made of its number: where that is not the key of its record
 * as well, or the record can have moved to another number, its source says it in a part of its own.
 */
function pairsFor(parts: readonly Part[], tables: ToPlan['tables'], question: CheckedQuestion, rowsOf: (object: string) => number | null, limits: PlanLimits): { pairs: PlanPairs[]; asked: PlanPart[] } {
  const used = new Map(parts.flatMap(({ pairedBy }) => pairedBy.map((one) => [idOfPairs(one), one] as const)))
  const objects = used.size === 0 ? null : objectsOf(tables)
  const asked: PlanPart[] = []
  /** Two matches can have their partners in one table, and it is asked once. */
  const byObject = new Map<string, string>()
  const pairs = [...used].map(([id, { match, title, side, partner: { object, key: { fields: of, rule, moved } } }]): PlanPairs => {
    const table = objects!.get(object)
    if (!table) throw new Error(`The partners of "${match}" are in "${object}", and nobody gave this table to the planner.`)
    const [record] = table.key as [string]
    const isMovedOnly = of.length === 1 && of[0] === record
    const partner = { title: table.title, record, isNumber: isNumber(table.fields[record]!), of, rule, ...(moved !== undefined && { moved }), isMovedOnly }
    if (isMovedOnly && moved === undefined) return { id, match, title, side, partner: { ...partner, part: null } }
    const known = byObject.get(object)
    if (known !== undefined) return { id, match, title, side, partner: { ...partner, part: known } }
    const part = rowsOfTable(`p${parts.length + asked.length}`, table, [record, ...of, ...(moved === undefined ? [] : [moved])], {
      today: question.today, limit: limits.rows, rowsOf, where: isMovedOnly ? [{ kind: 'not', of: call('is_missing', [ref(`t0.${moved!}`)]), from: 0, to: 0 }] : [],
    })
    asked.push({ ...part, isForPairs: true })
    byObject.set(object, part.id)
    return { id, match, title, side, partner: { ...partner, part: part.id } }
  })
  return { pairs, asked }
}

const isNumber = (field: PlanTable['fields'][string]): boolean => field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')

/** Everything lies in one source. Its database is asked as it always was, and a question without a thing stays the very same one. */
function alone(question: CheckedQuestion, { question: made, tables }: Expanded, group: Group, rowsOf: (object: string) => number | null): PlanPart {
  const every = everyTableOf(question)
  const isSame = every.length === tables.length && every.every(({ id }, at) => tables[at]!.table.id === id)
  // the tables of the source in place of the things, each found by what the question found the thing by (#2558)
  const of = (choice: number | null): CheckedTable[] => tables.filter((one) => one.choice === choice).map((one) => (one.on === null ? { as: one.as, id: one.table.id, isOptional: one.isOptional, on: null } : inSource(one)))
  const asks: CheckedQuestion = isSame ? question : { ...made, tables: of(null), ...(made.chosen && { chosen: made.chosen.map((one, at) => ({ ...one, tables: of(at) })) }) }
  return { id: 'p0', connection: group.connection, title: titleOf(group), asks, tables: tablesOf(group), keys: null, fields: {}, made: [], once: null, isFirstLines: false, expected: sizeOf(group, rowsOf).rows }
}

const titleOf = ({ tables }: Group): string => listed([...new Set(tables.map(({ table }) => table.title))])
const tablesOf = ({ tables, chosen }: Group): PlanTable[] => {
  const all = new Map([tables, ...chosen.map((one) => one.tables)].flat().map(({ table: { connection: _connection, ...table } }) => [table.id, table]))
  return [...all.values()]
}

/** One part can give sums in place of rows. Which one changes the work, and never the answer. */
function divided(question: CheckedQuestion, grouped: Grouped): Divided {
  const plain = divide(question, grouped, null)
  if (!question.isGrouped) return plain
  const functions = formulasOf(question).flatMap(functionsIn)
  const added = functions.filter(({ name }) => name === 'sum' || name === 'average' || name === 'count')
  // without a sum or a count each part gives each of its different rows once already
  if (added.length === 0 || added.some((one) => one.name === 'average' && divides(one))) return plain
  const canSum = grouped.groups.filter(({ tables, choice }) => choice === null && !tables.some(isAlone))
  const ofGroup = ({ id }: Group): number => added.reduce((sum, one) => {
    const { value, when } = takes(one)
    const paths = [...(value ? columnsIn(value) : []), ...(when ? columnsIn(when) : [])]
    return sum + (paths.length > 0 && paths.every((path) => grouped.groupOf.get(tableOf(path))!.id === id) ? 1 : 0)
  }, 0)
  const [best] = canSum.map((group) => ({ group, count: ofGroup(group) })).sort((a, b) => b.count - a.count)
  if (best === undefined || best.count === 0) return plain
  const sums = divide(question, grouped, best.group)
  const part = sums.parts.find(({ group }) => group === best.group)!
  // each row is a group of its own, so nothing would become less
  return hasOwnKey(part) ? plain : sums
}
const divides = (one: ReturnType<typeof functionsIn>[number]): boolean => {
  const value = takes(one).value
  const inside = (expr: NonNullable<typeof value>): boolean => (expr.kind === 'math' ? expr.op === '/' || inside(expr.left) || inside(expr.right) : expr.kind === 'minus' ? inside(expr.of) : expr.kind === 'call' && expr.name === RATE_IN_ROW)
  return value !== null && inside(value)
}
function hasOwnKey({ group, keyPaths }: Part): boolean {
  const [only, ...others] = group.tables
  return others.length === 0 && only!.table.key.length > 0 && only!.table.key.every((name) => keyPaths.has(`${only!.as}.${name}`))
}

/** The list begins with the rows of one part, no other part takes a line away, and nothing is left to look at: so its source can say which rows are the first ones. */
function firstLines(question: CheckedQuestion, { groups, groupOf, where }: Grouped, last: CheckedQuestion): { part: string; order(part: Part): CheckedQuestion['order'] } | null {
  const [lead, ...others] = groups as [Group, ...Group[]]
  if (question.isGrouped || where.length > 0 || others.some(({ isOptional, choice }) => !isOptional || choice !== null) || isAlone(lead.tables[0]!) || last.limit !== question.limit) return null
  const keys = question.order.map(({ by }) => ('key' in by ? question.keys[by.key]! : null))
  // which letters come first is another matter in each database
  const isText = (path: string): boolean => { const field = lead.tables.find(({ as }) => as === tableOf(path))!.table.fields[path.slice(path.indexOf('.') + 1)]!; return field.type === 'string' && field.format === undefined }
  if (keys.some((key) => key === null || key.kind === 'choice' || pathsOfKey(key).some((path) => groupOf.get(tableOf(path)) !== lead) || (key.kind === 'field' && isText(key.field)))) return null
  return { part: lead.id, order: (part) => question.order.map(({ isDescending }, at) => ({ by: { key: part.keyAt(keys[at]!) }, isDescending })) }
}

/** So many orders a customer may have, where nobody knows it. */
const ROWS_OF_A_KEY = 10
/**
 * Who is asked first, and who waits for whose keys. The smallest part begins, and each one that hangs on it gets its keys: so a table with millions of rows is asked for those that belong to a
 * few. A part that only adds something to a line (LEFT JOIN) never takes rows away from the others, so its keys are not used. Who has too many keys gives none, and then both are asked at once. `tried`: those that seem to have
 * too many and can have a few.
 */
function ordered(groups: readonly Group[], sizes: ReadonlyMap<string, Size>, tried: ReadonlySet<string>, limits: PlanLimits, isFirstLines: boolean, canGive: (from: Group, to: Group) => boolean): { keys: Map<string, string>; steps: string[][] } {
  const rows = ({ id }: Group): number => sizes.get(id)!.fits ?? sizes.get(id)!.rows ?? Number.POSITIVE_INFINITY
  const byId = new Map(groups.map((group) => [group.id, group]))
  // one that only adds to a line is reached from that line alone, so it never gives a key to it
  const mayGive = (from: Group, to: Group): boolean => to.other === from.id || from.other === to.id
  // those that every line has
  const core = new Set<Group>([groups[0]!])
  for (const group of groups) if (group.other !== null && !group.isOptional && core.has(byId.get(group.other)!)) core.add(group)
  const start = isFirstLines ? groups[0]! : [...core].sort((a, b) => rows(a) - rows(b) || groups.indexOf(a) - groups.indexOf(b))[0]!
  const level = new Map<Group, number>([[start, 0]])
  const keys = new Map<string, string>()
  /** Who is asked for a few keys gives a few rows. */
  const expected = (group: Group): number => (keys.has(group.id) ? Math.min(rows(group), ROWS_OF_A_KEY * expected(byId.get(keys.get(group.id)!)!)) : rows(group))
  for (const from of level.keys()) {
    const hasFewKeys = isFirstLines && from === start ? true : rows(from) === Number.POSITIVE_INFINITY || expected(from) <= limits.keys || tried.has(from.id)
    for (const to of groups) {
      if (level.has(to) || !mayGive(from, to)) continue
      const hasFew = hasFewKeys && canGive(from, to)
      if (hasFew) keys.set(to.id, from.id)
      level.set(to, hasFew ? level.get(from)! + 1 : 0)
    }
  }
  const steps: string[][] = []
  for (const group of groups) (steps[level.get(group)!] ??= []).push(group.id)
  return { keys, steps: steps.filter((step) => step !== undefined) }
}

/**
 * Where the map says which of several rows of a thing counts, all of them have to come, and the conditions are looked at in the last step. Their keys need not go on to the next source: a thing whose
 * counting row does not fit is in no line. So the source says of each row whether it fits, and only those that do give their key. A row that fits and does not count gives one too many, which changes nothing.
 */
function givesKeys(part: Part, grouped: Grouped): string | null {
  const fits = fitsOf(part.group, grouped)
  return fits === null ? null : fieldOf(part.choice({ kind: 'choice', cases: [{ when: fits, then: '' }], otherwise: null }))
}
/** What the counting row of a thing has to fit, where its source alone can say it. */
function fitsOf(group: Group, { groupOf, where }: Grouped): Expr | null {
  if (group.isOptional || group.choice !== null || !isChosen(group.tables[0]!)) return null
  return together(where.filter((expr) => { const paths = columnsIn(expr); return paths.length > 0 && paths.every((path) => groupOf.get(tableOf(path)) === group) }))
}

/** A thing of which only some count, out of so many that not all of its rows should come. */
interface Large {
  of: Part
  fits: Expr
  /** About how many rows fit. Null: nobody knows how many there are. */
  few: number | null
  /** Too many rows to be asked for all of them. */
  isTooLarge: boolean
}
/** So many rows come at once in a moment, and nobody is asked twice for them. */
const LARGE = 100_000
/**
 * Of a thing of which the map says which row counts, all rows would come, because a condition is looked at only when it is known which one counts: of "the customer with this number" all customers
 * that the source has. Where these are many, the source is asked first for the keys of the rows that fit, and then for every row of these things alone. A thing whose counting row fits is one of
 * them, so the answer is the same.
 */
function largeOnes(parts: readonly Part[], grouped: Grouped, rowsOf: (object: string) => number | null, limits: PlanLimits): Map<string, Large> {
  const found = new Map<string, Large>()
  for (const part of parts) {
    const { group } = part
    const fits = fitsOf(group, grouped)
    if (fits === null) continue
    const all = sizeOf(group, rowsOf)
    if (all.rows !== null && all.rows <= LARGE) continue
    const chosen = { ...group, where: [...group.where, fits] }
    const isTooLarge = all.rows !== null && all.rows > limits.rows
    if (isTooLarge || sizeOf(chosen, () => LARGE).rows! <= FEW * sizeOf(group, () => LARGE).rows!) found.set(group.id, { of: part, fits, few: sizeOf(chosen, rowsOf).rows, isTooLarge })
  }
  return found
}
/** The part that says which of them fit, and the keys by which the other one is asked. */
function keysOf({ of, fits, few, isTooLarge }: Large, id: string, limits: PlanLimits): { of: Part; part: Part; few: number | null; keys: KeysFrom } {
  const { group } = of
  const [lead] = group.tables as [Group['tables'][number]]
  const part = new Part({ ...group, id, other: null, isWith: false, only: [], where: [...group.where, fits] }, 'rows', new Set())
  const [own, other] = [commonIn(of, lead.as, lead.once!), commonIn(part, lead.as, lead.once!)]
  return { of, part, few, keys: { part: id, atMost: limits.keys, tooMany: isTooLarge ? 'refuse' : 'all', pairs: lookedUp(of, [[own, other]]) } }
}
/** A part that waits now is asked one step later, and so is everybody who waits for it. */
function stepsWith(before: ReadonlyArray<readonly [id: string, by: string]>, steps: string[][], keys: ReadonlyMap<string, string>): string[][] {
  if (before.length === 0) return steps
  const late = new Set(before.map(([id]) => id))
  const isLate = (id: string): boolean => late.has(id) || (keys.has(id) && isLate(keys.get(id)!))
  const all: string[][] = [before.map(([, by]) => by)]
  for (const [at, step] of steps.entries()) for (const id of step) (all[at + Number(isLate(id))] ??= []).push(id)
  return all
}

/** Looking for a quarter of all rows, one portion of keys after the other, is more work for a source than giving all of them at once. */
const SHARE_OF_KEYS = 0.25
function lookedFor(part: Part, from: string, pairs: ReadonlyArray<readonly [own: string, other: string]>, rows: number | null, limits: PlanLimits): KeysFrom {
  const canBeAll = rows === null ? part.mode !== 'rows' : rows <= limits.rows
  return {
    part: from, atMost: canBeAll && rows !== null ? Math.min(limits.keys, Math.ceil(rows * SHARE_OF_KEYS)) : limits.keys, tooMany: canBeAll ? 'all' : 'refuse',
    pairs: lookedUp(part, pairs),
  }
}
const lookedUp = (part: Part, pairs: ReadonlyArray<readonly [own: string, other: string]>): KeysFrom['pairs'] => pairs.map(([own, other]) => {
  const made = part.made.find(({ field }) => field === fieldOf(own))
  return { field: fieldOf(other), columns: (made?.of ?? [fieldOf(own)]).map((name) => part.pathOfField(name)), rule: made?.rule ?? null, ...(made?.moved !== undefined && { moved: part.pathOfField(made.moved) }), ...(made?.paired && { paired: { by: made.paired.by, column: part.pathOfField(made.paired.own) } }) }
})

/** What is certainly too large is not asked at all. */
function tooLarge(parts: readonly Part[], keys: ReadonlyMap<string, string>, sizes: ReadonlyMap<string, Size>, limits: PlanLimits): void {
  const whole = parts.flatMap(({ group, mode }) => {
    const surely = sizes.get(group.id)!.surely
    return mode === 'rows' && !keys.has(group.id) && surely !== null ? [{ group, surely }] : []
  })
  if (whole.reduce((sum, { surely }) => sum + surely, 0) <= limits.rows) return
  const [largest] = [...whole].sort((a, b) => b.surely - a.surely)
  const day = dayOf(largest!.group)
  const said = listed(whole.map(({ group, surely }) => `"${titleOf(group)}" has about ${about(surely)} rows`))
  throw new NoPlan('too_many_rows', [
    `${said}, and nothing in this question chooses among them. A question over several sources puts at most ${about(limits.rows)} rows together.`,
    `Ask for a part of "${titleOf(largest!.group)}"${day === null ? ', such as one customer or one product' : `, such as the last month by "${day}"`}, or for totals.`,
  ].join(' '))
}
