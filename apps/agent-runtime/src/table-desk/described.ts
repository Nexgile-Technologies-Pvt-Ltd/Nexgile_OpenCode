/**
 * What the releases of an area say about the tables behind one connection, for people who want to see what agents can be asked (KNW-6,
 * docs/agents/questions.md#in-the-console): the tables with their fields in words, whose rows each role sees, and who answers questions about them.
 */
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { objectsAsked, ownHelpersOf, toolOf, whyNotInUse, type AgentPackage, type BusinessObject, type ColumnRight, type ObjectField } from '@nexgile/agent-spec/schema'
import { toolUsesOf } from '@nexgile/agent-runtime/identity'
import type { IdentityRow } from '@nexgile/agent-runtime/store'

type Identities = ReadonlyArray<Pick<IdentityRow, 'kind' | 'package' | 'id' | 'connections'>>

export interface Behind {
  packages: readonly AgentPackage[]
  identities: Identities
  /** The name of the connection in the area. A package can have another one for it, and an identity says so. */
  connection: string
  /** The day in the area, for entries that hold only for a while. */
  day: string
}

export interface TableNamed {
  package: string
  id: string
  title: string
  /** Where it lies: `shop.orders`, or `shop.orders.lines[]` for a list in these documents. */
  place: string
  fields: number
  /** Why nobody can ask about it now. Null: it is in use. */
  whyNot: string | null
}
export interface AskedAgent {
  package: string
  id: string
  title: string
  /** The tables behind this connection about which it can be asked, by their ids. */
  tables: string[]
  /** It also answers out of the CSV, Excel and JSON files that a person gives to a conversation. */
  takesFiles: boolean
}

/** The connection of the area that an agent or a workflow means with a name of its package. */
function accountsOf({ identities }: Pick<Behind, 'identities'>, pkg: AgentPackage) {
  const own = new Map(identities.filter((one) => one.package === pkg.manifest.name).map(({ kind, id, connections }) => [`${kind} ${id}`, connections]))
  return (kind: 'agent' | 'workflow', id: string, name: string): string => {
    const connections = own.get(`${kind} ${id}`)
    return connections && Object.hasOwn(connections, name) ? connections[name]! : name
  }
}

/** The names that a package has for this connection. */
function namesFor(behind: Behind, pkg: AgentPackage): Set<string> {
  const accountOf = accountsOf(behind, pkg)
  const [here, elsewhere] = [new Set<string>(), new Set<string>()]
  for (const { kind, id, uses } of toolUsesOf(pkg)) for (const { connection } of uses) (accountOf(kind, id, connection) === behind.connection ? here : elsewhere).add(connection)
  // nobody uses it yet, or whoever does has no identity: then it is the connection with its name
  if (!elsewhere.has(behind.connection)) here.add(behind.connection)
  return here
}

const tablesOf = (behind: Behind, pkg: AgentPackage): Array<BusinessObject & { id: string }> => {
  const names = namesFor(behind, pkg)
  return Object.entries(pkg.objects).flatMap(([id, object]) => (object.questions && object.table !== undefined && names.has(object.questions.connection) ? [{ ...object, id }] : []))
}

/** Every table behind the connection, without its fields: there can be a thousand. */
export const tablesNamed = (behind: Behind): TableNamed[] =>
  behind.packages.flatMap((pkg) => tablesOf(behind, pkg).map((object) => ({
    package: pkg.manifest.name, id: object.id, title: object.title, place: object.table!, fields: Object.keys(object.fields).length, whyNot: whyNotInUse(object, behind.day),
  }))).sort((a, b) => (a.place < b.place ? -1 : a.place > b.place ? 1 : 0))

