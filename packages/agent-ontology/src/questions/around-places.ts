/**
 * "What is a typical order worth?" 5,000 orders have nearly 5,000 different amounts, and the one in the middle is found among lines that say how often each of them is there (#2215). That are more lines
 * than an agent may read. So the database finds the place by itself, and of each group it gives back the lines around it alone: the values that stand there as they are, and what lies before the first
 * of them, between two and behind the last in one line each, with its counts and sums together.
 *
 * For a program these are lines like all others, and whoever adds them up gets the same sums. It works with what every database of ours has: a sum over the lines before this one. No function of theirs
 * for a median is asked, because one of them has none and two of them round.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { parseExact } from '@nexgile/agent-spec/expr'
import { chosen, isThere, type Part } from './documents.ts'
import type { Stage } from './pipeline.ts'
import type { FunctionKind } from './read.ts'

type Share = NonNullable<CheckedQuestion['near']>['places'][number]['share']
/** Names with the quotes of the database. `value`: the key whose values are counted. */
export interface CountedValues {
  keys: readonly string[]
  value: string
  functions: ReadonlyArray<{ name: string; sql: string; kind: FunctionKind }>
  places: ReadonlyArray<{ many: string; share: Share }>
}

/** A function of the lines that are put together. */
export const ofLines = (kind: FunctionKind, name: string): string => `${kind === 'min' || kind === 'max' ? kind : 'sum'}(${name})`

/** It gets the query of the rows, which has the name `r` in it. What comes out has the same names, also in `r`, and ends with its groups. */
export function aroundPlaces({ keys, value, functions, places }: CountedValues, newName: (wanted: string) => string): (rows: readonly string[]) => string[] {
  const all = new Map([...new Set(places.map(({ many }) => many))].map((many) => [many, { upTo: newName('up_to'), all: newName('all_of_them') }]))
  const [side, own] = [newName('side'), newName('own')]
  const within = keys.length === 0 ? '' : `partition by ${keys.map((key) => `c.${key}`).join(', ')}`
  const sums = [...all].flatMap(([many, { upTo, all: whole }]) => {
    // what is empty has no place among the values
    const counted = `sum(case when c.${value} is null then 0 else c.${many} end)`
    return [`${counted} over (${within}${within && ' '}order by c.${value} rows between unbounded preceding and current row) as ${upTo}`, `${counted} over (${within}) as ${whole}`]
  })
  const found = places.map(({ many, share }) => { const { upTo, all: whole } = all.get(many)!; return aroundOne(`v.${many}`, `v.${upTo}`, `v.${whole}`, share) })
  return (rows) => [
    'from (',
    `  select v.*, case when v.${value} is null then -1 else ${found.map(({ isBehind }) => `case when ${isBehind} then 1 else 0 end`).join(' + ')} end as ${side}, case when v.${value} is not null and (${found.map(({ isThere }) => `(${isThere})`).join(' or ')}) then v.${value} end as ${own}`,
    '  from (',
    `    select c.*, ${sums.join(', ')}`,
    '    from (',
    `      select ${[...[...keys, value].map((key) => `r.${key} as ${key}`), ...functions.map(({ sql, name }) => `${sql} as ${name}`)].join(', ')}`,
    '      from (',
    ...rows.map((line) => `      ${line}`),
    '      ) r',
    `      group by ${[...keys, value].map((key) => `r.${key}`).join(', ')}`,
    '    ) c',
    '  ) v',
    ') r',
    `group by ${[...keys, side, own].map((key) => `r.${key}`).join(', ')}`,
  ]
}

/**
 * Whether a line has the place, or the one behind it between which and it the share can lie, and whether it stands behind them. The same places as `valueAt` of `@nexgile/agent-spec/asked` takes, in
 * whole numbers: with a division the databases would not agree on the last digit. `many`: how often the value of the line is there. `upTo`: with all that are below it.
 */
