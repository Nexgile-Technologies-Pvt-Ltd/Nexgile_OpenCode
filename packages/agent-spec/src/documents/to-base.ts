/**
 * The documents of a package move into a knowledge base of the area (docs/agents/knowledge-bases.md): what changes in the package for it. Its
 * agents and their reads stay as they are, because a base is searched as the documents of a package are. Pure.
 */
import type { AgentPackage, PackageDocument } from '../schema/index.ts'

export type ToBase =
  | {
      ok: true
      package: AgentPackage
      /** They belong into the base now. In the package they stay for its tests and its tries only. */
      documents: PackageDocument[]
      /** The reads that search in the base from now on. */
      reads: string[]
    }
  /** `facts`: these reads give facts of the documents, and those are kept with the documents of the package. `not_documents`: the connection leads to something else. */
  | { ok: false; why: 'no_connection' | 'not_documents' | 'no_documents' | 'facts'; reads: string[] }

/** The connections of a package that lead to its own documents. */
export const ownConnections = ({ connections }: Pick<AgentPackage, 'connections'>): string[] =>
  Object.entries(connections?.connections ?? {}).flatMap(([name, { kind }]) => (kind === 'documents' ? [name] : []))

export function toBase(pkg: AgentPackage, { connection: name, base }: { connection: string; base: string }): ToBase {
  const all = pkg.connections?.connections ?? {}
  const connection = Object.hasOwn(all, name) ? all[name]! : null
  const reads = Object.values(pkg.reads).filter((read) => read.connection === name)
  const no = (why: Extract<ToBase, { ok: false }>['why'], of = reads): ToBase => ({ ok: false, why, reads: of.map(({ id }) => id).sort() })
  if (connection === null) return no('no_connection')
  if (connection.kind !== 'documents') return no('not_documents')
  const ofFacts = reads.filter(({ call }) => 'facts' in call)
  if (ofFacts.length > 0) return no('facts', ofFacts)
  const documents = Object.values(pkg.documents).sort((a, b) => (a.id < b.id ? -1 : 1))
  if (documents.length === 0) return no('no_documents')
  const { kind: _, ...rest } = connection
  const moved = { kind: 'knowledge' as const, base, ...rest, test_documents: documents.map(({ id }) => id) }
  return {
    ok: true, documents, reads: reads.map(({ id }) => id).sort(),
    package: { ...pkg, connections: { ...pkg.connections!, connections: Object.fromEntries(Object.entries(all).map(([one, value]) => [one, one === name ? moved : value])) } },
  }
}
