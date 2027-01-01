/**
 * What an agent has read in its step, as sources for the sentences of its answer (SAF-5): what it was given, its documents and files, and what its tools
 * have said. Its own words are none of them, also when a tool gives them back: what a helper answers was written by a model, so not this answer
 * counts, but what the helper has read.
 */
import { type ReadSource, type ReadText } from '@nexgile/agent-spec/claims'
import type { HeldSource, Json, JsonObject } from '../contracts/index.ts'
import type { SourceDocument } from '../contracts/documents.ts'
import type { KnowledgeEntry, ServerPrompt, SourceText } from './prompt.ts'

export type ReadThing = ReadSource & Omit<HeldSource, 'title' | 'number'>

const plain = { tool: null, receipt: null } as const

/** `<data-5b24… source="read get-order">`, as `markAsData` writes it. */
const DATA = /<(data-[0-9a-f]{16}) source="[^"]*">\n([\s\S]*?)\n<\/\1>/gu
/** `[Page 3]`, above the text of a file. */
const PAGE = /(?:^|\n\n)\[([^\]\n]{1,300})\]\n(?!\n)/gu

/** What stands in the marks of the data, and what we say around it, such as that more entries are there. */
export function partsOf(text: string): ReadText[] {
  const parts: ReadText[] = []
  let at = 0
  const around = (end: number): void => {
    const said = text.slice(at, end).trim()
    if (said !== '') parts.push({ place: '', text: said })
  }
  for (const match of text.matchAll(DATA)) {
    around(match.index)
    parts.push({ place: '', text: match[2]! })
    at = match.index + match[0].length
  }
  around(text.length)
  return parts
}

/** The text of a file by its pages. */
export function pagesOf(text: string): ReadText[] {
  const parts: ReadText[] = []
  let [at, place] = [0, '']
  for (const match of text.matchAll(PAGE)) {
    if (match.index > at) parts.push({ place, text: text.slice(at, match.index) })
    ;[at, place] = [match.index + match[0].length, match[1]!]
  }
  parts.push({ place, text: text.slice(at) })
  return parts.filter((one) => one.text.trim() !== '')
}

export const ofInput = (input: Json): ReadThing => ({ kind: 'input', title: 'What the step was given', ...plain, isData: true, parts: [{ place: '', text: JSON.stringify(input) }] })
export const ofPerson = (text: string, place: string): ReadThing => ({ kind: 'person', title: 'What the person wrote', ...plain, parts: [{ place, text }] })
export const ofFile = ({ source, text }: SourceText): ReadThing => ({ kind: 'file', title: source, ...plain, parts: pagesOf(text) })

/** What the package says: the instructions, the prompts of its servers and what holds in the business map. */
export function ofPackage({ role, instructions, knowledge, prompts }: { role: string; instructions: string; knowledge: readonly KnowledgeEntry[]; prompts: readonly ServerPrompt[] }): ReadThing[] {
  return [
    { kind: 'package', title: 'The instructions of the agent', ...plain, parts: [{ place: '', text: `${role}\n\n${instructions}` }] },
    ...prompts.map(({ id, title, text, values }): ReadThing => ({ kind: 'package', title, tool: `read:${id}`, receipt: null, isData: true, parts: [{ place: '', text }, ...(values === null ? [] : [{ place: '', text: JSON.stringify(values) }])] })),
    ...knowledge.map(({ title, content }): ReadThing => ({ kind: 'package', title, ...plain, isData: true, parts: [{ place: '', text: JSON.stringify(content) }] })),
  ]
}

/** What the memory gave, without what this agent has just put into it itself. */
export function ofMemory(text: string, own: ReadonlySet<string>): ReadThing {
  const parts = partsOf(text).map(({ place, text: said }): ReadText => {
    const entries = entriesIn(said)
    return { place, text: entries ? JSON.stringify(entries.filter((one) => !own.has(String((one as JsonObject | null)?.text).trim()))) : said }
  })
  return { kind: 'memory', title: 'What is remembered from earlier cases', ...plain, isData: true, parts }
}

