/** What each entry of a package needs of its sources: which columns, which operation with which fields, which sentence. */
import type { Expr } from '@nexgile/agent-spec/expr'
import { checkAcross, checkNumber, partsOf, Reach } from '@nexgile/agent-spec/meanings'
import { answerOf, isObjectLink, isObjectNumber, objectsAsked, pathFields, sourcesOf, thingsSearched, type AgentPackage, type DataSchema, type Source } from '@nexgile/agent-spec/schema'
import { partId } from '@nexgile/agent-spec/tables'
import { elementsIn, fieldOfName, readTemplate, referenceOf, type TemplateElement } from '@nexgile/agent-spec/xml'
import { routeOf } from '../from-openapi/operations.ts'
import { type ChosenWord, wordsIn } from './words.ts'

export const ENTRY_PARTS = ['objects', 'links', 'numbers', 'rules', 'reads', 'actions'] as const
export type EntryPart = (typeof ENTRY_PARTS)[number]
/** As the Runtime names an entry: `object/invoice`. */
export const ENTRY_KIND: Record<EntryPart, string> = { objects: 'object', links: 'link', numbers: 'number', rules: 'rule', reads: 'read', actions: 'action' }

export interface ColumnNeed {
  name: string
  /** The shape that the entry gives it, when it gives one. */
  shape?: DataSchema
}
export interface TableNeed {
  /** As the entry writes it: `finance.invoices`. */
  table: string
  /**
   * A read asks the database for exactly this name, takes the columns as they are and makes the shapes of them. An object says where it lies in
   * the words of a person, and what it says about a column can come from a query that changes it.
   */
  isRead?: true
  /** The place that a source names. Its last part can be a column: `finance.invoices.status`. */
  isPlace?: true
  columns: ColumnNeed[]
  /** Columns that together make one row different from all others. */
  key?: string[]
  /** The columns of another table that these ones mean. */
  link?: { columns: string[]; to: string; toColumns: string[] }
  /** The words by which a number chooses its rows in it. */
  words?: ChosenWord[]
}
/** What an entry sends at one place, as deep as it says it: a group by its fields, or a list. Null: a single value, or one of which only a run knows what is in it. */
export type Sent = { fields: Record<string, Sent> } | { items: Sent } | null
export interface OperationNeed {
  method: string
  path: string
  /** What the entry sends, by where it stands. Null: the entry only comes from this operation and does not call it. */
  sends: { query: string[]; body: Sent | 'nothing'; headers: string[]; /** Null: it takes nothing over from the answer. */ answer: DataSchema | null } | null
  /** Fields that the entry has from the answer, wherever they stand in it. */
  fields: string[]
}
export interface SentenceNeed {
  quote?: string
  digest?: string
  place?: string
}

export interface DatabaseNeed {
  kind: 'database'
  /** The name of the connection. */
  ref: string
  tables: TableNeed[]
  /** The read has a query that a person wrote: the database is asked whether it still knows everything in it. This is what the read makes of its rows. */
  query: { output: DataSchema } | null
}
export interface ServiceNeed {
  kind: 'service'
  ref: string
  operations: OperationNeed[]
}
export interface DocumentNeed {
  kind: 'document'
  /** The name of the document. */
  ref: string
  sentences: SentenceNeed[]
}
export type Need = DatabaseNeed | ServiceNeed | DocumentNeed
export type WatchedKind = Need['kind']

export interface EntryNeeds {
  part: EntryPart
  id: string
  title: string
  owner: string
  /** Of the approved content; empty for an entry that nobody has approved. */
  digest: string
  needs: Need[]
  /** Of a variant of a decision table that has a source of its own: the id of its rule. Its own id is `refund-by-country.austria`. */
  of?: string
}

