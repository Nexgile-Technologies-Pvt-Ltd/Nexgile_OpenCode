/**
 * How ArangoDB is asked (KBS-7, docs/agents/company-index.md): questions in AQL with every name and every value beside the text, and what is nearest to a
 * vector. Read on 30 December 2026, its version 3.12, and tried with the programs 3.12.10 and 3.12.15:
 * - names and values beside the text: https://docs.arango.ai/arangodb/stable/aql/fundamentals/bind-parameters/
 * - the index over vectors: https://docs.arango.ai/arangodb/stable/indexes-and-search/indexing/working-with-indexes/vector-indexes/
 */
import type { Json } from '../../contracts/index.ts'
import { type HttpLine, listOf, loose, type Measure, numberOf, numbers, StoreProblem, type StoreRequest, textOf, theList } from './store.ts'

export const TITLE = 'ArangoDB'
/** The first version that makes an index over vectors before there are any, looks for the nearest under a condition, and gives a likeness from -1 to 1. */
const FIRST = [3, 12, 10] as const
export const MEASURES: Readonly<Record<string, { measure: Measure; near: string; isFar?: true }>> = { cosine: { measure: 'cosine', near: 'APPROX_NEAR_COSINE' }, innerProduct: { measure: 'dot', near: 'APPROX_NEAR_INNER_PRODUCT' }, l2: { measure: 'euclid', near: 'APPROX_NEAR_L2', isFar: true } }

/** So many that fit are compared one by one, which is exact. An index over vectors looks into the groups that are nearest, and most of what is in them may not fit. */
export const ONE_BY_ONE = 10_000
/** The database ends a question by itself after so many seconds, when nobody waits for it any more. */
const MOST_SECONDS = 60
export async function ask(line: HttpLine, request: StoreRequest, signal: AbortSignal): Promise<unknown> {
  const { status, answer } = await line.ask({ ...request, path: `/${line.home}/_api/${request.path}`, takes: [...(request.takes ?? []), 400, 404] }, signal)
  if (status < 400 || request.takes?.includes(status)) return answer
  // what it says can hold a value that was searched, so only its number is read
  const number = numberOf(loose(answer).errorNum)
  if (number === 1228) throw new StoreProblem('no_index', `${TITLE} has no such database, or this account may not see it.`)
  if (status === 404) throw new StoreProblem('no_index', `${TITLE} has no such collection, or this account may not see it.`)
  if (/--(experimental-)?vector-index/.test(textOf(loose(answer).errorMessage) ?? '')) throw new StoreProblem('cannot', `This ${TITLE} was started without an index over vectors. Whoever runs it adds "--vector-index true" to its start.`)
  throw new StoreProblem('strange', `${TITLE} refused the question (number ${number ?? 'unknown'}). Its own log says why.`)
}

/** The names and values of a question, each beside its text. */
export class Beside {
  readonly vars: Record<string, Json> = {}
  value(value: Json): string {
    const name = `v${Object.keys(this.vars).length}`
    this.vars[name] = value
    return `@${name}`
  }
  collection(name: string): string {
    this.vars['@c'] = name
    return '@@c'
  }
  /** A field of the part `p`. */
  field(name: string): string {
    return `p.${this.value(name.split('.'))}`
  }
}
export async function rows(line: HttpLine, text: string, { vars }: Beside, signal: AbortSignal): Promise<unknown[]> {
  const answer = loose(await ask(line, { method: 'POST', path: 'cursor', body: { query: text, bindVars: vars, batchSize: 10_000, options: { maxRuntime: MOST_SECONDS } } }, signal))
  return theList(answer.result, TITLE, 'result')
}

export interface VectorIndex {
  name: string
  field: string
  size: number | null
  metric: string
  /** Null: it has not learned yet how the vectors lie, and finds nothing. */
  groups: number | null
}
export async function vectorIndexes(line: HttpLine, index: string, signal: AbortSignal): Promise<VectorIndex[]> {
  const { indexes } = loose(await ask(line, { method: 'GET', path: 'index', query: { collection: index, withHidden: 'true' } }, signal))
  return theList(indexes, TITLE, 'indexes').map(loose).filter(({ type }) => type === 'vector').map(({ name, fields, params, trainingState, shards }) => {
    const { dimension, metric } = loose(params)
    const learned = Object.values(loose(shards)).map((one) => numberOf(loose(one).resolvedNLists) ?? 0)
    return { name: String(name), field: String(listOf(fields)[0]), size: numberOf(dimension), metric: String(metric), groups: trainingState === 'ready' ? Math.max(1, ...learned) : null }
  })
}
export const countOf = async (line: HttpLine, index: string, signal: AbortSignal): Promise<number> => numberOf(loose(await ask(line, { method: 'GET', path: `collection/${encodeURIComponent(index)}/count` }, signal)).count) ?? 0

