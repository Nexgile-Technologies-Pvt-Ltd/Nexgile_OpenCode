/** What the description of a service (OpenAPI) says now about the operations that an entry calls, field by field. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { field, fieldsOf, listOf, partOf, readApiFile, textOf, type Fields, type Value } from '../from-openapi/file.ts'
import { answerOf, jsonOf, NOT_ASKED, operationsOf, routeOf, Shapes, signInNames, type ApiOperation } from '../from-openapi/operations.ts'
import { kept, NEEDS, UNKNOWN, type Evidence, type Fact } from './change.ts'
import type { EvidenceOrNot } from './database.ts'
import type { OperationNeed, ServiceNeed } from './needs.ts'
import { saysOf, sortOf } from './shape.ts'

/** Lists in lists and groups in groups that are looked through for the fields of an object. */
const MOST_LEVELS = 6
const MOST_GROUPS = 200

interface Taken { schema: Value | undefined; isNeeded: boolean; what: string }
interface Members { all: Map<string, Value>; needed: Set<string> }

/** The description of one service, read once and asked by many entries. */
export class DescribedService {
  private readonly byRoute = new Map<string, ApiOperation>()
  /** Paths that the file only points to: nothing is known about them. */
  private readonly elsewhere: ReadonlySet<string>
  private readonly shapes: Shapes
  private readonly signIn: ReadonlySet<string>
  private readonly members = new WeakMap<Fields, Members | null>()
  /** The path that stands in front of every path of the file. */
  private readonly base: string

  /** Null, with the reason: the text is no description of a service. That is never a change of an entry. */
  static read(text: string, connectionPath = ''): DescribedService | { why: string } {
    const read = readApiFile(text)
    if (!read.ok) return { why: read.message }
    const list = operationsOf(read.file)
    if (list.operations.length === 0) return { why: 'The description of the service names no operation.' }
    return new DescribedService(read.file.root, list, connectionPath.replace(/\/+$/, ''))
  }

  private constructor(private readonly root: Fields, { operations, missing }: ReturnType<typeof operationsOf>, private readonly connectionPath: string) {
    for (const operation of operations) if (!this.byRoute.has(`${operation.method} ${routeOf(operation.path)}`)) this.byRoute.set(`${operation.method} ${routeOf(operation.path)}`, operation)
    this.elsewhere = new Set(missing.map(({ path }) => routeOf(path)))
    this.shapes = new Shapes(root)
    this.signIn = signInNames(root)
    const address = textOf(field(listOf(field(root, 'servers'))[0], 'url')) ?? ''
    this.base = address.includes('{') ? '' : address.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
  }

  /** The paths of the file that a path of the package can mean: the same, or with what the two addresses have in front of it. */
  private routesOf(path: string): string[] {
    const whole = `${this.connectionPath}${path}`
    return [path, ...(this.base !== '' && whole.startsWith(`${this.base}/`) ? [whole.slice(this.base.length)] : [])].map(routeOf)
  }

  evidence({ operations }: ServiceNeed): EvidenceOrNot {
    const evidence: Evidence = { facts: {}, missing: [], wrong: [] }
    for (const need of operations) {
      const routes = this.routesOf(need.path)
      const operation = routes.map((route) => this.byRoute.get(`${need.method} ${route}`)).find((one) => one !== undefined)
      const place = `${need.method} ${need.path}`
      if (operation) this.add(evidence, need, operation, place)
      else if (routes.some((route) => this.elsewhere.has(route))) return { ok: false, why: `The description of "${place}" stands in another file, which is not read.` }
      else evidence.missing.push({ place, what: `the operation "${place}"`, isWhole: false, isUnproven: true })
    }
    return { ok: true, evidence }
  }

  private add(evidence: Evidence, need: OperationNeed, operation: ApiOperation, place: string): void {
    const { facts } = evidence
    const words = [textOf(field(operation.raw, 'summary')), textOf(field(operation.raw, 'description'))].filter((text) => text !== null && text.trim() !== '').join('. ')
    facts[place] = { what: `the operation "${place}"`, sort: 'operation', says: { ...(operation.deprecated ? { goes_away: 'yes' } : {}), ...(words === '' ? {} : { words: kept(words) }) } }
    if (need.sends) this.addSent(evidence, need.sends, need.path, operation, place)

    const answer = answerOf(this.root, operation.raw)
    const own = `${place} answer`
    const wanted = need.sends?.answer ?? null
    if ((wanted === null || Object.keys((wanted as ObjectData).properties ?? { one: 1 }).length === 0) && need.fields.length === 0) return
    facts[own] = { what: `the answer of "${place}"`, sort: answer.json ? this.sortOf(answer.json.schema) : (answer.other[0] ?? UNKNOWN) }
    if (!answer.json) return
    if (wanted) this.addAnswer(evidence, answer.json.schema, wanted, own, place)
    if (need.fields.length > 0) this.addFields(evidence, answer.json.schema, need.fields, place)
  }

  // --- What the entry sends -------------------------------------------------------------------------------------------------

