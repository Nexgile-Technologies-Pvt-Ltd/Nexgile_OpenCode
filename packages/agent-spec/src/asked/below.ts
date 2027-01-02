/**
 * "How much did we sell in Garden?" with `g.title = 'Garden'`: Furniture and Tools lie below Garden, and what was sold of them is not in the number (#2215). Only the source knows whether something lies
 * below a group, so it is asked beside the question. `inside(g.title, 'Garden')` takes all of it, and what lies deeper than somebody looks (`inside.ts`) is counted here too.
 */
import type { Expr } from '../expr/tree.ts'
import { mapColumns, partsOf } from '../meanings/index.ts'
import type { Askable, AskableLink, AskableTable } from './askable.ts'
import { type AskedBeside, both, fieldOf, pathOf, type Rows, sideOf } from './asked-beside.ts'
import type { CheckedKey, CheckedQuestion, CheckedTable } from './check.ts'
import { conditionsIn } from './forgotten-codes.ts'
import { MOST_LEVELS, treeOf } from './inside.ts'
import { tablesOfSums } from './things.ts'

/** In the notes of an answer about a group without what lies below it. */
export const LIES_BELOW = 'and what belongs to'
/** In those of a list with a line for each group. */
export const EACH_ALONE = 'without what lies below it'
export const TOO_DEEP = `deeper than ${MOST_LEVELS} levels, or in a circle`