/** Every entry of a package that rests on a database, a service or a document. The tools of MCP servers have a watch of their own. */
export function needsOf(pkg: AgentPackage): EntryNeeds[] {
  const found: EntryNeeds[] = []
  let ways: Reach | undefined
  const reach = (): Reach => (ways ??= new Reach(pkg))
  for (const part of ENTRY_PARTS) {
    for (const [id, entry] of Object.entries(pkg[part])) {
      const needs = new Needs(pkg, reach)
      if (part === 'objects') needs.ofObject(id, pkg.objects[id]!)
      if (part === 'links') needs.ofLink(pkg.links[id]!)
      if (part === 'numbers') needs.ofNumber(pkg.numbers[id]!)
      if (part === 'reads') needs.ofRead(pkg.reads[id]!)
      if (part === 'actions') needs.ofAction(pkg.actions[id]!)
      for (const source of sourcesOf(entry)) needs.ofSource(source)
      if (needs.all.length > 0) found.push({ part, id, title: entry.title, owner: entry.owner, digest: entry.approved?.digest ?? '', needs: needs.all })
    }
  }
  for (const [id, rule] of Object.entries(pkg.rules)) {
    for (const { id: variant, title, source, owner = rule.owner, approved } of rule.table?.variants?.of ?? []) {
      if (!source) continue
      const needs = new Needs(pkg, reach)
      needs.ofSource(source)
      if (needs.all.length > 0) found.push({ part: 'rules', id: partId(id, variant), title: `${rule.title}: ${title}`, owner, digest: approved?.digest ?? '', needs: needs.all, of: id })
    }
  }
  return found
}

type Pkg = Pick<AgentPackage, 'objects' | 'reads' | 'connections' | 'things' | 'links' | 'numbers'>

class Needs {
  readonly all: Need[] = []
  /** `reach`: the ways between the tables of the package. They are read once for all of its numbers, and only when one of them is over a thing. */
  constructor(private readonly pkg: Pkg, private readonly reach: () => Reach) {}

  ofObject(id: string, object: AgentPackage['objects'][string]): void {
    const columns = Object.entries(object.fields).map(([name, { column, ...shape }]): ColumnNeed => ({ name: column ?? name, shape }))
    const columnOf = (name: string): string => object.fields[name]?.column ?? name
    for (const { ref, place } of this.databasesOf(id, object)) {
      const table = object.table ?? place
      if (table !== undefined) this.table(ref, { table, columns, ...(object.key.length > 0 ? { key: object.key.map(columnOf) } : {}) })
    }
    for (const source of sourcesOf(object)) {
      const operation = source.kind === 'service' ? operationAt(source.place) : null
      if (operation && this.isKind(source.ref, 'http')) this.operation(source.ref, { method: operation.method, path: operation.path, sends: null, fields: columns.map(({ name }) => name) })
    }
  }

  /** One that names a thing lies in several sources. Whoever answers for the objects of the thing hears when a column of theirs goes. */
  ofLink(link: AgentPackage['links'][string]): void {
    if (!isObjectLink(link)) return
    const [from, to] = [this.pkg.objects[link.from.object], this.pkg.objects[link.to.object]]
    if (from?.table === undefined || to?.table === undefined) return
    const named = sourcesOf(link).filter((source) => source.kind === 'database' && this.isKind(source.ref, 'sql')).map(({ ref }) => ref)
    const [left, right] = [this.databasesOf(link.from.object, from), this.databasesOf(link.to.object, to)].map((all) => new Set(all.map(({ ref }) => ref)))
    const refs = named.length > 0 ? named : [...left!].filter((ref) => right!.has(ref))
    const columnsOf = (object: typeof from, fields: readonly string[]) => fields.map((name) => object.fields[name]?.column ?? name)
    const [columns, toColumns] = [columnsOf(from, link.from.fields), columnsOf(to, link.to.fields)]
    for (const ref of new Set(refs)) {
      this.table(ref, { table: from.table, columns: [...columns, ...(link.when ? columnsOf(from, [link.when.field]) : [])].map((name) => ({ name })), link: { columns, to: to.table, toColumns } })
      this.table(ref, { table: to.table, columns: toColumns.map((name) => ({ name })) })
    }
  }

  /** The columns that the formula and its conditions name, so that whoever answers for a number hears when one of them goes. */
  ofNumber(number: AgentPackage['numbers'][string]): void {
    if (!isObjectNumber(number)) { this.ofNumberAcross(number); return }
    const { object: id } = number
    const object = this.pkg.objects[id]
    if (!object) return
    const { columns, formula, where } = checkNumber(number, object)
    this.columns(id, object, columns, wordsIn([formula, where].filter((expr) => expr !== null), this.pkg.objects, ([name]) => [id, name!]))
  }

