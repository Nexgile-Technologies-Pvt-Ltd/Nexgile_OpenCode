/**
 * The facts out of the documents of a project (docs/agents/knowledge.md, "Facts out of documents"), without React: what waits for a person,
 * and the commands for each press. What holds and what contradicts is said by the graph that the check and the Runtime use too.
 */
import { idFrom, type Command } from '@nexgile/agent-spec/edit'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { graphOf, maybeSame, nameOf, passageOf, type FactGraph } from '@nexgile/agent-spec/graph'
import { filePath, type DocumentFacts, type Fact, type Json, type ObjectLink, type Thing } from '@nexgile/agent-spec/schema'

/** A fact by its document, because two documents can use the same short name. */
export interface FactAt { document: string; fact: Fact }
export interface Waiting {
  document: string
  drafts: Fact[]
  /** Drafts whose words do not stand in the document. Nobody can approve them. */
  wrong: Fact[]
}
export interface FactsState {
  graph: FactGraph
  waiting: Waiting[]
  /** Approved once, and the document does not say it any more. */
  gone: FactAt[]
  same: ReturnType<typeof maybeSame>
}

export function stateOf(model: PackageModel): FactsState {
  const graph = graphOf(model)
  const waiting = new Map<string, Waiting>()
  const gone: FactAt[] = []
  for (const { document, fact, why } of graph.left) {
    if (fact.state === 'approved') {
      gone.push({ document, fact })
      continue
    }
    let at = waiting.get(document)
    if (!at) waiting.set(document, (at = { document, drafts: [], wrong: [] }))
    at[why === 'draft' ? 'drafts' : 'wrong'].push(fact)
  }
  return { graph, waiting: [...waiting.values()], gone, same: maybeSame(graph) }
}

const own = <T,>(all: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(all, id) ? all[id] : undefined)

/** Its name as this document says it. */
export const thingOf = (model: PackageModel, document: string, id: string): Thing => own(own(model.facts, document)?.things ?? {}, id) ?? { kind: '', name: id }
export const kindOf = ({ objects }: PackageModel, kind: string): string => own(objects, kind)?.title ?? kind
export const relationOf = ({ links }: PackageModel, link: string): string => own(links, link)?.title ?? link
export const passage = (model: PackageModel, { document, fact }: FactAt): string | null => passageOf(model, document, fact.words)

const as = (value: unknown): Json => value as Json

/** The file as it is after a press. A thing that no fact names any more goes too, and without a fact the file goes. */
function withFacts(document: string, before: DocumentFacts | undefined, things: Readonly<Record<string, Thing>>, facts: readonly Fact[]): Command[] {
  const named = new Set(facts.flatMap(({ from, to }) => [from, to]))
  const kept = as(Object.fromEntries(Object.entries(things).filter(([id]) => named.has(id))))
  if (!before) return [{ do: 'addThing', part: 'facts', id: document, value: { things: kept, facts: as(facts) } }]
  if (facts.length === 0) return [{ do: 'removeThing', part: 'facts', id: document }]
  const file = filePath('facts', document)
  return [{ do: 'setField', file, path: ['facts'], value: as(facts) }, { do: 'setField', file, path: ['things'], value: kept }]
}

export function approve(model: PackageModel, document: string, ids: readonly string[]): Command[] {
  const facts = own(model.facts, document)?.facts ?? []
  const file = filePath('facts', document)
  // one place of the file for one fact, so that the comments of the others stay
  if (ids.length <= 10) return facts.flatMap(({ id, state }, index) => (state !== 'approved' && ids.includes(id) ? [{ do: 'setField', file, path: ['facts', index, 'state'], value: 'approved' } as const] : []))
  const wanted = new Set(ids)
  return [{ do: 'setField', file, path: ['facts'], value: as(facts.map((fact) => (wanted.has(fact.id) ? { ...fact, state: 'approved' } : fact))) }]
}

