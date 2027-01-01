/**
 * Puts a sentence of a paper beside an entry that is there already (DRF-3): the entry rests on it from then on, and says so.
 *
 * A draft of a program that nobody has touched gets it at once. Beside everything else it waits as a proposal: what a person wrote or approved is never changed by a machine. The entry stays with
 * the place where it was found first, so the next find from there finds it again.
 */
import { sameWord, type Source } from '@nexgile/agent-spec/schema'
import { contentText, textDigest } from './canonical.ts'
import { changeContent } from './change.ts'
import type { Actor, EntryContent, MapEntry, Proposal } from './entry.ts'
import { isUntouched } from './merge.ts'
import type { OpenPoint } from './open.ts'

export interface Added {
  sources: readonly Source[]
  /** Sources that do not hold any more: the same paper was read again, and the sentence is gone. */
  gone?: (source: Source) => boolean
  /** What it means, in the words of the paper. Only for an entry that does not say it itself. */
  description?: string
  /** Other words for it. Only for a kind that has such words. */
  also?: readonly string[]
  open?: readonly OpenPoint[]
  /** Which part of a thing counts for a field that several have (`{ country: erp }`), with what a person should look at. Only for fields about which nobody has decided. */
  leads?: { parts: Readonly<Record<string, string>>; open: OpenPoint }
}
/** As many as the format takes. */
const MOST_SOURCES = 20
const HAS_ALSO = new Set(['word', 'number'])

const listOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : [])
const flat = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
const isSame = (one: Source, two: Source): boolean => one.kind === two.kind && one.ref === two.ref && flat(one.quote ?? '') === flat(two.quote ?? '') && (one.quote !== undefined || one.place === two.place)

/** What is new of `leads`. */
function newLeads(kind: MapEntry['kind'], { in: parts, leads: known }: EntryContent, leads: Added['leads']): Record<string, string> {
  if (kind !== 'thing' || !leads) return {}
  return Object.fromEntries(Object.entries(leads.parts).filter(([field, part]) => !Object.hasOwn((known as object | undefined) ?? {}, field) && Object.hasOwn((parts as object | undefined) ?? {}, part)))
}

/** The content with what papers say about it, or null when it says all of that already. */
export function withAdded(kind: MapEntry['kind'], content: EntryContent, { sources, gone = () => false, description, also = [], leads }: Added): EntryContent | null {
  const before = listOf(content)
  const stay = before.filter((one) => !gone(one))
  const news = sources.filter((one) => !stay.some((other) => isSame(one, other)))
  const led = newLeads(kind, content, leads)
  const isLed = Object.keys(led).length > 0
  if (news.length === 0 && stay.length === before.length && !isLed) return null
  const known = new Set([String(content.title ?? ''), ...(Array.isArray(content.also) ? (content.also as string[]) : []), ...(Array.isArray(content.avoid) ? (content.avoid as string[]) : [])].map(sameWord))
  const words = HAS_ALSO.has(kind) ? also.filter((word) => !known.has(sameWord(word)) && known.add(sameWord(word))) : []
  return {
    ...content, ...(description !== undefined && !content.description && { description }), ...(words.length > 0 && { also: [...((content.also as string[] | undefined) ?? []), ...words].slice(0, MOST_SOURCES) }),
    ...(isLed && { leads: { ...(content.leads as Record<string, string> | undefined), ...led } }),
    source: [...stay, ...news].slice(0, MOST_SOURCES),
  }
}

export async function addToEntry(entry: MapEntry, added: Added, by: Actor, at: string): Promise<{ entry: MapEntry; how: 'unchanged' | 'updated' | 'proposed' }> {
  const content = withAdded(entry.kind, entry.content, added)
  if (content === null) return { entry, how: 'unchanged' }
  const points = (own: readonly OpenPoint[] | undefined): OpenPoint[] => [...(own ?? []), ...(added.open ?? []).filter(({ code, field }) => !(own ?? []).some((one) => one.code === code && one.field === field) && !(field !== undefined && content[field] !== undefined)), ...(added.leads && content.leads !== entry.content.leads ? [added.leads.open] : [])]
  const withPoints = <Of extends { open?: OpenPoint[] }>(one: Of, open: OpenPoint[]): Of => (open.length > 0 ? { ...one, open } : one)
  if (isUntouched(entry)) {
    const changed = changeContent(entry, content, by, at)
    return changed.ok ? { entry: withPoints(changed.entry, points(entry.open)), how: 'updated' } : { entry, how: 'unchanged' }
  }
  // the same sentences again are no news, also when somebody turned them down
  const offered = await textDigest(JSON.stringify(added.sources.map(({ ref, quote }) => [ref, flat(quote ?? '')]).sort()))
  if (entry.offered === offered) return { entry, how: 'unchanged' }
  const proposal = withPoints<Proposal>({ content, digest: await textDigest(contentText(content)), at }, points([]))
  return { entry: { ...entry, offered, proposals: [...(entry.proposals ?? []).filter(({ digest }) => digest !== proposal.digest), proposal] }, how: 'proposed' }
}
