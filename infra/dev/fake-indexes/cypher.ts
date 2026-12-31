/**
 * The part of Cypher 5 that an index and a graph of facts need: https://neo4j.com/docs/cypher-manual/current/clauses/. What stands in the place of a
 * value: `cypher-terms.ts`. What it refuses, and the code that it gives to it, was seen at the programs 5.26.35 and 2026.11.0 on 30 December 2026.
 */
import { type Env, isTrue, type Pattern, type Term, Terms } from './cypher-terms.ts'
import { type Graph, type Index, Item, keyOf, Node, order, Refused, syntax, typeOf, type Value, wrongType } from './cypher-values.ts'
import { isObject } from './shelf.ts'

export interface Answer { names: string[]; rows: Value[][] }
/** What a part of the question makes of the rows that come to it. */
type Step = (rows: Env[]) => Env[]

const refusal = (of: string, message: string): Refused => new Refused(`Neo.ClientError.${of}`, message)
/** Under which names an answer comes. */
const COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'db.index.vector.querynodes': ['node', 'score'], 'db.index.fulltext.querynodes': ['node', 'score'], 'dbms.components': ['name', 'versions', 'edition'], 'db.awaitindexes': [], 'db.create.setnodevectorproperty': [],
  'db.labels': ['label'], 'db.relationshiptypes': ['relationshipType'],
}

export class Question extends Terms {
  /** It changes something. Which kind of change, or null. */
  private changes: 'nodes' | 'schema' | null = null

  constructor(text: string, given: Env, graph: Graph, private readonly version: string) {
    super(text, given, graph)
  }

  /** `mayWrite`: what the session was opened for. */
  run(mayWrite: boolean): Answer {
    const { reader } = this
    if (reader.take('CYPHER') && !['5', '25'].includes(reader.kind('number'))) throw syntax('Invalid input: expected 5 or 25')
    const steps: Step[] = []
    let names: string[] | null = null
    if (['CREATE', 'DROP', 'SHOW'].includes(reader.next?.text.toUpperCase() ?? '') && reader.later?.text !== '(') {
      const answer = this.schema()
      reader.end()
      if (this.changes && !mayWrite) throw refusal('Statement.AccessMode', 'Schema operations not allowed in READ mode')
      return answer()
    }
    while (reader.next && names === null) {
      if (reader.take('RETURN')) {
        const list = this.projected(true)
        steps.push(list.step)
        names = list.names
      } else steps.push(this.clause())
    }
    reader.end()
    if (steps.length === 0) throw syntax('Unexpected end of input: expected a clause')
    if (this.changes && !mayWrite) throw refusal('Statement.AccessMode', 'Writing in read access mode not allowed. Attempted write to neo4j')
    const rows = steps.reduce((all, step) => step(all), [{}] as Env[])
    return { names: names ?? [], rows: names === null ? [] : rows.map((row) => names.map((name) => row[name] ?? null)) }
  }

  private clause(): Step {
    const { reader } = this
    if (this.words('OPTIONAL', 'MATCH')) return this.match(true)
    if (reader.take('MATCH')) return this.match(false)
    if (reader.take('UNWIND')) return this.unwind()
    if (reader.take('WITH')) return this.projected(false).step
    if (reader.take('CALL')) return reader.is('{') ? this.inner() : this.procedure()
    this.changes = 'nodes'
    if (reader.take('CREATE')) return this.create()
    if (reader.take('MERGE')) return this.merge()
    if (reader.take('SET')) return this.set()
    if (reader.take('REMOVE')) return this.takeOff()
    const isWhole = reader.take('DETACH')
    if (!reader.take('DELETE')) throw reader.refuse(`'${reader.next!.text}': expected a clause`)
    const all = [this.term()]
    while (reader.take(',')) all.push(this.term())
    return (rows) => {
      // first what is to go, because one that is gone has no values any more
      const items = rows.flatMap((row) => all.map((one) => one(row)))
      for (const item of items) if (item instanceof Item) this.graph.remove(item, isWhole)
      return rows
    }
  }
  private patterns(): { all: Pattern[]; names: string[] } {
    const [all, names]: [Pattern[], string[]] = [[], []]
    do {
      const { pattern, names: more } = this.pattern()
      all.push(pattern)
      names.push(...more)
    } while (this.reader.take(','))
    for (const name of names) this.known.add(name)
    return { all, names }
  }
  private where(): (row: Env) => boolean {
    if (!this.reader.take('WHERE')) return () => true
    const fits = this.term()
    return (row) => isTrue(fits(row)) === true
  }
  private match(isLoose: boolean): Step {
    const { all, names } = this.patterns()
    const fits = this.where()
    return (rows) => rows.flatMap((row) => {
      const found = [...this.found(row, all)].filter(fits)
      return found.length === 0 && isLoose ? [{ ...row, ...Object.fromEntries(names.map((name) => [name, null])) }] : found
    })
  }
  private unwind(): Step {
    const list = this.term()
    this.reader.need('AS')
    const name = this.variable(true)
    return (rows) => rows.flatMap((row) => { const value = list(row); return (Array.isArray(value) ? value : value === null ? [] : [value]).map((one) => ({ ...row, [name]: one })) })
  }

