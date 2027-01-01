/**
 * What somebody sees of an entry that rests on a document which they may not open (DRF-3): that there is one. Its name, the page, the sentence and the version that was read are left out, and so are
 * words of the entry itself that are the sentence. Everything else of the entry is there for them: who cannot open a document does not lose what the company has settled.
 */
import type { Source } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { holdsSentence, sentencesOf } from '@nexgile/agent-ontology/papers'

const DOCUMENT = 'document'
/** What is left of a source: "from a document that you may not open". */
const HIDDEN = { kind: DOCUMENT, ref: '' } as unknown as Source
export const isHidden = (source: unknown): boolean => typeof source === 'object' && source !== null && (source as Source).kind === DOCUMENT && (source as Source).ref === ''

/** Words that an entry has for people, and that a program took out of a paper as they are. */
export const IN_WORDS = ['description', 'note'] as const

export function withoutPapers(content: EntryContent, closed: ReadonlySet<string>): EntryContent {
  const { source } = content
  if (closed.size === 0 || source === undefined) return content
  const isClosed = (one: unknown): boolean => typeof one === 'object' && one !== null && (one as Source).kind === DOCUMENT && closed.has((one as Source).ref)
  const all: unknown[] = Array.isArray(source) ? source : [source]
  if (!all.some(isClosed)) return content
  const hidden = sentencesOf(content, (ref) => closed.has(ref))
  const shown: Record<string, unknown> = { ...content }
  for (const name of IN_WORDS) if (typeof shown[name] === 'string' && holdsSentence(shown[name], hidden)) delete shown[name]
  // several sentences of one document are one line that says nothing
  const open = all.filter((one) => !isClosed(one))
  shown.source = Array.isArray(source) ? [...open, HIDDEN] : HIDDEN
  return shown as unknown as EntryContent
}

/** The words that `withoutPapers` leaves out, so that whoever writes the rest does not take them away without having seen them. */
export function wordsHidden(content: EntryContent, closed: ReadonlySet<string>): Record<string, unknown> {
  const shown = withoutPapers(content, closed) as unknown as Record<string, unknown>
  return Object.fromEntries(Object.entries(content).filter(([name]) => name !== 'source' && !Object.hasOwn(shown, name)))
}

export const linesOf = ({ source }: EntryContent): unknown[] => (source === undefined ? [] : Array.isArray(source) ? source : [source])
export const withLines = (content: EntryContent, lines: readonly unknown[]): EntryContent => {
  const { source: _source, ...rest } = content
  return (lines.length === 0 ? rest : { ...rest, source: lines.length === 1 ? lines[0] : lines }) as EntryContent
}
/** What a file of the map says instead: each entry in it has a source and a description, and whoever reads it understands why there is no more. */
const IN_FILE = { source: { kind: DOCUMENT, ref: 'a document that you may not open' }, words: 'It stands in a document that you may not open.' } as const
/** What a file says of a document that its reader may not open. */
export const NOT_OPEN = IN_FILE.source
export const isFromFile = (one: unknown): boolean => isHidden(one) || Bun.deepEquals(one, IN_FILE.source)
/** What a line calls its document, or null. */
export const paperIn = (line: unknown): string | null => (typeof line === 'object' && line !== null && (line as Source).kind === DOCUMENT && typeof (line as Source).ref === 'string' && !isFromFile(line) ? (line as Source).ref : null)
/** The documents of a text, by what it calls them. */
export const papersIn = (content: EntryContent): string[] => [...new Set(linesOf(content).flatMap((line) => paperIn(line) ?? []))]
/** What somebody sees of an entry (`withoutPapers`), as a file of it says it. */
export function forFile(content: EntryContent): EntryContent {
  if (!linesOf(content).some(isHidden)) return content
  return { ...(content.description === undefined && { description: IN_FILE.words }), ...withLines(content, linesOf(content).map((one) => (isHidden(one) ? IN_FILE.source : one))) } as EntryContent
}

export const sameLine = (one: unknown, other: unknown): boolean => {
  const { quote: _one, ...left } = one as Record<string, unknown>
  const { quote: _other, ...right } = other as Record<string, unknown>
  return Bun.deepEquals(left, right)
}
/**
 * All of an entry, out of what somebody wrote who saw `before` without the documents that they may not open: the lines of those documents, and words of them for which they wrote no others. Nobody takes
 * away what they have not seen.
 */
export function withPapers(content: EntryContent, before: EntryContent, closed: ReadonlySet<string>): EntryContent {
  const shown = withoutPapers(before, closed)
  if (shown === before) return content
  const [own, open] = [content, shown].map((one) => linesOf(one).filter((line) => !isFromFile(line))) as [unknown[], unknown[]]
  const isAsShown = own.length === open.length && own.every((line, at) => sameLine(line, open[at]))
  const said = Object.fromEntries(Object.entries(content).filter(([name, words]) => name !== 'description' || words !== IN_FILE.words)) as unknown as EntryContent
  return { ...wordsHidden(before, closed), ...withLines(said, isAsShown ? linesOf(before) : [...own, ...linesOf(before).filter((line) => closed.has((line as Source).ref) && (line as Source).kind === DOCUMENT)]) } as EntryContent
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
type OneSource = Record<string, unknown>
const sourcesIn = ({ source }: EntryContent): OneSource[] => (Array.isArray(source) ? source : source ? [source] : []).filter(isGroup) as OneSource[]
const placeOf = ({ kind, ref, place }: OneSource): string => JSON.stringify([kind, ref, place ?? null])
/** The words of a document are not in a file of somebody who may not read it. A file without them says nothing about them, so they stay. */
export function withQuotes(content: EntryContent, known: readonly EntryContent[]): EntryContent {
  const quotes = new Map(known.flatMap(sourcesIn).flatMap((one) => (one.quote === undefined ? [] : [[placeOf(one), one.quote] as const])))
  if (quotes.size === 0 || content.source === undefined) return content
  const filled = (one: unknown) => (isGroup(one) && one.quote === undefined && quotes.has(placeOf(one)) ? { ...one, quote: quotes.get(placeOf(one)) } : one)
  return { ...content, source: (Array.isArray(content.source) ? content.source.map(filled) : filled(content.source)) as EntryContent['source'] }
}

/** What the copy of an entry says, with what `before` has out of documents that are left out of the copy, or that whoever brings it back may not open (`closed`). Nothing of a file's words about them goes along. */
export function withPapersOf(content: EntryContent, before: EntryContent | null, closed: ReadonlySet<string>): EntryContent {
  const isWithout = linesOf(content).some(isFromFile)
  const named = new Set(papersIn(content))
  const said = before ? withQuotes(withPapers(content, before, new Set(papersIn(before).filter((ref) => !named.has(ref) && (isWithout || closed.has(ref))))), [before]) : content
  return isWithout ? withLines(said, linesOf(said).filter((line) => !isFromFile(line))) : said
}