  /** Over a thing: the columns of each table that it adds up in, with those of the numbers in its formula and of the rates. */
  private ofNumberAcross(number: AgentPackage['numbers'][string]): void {
    const { number: checked } = checkAcross(number.id, this.pkg, this.reach())
    const named = new Map<string, Set<string>>()
    const add = (object: string, field: string) => named.set(object, (named.get(object) ?? new Set<string>()).add(field))
    const conditions: Expr[] = []
    const inExpr = (expr: Expr) => { conditions.push(expr); for (const one of partsOf(expr)) if (one.kind === 'reference' && one.reference.root === 'row') add(one.reference.path[0]!, one.reference.path[1]!) }
    for (const { object, calls, where, day, changed, with: rates } of checked?.parts ?? []) {
      if (!named.has(object)) named.set(object, new Set())
      for (const expr of [...calls, ...(where ? [where] : [])]) inExpr(expr)
      for (const at of [day, ...changed, ...(rates ? [rates.day] : [])]) if (at !== null && typeof at === 'object') add(at.object, at.field)
      if (rates === null) continue
      for (const field of [rates.rates.currency, rates.rates.since, rates.rates.rate]) add(rates.object, field)
      if (rates.where) inExpr(rates.where)
    }
    const words = Map.groupBy(wordsIn(conditions, this.pkg.objects, ([object, field]) => [object!, field!]), ({ object }) => object)
    for (const [id, fields] of named) this.columns(id, this.pkg.objects[id]!, [...fields], words.get(id))
  }

  private columns(id: string, object: AgentPackage['objects'][string], fields: readonly string[], words: readonly ChosenWord[] = []): void {
    const columns = fields.flatMap((name): ColumnNeed[] => {
      const field = object.fields[name]
      if (!field) return []
      const { column, ...shape } = field
      return [{ name: column ?? name, shape }]
    })
    for (const { ref, place } of this.databasesOf(id, object)) {
      const table = object.table ?? place
      if (table !== undefined) this.table(ref, { table, columns, ...(words.length > 0 && { words: [...words] }) })
    }
  }

  ofRead({ connection, call, input, output }: AgentPackage['reads'][string]): void {
    if ('search' in call) for (const { object, connection: source } of thingsSearched({ call }, this.pkg)) if (this.isKind(source, 'sql')) this.ofAsked(source, this.pkg.objects[object])
    if (this.isKind(connection, 'sql')) {
      if ('columns' in call) {
        const row = output.type === 'array' ? output.items : output
        // a list of single values comes from the first column
        const shapeFor = (field: string, index: number): DataSchema | undefined => (row.type === 'object' ? row.properties[field] : index === 0 ? row : undefined)
        const others = [...(call.where ?? []).map(({ column }) => column), ...(call.order ?? []).map(({ column }) => column), ...(typeof call.person === 'object' ? [call.person.column] : [])]
        const taken = Object.entries(call.columns).map(([field, name], index): ColumnNeed => {
          const shape = shapeFor(field, index)
          return shape ? { name, shape } : { name }
        })
        this.table(connection, { table: call.table, isRead: true, columns: [...taken, ...others.map((name) => ({ name }))] })
      } else if ('query' in call && !('method' in call)) this.database(connection).query = { output }
      else if ('question' in call) for (const { id, connection: source } of objectsAsked({ connection, call }, this.pkg)) this.ofAsked(source, this.pkg.objects[id])
      return
    }
    if ('method' in call && this.isKind(connection, 'http')) {
      // where one of these is written, it is the whole truth (`request.ts` of the connector)
      const isWritten = call.query !== undefined || call.body !== undefined || call.xml !== undefined || call.soap !== undefined
      const query = call.query ? Object.keys(call.query) : isWritten ? [] : Object.keys(input.properties).filter((name) => !pathFields(call.path).includes(name))
      const { kind } = answerOf(call)
      this.operation(connection, { method: call.method, path: placeOf(call), sends: { query, body: bodyOf(call, input) ?? 'nothing', headers: Object.keys(call.headers ?? {}), answer: kind === 'json' || kind === 'xml' ? output : null }, fields: [] })
    }
  }

  /** A question asks for exactly these columns, whatever the object says of the others. */
  private ofAsked(connection: string, object: AgentPackage['objects'][string] | undefined): void {
    if (object?.table === undefined) return
    const rules = JSON.stringify(object.questions?.rows ?? [])
    const asked = Object.entries(object.fields).filter(([name, { agents_may: may = [] }]) => may.length > 0 || new RegExp(`\\b${name}\\b`).test(rules))
    this.table(connection, { table: object.table, isRead: true, columns: asked.map(([name, { column, ...shape }]) => ({ name: column ?? name, shape })) })
  }

