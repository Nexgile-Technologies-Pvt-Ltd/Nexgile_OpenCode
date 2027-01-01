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
const IN_WORDS = ['description', 'note'] as const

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

const linesOf = ({ source }: EntryContent): unknown[] => (source === undefined ? [] : Array.isArray(source) ? source : [source])
const withLines = (content: EntryContent, lines: readonly unknown[]): EntryContent => {
  const { source: _source, ...rest } = content
  return (lines.length === 0 ? rest : { ...rest, source: lines.length === 1 ? lines[0] : lines }) as EntryContent
}
/** What a file of the map says instead: each entry in it has a source and a description, and whoever reads it understands why there is no more. */
const IN_FILE = { source: { kind: DOCUMENT, ref: 'a document that you may not open' }, words: 'It stands in a document that you may not open.' } as const
const isFromFile = (one: unknown): boolean => isHidden(one) || Bun.deepEquals(one, IN_FILE.source)
/** What somebody sees of an entry (`withoutPapers`), as a file of it says it. */
export function forFile(content: EntryContent): EntryContent {
  if (!linesOf(content).some(isHidden)) return content
  return { ...(content.description === undefined && { description: IN_FILE.words }), ...withLines(content, linesOf(content).map((one) => (isHidden(one) ? IN_FILE.source : one))) } as EntryContent
}

const sameLine = (one: unknown, other: unknown): boolean => {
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
