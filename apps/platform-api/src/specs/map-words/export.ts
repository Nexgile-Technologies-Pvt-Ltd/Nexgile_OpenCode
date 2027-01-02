/**
 * What of the company map goes into `glossary.md` of an export (USE-5, docs/specs/terms.md#glossarymd): the words, things and numbers that the project's documents use, and the links between them.
 *
 * The file lies in a repository, and who reads that is nobody's to say here. So it has only what every colleague may see of the map, whoever exports: nothing of a source that is open for some people
 * alone, and no line that names a source, a table or a server. A value of a number is in none.
 */
import type { OrgTx } from '@nexgile/db'
import type { MapGlossary } from '@nexgile/spec-model/terms'
import { termKey, type Term } from '@nexgile/spec-model/terms'
import { type CountingEntry, countingEntries } from '../../company-map/counting.ts'
import { nameOf, namesIn } from '../../company-map/needs.ts'
import { oneLine } from '../../company-map/notes/saying.ts'
import { namesOfSources } from '../../company-map/sources/store.ts'
import { standingIn } from './reads.ts'
import { ANY_COLLEAGUE, type CountingWord, countingWords, namesOne } from './words.ts'

/** Lines of each part. */
const MOST = 300
const group = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const textIn = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? oneLine(value) : null)

/** Whether a text names no source, as a question to ask of each. */
async function namesNoSource(tx: OrgTx): Promise<(...texts: Array<string | null>) => boolean> {
  const sources = (await namesOfSources(tx)).flatMap(({ key, name }) => [key, name])
  return (...texts) => !namesOne(texts.filter((text) => text !== null).join('\n'), sources)
}

/**
 * The words, things and numbers as everybody may read them who gets a file or a brief that this product does not guard any more: what every colleague may see, without a line that names a source. How a
 * number is worked out can name a table: then its sentence has to do, and a number without one is left out.
 */
export async function wordsForAnybody(tx: OrgTx, now: number | Date, isOpen?: Awaited<ReturnType<typeof namesNoSource>>): Promise<CountingWord[]> {
  const open = isOpen ?? (await namesNoSource(tx))
  return (await countingWords(tx, ANY_COLLEAGUE, now)).flatMap((word) => {
    if (!open(word.title, ...word.also, ...word.avoid, word.sentence ?? word.meaning)) return []
    return [{ ...word, worked: word.worked !== null && open(word.worked) ? word.worked : null }]
  })
}

/** `own`: the project's own terms, which stand in the same file already. Null: its documents use nothing of the map. */
export async function mapGlossary(tx: OrgTx, projectId: string, now: number | Date, own: readonly Term[]): Promise<MapGlossary | null> {
  const used = await standingIn(tx, projectId)
  if (used.size === 0) return null
  const isOpen = await namesNoSource(tx)
  const taken = new Set([...own.flatMap(({ term, allowed }) => [term, ...allowed].map(termKey))])
  const entries = new Set(own.flatMap(({ entry }) => entry ?? []))

  const words = (await wordsForAnybody(tx, now, isOpen)).filter(({ entry, title }) => used.has(entry) && !entries.has(entry) && !taken.has(termKey(title)))
  const lines = words.map(({ key, title, also, avoid, meaning, worked, sentence }) => ({ kind: key.kind, title, also, avoid, meaning: sentence ?? '', worked: sentence === null ? meaning : worked }))

  const found = {
    words: lines.filter(({ kind }) => kind !== 'number').slice(0, MOST).map(({ kind: _kind, worked: _worked, ...word }) => word),
    numbers: lines.filter(({ kind }) => kind === 'number').slice(0, MOST).map(({ kind: _kind, ...number }) => number),
    links: (await linksAmong(tx, now, used)).filter(({ from, says, to }) => isOpen(from, says, to)).slice(0, MOST),
  }
  return found.words.length + found.numbers.length + found.links.length === 0 ? null : found
}

/** The links whose two ends the documents use: a thing that they name, or what a number that they name is worked out over. */
const MANY = ['from', 'to', 'both'] as const
async function linksAmong(tx: OrgTx, now: number | Date, used: ReadonlySet<string>): Promise<MapGlossary['links']> {
  const { entries } = await countingEntries(tx, ANY_COLLEAGUE, { now, kinds: ['thing', 'object', 'number', 'link'] })
  const byName = new Map(entries.map((entry) => [nameOf(entry), entry]))
  const inUse = new Set([...used].filter((name) => byName.has(name)))
  for (const name of [...inUse]) if (name.startsWith('number/')) for (const key of namesIn('number', byName.get(name)!.content)) if (key.kind !== 'number' && byName.has(nameOf(key))) inUse.add(nameOf(key))
  // the objects of a thing are called what people call the thing
  const called = new Map<string, string>()
  const objectsOf = ({ content }: CountingEntry): string[] => Object.values(group(content.in)).flatMap((end) => textIn(group(end).object) ?? [])
  for (const entry of entries) if (entry.kind === 'thing' && inUse.has(nameOf(entry))) for (const object of objectsOf(entry)) called.set(`object/${object}`, entry.title)
  const nameOfEnd = (end: unknown): string | null => {
    const { object, thing } = group(end)
    const name = typeof thing === 'string' ? `thing/${thing}` : `object/${String(object)}`
    return called.get(name) ?? (inUse.has(name) ? (byName.get(name)?.title ?? null) : null)
  }
  const links = entries.flatMap((entry) => {
    if (entry.kind !== 'link' || entry.missing.length > 0) return []
    const [from, to] = [nameOfEnd(entry.content.from), nameOfEnd(entry.content.to)]
    const many = MANY.find((one) => one === entry.content.many) ?? null
    return from === null || to === null || from === to ? [] : [{ from: oneLine(from), says: oneLine(entry.title), to: oneLine(to), many }]
  })
  return [...new Map(links.map((link) => [JSON.stringify(link), link])).values()].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
}