  ofAction({ connection, call, input, output, key_sent_as: sentAs }: AgentPackage['actions'][string]): void {
    if (!('method' in call) || !this.isKind(connection, 'http')) return
    const isWritten = call.query !== undefined || call.body !== undefined || call.xml !== undefined || call.soap !== undefined
    const others = Object.entries(input.properties).filter(([name]) => !pathFields(call.path).includes(name))
    // an action without anything to say sends nothing (`request.ts` of the connector)
    const written = bodyOf(call, input)
    const body = written !== undefined ? written : isWritten || others.length === 0 ? 'nothing' : sentAsShape({ type: 'object', properties: Object.fromEntries(others) })
    const [header, field] = typeof sentAs !== 'object' ? [[], []] : 'header' in sentAs ? [[sentAs.header], []] : [[], [sentAs.field]]
    this.operation(connection, {
      method: call.method,
      path: placeOf(call),
      sends: {
        query: Object.keys(call.query ?? {}),
        // in XML the element for it stands in the text already, or in the header of the message
        body: field.length === 0 || call.xml !== undefined || call.soap !== undefined || body === null || (body !== 'nothing' && 'items' in body) ? body : { fields: { ...(body === 'nothing' ? {} : body.fields), [field[0]!]: null } },
        headers: [...Object.keys(call.headers ?? {}), ...header],
        answer: output ?? null,
      },
      fields: [],
    })
  }

  /** What stands in `source` alone: a sentence, or a place that the call of the entry does not name already. */
  ofSource(source: Source): void {
    if (source.kind === 'document') {
      const { quote, digest, place } = source
      const need = this.all.find((one): one is DocumentNeed => one.kind === 'document' && one.ref === source.ref)
      const sentence = { ...(quote === undefined ? {} : { quote }), ...(digest === undefined ? {} : { digest }), ...(place === undefined ? {} : { place }) }
      if (need) need.sentences.push(sentence)
      else this.all.push({ kind: 'document', ref: source.ref, sentences: [sentence] })
    }
    if (source.kind === 'service' && this.isKind(source.ref, 'http')) {
      const operation = operationAt(source.place)
      if (operation) this.operation(source.ref, { method: operation.method, path: operation.path, sends: null, fields: operation.field === undefined ? [] : [operation.field] })
    }
    if (source.kind === 'database' && this.isKind(source.ref, 'sql') && !this.all.some((one) => one.kind === 'database' && one.ref === source.ref)) {
      for (const place of source.place === undefined ? [] : placesIn(source.place)) this.table(source.ref, place)
    }
  }

  /** The connections in which an object lies: those that its sources name, those with which a read gives it, and the one that agents may ask. */
  private databasesOf(id: string, object: AgentPackage['objects'][string]): { ref: string; place?: string }[] {
    const named = sourcesOf(object).filter(({ kind, ref }) => kind === 'database' && this.isKind(ref, 'sql')).map(({ ref, place }) => ({ ref, ...(place === undefined ? {} : { place }) }))
    const read = Object.values(this.pkg.reads).filter(({ connection, call, object: gives }) => gives === id && 'columns' in call && call.table === object.table && this.isKind(connection, 'sql')).map(({ connection }) => ({ ref: connection }))
    const asked = object.questions && this.isKind(object.questions.connection, 'sql') ? [{ ref: object.questions.connection }] : []
    return [...named, ...read, ...asked].filter(({ ref }, index, all) => all.findIndex((one) => one.ref === ref) === index)
  }

  private isKind(connection: string, kind: 'http' | 'sql'): boolean {
    return this.pkg.connections?.connections[connection]?.kind === kind
  }

  private database(ref: string): DatabaseNeed {
    const known = this.all.find((one): one is DatabaseNeed => one.kind === 'database' && one.ref === ref)
    if (known) return known
    const need: DatabaseNeed = { kind: 'database', ref, tables: [], query: null }
    this.all.push(need)
    return need
  }

  private table(ref: string, table: TableNeed): void {
    this.database(ref).tables.push(table)
  }

