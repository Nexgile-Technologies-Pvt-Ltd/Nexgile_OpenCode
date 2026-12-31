/**
 * A made-up Neptune, the graph as a database and the one for analytics: https://docs.aws.amazon.com/neptune-analytics/latest/apiref/API_ExecuteQuery.html
 * and https://docs.aws.amazon.com/neptune/latest/data-api/API_ExecuteOpenCypherQuery.html. It knows the few forms of openCypher that a search needs,
 * and there is no program of it for a machine, so this is from its pages alone. Whether a request is signed is looked at, and not the signature itself.
 */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { compared, type Fields, isObject, isVector, listOf, nearest, otherThan, piecesOf, Reader, type Row } from './shelf.ts'

/** A node, with one label. */
interface Node extends Row { label: string }
type Name = 'neptune' | 'neptune-analytics'

const no = (status: number, code: string, message: string): No => new No({ status, body: { requestId: 'made-up', code, detailedMessage: message, message } })
const wrong = (message: string): No => no(400, 'MalformedQueryException', message)

class Query {
  private readonly reader: Reader
  constructor(private readonly text: string, private readonly parameters: Fields, private readonly nodes: Map<string, Node>, private readonly hasVectors: boolean) {
    this.reader = new Reader(piecesOf(text, [['', /\s+/], ['text', /"(?:[^"\\\n]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/], ['quoted', /`(?:[^`]|``)*`/], ['number', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['parameter', /\$\w+/], ['word', /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/], ['sign', /<=|>=|<>|[(){}[\]:,.<>=|+]/]], (at) => wrong(`Invalid input at ${at}`)), (what) => wrong(`Invalid input: ${what} in ${text.slice(0, 200)}`))
  }
  private name(): string {
    return this.reader.kind('quoted').slice(1, -1).replaceAll('``', '`')
  }
  private parameter(): unknown {
    const name = this.reader.kind('parameter').slice(1)
    if (!Object.hasOwn(this.parameters, name)) throw wrong(`Parameter ${name} is missing`)
    return this.parameters[name]
  }
  /** `(n:`Label`)` */
  private match(): Node[] {
    for (const one of ['MATCH', '(', 'n', ':']) this.reader.need(one)
    const label = this.name()
    this.reader.need(')')
    return [...this.nodes.values()].filter((one) => one.label === label)
  }
  private property(): (node: Row) => unknown {
    for (const one of ['n', '.']) this.reader.need(one)
    const name = this.name()
    return ({ values }) => values[name] ?? null
  }

  /** True, false, or null for "nobody knows". */
  private condition(): (node: Row) => boolean | null {
    const { reader } = this
    if (reader.take('true')) return () => true
    if (reader.take('coalesce')) {
      reader.need('(')
      const one = this.comparison()
      for (const next of [',', 'false', ')']) reader.need(next)
      return (node) => one(node) ?? false
    }
    if (reader.take('(')) {
      if (reader.take('NOT')) {
        const one = this.condition()
        reader.need(')')
        return (node) => { const is = one(node); return is === null ? null : !is }
      }
      const all = [this.condition()]
      const word = reader.is('AND') ? 'AND' : 'OR'
      while (reader.take(word)) all.push(this.condition())
      reader.need(')')
      return (node) => { const each = all.map((one) => one(node)); return each.includes(word === 'OR') ? word === 'OR' : each.includes(null) ? null : word === 'AND' }
    }
    return this.comparison()
  }
  private comparison(): (node: Row) => boolean | null {
    const { reader } = this
    if (reader.take('id')) {
      for (const one of ['(', 'n', ')', '=']) reader.need(one)
      const wanted = this.parameter()
      return ({ id }) => id === wanted
    }
    const of = this.property()
    if (reader.take('IS')) {
      reader.need('NOT')
      reader.need('NULL')
      return (node) => of(node) !== null
    }
    if (reader.take('STARTS')) {
      reader.need('WITH')
      const text = this.parameter()
      return (node) => { const has = of(node); return typeof has === 'string' && typeof text === 'string' ? has.startsWith(text) : null }
    }
    if (reader.take('IN')) {
      const all = this.parameter()
      if (!Array.isArray(all)) throw wrong('IN needs a list')
      return (node) => { const has = of(node); return has === null ? null : all.includes(has) }
    }
    const sign = reader.kind('sign')
    const other = this.parameter()
    return (node) => { const way = compared(of(node), other); return way === undefined ? null : ({ '<': way < 0, '<=': way <= 0, '>': way > 0, '>=': way >= 0, '=': way === 0 } as Record<string, boolean>)[sign]! }
  }

  /** `id(n) AS id, n.`text` AS f0 …` */
  private back(): (node: Row, score?: number) => Fields {
    const { reader } = this
    const all: Array<[string, (node: Row, score?: number) => unknown]> = []
    do {
      const from = reader.next?.text
      let one: (node: Row, score?: number) => unknown
      if (from === 'id') {
        for (const next of ['id', '(', 'n', ')']) reader.need(next)
        one = ({ id }) => id
      } else if (from === 'score') {
        reader.need('score')
        one = (_, score) => score
        all.push(['score', one])
        continue
      } else one = this.property()
      reader.need('AS')
      all.push([reader.kind('word'), one])
    } while (reader.take(','))
    return (node, score) => Object.fromEntries(all.map(([name, one]) => [name, one(node, score)]))
  }
  private limit(): number {
    this.reader.need('LIMIT')
    return Number(this.reader.kind('number'))
  }
  private done<T>(value: T): T {
    this.reader.end()
    return value
  }

  run(): Fields[] {
    const { reader } = this
    if (reader.is('CALL')) return this.near()
    const nodes = this.match()
    if (reader.take('WITH')) {
      reader.need('n')
      const some = nodes.slice(0, this.limit())
      for (const one of ['CALL', 'neptune.algo.vectors.get', '(', 'n', ')', 'YIELD', 'embedding', 'RETURN', 'embedding']) reader.need(one)
      if (!this.hasVectors) throw wrong('neptune.algo.vectors.get is not known')
      return this.done(some.map(({ vectors }) => ({ embedding: vectors[''] ?? null })))
    }
    const fits = reader.take('WHERE') ? this.condition() : () => true
    const fitting = nodes.filter((node) => fits(node) === true)
    if (reader.take('WITH')) return this.words(fitting)
    reader.need('RETURN')
    if (reader.take('count')) {
      for (const one of ['(', 'n', ')', 'AS', 'parts']) reader.need(one)
      return this.done([{ parts: fitting.length }])
    }
    if (reader.take('properties')) {
      for (const one of ['(', 'n', ')', 'AS', 'p']) reader.need(one)
      return this.done(fitting.slice(0, this.limit()).map(({ values }) => ({ p: values })))
    }
    const back = this.back()
    return this.done(fitting.slice(0, this.limit()).map((node) => back(node)))
  }

  /** `WITH n, size([w IN $words WHERE toLower(n.`text`) CONTAINS w]) AS has WHERE has > 0 RETURN … ORDER BY has DESC LIMIT 40` */
  private words(nodes: Node[]): Fields[] {
    const { reader } = this
    for (const one of ['n', ',', 'size', '(', '[', 'w', 'IN']) reader.need(one)
    const words = this.parameter() as string[]
    for (const one of ['WHERE', 'toLower', '(']) reader.need(one)
    const of = this.property()
    for (const one of [')', 'CONTAINS', 'w', ']', ')', 'AS', 'has', 'WHERE', 'has', '>', '0', 'RETURN']) reader.need(one)
    const back = this.back()
    for (const one of ['ORDER', 'BY', 'has', 'DESC']) reader.need(one)
    const most = this.limit()
    const has = (node: Node): number => words.filter((word) => String(of(node) ?? '').toLowerCase().includes(word)).length
    return this.done(nodes.filter((node) => has(node) > 0).sort((a, b) => has(b) - has(a)).slice(0, most).map((node) => back(node)))
  }

  /** A map or a list, written into the question. */
  private value(): unknown {
    const { reader } = this
    if (reader.take('{')) {
      const all: Fields = {}
      while (!reader.take('}')) {
        const name = reader.kind('word')
        reader.need(':')
        all[name] = this.value()
        if (!reader.is('}')) reader.need(',')
      }
      return all
    }
    if (reader.take('[')) {
      const all: unknown[] = []
      while (!reader.take(']')) {
        all.push(this.value())
        if (!reader.is(']')) reader.need(',')
      }
      return all
    }
    if (reader.next?.kind === 'text') return JSON.parse(reader.kind('text')) as string
    if (reader.next?.kind === 'number') return Number(reader.kind('number'))
    const word = reader.kind('word')
    if (word !== 'true' && word !== 'false') throw wrong(`${word} is no value`)
    return word === 'true'
  }
  private only(value: unknown): [string, any] {
    const [first, ...others] = Object.entries(isObject(value) ? value : {})
    if (!first || others.length > 0) throw wrong('vertexFilter: one operator is needed')
    return first
  }
  private vertexFilter(filter: unknown): (node: Node) => boolean {
    const [operator, of] = this.only(filter)
    if (operator === 'andAll' || operator === 'orAll') {
      if (!Array.isArray(of) || of.length < 2) throw wrong(`vertexFilter: ${operator} needs at least two filters`)
      const all = of.map((one) => this.vertexFilter(one))
      return (node) => (operator === 'andAll' ? all.every((one) => one(node)) : all.some((one) => one(node)))
    }
    const { property, value } = of as Fields
    if (otherThan(of, ['property', 'value']) !== undefined || typeof property !== 'string') throw wrong('vertexFilter: property and value are needed')
    const has = (node: Node): unknown => (property === '~label' ? node.label : node.values[property])
    if (operator === 'in' || operator === 'notIn') {
      if (!Array.isArray(value)) throw wrong(`vertexFilter: ${operator} needs a list`)
      return (node) => (has(node) === undefined ? operator === 'notIn' : value.includes(has(node)) === (operator === 'in'))
    }
    if (operator === 'equals' || operator === 'notEquals') return (node) => (has(node) === value) === (operator === 'equals')
    if (operator === 'startsWith') return (node) => String(has(node) ?? '').startsWith(String(value))
    const ways: Record<string, (way: number) => boolean> = { lessThan: (w) => w < 0, lessThanOrEquals: (w) => w <= 0, greaterThan: (w) => w > 0, greaterThanOrEquals: (w) => w >= 0 }
    if (!ways[operator] || typeof value !== 'number') throw wrong(`vertexFilter: ${operator} needs a number`)
    return (node) => { const way = compared(has(node), value); return way !== undefined && ways[operator]!(way) }
  }
  private near(): Fields[] {
    const { reader } = this
    if (!this.hasVectors) throw wrong('neptune.algo.vectors.topK.byEmbedding is not known')
    for (const one of ['CALL', 'neptune.algo.vectors.topK.byEmbedding', '(']) reader.need(one)
    const { embedding, topK, vertexFilter, ...others } = this.value() as Fields
    if (Object.keys(others).length > 0) throw wrong(`${Object.keys(others)[0]} is not known`)
    for (const one of [')', 'YIELD', 'node', ',', 'score', 'WITH', 'node', 'AS', 'n', ',', 'score', 'RETURN']) reader.need(one)
    const back = this.back()
    for (const one of ['ORDER', 'BY', 'score']) reader.need(one)
    const [first] = this.nodes.values()
    if (!isVector(embedding, first?.vectors['']?.length)) throw wrong('The dimension of the embedding is not the one of the graph')
    const fits = this.vertexFilter(vertexFilter)
    return this.done(nearest(this.nodes.values(), { name: '', vector: embedding, most: topK, way: 'euclid', fits: (row) => fits(row as Node) }).map(({ row, near }) => back(row, near)))
  }
}

export function startNeptune(name: Name, { port }: { port?: number } = {}) {
  const nodes = new Map<string, Node>()
  const service = name === 'neptune' ? 'neptune-db' : 'neptune-graph'
  const answer = ({ method, steps, headers, body }: Asked): Reply => {
    // what its owner loads in another way
    if (steps[0] === '_load' && method === 'POST') {
      for (const node of listOf(body.nodes) as Node[]) nodes.set(node.id, node)
      if (body.drop) for (const node of [...nodes.values()]) if (node.label === body.drop) nodes.delete(node.id)
      return { status: 200, body: { nodes: nodes.size } }
    }
    const signed = /^AWS4-HMAC-SHA256 Credential=[^/]+\/\d{8}\/[a-z0-9-]+\/([a-z-]+)\/aws4_request, ?SignedHeaders=[^,]+, ?Signature=[0-9a-f]{64}$/.exec(headers.authorization ?? '')
    if (!signed || headers['x-amz-date'] === undefined) return { status: 403, body: { message: 'Missing Authentication Token', code: 'AccessDeniedException' } }
    if (steps[0] === 'status' && name === 'neptune' && method === 'GET') return { status: 200, body: { status: 'healthy', role: 'writer', dbEngineVersion: '1.4.6.0' } }
    if (signed[1] !== service) return { status: 403, body: { message: `Credential should be scoped to correct service: '${service}'.`, code: 'AccessDeniedException' } }
    const way = name === 'neptune' ? 'opencypher' : 'queries'
    if (method !== 'POST' || steps.join('/') !== way) return { status: 404, body: { code: 'ResourceNotFoundException', message: 'not found' } }
    const { query, parameters, language } = body as Fields
    const other = otherThan(body, name === 'neptune' ? ['query', 'parameters'] : ['query', 'parameters', 'language'])
    if (other !== undefined || typeof query !== 'string') throw no(400, 'BadRequestException', `The request has no field ${String(other)}`)
    if (name === 'neptune-analytics' && (language !== 'OPEN_CYPHER' || headers.graphidentifier === undefined)) throw no(400, 'ValidationException', 'language and graphIdentifier are needed')
    // one of them wants a text with JSON, the other an object
    if (parameters !== undefined && typeof parameters !== (name === 'neptune' ? 'string' : 'object')) throw no(400, 'ValidationException', 'parameters has another form')
    const values: unknown = typeof parameters === 'string' ? JSON.parse(parameters) : (parameters ?? {})
    return { status: 200, body: { results: new Query(query, values as Fields, nodes, name === 'neptune-analytics').run() } }
  }
  return startStore({
    signIn: null,
    noSignIn: { status: 403, body: { code: 'AccessDeniedException', message: 'The security token included in the request is expired' } },
    failure: (status) => ({ status, body: { code: status === 429 ? 'ThrottlingException' : 'InternalFailureException', message: 'ordered' } }),
    notJson: { status: 400, body: { code: 'BadRequestException', message: 'no JSON' } },
    answer,
  }, port)
}