export function takeOut(model: PackageModel, document: string, ids: readonly string[]): Command[] {
  const file = own(model.facts, document)
  const gone = new Set(ids)
  return file ? withFacts(document, file, file.things, file.facts.filter(({ id }) => !gone.has(id))) : []
}

/** Two names are one thing: every document says it with the one that is kept. What two documents say stays with each of them. */
export function makeOne(model: PackageModel, keep: string, gone: string): Command[] {
  const about = Object.values(model.facts).flatMap(({ things }) => own(things, keep)?.about ?? [])[0]
  return Object.entries(model.facts).flatMap(([document, file]) => {
    const old = own(file.things, gone)
    if (!old) return []
    const known = own(file.things, keep)
    const names = [...new Set([known?.name ?? old.name, ...(known?.also ?? []), old.name, ...(old.also ?? [])])]
    const { also: _, about: said, ...rest } = known ?? old
    const one: Thing = { ...rest, name: names[0]!, ...(names.length > 1 && { also: names.slice(1, 21) }), ...((said ?? about) !== undefined && { about: said ?? about }) }
    const things = Object.fromEntries(Object.entries(file.things).flatMap(([id, thing]) => (id === gone ? (known ? [] : [[keep, one]]) : [[id, id === keep ? one : thing]])))
    const seen = new Set<string>()
    const facts = file.facts.map((fact) => ({ ...fact, from: fact.from === gone ? keep : fact.from, to: fact.to === gone ? keep : fact.to })).filter(({ from, link, to }) => {
      const key = JSON.stringify([from, link, to])
      if (from === to || seen.has(key)) return false
      seen.add(key)
      return true
    })
    return withFacts(document, file, things, facts)
  })
}

/** Things with one name stay two: each document that speaks of one of them says what tells it apart. */
export const tellApart = (model: PackageModel, about: Readonly<Record<string, string>>): Command[] =>
  Object.entries(model.facts).flatMap(([document, { things }]) => Object.entries(about).flatMap(([thing, value]) => (own(things, thing) ? [{ do: 'setField', file: filePath('facts', document), path: ['things', thing, 'about'], value } as const] : [])))

export interface NewFact { document: string; link: string; from: string; to: string; words: string }
/** A fact that a person writes: it is approved, because this person has read the words. A name that is known already means the thing that has it. */
export function addFact(model: PackageModel, { document, link, from, to, words }: NewFact): Command[] {
  // a fact connects two things of its document, each of the kind of a business object
  const { from: { object: left }, to: { object: right } } = model.links[link] as ObjectLink
  const { graph } = stateOf(model)
  const file = own(model.facts, document)
  const things: Record<string, Thing> = { ...file?.things }
  const taken = new Set(Object.values(model.facts).flatMap((one) => Object.keys(one.things)))
  const thingFor = (name: string, kind: string): string => {
    const said = nameOf(name)
    const here = Object.entries(things).find(([, one]) => one.kind === kind && [one.name, ...(one.also ?? [])].some((other) => nameOf(other) === said))
    if (here) return here[0]
    const known = [...graph.things.values()].filter((one) => one.kind === kind && one.names.some((other) => nameOf(other) === said))
    const id = known.length === 1 ? known[0]!.id : idFrom(name, kind, taken)
    taken.add(id)
    things[id] = { kind, name: name.trim(), ...(known.length === 1 && known[0]!.about.length > 0 && { about: known[0]!.about[0]! }) }
    return id
  }
  const [one, other] = [thingFor(from, left), thingFor(to, right)]
  const facts = file?.facts ?? []
  const same = facts.find((fact) => fact.from === one && fact.link === link && fact.to === other)
  const id = same?.id ?? idFrom(`${one} ${other}`, 'fact', new Set(facts.map((fact) => fact.id)))
  const fact: Fact = { id, from: one, link, to: other, words: words.trim(), state: 'approved' }
  return withFacts(document, file, things, same ? facts.map((old) => (old === same ? fact : old)) : [...facts, fact])
}
