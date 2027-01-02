/**
 * The facts of a package as a graph (docs/agents/knowledge.md, "Facts out of documents"): which of them hold, what belongs to a thing, and
 * the way between two things. The check, the page in Studio and the Runtime ask here, so all three say the same.
 *
 * Nothing is chosen quietly. A fact holds only when a person has approved it and its words still stand in the document. Facts that cannot
 * both be true are all given, and each says so. Two things with one name stay two.
 */
import { startOf } from '../cut/index.ts'
import { partsOfDocument, withoutStruck } from '../documents/index.ts'
import type { PackageDocument } from '../schema/files.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Fact, Thing } from '../schema/facts.ts'

type Source = Pick<AgentPackage, 'facts' | 'documents' | 'links' | 'objects'>

export interface PlacedFact extends Fact {
  /** The document that says it, and the headings above its words. */
  document: string
  place: string
  /** Another fact that holds says something that cannot be true at the same time. */
  contradicts: boolean
}
/** Why agents do not hear of a fact. `gone`: its words do not stand in the document any more. */
export type WhyNot = 'draft' | 'gone' | 'no_document'

export interface GraphThing {
  id: string
  kind: string
  /** Every name that a document gives it, the most used one first. */
  names: string[]
  about: string[]
  /** Those that hold. */
  facts: PlacedFact[]
}
export interface FactGraph {
  things: ReadonlyMap<string, GraphThing>
  facts: readonly PlacedFact[]
  left: ReadonlyArray<{ document: string; fact: Fact; why: WhyNot }>
  /** Each group holds facts that cannot all be true: one thing is joined to several, and the link says that it can be only one. */
  contradictions: readonly PlacedFact[][]
}