const MOST_NAMED = 3
const MOST_LINES = 200
const spot = { from: 0, to: 0 }
const at = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...spot })
const call = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, ...spot })
const not = (of: Expr): Expr => ({ kind: 'not', of, ...spot })
const same = (left: Expr, right: Expr): Expr => ({ kind: 'compare', op: '==', left, right, ...spot })
const any = (all: readonly Expr[]): Expr => all.reduce((left, right) => ({ kind: 'logic', op: 'or', left, right, ...spot }))
const shown = (text: string): string => `"${text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 60)}"`
const list = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`)

/** The ways in which a condition says by what a row is called, or is not called. */
const BY_VALUE = ['one_of', 'same_word', 'holds_word', 'begins_word']
/** A condition on one column alone that names what it wants there. `is`: the same without a "not" before it. */
interface Said { path: string; is: Expr; values: string[]; isNot: boolean }
function saidOf(expr: Expr): Said | null {
  if (expr.kind === 'not') { const of = saidOf(expr.of); return of && { ...of, isNot: !of.isNot } }
  if (expr.kind === 'logic') {
    const [left, right] = [saidOf(expr.left), saidOf(expr.right)]
    return expr.op === 'or' && left && right && left.path === right.path && !left.isNot && !right.isNot ? { ...left, is: expr, values: [...left.values, ...right.values] } : null
  }
  const isPair = expr.kind === 'compare' && (expr.op === '==' || expr.op === '!=')
  if (!isPair && !(expr.kind === 'call' && BY_VALUE.includes(expr.name))) return null
  const args = expr.kind === 'call' ? expr.args : expr.kind === 'compare' ? (pathOf(expr.left) === null ? [expr.right, expr.left] : [expr.left, expr.right]) : []
  const path = pathOf(args[0])
  const values = args.slice(1).flatMap((one) => (one.kind === 'literal' && (one.type === 'text' || one.type === 'whole') ? [one.value] : []))
  const isNot = expr.kind === 'compare' && expr.op === '!='
  return path === null || values.length === 0 || values.length < args.length - 1 ? null : { path, is: isNot ? { ...expr, op: '==' } : expr, values, isNot }
}

/** The rows of a tree alone, each with those in which it lies. `t0` is the row itself. */
function goingUp(table: AskableTable, link: AskableLink): CheckedTable[] {
  return Array.from({ length: MOST_LEVELS }, (_, height): CheckedTable => {
    const [own, below] = [`t${height}`, `t${height - 1}`]
    if (height === 0) return { as: own, id: table.id, isOptional: false, on: null }
    const isItself = link.to.fields.map((name) => same(at(`${own}.${name}`), at(`${below}.${name}`))).reduce((left, right) => both([left, right])!)
    return { as: own, id: table.id, isOptional: true, isAbove: true, on: { pairs: link.to.fields.map((name, index) => [`${own}.${name}`, `${below}.${link.from.fields[index]!}`] as const), only: not(isItself) } }
  })
}
function asksTree({ today, used }: CheckedQuestion, tables: CheckedTable[], where: Expr | null, keys: CheckedKey[], limit: number): CheckedQuestion {
  const plain = { isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null }
  return {
    tables, where, keys, isGrouped: true, having: null, today, notes: [], limit, used: { ...used, numbers: [], periods: [] }, order: keys.map((_, key) => ({ by: { key }, isDescending: false })),
    columns: [...keys.map((_, key) => ({ ...plain, title: `key ${key}`, how: null, kind: 'text' as const, from: { key } })), { ...plain, title: 'rows', how: 'count' as const, kind: 'whole' as const, from: { formula: call('count', []) } }],
  }
}

/** The tree behind a column: it stands in its table, or it is the key that leads there from another one (`sale.group_no`). */
function treeBehind(question: CheckedQuestion, path: string, { tables, links }: Pick<Askable, 'tables' | 'links'>): { table: AskableTable; link: AskableLink; field: string } | null {
  const own = question.tables.find(({ as }) => as === sideOf(path))
  if (!own || own.isAbove) return null
  const field = fieldOf(path)
  const place = (id: string, name: string) => { const [table, link] = [tables.find((one) => one.id === id), treeOf({ links }, id)]; return table && link && table.seen !== null ? { table, link, field: name } : null }
  const here = place(own.id, field)
  // the column that says in which one a row lies is asked for those right below
  if (here) return here.link.from.fields.includes(field) ? null : here
  const ways = links.filter(({ from, to, when }) => from.table === own.id && from.fields.length === 1 && from.fields[0] === field && to.fields.length === 1 && when === null)
  return ways.length === 1 ? place(ways[0]!.to.table, ways[0]!.to.fields[0]!) : null
}
const isText = ({ fields }: AskableTable, name: string): boolean => { const field = fields[name]; return field?.type === 'string' && field.format === undefined }

/** What is to be asked beside a question about one group of a tree, or with a line for each. `sums`: as in `mayStandForNothing`. */
export function belowToo(question: CheckedQuestion, askable: Askable, sums: readonly CheckedQuestion[] = []): AskedBeside[] {
  const of = { tables: question.across ? tablesOfSums(askable.tables) : askable.tables, links: askable.links }
  if (!of.links.some(({ inside }) => inside)) return []
  const seen = new Set<string>()
  const isNew = (key: string): boolean => !seen.has(key) && seen.add(key) !== undefined
  return (question.across ? sums.filter(({ isFirstDay }) => !isFirstDay) : [question]).flatMap((one): AskedBeside[] => {
    const only = one.columns.flatMap(({ from }) => ('formula' in from ? [...partsOf(from.formula)] : [])).flatMap((part) => (part.kind === 'call' ? part.args.slice(part.name === 'count' ? 0 : 1, part.name === 'count' ? 1 : 2) : []))
    const ofOne = [one.where, ...(one.chosen ?? []).map(({ where }) => where), ...only].flatMap((expr) => (expr === null ? [] : conditionsIn(expr))).flatMap((expr): AskedBeside[] => {
      const said = saidOf(expr)
      const tree = said && treeBehind({ ...one, tables: [...one.tables, ...(one.chosen ?? []).flatMap(({ tables }) => tables)] }, said.path, of)
      if (!said || !tree || !isNew(`${tree.table.id} ${tree.field} ${JSON.stringify(said.values)}`)) return []
      const { table, link, field } = tree
      const tables = goingUp(table, link)
      const isOne = (height: number): Expr => mapColumns(said.is, () => [`t${height}.${field}`])
      const above = tables.slice(1).map((_, index) => isOne(index + 1))
      // a title that a person may not read is none that is read out here
      const name = ['title', 'name', ...Object.keys(table.fields)].find((other) => Object.hasOwn(table.fields, other) && isText(table, other) && table.fields[other]!.personal !== true && (table.fields[other]!.agents_may as readonly string[] | undefined)?.includes('show') && !link.from.fields.includes(other) && !table.key.includes(other)) ?? null
      const keys: CheckedKey[] = name === null ? [] : [{ kind: 'choice', cases: [{ when: isOne(1), then: '0' }], otherwise: '1' }, { kind: 'field', field: `t0.${name}` }]
      const names = list([...new Set(said.values)].map(shown))
      return [{
        asks: asksTree(one, tables, both([any(above), any([call('is_missing', [at(`t0.${field}`)]), not(isOne(0))])]), keys, MOST_LINES), among: null, alone: null,
        note: (rows: Rows) => {
          const many = rows.reduce((all, row) => all + Number(row.at(-1) ?? 0), 0)
          if (many === 0) return null
          const all = rows.flatMap((row) => (row.length === 3 && row[1] ? [shown(row[1])] : [])).slice(0, MOST_NAMED)
          const such = all.length === 0 ? '' : many <= all.length ? `, ${list(all)},` : `, such as ${list(all)},`
          const counts = many === 1 ? `it ${said.isNot ? 'counts here all the same' : 'does not count here'}` : `them ${said.isNot ? 'counts here all the same' : 'does not count here'}`
          return `Below ${names} of "${table.title}" ${many === 1 ? 'lies 1 other' : `lie ${rows.length >= MOST_LINES ? 'more than ' : ''}${many} others`}${such || ','} ${LIES_BELOW} ${counts}.`
        },
      }]
    })
    const ofLines = (one.isGrouped ? one.keys : []).flatMap((key): AskedBeside[] => {
      const tree = key.kind === 'field' ? treeBehind(one, key.field, of) : null
      if (!tree || !isNew(`${tree.table.id} lines`)) return []
      const tables = goingUp(tree.table, tree.link).slice(0, 2)
      return [{ asks: asksTree(one, tables, not(call('is_missing', [at(`t1.${tree.link.to.fields[0]!}`)])), [], 1), among: null, alone: null, note: ([row]) => (Number(row?.[0] ?? 0) === 0 ? null : `Each line is one "${tree.table.title}" alone, ${EACH_ALONE}.`) }]
    })
    const deep = one.tables.filter(({ isAbove }) => isAbove).flatMap(({ id }): AskedBeside[] => {
      const [table, link] = [of.tables.find((each) => each.id === id), treeOf(of, id)]
      if (!table || !link || !isNew(`${id} deep`)) return []
      const last = `t${MOST_LEVELS - 1}`
      const isHighest = link.from.fields.map((name, index) => same(at(`${last}.${name}`), at(`${last}.${link.to.fields[index]!}`))).reduce((left, right) => both([left, right])!)
      const where = both([...link.from.fields.map((name) => not(call('is_missing', [at(`${last}.${name}`)]))), not(isHighest)])
      return [{ asks: asksTree(one, goingUp(table, link), where, [], 1), among: null, alone: null, note: ([row]) => { const many = Number(row?.[0] ?? 0); return many === 0 ? null : `${many} of "${table.title}" ${many === 1 ? 'lies' : 'lie'} ${TOO_DEEP}, and nobody looked higher than that.` } }]
    })
    return [...ofOne, ...ofLines, ...deep]
  })
}