  private addSent({ facts, missing }: Evidence, sends: NonNullable<OperationNeed['sends']>, path: string, operation: ApiOperation, place: string): void {
    const taken = { path: [] as (Taken & { name: string })[], query: new Map<string, Taken>(), header: new Map<string, Taken>() }
    for (const value of operation.parameters) {
      const part = partOf(this.root, value)
      if (!part.ok) continue
      const [name, where] = [textOf(field(part.part, 'name')), textOf(field(part.part, 'in'))]
      if (name === null || (where !== 'path' && where !== 'query' && where !== 'header')) continue
      if (where !== 'path' && this.signIn.has(name.toLowerCase())) continue
      if (where === 'header' && NOT_ASKED.test(name)) continue
      const schema = field(part.part, 'schema') ?? field(Object.values(fieldsOf(field(part.part, 'content')) ?? {})[0], 'schema')
      const one: Taken = { schema, isNeeded: field(part.part, 'required') === true, what: `the parameter "${name}" of "${place}"` }
      if (where === 'path') taken.path.push({ ...one, name })
      // the operation's own come first and count
      else if (where === 'query' && !taken.query.has(name)) taken.query.set(name, one)
      else if (where === 'header' && !taken.header.has(name.toLowerCase())) taken.header.set(name.toLowerCase(), { ...one, what: name })
    }
    // the same place in the path, whatever its name is there
    const namesIn = (one: string) => [...one.matchAll(/\{([^{}]*)\}/g)].map(([, name]) => name!)
    const theirs = namesIn(operation.path)
    for (const [index, name] of namesIn(path).entries()) {
      const one = taken.path.find((parameter) => parameter.name === theirs[index])
      if (one) facts[`${place} path.${name}`] = this.factOf(one)
    }

    const body = this.bodyOf(operation)
    const members = body && this.membersOf(body.schema)
    const needed: Record<string, string> = {}
    for (const name of sends.query) this.addTaken({ facts, missing }, `${place} ?${name}`, taken.query.get(name), `the parameter "${name}" of "${place}"`, `${place} ?`)
    if (sends.query.length > 0) facts[`${place} ?`] = { what: `the parameters of "${place}"`, sort: 'parameters', names: Object.fromEntries([...taken.query].map(([name, one]) => [name, this.sortOf(one.schema)])) }
    for (const [name, one] of taken.query) if (one.isNeeded && !sends.query.includes(name)) needed[name] = 'parameter'
    for (const [name, one] of taken.header) if (one.isNeeded && !sends.headers.some((header) => header.toLowerCase() === name)) needed[one.what] = 'header'
    if (sends.body !== 'whole' && members) {
      const within = `${place} body`
      facts[within] = { what: `what "${place}" takes`, sort: 'group', names: this.sortsOf(members.all) }
      for (const name of sends.body) {
        const schema = members.all.get(name)
        const what = `the field "${name}" that "${place}" takes`
        this.addTaken({ facts, missing }, `${within}.${name}`, schema === undefined ? undefined : { schema, isNeeded: members.needed.has(name), what }, what, within)
      }
      for (const name of members.needed) if (!sends.body.includes(name)) needed[name] = 'field'
    } else if (body && sends.body !== 'whole' && sends.body.length > 0) facts[`${place} body`] = { what: `what "${place}" takes`, sort: UNKNOWN }
    facts[`${place} ${NEEDS}`] = { what: `"${place}"`, sort: NEEDS, names: needed }
  }

  private addTaken({ facts, missing }: Pick<Evidence, 'facts' | 'missing'>, own: string, found: Taken | undefined, what: string, within: string): void {
    if (found) facts[own] = this.factOf(found)
    else if (!missing.some(({ place }) => place === own)) missing.push({ place: own, what, within, isWhole: false, isUnproven: true })
  }

  private factOf({ schema, isNeeded, what }: Taken): Fact {
    const shape = this.shapes.of(schema, 'input').schema
    return { what, sort: sortOf(shape), says: { ...(shape ? saysOf(shape) : {}), ...(isNeeded ? { needed: 'yes' } : {}) } }
  }

  private bodyOf({ raw }: ApiOperation): { schema: Value | undefined } | null {
    const part = partOf(this.root, field(raw, 'requestBody'))
    if (!part.ok) return null
    const content = field(part.part, 'content')
    return jsonOf(content) ?? { schema: field(Object.values(fieldsOf(content) ?? {})[0], 'schema') }
  }

  // --- What it takes over from the answer -------------------------------------------------------------------------------------

  private addAnswer(evidence: Evidence, value: Value | undefined, shape: DataSchema, own: string, place: string): void {
    if (shape.type === 'array') {
      const items = this.itemsOf(value)
      if (items !== undefined) this.addAnswer(evidence, items, shape.items, `${own}[]`, place)
      return
    }
    if (shape.type !== 'object') return
    const members = this.membersOf(value)
    // nothing says what is in it, so nothing can be gone
    if (!members) return
    const names = this.sortsOf(members.all)
    evidence.facts[own] = { ...(evidence.facts[own] ?? { what: `the answer of "${place}"`, sort: 'group' }), names }
    for (const [name, inner] of Object.entries(shape.properties)) {
      const found = members.all.get(name)
      const what = `the field "${name}" of the answer of "${place}"`
      if (found === undefined) {
        evidence.missing.push({ place: `${own}.${name}`, what, within: own, isWhole: false, isUnproven: true })
        continue
      }
      evidence.facts[`${own}.${name}`] = this.answerFact(found, what)
      this.addAnswer(evidence, found, inner, `${own}.${name}`, place)
    }
  }