/** The agents that people can talk to, and that answer questions about tables. A helper answers for the agent that asks it. */
export function askedAgents(behind: Behind): AskedAgent[] {
  return behind.packages.flatMap((pkg) => {
    const accountOf = accountsOf(behind, pkg)
    const known = new Set(tablesOf(behind, pkg).map(({ id }) => id))
    const asksOf = (id: string, seen: Set<string>): Array<{ tables: string[]; takesFiles: boolean }> => {
      const agent = pkg.agents[id]
      if (!agent || seen.has(id)) return []
      seen.add(id)
      const own = [...agent.tools, ...(agent.team?.tools ?? [])].map(toolOf).flatMap(({ kind, id: read }) => {
        const found = kind === 'read' ? pkg.reads[read] : undefined
        if (!found || !('question' in found.call)) return []
        const here = objectsAsked(found, pkg).filter((one) => accountOf('agent', id, one.connection) === behind.connection && known.has(one.id))
        return [{ tables: here.map((one) => one.id), takesFiles: found.call.given_tables === true }]
      })
      return [...own, ...ownHelpersOf(agent).flatMap((helper) => asksOf(helper, seen))]
    }
    return Object.values(pkg.agents).flatMap(({ id, title, chat }): AskedAgent[] => {
      const asks = chat ? asksOf(id, new Set()) : []
      const [tables, takesFiles] = [[...new Set(asks.flatMap((one) => one.tables))], asks.some((one) => one.takesFiles)]
      return tables.length === 0 && !takesFiles ? [] : [{ package: pkg.manifest.name, id, title, tables, takesFiles }]
    })
  })
}

export interface FieldDescribed {
  name: string
  /** Its place in the table or in the documents: `customer.name`, `lines[].sku`. */
  column: string
  title: string | null
  description: string | null
  type: ObjectField['type']
  format: string | null
  currency: string | null
  isPersonal: boolean
  /** Null: no question ever touches it. */
  may: ColumnRight[] | null
}
export interface TableDescribed extends TableNamed {
  packageTitle: string
  version: string
  description: string | null
  also: string[]
  zone: string | null
  key: string[]
  described: FieldDescribed[]
  /** Which rows a role sees. `where` as the package has it, and null for every row. */
  rows: Array<{ role: string; where: string | null }>
  numbers: Array<{ id: string; title: string; description: string | null; formula: string; where: string | null; unit: string | null }>
}

/** Everything that the releases say about one place, and about the lists in its documents. */
export function describedAt(behind: Behind, place: string): TableDescribed[] {
  return behind.packages.flatMap((pkg) => tablesOf(behind, pkg).filter(({ table }) => table === place || isListIn(place, table!)).map((object): TableDescribed => ({
    package: pkg.manifest.name, packageTitle: pkg.manifest.title, version: pkg.manifest.version,
    id: object.id, title: object.title, description: object.description ?? null, place: object.table!, fields: Object.keys(object.fields).length, whyNot: whyNotInUse(object, behind.day),
    also: object.questions!.also ?? [], zone: object.questions!.time_zone ?? null, key: object.key,
    described: Object.entries(object.fields).map(([name, field]) => fieldOf(name, field)),
    rows: object.questions!.rows.map(({ who, where }) => ({ role: who.replace(/^role:/, ''), where: where ?? null })),
    numbers: Object.entries(pkg.numbers).flatMap(([id, number]) => {
      if (number.object !== object.id || whyNotInUse(number, behind.day) !== null) return []
      const { formula, currency } = checkNumber(number, object)
      return formula ? [{ id, title: number.title, description: number.description ?? null, formula: number.formula, where: number.where ?? null, unit: number.unit ?? currency }] : []
    }),
  }))).sort((a, b) => a.package.localeCompare(b.package) || a.place.length - b.place.length || a.place.localeCompare(b.place))
}

/** `shop.orders.lines[]` is a list in the documents of `shop.orders`. */
export const isListIn = (place: string, list: string): boolean => list.startsWith(`${place}.`) && list.endsWith('[]')

const fieldOf = (name: string, field: ObjectField): FieldDescribed => ({
  name, column: field.column ?? name, title: field.title ?? null, description: field.description ?? null, type: field.type,
  format: field.type === 'string' ? (field.format ?? null) : null,
  currency: field.type === 'string' ? (field.currency ?? null) : null,
  isPersonal: field.personal === true,
  may: Array.isArray(field.agents_may) ? [...field.agents_may] : null,
})
