/**
 * What the packages of an area know of the company map that stands on one of its connections, for whoever looks at it or wants to take it away (USE-7,
 * #2471): each thing, object, link and number, and the other connections in which it lies too. Without a second one, no question about it has an answer.
 */
import { checkAcross } from '@nexgile/agent-spec/meanings'
import { type AgentPackage, isObjectNumber, sourceOfPart } from '@nexgile/agent-spec/schema'
import type { IdentityKey, IdentityRow } from '../store/index.ts'
import { toolUsesOf } from './needs.ts'
import type { InUse, Named } from './uses.ts'

export const MAP_KINDS = ['thing', 'number', 'link', 'object'] as const
export interface MapOnConnection extends Named {
  kind: (typeof MAP_KINDS)[number]
  /** The title of the package. */
  package: string
  /** The other connections that it needs, by their names. */
  others: string[]
  /** Whether it says something without this connection too. A number and a link need each of theirs. */
  goesOn: boolean
}

/** Of what new runs take. One and the same entry in two packages is there for each of them. */
export function mapOnConnection(packages: readonly InUse[], identities: ReadonlyArray<IdentityKey & Pick<IdentityRow, 'connections'>>, connection: string): MapOnConnection[] {
  return packages.flatMap(({ pkg, isActive }) => {
    if (!isActive || Object.keys(pkg.objects).length + Object.keys(pkg.things).length === 0) return []
    const here = namesIn(pkg, identities, connection)
    if (here.size === 0) return []
    const entries = lyingIn(pkg).filter(({ sources }) => sources.some((one) => here.has(one)))
    return entries.map(({ sources, goesOn, ...one }): MapOnConnection => {
      const others = [...new Set(sources)].filter((source) => !here.has(source)).sort()
      return { ...one, package: pkg.manifest.title, others, goesOn: goesOn && others.length > 0 }
    })
  }).sort((a, b) => MAP_KINDS.indexOf(a.kind) - MAP_KINDS.indexOf(b.kind) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
}

/** How the package calls this connection: by its own name, and by the one that an identity leads here. */
function namesIn(pkg: AgentPackage, identities: ReadonlyArray<IdentityKey & Pick<IdentityRow, 'connections'>>, connection: string): Set<string> {
  const led = identities.filter((one) => one.package === pkg.manifest.name).flatMap(({ connections }) => Object.entries(connections))
  const names = new Set(toolUsesOf(pkg).flatMap(({ uses }) => uses.map((use) => use.connection)))
  for (const name of Object.keys(pkg.connections?.connections ?? {})) names.add(name)
  // nobody has led the name elsewhere, or somebody has led it here
  return new Set([...names].filter((name) => {
    const to = led.flatMap(([from, target]) => (from === name ? [target] : []))
    return to.length === 0 ? name === connection : to.includes(connection)
  }))
}

interface Lying extends Pick<MapOnConnection, 'kind' | 'id' | 'title' | 'goesOn'> {
  sources: string[]
}

function lyingIn(pkg: AgentPackage): Lying[] {
  const places = new Map<string, Set<string>>()
  const put = (object: string, source: string | undefined): void => void (source !== undefined && places.set(object, (places.get(object) ?? new Set()).add(source)))
  for (const [id, { questions }] of Object.entries(pkg.objects)) put(id, questions?.connection)
  const things = Object.entries(pkg.things).map(([id, { title, in: parts }]): Lying => {
    const sources = Object.entries(parts).map(([name, part]) => {
      const source = sourceOfPart(name, part)
      put(part.object, source)
      return source
    })
    return { kind: 'thing', id, title, sources, goesOn: true }
  })
  const at = (ids: readonly string[]): string[] => ids.flatMap((id) => [...(places.get(id) ?? [])])
  const inThings = new Set(Object.values(pkg.things).flatMap(({ in: parts }) => Object.values(parts).map(({ object }) => object)))
  const objectsOf = ({ object, thing }: { object?: string | undefined; thing?: string | undefined }): string[] => {
    if (object !== undefined) return [object]
    const whole = thing !== undefined && Object.hasOwn(pkg.things, thing) ? pkg.things[thing]! : null
    // a link to a thing means its key, which every part of it has: the one that leads says which ones there are
    return whole ? [whole.in[whole.leading ?? Object.keys(whole.in)[0]!]!.object] : []
  }
  return [
    ...things,
    ...Object.entries(pkg.numbers).map(([id, number]): Lying => {
      const parts = isObjectNumber(number) ? [number.object] : (checkAcross(id, pkg).number?.parts.map(({ object }) => object) ?? objectsOf(number))
      return { kind: 'number', id, title: number.title, sources: at(parts), goesOn: false }
    }),
    ...Object.entries(pkg.links).map(([id, { title, from, to }]): Lying => ({ kind: 'link', id, title, sources: at([...objectsOf(from), ...objectsOf(to)]), goesOn: false })),
    // one that is a part of a thing stands with the thing
    ...Object.entries(pkg.objects).flatMap(([id, { title }]): Lying[] => (inThings.has(id) ? [] : [{ kind: 'object', id, title, sources: at([id]), goesOn: false }])),
  ]
}
