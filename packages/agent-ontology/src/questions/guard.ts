/**
 * The last look at a pipeline before it goes to the database (KNW-6): it holds the stages and the operators of these lists, and nothing else. None of them writes, runs a
 * program, reads a collection that the question does not name, or says something about the account. Whoever adds one to `pipeline.ts` has to add it here too.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { Beside, type Part } from './documents.ts'

export const STAGES: ReadonlySet<string> = new Set(['$match', '$project', '$set', '$unwind', '$lookup', '$group', '$sort', '$limit'])
const LOGIC = ['$and', '$or', '$in', '$eq', '$lt', '$lte', '$gt', '$gte', '$type']
export const FILTERS: ReadonlySet<string> = new Set([...LOGIC])
export const OPERATORS: ReadonlySet<string> = new Set([
  ...LOGIC, '$ne', '$not', '$literal', '$let', '$cond', '$switch', '$ifNull', '$convert', '$isArray', '$trim', '$substrBytes', '$indexOfCP', '$regexMatch',
  '$map', '$filter', '$reduce', '$concatArrays', '$setDifference', '$size',
  '$add', '$subtract', '$multiply', '$divide', '$abs', '$floor', '$ceil', '$toLong', '$sum', '$min', '$max', '$addToSet', '$push',
  '$dateToParts', '$dateFromParts', '$dateFromString', '$year', '$month', '$dayOfMonth', '$isoDayOfWeek',
])
/** Names of a value inside of an expression. What the database calls so itself, such as `$$ROOT`, is not among them. */
const VARIABLES = /^\$\$(?:t\d+|i\d*|d|f|n|p|r|s|w|this|value)(?:\.|$)/

export class NotAllowed extends Error {
  override name = 'NotAllowed'
}
const refused = (what: string): never => { throw new NotAllowed(`A question to documents does not have ${startOf(what, 100)}.`) }

/** `collections`: the ones that it may read beside its own. */
export function onlyAsks(stages: ReadonlyArray<{ [name: string]: Part }>, collections: readonly string[]): void {
  for (const stage of stages) {
    const [name = '', ...others] = Object.keys(stage)
    if (others.length > 0 || !STAGES.has(name)) refused(`the step "${name}"`)
    const inside = stage[name]!
    if (name === '$match') filter(inside)
    else if (name === '$lookup') lookup(inside, collections)
    else if (name === '$unwind') unwind(inside)
    else if (name === '$sort') { if (!isObject(inside) || !Object.entries(inside).every(([path, way]) => !path.startsWith('$') && (way === 1 || way === -1))) refused('such an order') }
    else if (name === '$limit') { if (!Number.isSafeInteger(inside) || (inside as number) < 1) refused('such a limit') }
    else expression(inside)
  }
}

const isObject = (part: Part): part is { [name: string]: Part } => typeof part === 'object' && part !== null && !Array.isArray(part) && !(part instanceof Beside)

function filter(part: Part): void {
  if (Array.isArray(part)) return part.forEach(filter)
  if (!isObject(part)) return
  if ('$regex' in part) return pattern(part)
  for (const [name, inside] of Object.entries(part)) {
    if (name === '$expr') expression(inside)
    else if (name.startsWith('$') && !FILTERS.has(name)) refused(`"${name}" in its filter`)
    else filter(inside)
  }
}

/** What a text looks like, as the program has written it: a text of the question is never one. */
function pattern(part: { [name: string]: Part }): void {
  if (!(part.$regex instanceof Beside) || part.$regex.kind !== 'pattern' || part.$options !== 'i' || !(part.$in instanceof Beside) || part.$in.kind !== 'begins' || Object.keys(part).length !== 3) refused('such a pattern in its filter')
}

function expression(part: Part): void {
  if (typeof part === 'string' && part.startsWith('$$') && !VARIABLES.test(part)) refused(`"${part}"`)
  if (Array.isArray(part)) return part.forEach(expression)
  if (!isObject(part)) return
  for (const [name, inside] of Object.entries(part)) {
    if (name.startsWith('$') && !OPERATORS.has(name)) refused(`the operator "${name}"`)
    // nothing in it is looked at by the database either
    if (name !== '$literal') expression(inside)
  }
}

function lookup(part: Part, collections: readonly string[]): void {
  if (!isObject(part) || Object.keys(part).sort().join() !== 'as,foreignField,from,localField') return refused('such a look at another collection')
  if (typeof part.from !== 'string' || !collections.includes(part.from)) refused('a collection that the question does not name')
  if ([part.localField, part.foreignField, part.as].some((one) => typeof one !== 'string' || one.startsWith('$'))) refused('such a link')
}
function unwind(part: Part): void {
  const path = isObject(part) ? part.path : part
  if (typeof path !== 'string' || !/^\$[^$]/.test(path) || (isObject(part) && Object.keys(part).some((name) => name !== 'path' && name !== 'preserveNullAndEmptyArrays'))) refused('such a list')
}