export async function check(line: HttpLine, signal: AbortSignal): Promise<void> {
  const version = textOf(loose(await ask(line, { method: 'GET', path: 'version' }, signal)).version)
  // a server that is closed up says none
  const said = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number)
  if (!said) return
  const at = FIRST.findIndex((one, n) => one !== said[n])
  if (at >= 0 && said[at]! < FIRST[at]!) throw new StoreProblem('cannot', `This is ${TITLE} ${said.join('.')}, whose index over vectors cannot do what is needed here. The version ${FIRST.join('.')} or a later one is needed.`)
}

/** What comes back of a part `p`, as text, and what is made of it. */
export interface Back<T> {
  text: string
  hits(found: readonly unknown[]): T[]
}
export interface Nearest {
  index: string
  /** The field with the vector. */
  field: string
  vector: ArrayLike<number>
  most: number
  /** Whether everything fits, as far as it can be said before. */
  isAll: boolean
  /** Which parts fit. For the few, `loops` can go through an index first. */
  where(beside: Beside, areFew: boolean): { loops?: string; only: string }
  /** The index over the vectors, when there is one that has learned how they lie. */
  known(): Promise<VectorIndex | null>
  signal: AbortSignal
}
/** The nearest parts that fit, compared one by one when they are few, and otherwise by the index. Its groups can hold less than what was asked for: then all are compared. */
export async function nearest<T>(line: HttpLine, { index, field: name, vector, most, isAll, where, known, signal }: Nearest, make: (beside: Beside) => Back<T>): Promise<T[]> {
  const asking = (areFew: boolean) => {
    const beside = new Beside()
    const [from, field, asked, back] = [beside.collection(index), beside.field(name), beside.value(numbers(vector)), make(beside)]
    const compared = `LET likeness = COSINE_SIMILARITY(${field}, ${asked}) FILTER likeness != null SORT likeness DESC LIMIT ${most} RETURN ${back.text}`
    return { beside, from, field, asked, back, compared, ...where(beside, areFew) }
  }
  if (!isAll) {
    const { beside, from, back, compared, loops = '', only } = asking(true)
    const [answer] = await rows(line, `LET few = (${loops} FOR p IN ${from} FILTER ${only} LIMIT ${ONE_BY_ONE + 1} RETURN p._key)
      LET keys = LENGTH(few) <= ${ONE_BY_ONE} ? few : []
      LET those = (FOR p IN ${from} FILTER p._key IN keys ${compared}) RETURN { few: LENGTH(few), those }`, beside, signal)
    const { few, those } = loose(answer)
    if ((numberOf(few) ?? 0) <= ONE_BY_ONE) return back.hits(listOf(those))
  }
  const by = await known()
  if (by?.groups) {
    const { beside, from, field, asked, back, only } = asking(false)
    const { near, isFar } = MEASURES[by.metric] ?? MEASURES.cosine!
    const looks = Math.min(by.groups, Math.max(20, Math.min(400, Math.ceil(by.groups / 10))))
    const found = await rows(line, `FOR p IN ${from} OPTIONS { indexHint: ${beside.value(by.name)}, forceIndexHint: true } FILTER ${only}
      LET way = ${near}(${field}, ${asked}, { nProbe: ${looks} }) SORT way ${isFar ? 'ASC' : 'DESC'} LIMIT ${most} LET likeness = COSINE_SIMILARITY(${field}, ${asked}) RETURN ${back.text}`, beside, signal)
    if (found.length >= most) return back.hits(found)
  }
  const { beside, from, back, compared, only } = asking(false)
  return back.hits(await rows(line, `FOR p IN ${from} FILTER ${only} ${compared}`, beside, signal))
}
