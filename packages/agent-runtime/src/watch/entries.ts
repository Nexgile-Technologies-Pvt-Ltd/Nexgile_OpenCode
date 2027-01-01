/** The entries of the business map that runs of an area use now, with what each of them rests on and who uses it. */
import { ENTRY_KIND, ENTRY_PARTS, needsOf, type EntryNeeds, type EntryPart, type Need } from '@nexgile/agent-ontology/evidence'
import { usesIn, type Use } from '@nexgile/agent-spec/changes'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'
import { holdsByActive } from '../gateway/index.ts'
import { dayAfter } from '../ledger/index.ts'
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
  for (const pkg of packages) for (const entry of readEntries(pkg)) if (!found.has(keyOf(entry))) found.set(keyOf(entry), entry)
  return [...found.values()]
}

function readEntries(pkg: AgentPackage): EntryInUse[] {
  let entries = read.get(pkg)
  if (!entries) read.set(pkg, (entries = entriesOf(pkg)))
  return entries
}

/** What open runs of an older release can use only until a day that is near or over. */
export interface OlderDays {
  package: string
  version: string
  entries: EntryInUse[]
}

/**
 * The active release has the entry for longer, and says something else there too. So its days do not count for the runs that began before
 * (`holdsByActive`), and nothing else says so. `packages` as for `entriesInUse`; `soon`: the last day that is near.
 */
export function olderDays(packages: readonly AgentPackage[], soon: string): OlderDays[] {
  const active = new Map<string, AgentPackage>()
  return packages.flatMap((pkg) => {
    const { name, version } = pkg.manifest
    const now = active.get(name)
    if (!now) {
      active.set(name, pkg)
      return []
    }
    const dayNow = new Map(readEntries(now).map(({ entry, lastDay }) => [entry, lastDay]))
    const isLater = (day: string | null | undefined, than: string) => day !== undefined && (day === null || day > than)
    const entries = readEntries(pkg).filter(({ entry, lastDay }) => lastDay !== null && lastDay <= soon && isLater(dayNow.get(entry), lastDay) && !holdsByActive(pkg, now, entry, dayAfter(lastDay, 1)))
    return entries.length === 0 ? [] : [{ package: name, version, entries }]
  })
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
  ).flatMap((entry) => [entry, ...variantsOf(entry, needs)])
}

/** The variants of a table that come from somewhere else than their rule. When that has changed, only they are looked at again. The days are those of the rule. */
function variantsOf(rule: EntryInUse, needs: ReadonlyMap<string, EntryNeeds>): EntryInUse[] {
  return [...needs].flatMap(([key, { title, owner, digest, needs: own, of }]) => (of !== undefined && `rule/${of}` === rule.entry ? [{ ...rule, entry: `rule/${key.slice('rules/'.length)}`, title, owner: whoOf(owner), digest, lastDay: null, needs: own }] : []))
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
