/**
 * A thing in several sources, cut down to the parts that somebody may see (CMP-1). Only a thing has such parts: every other entry is seen whole, or not at all. What an entry of any kind says out of
 * a document that they may not open goes here too (DRF-3): that is no part which is left out (`more`), because the entry says so itself.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { isOpen, type MapTable, type OpenSources } from './access.ts'
import { isGroup, keysIn, keysOfPart, nameOf, namesIn, partsIn, type Node, type Part } from './needs.ts'
import { withoutPapers } from './papers/hide.ts'
import { nodesOfObjects } from './store.ts'

export interface Cut {
  content: EntryContent
  /** Something is left out. */
  more: boolean
  /** Fields of a thing for which a part counts that is left out. Its name is not said, only that the value here is the one of another part. */
  elsewhere?: string[]
  /** The part that leads is left out, so another one says here which ones of the thing there are. */
  ledElsewhere?: true
}

/**
 * Without everything that names one of these, in whatever depth: which part leads, and which one counts for a field. A group that says so in one of its own fields is left out whole, because the
 * rest of it is about the same.
 */
function without(value: unknown, names: ReadonlySet<string>): unknown {
  if (typeof value === 'string') return names.has(value) ? undefined : value
  if (Array.isArray(value)) return value.map((one) => without(one, names)).filter((one) => one !== undefined)
  if (!isGroup(value)) return value
  if (Object.values(value).some((one) => typeof one === 'string' && names.has(one))) return undefined
  return withoutIn(value, names)
}
const withoutIn = (group: Record<string, unknown>, names: ReadonlySet<string>): Record<string, unknown> => Object.fromEntries(Object.entries(group).flatMap(([name, one]) => {
  const kept = names.has(name) ? undefined : without(one, names)
  return kept === undefined ? [] : [[name, kept]]
}))

/** What a thing says to somebody who may ask these sources. */
export function cutThing(content: EntryContent, open: OpenSources, objects: ReadonlyMap<string, Node>): Cut {
  if (open.all) return { content, more: false }
  const isSeen = (part: Part) => isOpen(open, keysOfPart(part, objects))
  const parts = partsIn(content)
  const closed = parts.filter((part) => !isSeen(part))
  const closedSources = (Array.isArray(content.source) ? content.source : []).filter((one) => isGroup(one) && !isOpen(open, keysIn({ source: one })))
  if (closed.length === 0 && closedSources.length === 0) return { content, more: false }
  const named = (part: Part) => [...keysOfPart(part, objects), part.object, part.name]
  const stays = new Set(parts.filter(isSeen).flatMap(named))
  const names = new Set([...closed.flatMap(named), ...closedSources.flatMap((one) => keysIn({ source: one }))].filter((name) => !stays.has(name)))
  // a part has the name of its source, and the table of another part can rest on that source, which they may ask. The part is not there for them all the same
  const away = new Set([...names, ...closed.map(({ name }) => name)])
  const { id, title, description, in: all, leading, leads, source, ...rest } = content
  const shown = new Set(parts.filter(isSeen).map(({ name }) => name))
  const elsewhere = isGroup(leads) ? Object.keys(leads).filter((field) => closed.some(({ name }) => name === leads[field])) : []
  const isLed = closed.some(({ name }) => name === (typeof leading === 'string' ? leading : parts[0]!.name))
  return {
    content: {
      id, title, ...(description !== undefined && { description }), in: Object.fromEntries(Object.entries(all as Record<string, unknown>).filter(([name]) => shown.has(name))), ...withoutIn(rest, names),
      ...(leading !== undefined && !away.has(String(leading)) && { leading }), ...(isGroup(leads) && { leads: withoutIn(leads, away) }),
      ...(source !== undefined && { source: Array.isArray(source) ? source.filter((one) => !closedSources.includes(one)) : source }),
    },
    more: true, ...(elsewhere.length > 0 && { elsewhere }), ...(isLed && { ledElsewhere: true }),
  }
}

/**
 * Each of these contents of `table` as somebody sees it who may ask the sources `open`. The rows themselves were chosen by what they need. `inUse`: the approved text beside which the content waits.
 * When that has a part which is not for them there is more, also when nothing of the change is hidden: whoever approves it takes that part out, and cannot see it.
 */
export async function withoutClosedParts(tx: OrgTx, open: OpenSources, table: MapTable, entries: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent; inUse?: { content: EntryContent } | undefined }>): Promise<Cut[]> {
  const shown = entries.map(({ kind, content }) => ({ kind, content: withoutPapers(content, open.closed) }))
  if (open.all || !entries.some(({ kind }) => kind === 'thing')) return shown.map(({ content }) => ({ content, more: false }))
  const objects = await nodesOfObjects(tx, table, entries.flatMap(({ kind, content, inUse }) => (kind === 'thing' ? [content, ...(inUse ? [inUse.content] : [])].flatMap((one) => namesIn(kind, one)).map(nameOf) : [])))
  return shown.map(({ kind, content }, index) => {
    if (kind !== 'thing') return { content, more: false }
    const { inUse } = entries[index]!
    const cut = cutThing(content, open, objects)
    return inUse && !cut.more ? { ...cut, more: cutThing(inUse.content, open, objects).more } : cut
  })
}