  /** What stands behind WITH or RETURN. */
  private projected(isLast: boolean): { names: string[]; step: Step } {
    const { reader } = this
    const isOnce = reader.take('DISTINCT')
    const gathered = (this.gathered = [] as NonNullable<Terms['gathered']>)
    const all: Array<{ name: string; one: Term; isGroup: boolean }> = []
    if (reader.take('*')) for (const name of this.known) all.push({ name, one: (row) => row[name] ?? null, isGroup: true })
    else do {
      const [from, before] = [reader.place, gathered.length]
      const isVariable = this.known.has(reader.next?.text.replaceAll('`', '') ?? '')
      const one = this.term()
      const [said, isAlone] = [reader.since(from).replaceAll('`', ''), reader.place === from + 1]
      if (reader.take('AS')) all.push({ name: this.name(), one, isGroup: gathered.length === before })
      else if (isLast || (isVariable && isAlone)) all.push({ name: said, one, isGroup: gathered.length === before })
      else throw syntax('Expression in WITH must be aliased (use AS)')
    } while (reader.take(','))
    this.gathered = null
    const names = all.map(({ name }) => name)
    const by: Array<{ of: Term; isDown: boolean }> = []
    if (this.words('ORDER', 'BY')) this.inside(names, () => {
      do {
        const of = this.term()
        by.push({ of, isDown: reader.take('DESC') })
        reader.take('ASC')
      } while (reader.take(','))
    })
    const skips = reader.take('SKIP') ? this.term() : null
    const most = reader.take('LIMIT') ? this.term() : null
    this.known = new Set(names)
    const fits = isLast ? (): boolean => true : this.where()
    const count = (of: Term): number => { const value = of({}); if (typeof value !== 'bigint' || value < 0n) throw syntax(`LIMIT: Invalid input. '${String(value)}' is not a valid value. Must be a non-negative integer.`); return Number(value) }
    const step: Step = (rows) => {
      const groups = new Map<string, Env[]>()
      const grouping = all.filter(({ isGroup }) => isGroup)
      if (gathered.length === 0) for (const [n, row] of rows.entries()) groups.set(String(n), [row])
      else for (const row of rows) { const key = grouping.map(({ one }) => keyOf(one(row))).join('|'); groups.set(key, [...(groups.get(key) ?? []), row]) }
      if (gathered.length > 0 && grouping.length === 0 && rows.length === 0) groups.set('', [])
      let made = [...groups.values()].map((group) => {
        const before = { ...group[0], ...Object.fromEntries(gathered.map((one, n) => [`#${n + 1}`, this.gather(one, group)])) }
        return { before, row: Object.fromEntries(all.map(({ name, one }) => [name, one(before)])) as Env }
      })
      if (isOnce) made = [...new Map(made.map((one) => [keyOf(Object.values(one.row)), one])).values()]
      if (by.length > 0) {
        const keyed = made.map((one) => ({ one, its: by.map(({ of }) => of({ ...one.before, ...one.row })) }))
        // what is nothing comes last, and first when the largest do
        const way = (a: Value, b: Value): number => (a === null || b === null ? Number(a === null) - Number(b === null) : (order(a, b) ?? (keyOf(a) < keyOf(b) ? -1 : 1)))
        made = keyed.sort((a, b) => by.reduce((sum, { isDown }, n) => sum || way(a.its[n]!, b.its[n]!) * (isDown ? -1 : 1), 0)).map(({ one }) => one)
      }
      return made.slice(skips ? count(skips) : 0, most ? (skips ? count(skips) : 0) + count(most) : undefined).map(({ row }) => row).filter(fits)
    }
    return { names, step }
  }