/** The answer of a tool that has found documents: each one is a source of its own, with the places of its texts. */
export function ofDocuments(text: string, documents: readonly SourceDocument[], from: Pick<ReadThing, 'title' | 'tool' | 'receipt'>): ReadThing[] {
  const used = documents.filter(({ why }) => why === null)
  const [data] = [...text.matchAll(DATA)]
  const entries = data && entriesIn(data[2]!)
  const things = new Map<string, ReadThing & { parts: ReadText[] }>()
  const rest: ReadText[] = []
  for (const entry of entries ?? []) {
    const known = documentOf(entry, used)
    if (!known) {
      rest.push({ place: '', text: typeof entry === 'string' ? entry : JSON.stringify(entry) })
      continue
    }
    const { of: { page, version, address, title }, place, said, names } = known
    const { changedAt } = known.of
    const about = [...(version === 'unknown' ? [] : [`Version ${version}`]), ...(changedAt === null ? [] : [`changed on ${changedAt.slice(0, 10)}`])]
    const thing = things.get(`${page} ${version}`) ?? { kind: 'read' as const, title, tool: from.tool, receipt: from.receipt, document: { page, version, address }, parts: about.length === 0 ? [] : [{ place: '', text: about.join(', ') }] }
    thing.parts.push({ place, text: said })
    if (names !== '' && !thing.parts.some(({ text }) => text === names)) thing.parts.push({ place: '', text: names })
    things.set(`${page} ${version}`, thing)
  }
  const whole = entries === undefined ? partsOf(text) : partsOf(text.replace(DATA, ''))
  return [...things.values(), ...(rest.length + whole.length > 0 ? [{ kind: 'read' as const, ...from, isData: true, parts: [...rest, ...whole] }] : [])]
}

/** Undefined: the answer was shortened, or has another shape. */
function entriesIn(text: string): Json[] | undefined {
  try {
    const value = JSON.parse(text) as Json
    return Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** What the answer says beside a text of the records that its document names (USE-11): "about Customer C-004711 (Nordwerk Handels GmbH) in crm". */
function namesIn(about: Json | undefined): string {
  if (!Array.isArray(about)) return ''
  const said = about.flatMap((one) => {
    const { title, key, name, in: source } = (one ?? {}) as JsonObject
    return (typeof key === 'string' || typeof name === 'string') ? [`${[title, key].filter(Boolean).join(' ')}${typeof name === 'string' ? ` (${name})` : ''} in ${source}`] : []
  })
  return said.length === 0 ? '' : `about ${said.join('; ')}`
}

/** An entry as `found-documents.ts` writes it: with its fields, or as one text with the title and the address above it. */
function documentOf(entry: Json, documents: readonly SourceDocument[]): { of: SourceDocument; place: string; said: string; names: string } | undefined {
  if (typeof entry === 'string') {
    const [, head = '', facts = '', said = ''] = /^(.*)\n(.*)\n\n([\s\S]*)$/u.exec(entry) ?? []
    const of = documents.find(({ title, address }) => (head === title || head.startsWith(`${title}, `)) && (facts === address || facts.startsWith(`${address}, `)))
    return of && { of, place: head.slice(of.title.length + 2), said, names: /, (about .*)$/u.exec(facts.slice(of.address.length))?.[1] ?? '' }
  }
  const { title, address, place, text, about } = (entry ?? {}) as JsonObject
  // the package can take fewer fields than there are
  const named = documents.filter((one) => one.title === title && (address === undefined || one.address === address))
  const of = named.length === 1 || address !== undefined ? named[0] : undefined
  return of && typeof text === 'string' ? { of, place: typeof place === 'string' ? place : '', said: text, names: namesIn(about) } : undefined
}