/** Spaces, capitals and the signs of Markdown do not make another text. */
const plain = (text: string): string => text.normalize('NFKC').replace(/[*_~`|#>\\]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
/** What is struck out does not hold any more, and of an open change nobody knows yet which words will. */
const valid = (text: string): string => plain(withoutStruck(text).replace(/\[(?:deleted|inserted): [^\]\n]*\]/g, ' \u0001 '))
/** Finds words in these texts: the number of the first one in which they stand and hold, from 0, or -1. What is struck out, or part of an open change, does not hold. */
export function finderIn(texts: readonly string[]): (words: string) => number {
  const read = texts.map(valid)
  return (words) => {
    const wanted = plain(words)
    return wanted === '' ? -1 : read.findIndex((text) => text.includes(wanted))
  }
}
export const nameOf = (name: string): string => plain(name).replace(/(?<![.,;:])[.,;:]+$/, '')

interface ReadText {
  parts: Array<{ place: string; written: string; text: string }>
  /** All of it, for words that go over the edge of two parts. */
  whole: string
}
/** The parts of a document are made once. */
const texts = new WeakMap<PackageDocument, ReadText>()
function textOf(document: PackageDocument): ReadText {
  let known = texts.get(document)
  if (!known) {
    const parts = partsOfDocument({ body: document.body }).parts.map(({ place, text }) => ({ place, written: text, text: valid(text) }))
    texts.set(document, (known = { parts, whole: parts.map(({ text }) => text).join(' ') }))
  }
  return known
}

/** The headings above the words. Null: they do not stand in the document. */
function placeOf(documents: Source['documents'], document: string, words: string): string | null {
  const wanted = plain(words)
  if (wanted === '' || !Object.hasOwn(documents, document)) return null
  const { parts, whole } = textOf(documents[document]!)
  return parts.find(({ text }) => text.includes(wanted))?.place ?? (whole.includes(wanted) ? '' : null)
}

/** At most so much of a paragraph: a person compares a sentence, and the document is one press away. */
const PASSAGE = 800
/** What stands around the words, because "may", "not" and "until 2025" stand beside them: the paragraph, or of a table its first line and the row. Null: they go over more than that. */
export function passageOf({ documents }: Pick<Source, 'documents'>, document: string, words: string): string | null {
  const wanted = plain(words)
  if (wanted === '' || !Object.hasOwn(documents, document)) return null
  const has = (text: string) => valid(text).includes(wanted)
  const part = textOf(documents[document]!).parts.find(({ text }) => text.includes(wanted))
  const lines = part?.written.split('\n') ?? []
  const at = lines.findIndex(has)
  if (at === -1) return null
  const line = lines[at]!.trim()
  if (line.startsWith('|')) {
    let head = at
    while (lines[head - 1]?.trim().startsWith('|')) head--
    return startOf(`${head < at ? `${lines[head]!.trim()}\n` : ''}${line}`, 2 * PASSAGE)
  }
  if (line.length <= PASSAGE) return line
  const sentences = line.split(/(?<=[.!?])\s+/)
  const one = sentences.findIndex(has)
  const around = sentences.slice(Math.max(0, one - 1), one + 2).join(' ')
  return one === -1 || sentences[one]!.length > PASSAGE ? null : around.length > PASSAGE ? sentences[one]! : around
}

/** The side of a link on which one thing can be joined to only one on the other side. */
const singles = (many: string | undefined): Array<'from' | 'to'> => (many === 'from' ? ['from'] : many === 'to' ? ['to'] : many === 'none' ? ['from', 'to'] : [])

const kept = new WeakMap<object, { source: Source; graph: FactGraph }>()

/** The graph of a package. The same facts and documents give the same graph again, without any work. */
export function graphOf({ facts: files, documents, links, objects }: Source): FactGraph {
  const known = kept.get(files)
  if (known && known.source.documents === documents && known.source.links === links && known.source.objects === objects) return known.graph
  const facts: PlacedFact[] = []
  const left: Array<FactGraph['left'][number]> = []
  for (const [document, file] of Object.entries(files)) {
    for (const fact of file.facts) {
      const place = placeOf(documents, document, fact.words)
      const why: WhyNot | null = !Object.hasOwn(documents, document) ? 'no_document' : place === null ? 'gone' : fact.state !== 'approved' ? 'draft' : null
      if (why !== null) left.push({ document, fact, why })
      else facts.push({ ...fact, document, place: place!, contradicts: false })
    }
  }

  const things = new Map<string, GraphThing & { count: Map<string, number> }>()
  const see = (id: string, thing: Thing, fact: PlacedFact) => {
    let one = things.get(id)
    if (!one) things.set(id, (one = { id, kind: thing.kind, names: [], about: [], facts: [], count: new Map() }))
    for (const name of [thing.name, ...(thing.also ?? [])]) one.count.set(name, (one.count.get(name) ?? 0) + (name === thing.name ? 1 : 0))
    if (thing.about !== undefined && !one.about.includes(thing.about)) one.about.push(thing.about)
    one.facts.push(fact)
  }
  for (const fact of facts) {
    const { things: own } = files[fact.document]!
    see(fact.from, own[fact.from]!, fact)
    see(fact.to, own[fact.to]!, fact)
  }
  for (const one of things.values()) one.names = [...one.count].sort(([, a], [, b]) => b - a).map(([name]) => name)

  const contradictions: PlacedFact[][] = []
  const groups = new Map<string, PlacedFact[]>()
  for (const fact of facts) {
    for (const side of singles(Object.hasOwn(links, fact.link) ? links[fact.link]!.many : undefined)) {
      const key = JSON.stringify([fact.link, side, fact[side]])
      const group = groups.get(key)
      if (group) group.push(fact)
      else groups.set(key, [fact])
    }
  }
  for (const [key, group] of groups) {
    const other = (JSON.parse(key) as [string, 'from' | 'to', string])[1] === 'from' ? 'to' : 'from'
    if (new Set(group.map((fact) => fact[other])).size < 2) continue
    for (const fact of group) fact.contradicts = true
    contradictions.push(group)
  }
  const graph: FactGraph = { things, facts, left, contradictions }
  kept.set(files, { source: { facts: files, documents, links, objects }, graph })
  return graph
}

const isIn = (some: ReadonlySet<string>, all: ReadonlySet<string>): boolean => [...some].every((word) => all.has(word))

/**
 * The things with exactly this name, or this id. When there is none, those whose name has all of these words, or else those with the longest
 * name that stands in what was asked ("the supplier Alder GmbH"). Then `isExact` is false.
 */
export function thingsCalled(graph: FactGraph, asked: string): { things: GraphThing[]; isExact: boolean } {
  const id = graph.things.get(asked.trim())
  if (id) return { things: [id], isExact: true }
  const name = nameOf(asked)
  if (name === '') return { things: [], isExact: true }
  const all = [...graph.things.values()]
  const exact = all.filter(({ names }) => names.some((one) => nameOf(one) === name))
  if (exact.length > 0) return { things: exact, isExact: true }
  const words = (text: string) => new Set(nameOf(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean))
  const wanted = words(asked)
  if (wanted.size === 0) return { things: [], isExact: false }
  const named = all.map((thing) => ({ thing, names: thing.names.map(words) }))
  const longer = named.filter(({ names }) => names.some((has) => isIn(wanted, has)))
  if (longer.length > 0) return { things: longer.map(({ thing }) => thing), isExact: false }
  const inside = named.map(({ thing, names }) => ({ thing, length: Math.max(...names.map((has) => (isIn(has, wanted) ? has.size : 0))) }))
  const longest = Math.max(1, ...inside.map(({ length }) => length))
  return { things: inside.filter(({ length }) => length === longest).map(({ thing }) => thing), isExact: false }
}

export interface FoundFact { fact: PlacedFact; /** How many links it is from what was asked for, or its place on the way. */ step: number }
export interface FoundFacts {
  facts: FoundFact[]
  /** There are others, and the limit left them out. */
  more: boolean
}
const other = (fact: Fact, id: string): string => (fact.from === id ? fact.to : fact.from)

/** What belongs to these things, the nearest facts first. A circle ends where it began, because each fact comes once. */
export function factsAbout(graph: FactGraph, things: readonly GraphThing[], steps: number, limit: number): FoundFacts {
  const seen = new Set<PlacedFact>()
  const facts: FoundFact[] = []
  const reached = new Set(things.map(({ id }) => id))
  let edge = [...reached]
  for (let step = 1; step <= steps && edge.length > 0; step++) {
    const next: string[] = []
    for (const id of edge) {
      for (const fact of graph.things.get(id)!.facts) {
        if (seen.has(fact)) continue
        if (facts.length === limit) return { facts, more: true }
        seen.add(fact)
        facts.push({ fact, step })
        const there = other(fact, id)
        if (reached.has(there)) continue
        reached.add(there)
        next.push(there)
      }
    }
    edge = next
  }
  return { facts, more: false }
}

/** Every shortest way from one of these things to one of those: the facts in the order of the way, one way after the other. */
export function waysBetween(graph: FactGraph, from: readonly GraphThing[], to: readonly GraphThing[], steps: number, limit: number): FoundFacts {
  const goals = new Set(to.map(({ id }) => id))
  const distance = new Map(from.map(({ id }) => [id, 0]))
  const before = new Map<string, PlacedFact[]>()
  let edge = [...distance.keys()]
  if (edge.some((id) => goals.has(id))) return { facts: [], more: false }
  let met: string[] = []
  for (let step = 1; step <= steps && edge.length > 0 && met.length === 0; step++) {
    const next: string[] = []
    for (const id of edge) {
      for (const fact of graph.things.get(id)!.facts) {
        const there = other(fact, id)
        const known = distance.get(there)
        if (known === undefined) {
          distance.set(there, step)
          before.set(there, [fact])
          next.push(there)
        } else if (known === step) before.get(there)!.push(fact)
      }
    }
    met = next.filter((id) => goals.has(id))
    edge = next
  }
  const facts: FoundFact[] = []
  const told = new Set<PlacedFact>()
  let more = false
  const tell = (id: string): void => {
    for (const fact of before.get(id) ?? []) {
      if (more) return
      if (told.has(fact)) continue
      tell(other(fact, id))
      if (more || told.has(fact)) continue
      if (facts.length >= limit) {
        more = true
        return
      }
      told.add(fact)
      facts.push({ fact, step: distance.get(id)! })
    }
  }
  for (const id of met) tell(id)
  return { facts, more }
}

/** Two things of one kind that could be the same: they have a name in common, and nothing tells them apart. A person says what is true. */
export function maybeSame(graph: Pick<FactGraph, 'things'>): Array<[GraphThing, GraphThing]> {
  const byName = new Map<string, GraphThing[]>()
  for (const thing of graph.things.values()) {
    for (const name of new Set(thing.names.map(nameOf))) {
      const key = `${thing.kind} ${name}`
      const all = byName.get(key)
      if (all) all.push(thing)
      else byName.set(key, [thing])
    }
  }
  const pairs = new Map<string, [GraphThing, GraphThing]>()
  for (const all of byName.values()) {
    for (const [i, one] of all.entries()) for (const two of all.slice(i + 1, i + 20)) if (one.about.length === 0 || two.about.length === 0) pairs.set(`${one.id} ${two.id}`, [one, two])
  }
  return [...pairs.values()]
}