  /** `CALL { WITH p … RETURN … }` */
  private inner(): Step {
    const { reader } = this
    const outer = this.known
    reader.need('{')
    const steps: Step[] = []
    // it sees only what it names at its beginning
    this.known = reader.is('WITH') ? new Set(outer) : new Set()
    let names: string[] = []
    while (!reader.is('}')) {
      if (reader.take('RETURN')) {
        const list = this.projected(true)
        steps.push(list.step)
        names = list.names
      } else steps.push(this.clause())
    }
    reader.need('}')
    this.known = new Set([...outer, ...names])
    return (rows) => rows.flatMap((row) => {
      const found = steps.reduce((all, step) => step(all), [row])
      return names.length === 0 ? [row] : found.map((one) => ({ ...row, ...Object.fromEntries(names.map((name) => [name, one[name] ?? null])) }))
    })
  }
  private procedure(): Step {
    const { reader } = this
    const name = this.called()
    const columns = COLUMNS[name.toLowerCase()]
    if (!columns) throw refusal('Procedure.ProcedureNotFound', `There is no procedure with the name \`${name}\` registered for this database instance.`)
    const given = reader.is('(') ? this.arguments() : []
    if (name.startsWith('db.create.')) this.changes = 'nodes'
    const back: Array<[string, string]> = []
    if (reader.take('YIELD')) do {
      const from = reader.kind('word')
      if (!columns.includes(from)) throw syntax(`Unknown procedure output: \`${from}\``)
      back.push([from, reader.take('AS') ? this.name() : from])
    } while (reader.take(','))
    for (const [, as] of back) this.known.add(as)
    const fits = back.length > 0 ? this.where() : (): boolean => true
    return (rows) => rows.flatMap((row) => {
      const found = this.answered(name.toLowerCase(), given.map((one) => one(row)))
      return found === null ? [row] : found.map((one) => ({ ...row, ...Object.fromEntries(back.map(([from, as]) => [as, one[from] ?? null])) }))
    }).filter(fits)
  }
  /** Null: it only does something. */
  private answered(name: string, [first = null, second = null, third = null]: Value[]): Env[] | null {
    if (name === 'dbms.components') return [{ name: 'Neo4j Kernel', versions: [this.version], edition: 'community' }, { name: 'Cypher', versions: ['5', '25'], edition: '' }]
    // it knows each one that was ever used, also when nothing has it any more
    if (name === 'db.labels') return [...this.graph.labels].map((label) => ({ label }))
    if (name === 'db.relationshiptypes') return [...this.graph.types].map((relationshipType) => ({ relationshipType }))
    if (name === 'db.index.vector.querynodes') {
      try {
        return this.graph.near(first, second, third)
      } catch (error) {
        // the older ones have one code for all that goes wrong in there
        throw error instanceof Refused && this.version.startsWith('5.') ? refusal('Procedure.ProcedureCallFailed', error.message) : error
      }
    }
    if (name === 'db.index.fulltext.querynodes') return this.graph.words(first, second, third)
    if (name === 'db.create.setnodevectorproperty') {
      if (!(first instanceof Node) || typeof second !== 'string') throw wrongType('A node and the name of a property are needed')
      if (!Array.isArray(third) || third.length === 0 || !third.every((one) => typeof one === 'number')) throw refusal('Procedure.ProcedureCallFailed', 'Failed to invoke procedure: the vector has to be a list of numbers')
      // it keeps them with seven digits
      this.graph.set(first, { [second]: third.map((one) => Math.fround(one as number)) })
    }
    return null
  }