  /** An object names only its fields. They are looked for in the group of the answer that has most of them, and then anywhere in it. */
  private addFields({ facts, missing }: Evidence, value: Value | undefined, names: readonly string[], place: string): void {
    const groups: Map<string, Value>[] = []
    const seen = new Set<unknown>()
    let round: (Value | undefined)[] = [value]
    for (let level = 0; level < MOST_LEVELS && round.length > 0 && groups.length < MOST_GROUPS; level++) {
      const next: typeof round = []
      for (const one of round) {
        const flat = this.shapes.flat(one)?.schema
        if (flat && seen.has(flat)) continue
        seen.add(flat)
        const members = this.membersOf(one)
        if (members) { groups.push(members.all); next.push(...members.all.values()) }
        const items = this.itemsOf(one)
        if (items !== undefined) next.push(items)
      }
      round = next
    }
    if (groups.length === 0) return
    const countOf = (group: Map<string, Value>) => names.filter((name) => group.has(name)).length
    const sorted = groups.toSorted((left, right) => countOf(right) - countOf(left))
    const within = `${place} record`
    facts[within] = { what: `the answer of "${place}"`, sort: 'group', names: this.sortsOf(sorted[0]!) }
    for (const name of names) {
      const found = sorted.find((group) => group.has(name))?.get(name)
      const what = `the field "${name}" in the answer of "${place}"`
      if (found === undefined) missing.push({ place: `${within}.${name}`, what, within, isWhole: false, isUnproven: true })
      else facts[`${within}.${name}`] = this.answerFact(found, what)
    }
  }

  private answerFact(value: Value, what: string): Fact {
    const shape = this.shapes.of(value, 'output').schema
    const goesAway = field(this.shapes.flat(value)?.schema, 'deprecated') === true
    return { what, sort: shape ? sortOf(shape) : this.sortOf(value), says: { ...(shape ? saysOf(shape) : {}), ...(goesAway ? { goes_away: 'yes' } : {}) } }
  }

  // --- Schemas --------------------------------------------------------------------------------------------------------------------

  private sortOf(value: Value | undefined): string {
    if (this.membersOf(value)) return 'group'
    if (this.itemsOf(value) !== undefined) return 'list'
    return sortOf(this.shapes.of(value, 'output').schema)
  }

  private sortsOf(members: Map<string, Value>): Record<string, string> {
    return Object.fromEntries([...members].map(([name, value]) => [name, this.answerSort(value)]))
  }

  private answerSort(value: Value): string {
    const shape = this.shapes.of(value, 'output').schema
    return shape ? sortOf(shape) : this.sortOf(value)
  }

  private itemsOf(value: Value | undefined): Value | undefined {
    const schema = this.shapes.flat(value)?.schema
    return field(schema, 'items') ?? this.choicesOf(schema).map((one) => this.itemsOf(one)).find((one) => one !== undefined)
  }

  /** The fields of a group, of all its forms together. Null when nothing says which ones there are. */
  private membersOf(value: Value | undefined, depth = 0): Members | null {
    const schema = this.shapes.flat(value)?.schema
    if (!schema || depth > MOST_LEVELS) return null
    let members = this.members.get(schema)
    if (members === undefined) this.members.set(schema, (members = this.readMembers(schema, depth)))
    return members
  }

  private readMembers(schema: Fields, depth: number): Members | null {
    const all = new Map(Object.entries(fieldsOf(field(schema, 'properties')) ?? {}))
    const needed = new Set(listOf(field(schema, 'required')).filter((name) => typeof name === 'string'))
    const forms = this.choicesOf(schema).map((one) => this.membersOf(one, depth + 1)).filter((one) => one !== null)
    const inForms = Map.groupBy(forms.flatMap((form) => [...form.all]), ([name]) => name)
    for (const [name, found] of inForms) if (!all.has(name)) all.set(name, inOneSchema(found.map(([, inner]) => inner)))
    for (const name of forms[0]?.needed ?? []) if (forms.every((form) => form.needed.has(name))) needed.add(name)
    return all.size === 0 ? null : { all, needed: new Set([...needed].filter((name) => all.has(name))) }
  }

  private choicesOf(schema: Fields | undefined): Value[] {
    return [...listOf(field(schema, 'oneOf')), ...listOf(field(schema, 'anyOf'))]
  }
}

/** A field that several forms of a group have, each in its own way. */
function inOneSchema(values: Value[]): Value {
  const different = [...new Map(values.map((value) => [JSON.stringify(value), value])).values()]
  return different.length === 1 ? different[0]! : { anyOf: different }
}