function aroundOne(many: string, upTo: string, all: string, { at, isOne }: Share): { isThere: string; isBehind: string } {
  const { num, den } = parseExact(at)!
  const times = (what: string, by: bigint): string => (by === 1n ? what : `${what} * ${by}`)
  const [before, place, behind] = isOne
    ? [times(`(${upTo} - ${many})`, den), times(all, num), '>=']
    : [times(`(${upTo} - ${many} - 1)`, den), times(`(${all} - 1)`, num), '>']
  return { isThere: `${many} > 0 and not ${before} ${behind} ${place} and ${place} ${isOne ? '<=' : '<'} ${times(upTo, den)}`, isBehind: `${before} ${behind} ${place}` }
}

/**
 * The same for documents. MongoDB has sums over the lines before one since version 5, and here 4.4 is enough: each group goes through its own lines once, in their order, and keeps the values at its
 * places. It gets lines whose keys stand in `_id`, and gives back such ones, where the value stands beside them.
 */
export function aroundPlacesOfDocuments({ keys, value, functions, places }: { keys: readonly string[]; value: string; functions: ReadonlyArray<{ name: string; kind: FunctionKind }>; places: CountedValues['places'] }, newName: (wanted: string) => string): Stage[] {
  const [rows, near, side, own] = [newName('rows'), newName('near'), newName('side'), newName('own')]
  const ofGroup = Object.fromEntries(keys.map((name) => [name, `$_id.${name}`]))
  const at = `$${rows}.${value}`
  // what is empty has no place among the values
  const counted = (line: string, many: string): Part => chosen(isThere(`${line}.${value}`), `${line}.${many}`, 0)
  const found = places.map(({ many, share }): Part => {
    const upTo: Part = { $add: ['$$value.before', '$$p'] }
    const goesOn: Part = { before: upTo, of: chosen({ $and: [{ $gt: ['$$p', 0] }, ...hasPlace('$$value.before', upTo, '$$n', share)] }, { $concatArrays: ['$$value.of', [`$$this.${value}`]] }, '$$value.of') }
    const through: Part = { $reduce: { input: `$${rows}`, initialValue: { before: 0, of: [] }, in: { $let: { vars: { p: counted('$$this', many) }, in: goesOn } } } }
    return { $let: { vars: { n: { $sum: { $map: { input: `$${rows}`, as: 'r', in: counted('$$r', many) } } } }, in: { $let: { vars: { f: through }, in: '$$f.of' } } } }
  })
  const isBelow: Part = { $size: { $filter: { input: `$${near}`, as: 'f', cond: { $lt: ['$$f', at] } } } }
  return [
    { $sort: { [`_id.${value}`]: 1 } },
    { $group: { _id: keys.length === 0 ? null : ofGroup, [rows]: { $push: { [value]: `$_id.${value}`, ...Object.fromEntries(functions.map(({ name }) => [name, `$${name}`])) } } } },
    { $set: { [near]: { $concatArrays: found } } },
    { $unwind: `$${rows}` },
    { $group: {
      _id: { ...ofGroup, [side]: chosen(isThere(at), isBelow, -1), [own]: chosen({ $in: [at, `$${near}`] }, at) },
      [value]: { $min: at }, ...Object.fromEntries(functions.map(({ name, kind }) => [name, { [kind === 'min' || kind === 'max' ? `$${kind}` : '$sum']: `$${rows}.${name}` }])),
    } },
  ]
}
/** As `aroundOne`, with what stands before the line. */
function hasPlace(before: Part, upTo: Part, all: Part, { at, isOne }: Share): Part[] {
  const { num, den } = parseExact(at)!
  const [share, whole] = [Number(num), Number(den)]
  const place: Part = { $multiply: [isOne ? all : { $subtract: [all, 1] }, share] }
  const behind: Part = { $multiply: [upTo, whole] }
  return isOne ? [{ $lt: [{ $multiply: [before, whole] }, place] }, { $lte: [place, behind] }] : [{ $lte: [{ $multiply: [{ $subtract: [before, 1] }, whole] }, place] }, { $lt: [place, behind] }]
}
