/**
 * The knowledge bases of a package in the Runtime of its folder. That one has nobody who would make them, so `dev` does it: with the documents
 * that the package names for its tests (`test_documents`), approved, so that agents may decide by them too. One that the developer has made
 * there stays as it is.
 */
import type { AgentPackage, PackageDocument } from '@nexgile/agent-spec/schema'
import { approveBase, basesOf, bring, isOpenTo, makeBase, setBase } from '../bases.ts'
import { count } from '../text.ts'
import type { Person } from './people.ts'
import { digestOf, type Place } from './place.ts'
import { ROLES } from './settings.ts'

interface Needed {
  title: string
  connections: string[]
  documents: Map<string, PackageDocument>
}

/** Two connections can lead to one base. */
export function neededBases(pkg: Pick<AgentPackage, 'connections' | 'documents'>): Map<string, Needed> {
  const needed = new Map<string, Needed>()
  for (const [name, { kind, base, title, test_documents: own = [] }] of Object.entries(pkg.connections?.connections ?? {})) {
    if (kind !== 'knowledge') continue
    const one: Needed = needed.get(base!) ?? { title: title ?? base!, connections: [], documents: new Map() }
    needed.set(base!, one)
    one.connections.push(name)
    for (const id of own) if (Object.hasOwn(pkg.documents, id)) one.documents.set(id, pkg.documents[id]!)
  }
  return needed
}

/** Says what it did. `isReplay`: every answer of a search is in the recording, so the bases only have to be there. */
export async function furnishBases(place: Place, developer: Person, pkg: AgentPackage, isReplay = false): Promise<string[]> {
  const needed = neededBases(pkg)
  const bases = needed.size === 0 ? [] : await basesOf(developer)
  const said: string[] = []
  // switched off: the release cannot become active then, and the Runtime says so
  if (bases === null) return said
  for (const [id, { title, connections, documents }] of needed) {
    const there = bases.find((one) => one.id === id)
    const own = place.state.bases?.[id]
    if (there && !isOpenTo(there, pkg.manifest.name)) await setBase(developer, id, { agents: [...there.agents, pkg.manifest.name] })
    if (there && !own) continue
    if (!there) await makeBase(developer, { id, title, about: 'Made by "nexgile-agents dev" from documents of the package.', owner: 'administrator', searchers: [...ROLES], agents: [pkg.manifest.name], needsApproval: true })
    if (isReplay) continue
    const all = [...documents.values()]
    const digest = digestOf(JSON.stringify(all))
    if (there && own?.digest === digest) continue
    const gone = there && own ? own.documents.filter((name) => !documents.has(name)) : []
    if (all.length + gone.length > 0) {
      const { version, answers } = await bring(developer, id, all, gone)
      if (!answers) await approveBase(developer, id, version)
    }
    place.keep({ ...place.state, bases: { ...place.state.bases, [id]: { digest, documents: [...documents.keys()] } } })
    said.push(all.length > 0
      ? `Knowledge base "${id}": ${count(all.length, 'document')} of this package, approved.`
      : `The knowledge base "${id}" is empty here. Name documents of this package under "test_documents" of the connection "${connections[0]}", or bring some over the API of this Runtime.`)
  }
  return said
}