  private values(term: Term | null, row: Env): Env {
    const value = term?.(row) ?? {}
    return value instanceof Item ? value.values : (value as Env)
  }
  private made(row: Env, { nodes, ways }: Pattern): Env {
    const next = { ...row }
    const all = nodes.map(({ name, labels, values }) => {
      const bound = name === null ? undefined : next[name]
      if (bound instanceof Node) return bound
      if (bound === null) throw refusal('Statement.EntityNotFound', `Failed to create relationship, node \`${name}\` is missing.`)
      const node = this.graph.addNode(labels, this.values(values, next))
      if (name !== null) next[name] = node
      return node
    })
    for (const [n, { name, types, to, values }] of ways.entries()) {
      const [from, end] = to === 'in' ? [all[n + 1]!, all[n]!] : [all[n]!, all[n + 1]!]
      const relation = this.graph.relate(types[0]!, from, end, this.values(values, next))
      if (name !== null) next[name] = relation
    }
    return next
  }
  private create(): Step {
    const { all } = this.patterns()
    if (all.some(({ ways }) => ways.some(({ types, to }) => types.length !== 1 || to === 'both'))) throw syntax('Exactly one relationship type and a direction must be specified for CREATE.')
    return (rows) => rows.map((row) => all.reduce((one, pattern) => this.made(one, pattern), row))
  }
  private merge(): Step {
    const { pattern, names } = this.pattern()
    for (const name of names) this.known.add(name)
    const [onNew, onFound]: [Step[], Step[]] = [[], []]
    while (this.reader.take('ON')) {
      const isNew = this.reader.take('CREATE')
      if (!isNew) this.reader.need('MATCH')
      this.reader.need('SET')
      ;(isNew ? onNew : onFound).push(this.set())
    }
    return (rows) => rows.flatMap((row) => {
      const found = [...this.found(row, [pattern])]
      const isNew = found.length === 0
      return (isNew ? onNew : onFound).reduce((all, step) => step(all), isNew ? [this.made(row, pattern)] : found)
    })
  }
  private set(): Step {
    const { reader } = this
    const all: Array<(row: Env) => void> = []
    do {
      const name = this.variable()
      const item = (row: Env): Item | null => { const value = row[name] ?? null; if (value !== null && !(value instanceof Item)) throw wrongType(`Expected a node, and it is ${typeOf(value)}`); return value }
      if (reader.is(':')) {
        const labels = this.labels()
        all.push((row) => { const node = item(row); if (node instanceof Node) this.graph.label(node, labels, true) })
      } else if (reader.take('.')) {
        const field = this.name()
        reader.need('=')
        const value = this.term()
        all.push((row) => { const one = item(row); if (one) this.graph.set(one, { [field]: value(row) }) })
      } else {
        const isAll = !reader.take('+=')
        if (isAll) reader.need('=')
        const value = this.term()
        all.push((row) => { const one = item(row); if (one) this.graph.set(one, this.values(value, row), isAll) })
      }
    } while (reader.take(','))
    return (rows) => { for (const row of rows) for (const one of all) one(row); return rows }
  }
  private takeOff(): Step {
    const all: Array<(row: Env) => void> = []
    do {
      const name = this.variable()
      if (this.reader.is(':')) {
        const labels = this.labels()
        all.push((row) => { const node = row[name]; if (node instanceof Node) this.graph.label(node, labels, false) })
        continue
      }
      this.reader.need('.')
      const field = this.name()
      all.push((row) => { const one = row[name]; if (one instanceof Item) this.graph.set(one, { [field]: null }) })
    } while (this.reader.take(','))
    return (rows) => { for (const row of rows) for (const one of all) one(row); return rows }
  }

  // --- Indexes and rules -------------------------------------------------------------------------------------------------------------------------------