  private operation(ref: string, operation: OperationNeed): void {
    const need = this.all.find((one): one is ServiceNeed => one.kind === 'service' && one.ref === ref)
    if (!need) this.all.push({ kind: 'service', ref, operations: [operation] })
    // what the entry itself says comes before its source, and says more
    else if (!need.operations.some(({ method, path }) => method === operation.method && routeOf(path) === routeOf(operation.path))) need.operations.push(operation)
  }
}

type HttpCall = Pick<Extract<AgentPackage['reads'][string]['call'], { method: string }>, 'path' | 'body' | 'xml' | 'soap'>

/** All operations of a service with SOAP have one address. The element that is sent tells them apart, as in the drafts from a WSDL file. */
function placeOf({ path, soap }: HttpCall): string {
  const element = soap && rootOf(soap.body)
  return element ? `${path}#${localName(element.tag)}` : path
}
const localName = (tag: string): string => tag.slice(tag.indexOf(':') + 1)
const rootOf = (source: string): TemplateElement | null => { const read = readTemplate(source); return read.ok ? read.elements[0]! : null }

/** What a call has in its body, or undefined when it says nothing about it. */
function bodyOf({ body, xml, soap }: HttpCall, input: DataSchema): Sent | undefined {
  if (body !== undefined) return sentIn(body, input)
  const source = soap?.body ?? xml
  if (source === undefined) return undefined
  const root = rootOf(source)
  return root ? sentInXml(root, input) : null
}

/** The same for an element: its attributes and the elements in it are its fields, called as in a value (docs/agents/xml.md). */
function sentInXml(element: TemplateElement, input: DataSchema): Sent {
  const alone = referenceOf(element)
  const own = element.attributes.filter(({ name }) => !/^(?:xmlns|xsi)(?::|$)/.test(name)).map(({ name }): [string, Sent] => [`_${fieldOfName(localName(name))}`, null])
  if (alone) {
    const value = sentIn(alone.text, input)
    const inside = value !== null && 'items' in value ? value.items : value
    if (inside === null || own.length === 0) return value
    return 'fields' in inside ? { fields: { ...Object.fromEntries(own), ...inside.fields } } : value
  }
  const elements = elementsIn(element)
  return own.length + elements.length === 0 ? (element.content.length === 0 ? { fields: {} } : null) : { fields: Object.fromEntries([...own, ...elements.map((one): [string, Sent] => [fieldOfName(localName(one.tag)), sentInXml(one, input)])]) }
}

/** What a shape says about what is in it. */
function sentAsShape(shape: DataSchema): Sent {
  if (shape.type === 'object') return { fields: Object.fromEntries(Object.entries(shape.properties).map(([name, inner]) => [name, sentAsShape(inner)])) }
  return shape.type === 'array' ? { items: sentAsShape(shape.items) } : null
}

/** What is sent for a value of a call: `{ lines: "${input.lines}" }` has in it what the input says about its lines. */
function sentIn(value: unknown, input: DataSchema): Sent {
  if (typeof value === 'string') {
    const [, path] = /^\$\{\s*input((?:\.[A-Za-z_]\w*)+)\s*\}$/.exec(value) ?? []
    let shape: DataSchema | undefined = path === undefined ? undefined : input
    for (const name of path?.slice(1).split('.') ?? []) shape = shape?.type === 'object' && Object.hasOwn(shape.properties, name) ? shape.properties[name] : undefined
    return shape === undefined ? null : sentAsShape(shape)
  }
  // of several things in a written list each can have other fields
  if (Array.isArray(value)) return value.length === 1 ? { items: sentIn(value[0], input) } : null
  return typeof value === 'object' && value !== null ? { fields: Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, sentIn(inner, input)])) } : null
}

/** `POST /refunds`, as the drafts write the place of an operation, and `GET /invoices/{id} customerId` for one field of its answer. */
function operationAt(place: string | undefined): { method: string; path: string; field?: string } | null {
  const [, method, path, field] = /^([A-Z]{3,7}) (\/\S*)(?: (\S+))?$/.exec(place?.trim() ?? '') ?? []
  return method === undefined || path === undefined ? null : { method, path, ...(field === undefined ? {} : { field }) }
}

/** `finance.invoices`, `finance.invoices.status`, or both sides of a link. Which parts are the table and which the column, the database knows. */
function placesIn(place: string): TableNeed[] {
  return place.split(/\s*(?:->|=)\s*/).filter((one) => /^[^\s()]+$/.test(one)).map((table) => ({ table, isPlace: true, columns: [] }))
}
