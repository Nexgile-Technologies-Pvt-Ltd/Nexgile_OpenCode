/** The entries of the business map that runs of an area use now, with what each of them rests on and who uses it. */
import { ENTRY_KIND, ENTRY_PARTS, needsOf, type EntryNeeds, type EntryPart, type Need } from '@nexgile/agent-ontology/evidence'
import { usesIn, type Use } from '@nexgile/agent-spec/changes'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'
import { whoOf } from '../people/index.ts'
import type { EntryName, EntryUsers } from '../store/index.ts'

export interface EntryInUse extends EntryName {
  title: string
  /** As `whoOf` gives it. */
  owner: string
  /** Of the approved content; empty for an entry that nobody has approved. */
  digest: string
  /** The last day on which it holds. */
  lastDay: string | null
  needs: readonly Need[]
  /** The call of a read with a query that a person wrote. */
  query: JsonObject | null
  /** The workflows and agents that rest on it. */
  usedBy(): EntryUsers
}

/** One text for one entry, also when a name has a sign that stands between two names. */
export const keyOf = ({ package: name, entry }: EntryName): string => JSON.stringify([name, entry])

const read = new WeakMap<AgentPackage, EntryInUse[]>()

/** The packages with the active ones first: what an older release says about an entry that the active one has too does not count. */
export function entriesInUse(packages: readonly AgentPackage[]): EntryInUse[] {
  const found = new Map<string, EntryInUse>()
  for (const pkg of packages) {
    let entries = read.get(pkg)
    if (!entries) read.set(pkg, (entries = entriesOf(pkg)))
    for (const entry of entries) if (!found.has(keyOf(entry))) found.set(keyOf(entry), entry)
  }
  return [...found.values()]
}

function entriesOf(pkg: AgentPackage): EntryInUse[] {
  const needs = new Map(needsOf(pkg).map((one) => [`${one.part}/${one.id}`, one]))
  let uses: ReturnType<typeof usesIn> | null = null
  return ENTRY_PARTS.flatMap((part) =>
    Object.entries(pkg[part]).map(([id, { title, owner, approved, valid }]): EntryInUse => ({
      package: pkg.manifest.name,
      entry: `${ENTRY_KIND[part]}/${id}`,
      title,
      owner: whoOf(owner),
      digest: approved?.digest ?? '',
      lastDay: valid.until,
      needs: needs.get(`${part}/${id}`)?.needs ?? [],
      query: queryOf(pkg, part, id),
      usedBy: () => usersAmong((uses ??= usesIn(pkg))({ part, id })),
    })),
  )
}

function queryOf(pkg: AgentPackage, part: EntryPart, id: string): JsonObject | null {
  const call = part === 'reads' ? pkg.reads[id]!.call : null
  return call !== null && 'query' in call && !('method' in call) ? (call as unknown as JsonObject) : null
}

function usersAmong(uses: readonly Use[]): EntryUsers {
  const named = (part: 'workflows' | 'agents') => uses.filter((use) => use.part === part).map(({ id, title }) => ({ id, title: title ?? id }))
  return { workflows: named('workflows'), agents: named('agents') }
}

export type { EntryNeeds }