  private schema(): () => Answer {
    const { reader } = this
    const done = (work: () => void) => (): Answer => { work(); return { names: [], rows: [] } }
    if (reader.take('SHOW')) return this.shown()
    this.changes = 'schema'
    const { indexes } = this.graph
    if (reader.take('DROP')) {
      const isRule = reader.take('CONSTRAINT')
      if (!isRule) reader.need('INDEX')
      const name = this.name()
      const isLoose = this.words('IF', 'EXISTS')
      return done(() => {
        const index = indexes.get(name)
        if (index && (index.rule !== null) === isRule) indexes.delete(name)
        else if (index || !isLoose) throw new Refused(`Neo.DatabaseError.Schema.${isRule ? 'Constraint' : 'Index'}DropFailed`, `Unable to drop ${isRule ? 'constraint' : 'index'} '${name}': No such one.`)
      })
    }
    reader.need('CREATE')
    const isRule = reader.take('CONSTRAINT')
    const type = reader.take('VECTOR') ? 'VECTOR' : reader.take('FULLTEXT') ? 'FULLTEXT' : 'RANGE'
    if (!isRule) reader.need('INDEX')
    const name = this.name()
    const isLoose = this.words('IF', 'NOT', 'EXISTS')
    for (const one of ['FOR', '(']) reader.need(one)
    // `()-[r:BUILT_INTO]-()`
    const isOfRelations = reader.take(')')
    if (isOfRelations) for (const one of ['-', '[']) reader.need(one)
    const variable = this.name()
    const [label] = this.labels()
    for (const one of isOfRelations ? [']', '-', '(', ')'] : [')']) reader.need(one)
    const field = (): string => { if (this.name() !== variable) throw syntax('Variable not defined'); reader.need('.'); return this.name() }
    let fields: string[]
    if (isRule) {
      reader.need('REQUIRE')
      fields = [field()]
      for (const one of ['IS', 'UNIQUE']) reader.need(one)
    } else {
      reader.need('ON')
      const isEach = type === 'FULLTEXT'
      if (isEach) reader.need('EACH')
      reader.need(isEach ? '[' : '(')
      fields = [field()]
      while (reader.take(',')) fields.push(field())
      reader.need(isEach ? ']' : ')')
    }
    const options = reader.take('OPTIONS') ? this.map() : null
    return done(() => {
      const given = (options?.({}) as Env | undefined)?.indexConfig
      const config = (isObject(given) ? given : {}) as Env
      const index: Index = { name, type, isOfRelations, label: label!, fields, config: type === 'VECTOR' ? { ...config, 'vector.similarity_function': String(config['vector.similarity_function'] ?? 'cosine').toUpperCase() } : config, rule: isRule ? name : null, isReady: true }
      if (Number(config['vector.dimensions'] ?? 1) > 4_096) throw refusal('General.InvalidArguments', "'vector.dimensions' must be between 1 and 4096 inclusively")
      const isLike = (one: Index): boolean => one.type === type && one.isOfRelations === isOfRelations && one.label === label && one.fields.join('|') === fields.join('|')
      const other = indexes.get(name) ?? [...indexes.values()].find(isLike)
      if (other && isLoose) return
      if (other?.name === name && isLike(other) && (other.rule !== null) === isRule) throw refusal('Schema.EquivalentSchemaRuleAlreadyExists', `An equivalent one already exists, '${name}'.`)
      if (other) throw refusal(`Schema.${isRule ? 'Constraint' : 'Index'}${other.name === name ? 'WithNameAlreadyExists' : 'AlreadyExists'}`, `There already exists one called '${other.name}'.`)
      if (isRule) {
        const has = this.graph.all(label!, isOfRelations).flatMap(({ values }) => (values[fields[0]!] === undefined ? [] : [keyOf(values[fields[0]!]!)]))
        if (new Set(has).size < has.length) throw refusal('Schema.ConstraintCreationFailed', 'Unable to create the constraint: two of them have the same value.')
      }
      indexes.set(name, index)
    })
  }
  private shown(): () => Answer {
    const { reader } = this
    const isRules = reader.take('CONSTRAINTS')
    if (!isRules) reader.need('INDEXES')
    reader.need('YIELD')
    do this.variable(true)
    while (reader.take(','))
    const fits = this.where()
    const list = reader.take('RETURN') ? this.projected(true) : { names: [...this.known], step: (rows: Env[]) => rows }
    return () => {
      // two that every database has from the beginning belong to no label
      const every = ['NODE', 'RELATIONSHIP'].map((entityType, n): Env => ({ name: `index_${n}`, type: 'LOOKUP', state: 'ONLINE', entityType, labelsOrTypes: null, properties: null, options: { indexConfig: {} }, owningConstraint: null }))
      const all = [...this.graph.indexes.values()].map(({ name, type, isOfRelations, label, fields, config, rule, isReady }): Env => ({ name, type, state: isReady ? 'ONLINE' : 'POPULATING', entityType: isOfRelations ? 'RELATIONSHIP' : 'NODE', labelsOrTypes: [label], properties: fields, options: { indexConfig: config }, owningConstraint: rule }))
      const rules = all.filter(({ owningConstraint }) => owningConstraint !== null).map(({ name, entityType, labelsOrTypes, properties }): Env => ({ name, type: `${entityType === 'NODE' ? 'NODE' : 'RELATIONSHIP'}_PROPERTY_UNIQUENESS`, entityType: entityType!, labelsOrTypes: labelsOrTypes!, properties: properties!, ownedIndex: name! }))
      return { names: list.names, rows: list.step((isRules ? rules : [...every, ...all]).filter(fits)).map((row) => list.names.map((name) => row[name] ?? null)) }
    }
  }
}
