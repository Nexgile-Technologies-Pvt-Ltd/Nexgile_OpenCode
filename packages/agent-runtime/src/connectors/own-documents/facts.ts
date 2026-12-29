/**
 * What the approved facts of a package say about a thing, or how two things belong together, for a read with `facts`
 * (docs/agents/knowledge.md, "Facts out of documents"). Each fact comes with its words, its document and its place.
 *
 * An agent takes the notes for our own words, so no name of a thing and no word of a document stands in them.
 */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { type FactGraph, factsAbout, type FoundFact, graphOf, type GraphThing, type PlacedFact, thingsCalled, waysBetween } from '@nexgile/agent-spec/graph'
import { type AgentPackage, type DataSchema, FactsReadCallSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'

export type FactSource = Pick<AgentPackage, 'documents' | 'facts' | 'links' | 'objects'>

export interface FactAnswer {
  output: Json[]
  /** The documents that say it, each once. */
  documents: string[]
  more: boolean
  notes: string[]
}

const NOT_THERE = 'Look with a shorter name or another word for it. When there is a search in the documents, use it too: a document can say something that nobody has written down as a fact. When nothing is found, say that you do not know.'
const NOTES = {
  unknown: `The approved facts know nothing with this name. ${NOT_THERE}`,
  unknownOther: `The approved facts know the first of the two and not the second ("to"). ${NOT_THERE}`,
  noWay: 'The approved facts know both, and within the steps of this read nothing joins them. Say so. It does not mean that they have nothing to do with each other.',
  same: 'Both names mean the same thing.',
  similar: 'Nothing has exactly this name. These facts are about things with a similar name: check that the right one is meant, and say which one you mean.',
  several: 'More than one thing has this name. "from_about" and "to_about" say what tells them apart, and each has its own "from_id" or "to_id". Do not mix them: say which one you mean, or answer for each of them.',
  contradict: 'Some of these facts cannot be true at the same time: those with "contradicts". Name each of them with its document, and do not choose one yourself.',
} as const

export function answerFacts(source: FactSource, call: Pick<ToolCall, 'operation' | 'input' | 'person'>, schema: DataSchema | null, addressOf: (document: string) => { address: string; version: string }): FactAnswer {
  const parsed = FactsReadCallSchema.safeParse(call.operation)
  if (!parsed.success) throw new TypeError(`The operation asks for no facts: ${parsed.error.issues[0]!.path.join('.')} ${parsed.error.issues[0]!.message}`)
  const { steps, limit } = parsed.data
  const asked = askedOf(parsed.data, call)
  const graph = graphOf(source)
  const nothing = (note: string): FactAnswer => ({ output: [], documents: [], more: false, notes: [note] })

  const from = thingsCalled(graph, asked.facts)
  if (from.things.length === 0) return nothing(NOTES.unknown)
  const to = asked.to === undefined ? null : thingsCalled(graph, asked.to)
  if (to?.things.length === 0) return nothing(NOTES.unknownOther)
  const isSame = to !== null && to.things.some(({ id }) => from.things.some((one) => one.id === id))
  const found = to === null ? factsAbout(graph, from.things, steps, limit) : waysBetween(graph, from.things, to.things, steps, limit)
  if (to !== null && found.facts.length === 0) return nothing(isSame ? NOTES.same : NOTES.noWay)

  const { facts, more } = withContradicting(graph, found.facts, limit)
  const isText = schema?.type === 'array' && schema.items.type === 'string'
  return {
    output: facts.map((one) => {
      const fields = fieldsOf(source, graph, one, addressOf(one.fact.document))
      return isText ? textOf(fields) : { ...fields }
    }),
    documents: [...new Set(facts.map(({ fact }) => fact.document))],
    more: found.more || more,
    notes: [
      ...(from.isExact && to?.isExact !== false ? [] : [NOTES.similar]),
      ...((from.isExact && from.things.length > 1) || (to?.isExact && to.things.length > 1) ? [NOTES.several] : []),
      ...(facts.some(({ fact }) => fact.contradicts) ? [NOTES.contradict] : []),
    ],
  }
}

function askedOf({ facts, to }: { facts: string; to?: string }, { input, person }: Pick<ToolCall, 'input' | 'person'>): { facts: string; to?: string } {
  const filled = fillFromInput({ facts, ...(to !== undefined && { to }) }, input, { person })
  if (!filled.ok) throw new CallFailure('refused', 'bad_input', `What is asked for cannot be made from this input: ${filled.message}`)
  const textOf = (value: Json | undefined): string => (value === undefined || value === null ? '' : typeof value === 'string' ? value.trim() : JSON.stringify(value))
  const values = filled.value as JsonObject
  const [one, other] = [textOf(values.facts), textOf(values.to)]
  if (!/[\p{L}\p{N}]/u.test(one)) throw new CallFailure('refused', 'bad_input', 'There is no name in what is asked for.')
  // "to" is often a field that can be left out: without it, everything about the first one is asked
  return { facts: one, ...(other !== '' && { to: other }) }
}

/** After a fact come those that say otherwise, also when the way does not lead over them: nobody shall hear only one side. */
function withContradicting(graph: FactGraph, found: readonly FoundFact[], limit: number): { facts: FoundFact[]; more: boolean } {
  if (!found.some(({ fact }) => fact.contradicts)) return { facts: [...found], more: false }
  const others = new Map<PlacedFact, PlacedFact[]>()
  for (const group of graph.contradictions) for (const fact of group) others.set(fact, [...(others.get(fact) ?? []), ...group])
  const told = new Set<PlacedFact>()
  const facts: FoundFact[] = []
  for (const { fact, step } of found) {
    for (const one of [fact, ...(others.get(fact) ?? [])]) {
      if (told.has(one)) continue
      if (facts.length === limit) return { facts, more: true }
      told.add(one)
      facts.push({ fact: one, step })
    }
  }
  return { facts, more: false }
}

type Fields = ReturnType<typeof fieldsOf>
function fieldsOf({ objects, links, documents }: FactSource, graph: FactGraph, { fact, step }: FoundFact, { address, version }: { address: string; version: string }) {
  const [from, to] = [graph.things.get(fact.from)!, graph.things.get(fact.to)!]
  const kindOf = ({ kind }: GraphThing): string => (Object.hasOwn(objects, kind) ? objects[kind]!.title : kind)
  const aboutOf = ({ about }: GraphThing): string | null => (about.length === 0 ? null : about.join(' '))
  const { title, date } = documents[fact.document]!
  return {
    from: from.names[0]!, from_id: from.id, from_kind: kindOf(from), from_about: aboutOf(from),
    relation: Object.hasOwn(links, fact.link) ? links[fact.link]!.title : fact.link,
    to: to.names[0]!, to_id: to.id, to_kind: kindOf(to), to_about: aboutOf(to),
    words: fact.words, title, address, version, changed_at: date === undefined ? null : `${date}T00:00:00Z`, place: fact.place,
    contradicts: fact.contradicts, step,
  }
}

function textOf(fact: Fields): string {
  const thing = (name: string, id: string, kind: string, about: string | null) => `${name} (${kind}, ${id}${about === null ? '' : `: ${about}`})`
  return [
    `${thing(fact.from, fact.from_id, fact.from_kind, fact.from_about)} | ${fact.relation} | ${thing(fact.to, fact.to_id, fact.to_kind, fact.to_about)}`,
    ...(fact.contradicts ? ['Another fact of this answer says otherwise.'] : []),
    `"${fact.words}"`,
    `${fact.title}${fact.place === '' ? '' : `, ${fact.place}`}, ${fact.address}, version ${fact.version}${fact.changed_at === null ? '' : `, changed ${fact.changed_at}`}`,
  ].join('\n')
}
