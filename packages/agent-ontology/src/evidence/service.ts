/** What the description of a service (OpenAPI, WSDL) says now about the operations that an entry calls, field by field. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { field, fieldsOf, listOf, partOf, readApiFile, textOf, type Fields, type Value } from '../from-openapi/file.ts'
import { answerOf, jsonOf, NOT_ASKED, operationsOf, routeOf, Shapes, signInNames, type ApiOperation } from '../from-openapi/operations.ts'
import type { Use } from '../from-openapi/shapes.ts'
import { kept, NEEDS, UNKNOWN, type Evidence, type Fact } from './change.ts'
import type { EvidenceOrNot } from './database.ts'
import type { OperationNeed, Sent, ServiceNeed } from './needs.ts'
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
  private readonly items = new WeakMap<Fields, Value | undefined>()
  /** The path that stands in front of every path of the file. */
  private readonly base: string

  /** Null, with the reason: the text is no description of a service. That is never a change of an entry. */
  static read(text: string, connectionPath = ''): DescribedService | { why: string } {
    const read = readApiFile(text)
    if (!read.ok) return { why: read.message }
    // somebody kept these calls and left others out, so what is not there says nothing about the service
    if (read.file.form === 'postman' || read.file.form === 'curl') return { why: 'This text shows examples of calls and does not describe the service. What it leaves out says nothing.' }
    const list = operationsOf(read.file)
    if (list.operations.length === 0) return { why: 'The description of the service names no operation.' }
    return new DescribedService(read.file.root, list, connectionPath.replace(/\/+$/, ''), read.file.form === 'wsdl')
  }

  private constructor(private readonly root: Fields, { operations, missing }: ReturnType<typeof operationsOf>, private readonly connectionPath: string, private readonly hasWholePaths: boolean) {
    for (const operation of operations) if (!this.byRoute.has(`${operation.method} ${routeOf(operation.path)}`)) this.byRoute.set(`${operation.method} ${routeOf(operation.path)}`, operation)
    this.elsewhere = new Set(missing.map(({ path }) => routeOf(path)))
    this.shapes = new Shapes(root, true)
    this.signIn = signInNames(root)
    const address = textOf(field(listOf(field(root, 'servers'))[0], 'url')) ?? ''
    this.base = address.includes('{') ? '' : address.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
  }

  /** The paths of the file that a path of the package can mean: the same, or with what the two addresses have in front of it. A WSDL file has the whole path. */
  private routesOf(path: string): string[] {
    const whole = `${this.connectionPath}${path}`
    if (this.hasWholePaths) return [path, whole].map(routeOf)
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

    const needed: Record<string, string> = {}
    for (const name of sends.query) this.addTaken({ facts, missing }, `${place} ?${name}`, taken.query.get(name), `the parameter "${name}" of "${place}"`, `${place} ?`)
    if (sends.query.length > 0) facts[`${place} ?`] = { what: `the parameters of "${place}"`, sort: 'parameters', names: Object.fromEntries([...taken.query].map(([name, one]) => [name, this.sortOf(one.schema)])) }
    for (const [name, one] of taken.query) if (one.isNeeded && !sends.query.includes(name)) needed[name] = 'parameter'
    for (const [name, one] of taken.header) if (one.isNeeded && !sends.headers.some((header) => header.toLowerCase() === name)) needed[one.what] = 'header'
    const body = this.bodyOf(operation)
    // who sends nothing has nothing to do with a body that need not be there
    if (sends.body !== 'nothing' || body?.isNeeded) Object.assign(needed, this.addBody({ facts, missing }, body?.schema, sends.body === 'nothing' ? { fields: {} } : sends.body, { place, own: `${place} body`, inside: '' }))
    facts[`${place} ${NEEDS}`] = { what: `"${place}"`, sort: NEEDS, names: needed }
  }

  /** Goes through all that the entry sends, as deep as both sides say it. Gives the needed fields at the top that the entry does not send. */
  private addBody(evidence: Pick<Evidence, 'facts' | 'missing'>, value: Value | undefined, sent: Sent, at: { place: string; own: string; /** `lines[].tax` */ inside: string }): Record<string, string> {
    if (sent === null) return {}
    const { facts } = evidence
    const { place, own, inside } = at
    const what = inside === '' ? `what "${place}" takes` : `"${inside}" of what "${place}" takes`
    if ('items' in sent) {
      facts[own] ??= { what, sort: this.sortOf(value) }
      const items = this.itemsOf(value)
      if (items !== undefined) this.addBody(evidence, items, sent.items, { place, own: `${own}[]`, inside: `${inside}[]` })
      return {}
    }
    const members = this.membersOf(value)
    if (!members) {
      if (inside === '' && Object.keys(sent.fields).length > 0) facts[own] = { what, sort: UNKNOWN }
      return {}
    }
    const taken = this.partsFor(members, 'input')
    facts[own] = { ...(facts[own] ?? { what, sort: 'group' }), names: this.sortsOf(taken) }
    const nameOf = (name: string): string => (inside === '' ? name : `${inside}.${name}`)
    for (const [name, inner] of Object.entries(sent.fields)) {
      const schema = taken.get(name)
      const field = `the field "${nameOf(name)}" that "${place}" takes`
      this.addTaken(evidence, `${own}.${name}`, schema === undefined ? undefined : { schema, isNeeded: members.needed.has(name), what: field }, field, own, members.all.has(name) ? 'The service only gives it, and does not take it.' : undefined)
      if (schema !== undefined) this.addBody(evidence, schema, inner, { place, own: `${own}.${name}`, inside: nameOf(name) })
    }
    const needed = Object.fromEntries([...members.needed].filter((name) => taken.has(name) && !Object.hasOwn(sent.fields, name)).map((name) => [nameOf(name), 'field']))
    if (inside !== '') facts[`${own} ${NEEDS}`] = { what: `"${place}"`, sort: NEEDS, names: needed }
    return needed
  }

  private addTaken({ facts, missing }: Pick<Evidence, 'facts' | 'missing'>, own: string, found: Taken | undefined, what: string, within: string, instead?: string): void {
    if (found) facts[own] = this.factOf(found)
    else if (!missing.some(({ place }) => place === own)) missing.push({ place: own, what, within, isWhole: false, isUnproven: true, ...(instead === undefined ? {} : { instead }) })
  }

  private factOf({ schema, isNeeded, what }: Taken): Fact {
    const shape = this.shapes.of(schema, 'input').schema
    // what comes back can be empty now: that is news. For what is sent, it is news when it cannot be any more
    const { empty, ...says } = shape ? saysOf(shape) : {}
    return { what, sort: sortOf(shape), says: { ...says, ...(empty ? { takes_empty: empty } : {}), ...(isNeeded ? { needed: 'yes' } : {}) } }
  }

  private bodyOf({ raw }: ApiOperation): { schema: Value | undefined; isNeeded: boolean } | null {
    const part = partOf(this.root, field(raw, 'requestBody'))
    if (!part.ok) return null
    const content = field(part.part, 'content')
    return { ...(jsonOf(content) ?? { schema: field(Object.values(fieldsOf(content) ?? {})[0], 'schema') }), isNeeded: field(part.part, 'required') === true }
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
    const given = this.partsFor(members, 'output')
    const names = this.sortsOf(given)
    evidence.facts[own] = { ...(evidence.facts[own] ?? { what: `the answer of "${place}"`, sort: 'group' }), names }
    for (const [name, inner] of Object.entries(shape.properties)) {
      const found = given.get(name)
      const what = `the field "${name}" of the answer of "${place}"`
      if (found === undefined) {
        evidence.missing.push({ place: `${own}.${name}`, what, within: own, isWhole: false, isUnproven: true, ...(members.all.has(name) ? { instead: 'The service only takes it, and does not give it.' } : {}) })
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
        const given = members && this.partsFor(members, 'output')
        if (given) { groups.push(given); next.push(...given.values()) }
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

  /** What stands in a list, in all its forms together. */
  private itemsOf(value: Value | undefined): Value | undefined {
    const schema = this.shapes.flat(value)?.schema
    if (!schema || this.items.has(schema)) return schema && this.items.get(schema)
    // a form can lead back to itself: there it says nothing more
    this.items.set(schema, undefined)
    const forms = field(schema, 'items') === undefined ? this.choicesOf(schema).map((one) => this.itemsOf(one)).filter((one) => one !== undefined) : []
    const found = field(schema, 'items') ?? (forms.length > 0 ? inOneSchema(forms) : undefined)
    this.items.set(schema, found)
    return found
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

  /** Without the fields that only go the other way: the service fills in a `readOnly` one itself, and never gives a `writeOnly` one. */
  private partsFor({ all }: Members, use: Use): Map<string, Value> {
    const other = use === 'input' ? 'readOnly' : 'writeOnly'
    return new Map([...all].filter(([, value]) => field(this.shapes.flat(value)?.schema ?? value, other) !== true))
  }

  private choicesOf(schema: Fields | undefined): Value[] {
    return [...listOf(field(schema, 'oneOf')), ...listOf(field(schema, 'anyOf'))]
  }
}

/** What several forms have, each in its own way: a field of a group, or what stands in a list. */
function inOneSchema(values: Value[]): Value {
  const different = [...new Map(values.map((value) => [JSON.stringify(value), value])).values()]
  return different.length === 1 ? different[0]! : { anyOf: different }
}
