/**
 * What a link is about. It is called by its word, and "belongs to" stood four times below each other in the list of the entries, where nobody could tell which one is which (#2481): its two ends say it,
 * "Contacts belongs to Accounts". An end that somebody may not see is not named, and then the link has its word alone.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { CompanyMapEnds, CompanyMapKey } from '@nexgile/platform-client'
import type { OpenSources, Viewer } from './access.ts'
import { seenRows } from './counting.ts'
import { isGroup, nameOf } from './needs.ts'
import { titleOf } from './store.ts'

/** `thing/customer` or `object/order`: what stands at this end. */
function endOf(end: unknown): CompanyMapKey | null {
  if (!isGroup(end)) return null
  return typeof end.thing === 'string' ? { kind: 'thing', id: end.thing } : typeof end.object === 'string' ? { kind: 'object', id: end.object } : null
}

/** To spread into an entry of a list. Empty: it is no link, or one of its ends is not there for this person. */
export type Ends = { ends?: CompanyMapEnds }
/** A link that a program found is called by its two ends, and not by a word: "Contract → Customer", and not "Contract Contract → Customer Customer". */
const isOfEnds = (title: string): boolean => title.includes(' → ')
/** `titles`: what the entries are called that this person sees, by `object/order`. */
export function endsIn(kind: string, content: EntryContent, titles: ReadonlyMap<string, string>): Ends {
  if (kind !== 'link' || isOfEnds(titleOf(content))) return {}
  const [from, to] = [content.from, content.to].map((end) => { const key = endOf(end); return (key && titles.get(nameOf(key))) || null })
  return from && to ? { ends: { from, to } } : {}
}

/** The ends of the links among these entries, as somebody sees them, by `link/order-customer`. */
export async function endsOf(tx: OrgTx, viewer: Viewer, open: OpenSources, keys: readonly CompanyMapKey[]): Promise<ReadonlyMap<string, Ends>> {
  const wanted = new Map(keys.flatMap(({ kind, id }) => (kind === 'link' ? [[nameOf({ kind, id }), { kind, id }] as const] : [])))
  if (wanted.size === 0) return new Map()
  const read = async (some: readonly CompanyMapKey[]) => { const { written, texts } = await seenRows(tx, viewer, open, some); return [...written.map(({ entry }) => entry), ...texts] }
  const links = await read([...wanted.values()])
  const ends = new Map(links.flatMap(({ content }) => [endOf(content.from), endOf(content.to)]).flatMap((key) => (key ? [[nameOf(key), key] as const] : [])))
  const titles = new Map((ends.size === 0 ? [] : await read([...ends.values()])).map(({ kind, content }) => [nameOf({ kind, id: content.id }), titleOf(content)]))
  return new Map(links.map(({ kind, content }) => [nameOf({ kind, id: content.id }), endsIn(kind, content, titles)]))
}

/** "Order belongs to Customer", where a place has room for one name. */
export const withEnds = (title: string, { ends }: Ends = {}): string => (ends ? `${ends.from} ${title} ${ends.to}` : title)
