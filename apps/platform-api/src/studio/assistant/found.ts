/**
 * What was found in the documents of a chat (reading.ts), as the assistant sees it and as files of the project (STU-3). An entry has the
 * name that it would have in this project: `placeDocumentDrafts` of ONT-4 joins it with what the map has from the same place.
 *
 * Nothing here writes. The files go into the draft of the chat, and the entries are in the map when the person has taken them.
 */
import type { EntryContent, OpenPoint } from '@nexgile/agent-ontology/entry'
import { placeDocumentDrafts } from '@nexgile/agent-ontology/from-documents'
import { bytesOfDraft } from '@nexgile/agent-spec/files'
import type { Source } from '@nexgile/agent-spec/schema'
import { fileOf } from '../ontology/catch-up.ts'
import { mapOf } from '../ontology/drafts.ts'
import type { MapRow } from '../ontology/store.ts'
import { PAGE, type DocumentRow } from './documents.ts'
import type { Found } from './reading.ts'

const BY = { kind: 'program', name: 'studio-assistant' } as const

export interface FoundEntry {
  /** `rule/refund-limit`. */
  name: string
  kind: 'object' | 'rule'
  path: string
  content: EntryContent
  open: OpenPoint[]
  /** The sentences of a rule, and what the rule says in words. */
  sentences: string[]
  says: string[]
  /** `there`: the project has it as it is. `other`: the project has it in other words. `out`: a person took it out of the map. */
  is: 'new' | 'there' | 'other' | 'out'
}

const sourcesOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : [])
const placeText = ({ ref, place }: Source): string => (place === undefined ? ref : `${ref}, ${place}`)

/** Whether an entry of the project still says all that was found. It has an owner now, and it may have been read on another day. */
function saysAll(entry: EntryContent, found: EntryContent): boolean {
  const places = (content: EntryContent) => sourcesOf(content).map(({ kind, ref, place, quote }) => ({ kind, ref, place, quote }))
  return Object.entries(found).every(([field, value]) => (field === 'source' ? Bun.deepEquals(places(entry), places(found)) : Bun.deepEquals(entry[field], value)))
}

export async function foundEntries(rows: readonly MapRow[], found: Found, at: string): Promise<FoundEntry[]> {
  const placed = await placeDocumentDrafts(mapOf(rows), found, BY, at)
  const names = { object: placed.objects.placed.values(), rule: placed.rules.placed.values() }
  const entries = new Map(placed.map.entries.map((entry) => [`${entry.kind}/${entry.content.id}`, entry]))
  const known = new Map(rows.map((row) => [`${row.entry.kind}/${row.entry.content.id}`, row]))
  const words = new Map(found.rules.map((rule) => [rule.id, rule]))
  return found.finds.flatMap(({ kind, content, open = [] }): FoundEntry[] => {
    if (kind !== 'object' && kind !== 'rule') return []
    const name = names[kind].next().value ?? null
    const { sentences = [], says = [] } = (kind === 'rule' && words.get(content.id!)) || {}
    const entry = name === null ? undefined : entries.get(name)
    // the ids of other entries that it names can be others here
    const mine = entry?.proposals?.at(-1) ?? entry
    const its = { ...(mine?.content ?? content), id: entry?.content.id ?? content.id! } as EntryContent
    const row = name === null ? undefined : known.get(name)
    const is = name === null ? 'out' : !row?.inPackage ? 'new' : saysAll(row.entry.content, its) ? 'there' : 'other'
    return [{ name: name ?? `${kind}/${content.id}`, kind, path: fileOf(kind, its.id), content: its, open: (mine && 'open' in mine ? mine.open : open) ?? [], sentences, says, is }]
  })
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
/** The entry as a file of the package: a draft, whatever it says. */
export function fileOfFound({ path, content }: Pick<FoundEntry, 'path' | 'content'>, more: { owner?: string; validFrom?: string } = {}): string {
  const { source, owner = more.owner, valid = more.validFrom === undefined ? undefined : { from: more.validFrom, until: null }, state: _state, approved: _approved, ...says } = content
  return decoder.decode(bytesOfDraft(path, { ...says, state: 'draft', source, ...(owner !== undefined && { owner }), ...(valid !== undefined && { valid }) }))
}

// ── in words ─────────────────────────────────────────────────────────────────

const STATES: Record<FoundEntry['is'], string> = { new: '', there: ' [in the project already]', other: ' [the project has it in other words: yours would replace them]', out: ' [a person took it out of the map: leave it out]' }

/** An entry in a few lines: its sentences, what it says, and what is open about it. */
export function entryLines({ name, content, sentences, says, open, is }: FoundEntry): string {
  const places = sourcesOf(content)
  return [
    `- ${name}: ${content.title}${STATES[is]}`,
    ...(sentences.length > 0 ? sentences.map((sentence, index) => `  “${sentence}”${places[index] ? ` (${placeText(places[index])})` : ''}`) : typeof content.description === 'string' ? [`  ${content.description}`] : []),
    ...says.map((line) => `  = ${line}`),
    ...open.map(({ risk, text }) => `  open (${risk}): ${text}`),
  ].join('\n')
}

const BESIDE = { open_change: 'an open change', struck_text: 'struck words', comment: 'a comment' }
const BESIDE_SHOWN = 30

/** What a reader of the list would not see in it. */
export function missingLines({ without, unread, notCompared, versions, leftOut }: Found): string[] {
  return [
    ...versions.map(({ documents: [left, right], same }) => `"${left}" and "${right}" are two versions of one text: ${same}% of their paragraphs are the same. Ask which of them holds, unless the person said it.`),
    ...(without.length > 0 ? [`No rule was found in: ${without.join(', ')}.`] : []),
    ...(unread.length > 0 ? [`These places could not be read. Tell the person: ${unread.map(({ document, place }) => `${document}, ${place}`).join('; ')}.`] : []),
    ...(notCompared > 0 ? ['Not all rules were compared with each other, so a contradiction can be missing.'] : []),
    ...(leftOut.length > 0 ? [`Beside the rules:\n${leftOut.slice(0, BESIDE_SHOWN).map(({ document, place, what, text }) => `- ${document}, ${place}: ${BESIDE[what]}: ${text}`).join('\n')}${leftOut.length > BESIDE_SHOWN ? `\n- and ${leftOut.length - BESIDE_SHOWN} more` : ''}`] : []),
  ]
}

/** Cuts lines into parts that fit into an answer. */
export function partsOf(lines: readonly string[], size: number): string[][] {
  const parts: string[][] = []
  let left = 0
  for (const line of lines) {
    if (line.length > left || parts.length === 0) {
      parts.push([])
      left = size
    }
    parts.at(-1)!.push(line)
    left -= line.length + 1
  }
  return parts
}

/** The lines of a document, with a line where a page begins. A line that is longer than an answer is cut. */
export function documentLinesOf({ pages }: Pick<DocumentRow, 'pages'>, text: string, longest: number): string[] {
  const cut = (line: string): string[] => (line.length <= longest ? [line] : [line.slice(0, longest), ...cut(line.slice(longest))])
  const lines = (page: string) => page.replace(/\n{3,}/g, '\n\n').trim().split('\n').flatMap(cut)
  return pages === null ? lines(text) : text.split(PAGE).flatMap((page, index) => [`[page ${index + 1}]`, ...lines(page)])
}
