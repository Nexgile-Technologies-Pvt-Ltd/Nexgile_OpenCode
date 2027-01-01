/**
 * A graph that the customer had already, asked together with our own facts (KNW-4, docs/agents/knowledge-facts.md, "A graph that is there already"): an
 * administrator has said which labels, relations and properties agents may see, and what they are called. Nothing else of it is ever read, and nothing
 * is written. A thing of ours and a node of theirs are the same one when the administrator has said that their kinds are the same, and both have one name.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { GraphReads } from './said.ts'
import type { Json } from '../../contracts/index.ts'
import type { GraphLine } from '../../search/stores/index.ts'
import { quoted, rows } from '../../search/stores/neo4j-ask.ts'
import { endAfter, type FactReader, namesOfThings, namesTold, stepBack, stepForward, type Store, thingsNamed } from '../../store/index.ts'
import type { FactKind, FactLink, FactMap } from '../map.ts'
import { keyOf, looseOf, type Phrase, writtenLike } from '../names.ts'
import type { PathStep } from '../path.ts'
import { type AnyFact, factsHere, type Shown, type Walk } from '../walk.ts'
import type { FactGraphPlace } from './place.ts'

/** Names of ours that are looked for over there in one step. Whoever goes over more has to say more exactly what they mean. */
const NAMES_AT_ONCE = 5_000
const NAMED_AT_ONCE = 100
/** Of a value that is shown. */
const LONGEST = 500
const NODE = 'n:'
const RELATION = 'r:'
export const isTheirs = (id: string): boolean => id.startsWith(NODE)

interface TheirKind { label: string; name: string; shows: readonly string[]; /** Its nodes are things of ours, when the name is the same. */ isOurs: boolean }
interface TheirLink { type: string; from: string; to: string; shows: readonly string[] }
/** Our own kinds and links with theirs behind them. */
export interface JoinedMap extends FactMap {
  theirs: { kinds: ReadonlyMap<string, TheirKind>; links: ReadonlyMap<string, TheirLink> }
}

const free = (id: string, isTaken: (id: string) => boolean): string => { let one = id; for (let n = 1; isTaken(one); n++) one = `${id.slice(0, 50)}-there${n === 1 ? '' : n}`; return one }
/** `title`: of the program, behind a kind that is called like another one of ours. */
export function joinedMap(map: FactMap, reads: GraphReads, title: string): JoinedMap {
  const [kinds, links]: [FactKind[], FactLink[]] = [[...map.kinds], [...map.links]]
  const [theirKinds, theirLinks] = [new Map<string, TheirKind>(), new Map<string, TheirLink>()]
  const idOf = new Map<string, string>()
  for (const [id, { label, name, title: called = label.replaceAll('_', ' '), about = '', shows = [], same_as: same }] of Object.entries(reads.kinds)) {
    const isOurs = same !== undefined && map.kinds.some((kind) => kind.id === same)
    const its = isOurs ? same : free(id, (one) => kinds.some((kind) => kind.id === one))
    idOf.set(id, its)
    theirKinds.set(its, { label, name, shows, isOurs })
    if (!isOurs) kinds.push({ id: its, title: kinds.some((kind) => kind.title.toLowerCase() === called.toLowerCase()) ? `${called} (${title})` : called, about })
  }
  for (const [id, { type, from, to, title: called = type.toLowerCase().replaceAll('_', ' '), back = '', about = '', shows = [] }] of Object.entries(reads.links)) {
    const link = { id: free(id, (one) => links.some((other) => other.id === one)), title: called, back, from: idOf.get(from)!, to: idOf.get(to)!, one: null, about }
    links.push(link)
    theirLinks.set(link.id, { type, from: link.from, to: link.to, shows })
  }
  return { ...map, kinds, links, theirs: { kinds: theirKinds, links: theirLinks } }
}
export const goesThere = ({ theirs }: JoinedMap, steps: readonly Pick<PathStep, 'link'>[]): boolean => steps.some(({ link }) => theirs.links.has(link))

export interface TheirParts {
  store: Store
  areaId: string
  who: FactReader
  map: JoinedMap
  place: FactGraphPlace
  /** What of a text may go there, by the rules of the area. Null: nothing. */
  mayLeave(value: Json): Promise<Json | null>
  signal?: AbortSignal
  withinMs: number
}
/** More names than what one step may look for. */
export class TooMany extends Error {}

const written = (value: unknown): string => startOf(typeof value === 'string' ? value : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value), LONGEST)
const shown = (names: readonly string[], values: unknown): Shown => Object.fromEntries((values as unknown[]).flatMap((value, at) => (value === null || value === undefined ? [] : [[names[at]!, written(value)]])))
const listed = (item: string, names: readonly string[]): string => `[${names.map((name) => `${item}.${quoted(name)}`).join(', ')}]`

abstract class Asks {
  private readonly until: number
  constructor(protected readonly parts: TheirParts) {
    this.until = performance.now() + parts.withinMs
  }
  protected ask(text: string, values: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
    const { place, signal } = this.parts
    return place.run({ timeoutMs: Math.max(1, Math.ceil(this.until - performance.now())), ...(signal && { signal }) }, (line: GraphLine, ends) => rows(line, text, values, ends))
  }
  protected get left(): number {
    return this.until - performance.now()
  }
}

/** What stands in a question and is a node over there: a kind of ours is only here when nothing of ours has this name. */
export class NamesThere extends Asks {
  async in(phrases: readonly Phrase[]): Promise<Array<{ id: string; kind: string; main: string; key: string; loose: string }>> {
    const { store, areaId, who, map } = this.parts
    const names = [...new Set(phrases.flatMap(({ text }) => writtenLike(text)))]
    if (names.length === 0) return []
    const each = await Promise.all([...map.theirs.kinds].map(async ([kind, { label, name, isOurs }]) => {
      const found = (await this.ask(`MATCH (n:${quoted(label)}) WHERE n.${quoted(name)} IN $names RETURN elementId(n) AS id, n.${quoted(name)} AS name ORDER BY id LIMIT ${NAMED_AT_ONCE}`, { names })).map(({ id, name: its }) => ({ id: NODE + String(id), kind, main: written(its), key: keyOf(written(its)), loose: looseOf(written(its)) }))
      const ours = isOurs && found.length > 0 ? await store.inArea(areaId, (tx) => thingsNamed(tx, who, kind, found.map(({ key }) => key)), 'facts.named_there') : new Map<string, string>()
      return found.filter(({ key }) => !ours.has(key))
    }))
    return each.flat()
  }
}

/** Goes over our links and theirs. A thing that both have is ours on the way, with all the names that its documents give. */
export class JoinedWalk extends Asks implements Walk {
  /** Several nodes over there have the name of one thing, and nobody knows which of them it is. */
  isUndecided = false
  /** The rules of the area keep a name here. */
  isKept = false
  /** Which relation has led to a thing in which step. */
  private readonly cameBy = new Map<string, string>()
  private readonly names_ = new Map<string, { kind: string; name: string }>()
  private readonly facts_ = new Map<string, AnyFact>()

  /** Names that are asked over there, and the nodes that are known already. */
  private async nodesOf(ids: readonly string[], { label, name, isOurs }: TheirKind): Promise<{ names: Array<string | number>; nodes: string[] }> {
    const { store, areaId, who, mayLeave } = this.parts
    const ours = isOurs ? ids.filter((id) => !isTheirs(id)) : []
    if (ours.length > NAMES_AT_ONCE) throw new TooMany()
    const told = ours.length === 0 ? [] : (await store.inArea(areaId, (tx) => namesTold(tx, who, ours), 'facts.told')).map((one) => one.name)
    let may = told.length === 0 ? [] : ((await mayLeave(told)) as string[] | null)
    // something among them may not leave, so each one is asked about by itself
    may ??= (await Promise.all(told.map((one) => mayLeave(one)))).filter((one): one is string => typeof one === 'string')
    if (may.length < told.length || may.some((one, at) => one !== told[at])) this.isKept = true
    const names = [...new Set(may.flatMap(writtenLike))]
    if (names.length > 0 && ours.length <= NAMED_AT_ONCE) {
      const counted = await this.ask(`MATCH (n:${quoted(label)}) WHERE n.${quoted(name)} IN $names RETURN n.${quoted(name)} AS name, count(n) AS count`, { names })
      if (counted.some(({ count }) => Number(count) > 1)) this.isUndecided = true
    }
    return { names, nodes: ids.filter(isTheirs).map((id) => id.slice(NODE.length)) }
  }
  /** The same thing under the number that it has here, when it has one. */
  private async known(kind: string, nodes: ReadonlyArray<{ id: string; name: string }>): Promise<string[]> {
    const { store, areaId, who, map } = this.parts
    const isOurs = map.theirs.kinds.get(kind)!.isOurs && nodes.length > 0
    const ours = isOurs ? await store.inArea(areaId, (tx) => thingsNamed(tx, who, kind, nodes.map(({ name }) => keyOf(name))), 'facts.known') : new Map<string, string>()
    return nodes.map(({ id, name }) => {
      const its = ours.get(keyOf(name)) ?? NODE + id
      if (isTheirs(its)) this.names_.set(its, { kind, name })
      return its
    })
  }

  async there(steps: readonly PathStep[], start: string, most: number): Promise<{ reached: string[][]; gone: number; isLate: boolean }> {
    const { store, areaId, who, map } = this.parts
    const reached: string[][] = []
    let gone = 0
    for (const [index, step] of steps.entries()) {
      const from = reached.at(-1) ?? [start]
      const link = map.theirs.links.get(step.link)
      let next: string[] = []
      if (link) next = await this.over(index, link, step.isBack, from, most)
      else {
        const ours = from.filter((id) => !isTheirs(id))
        if (ours.length > 0) {
          const found = await store.inArea(areaId, async (tx) => { await endAfter(tx, this.left); return stepForward(tx, who, step, ours, most) }, 'facts.step')
          gone += found.gone
          next = found.reached
        }
      }
      reached.push(next)
      if (next.length === 0 || next.length > most) break
      if (this.left <= 0) return { reached, gone, isLate: true }
    }
    return { reached, gone, isLate: false }
  }
  private async over(index: number, { type, from, to }: TheirLink, isBack: boolean, ids: readonly string[], most: number): Promise<string[]> {
    const { kinds } = this.parts.map.theirs
    const [near, far] = isBack ? [to, from] : [from, to]
    const [a, b] = [kinds.get(near)!, kinds.get(far)!]
    const { names, nodes } = await this.nodesOf(ids, a)
    const text = (which: string): string => `MATCH (a:${quoted(a.label)})${isBack ? '<-' : '-'}[r:${quoted(type)}]${isBack ? '-' : '->'}(b:${quoted(b.label)}) WHERE ${which} AND b.${quoted(b.name)} IS NOT NULL
      RETURN elementId(b) AS id, b.${quoted(b.name)} AS name, min(elementId(r)) AS relation LIMIT ${Math.trunc(most) + 1}`
    const found = [
      ...(names.length > 0 ? await this.ask(text(`a.${quoted(a.name)} IN $names`), { names }) : []), ...(nodes.length > 0 ? await this.ask(text('elementId(a) IN $nodes'), { nodes }) : []),
    ]
    const things = await this.known(far, found.map(({ id, name }) => ({ id: String(id), name: written(name) })))
    for (const [at, thing] of things.entries()) if (!this.cameBy.has(`${index} ${thing}`)) this.cameBy.set(`${index} ${thing}`, String(found[at]!.relation))
    return [...new Set(things)]
  }

  async names(things: readonly string[], limit: number): Promise<Array<{ id: string; kind: string; name: string }>> {
    const { store, areaId } = this.parts
    const ours = things.filter((id) => !isTheirs(id))
    const found = [
      ...(ours.length > 0 ? await store.inArea(areaId, (tx) => namesOfThings(tx, ours, limit), 'facts.names') : []), ...things.flatMap((id) => { const one = this.names_.get(id); return one ? [{ id, ...one }] : [] }),
    ].map((one) => ({ one, key: keyOf(one.name) }))
    const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
    return found.sort((a, b) => Number(a.key.length > 40) - Number(b.key.length > 40) || order(a.key, b.key) || order(a.one.id, b.one.id)).slice(0, limit).map(({ one }) => one)
  }

  async back(steps: readonly PathStep[], reached: readonly string[][], things: readonly string[]): Promise<Map<string, string[]>> {
    const { store, areaId, who, map } = this.parts
    const ways = new Map(things.map((id) => [id, { at: id, way: [] as string[] }]))
    for (let index = steps.length - 1; index >= 0; index--) {
      const step = steps[index]!
      const link = map.theirs.links.get(step.link)
      const at = [...new Set([...ways.values()].map((one) => one.at))]
      const led = new Map<string, { here: string; fact: string }>()
      if (link) {
        const by = new Map(at.map((thing) => [thing, this.cameBy.get(`${index} ${thing}`)!]))
        await this.read(step.link, link, [...new Set(by.values())])
        for (const [thing, relation] of by) {
          const fact = this.facts_.get(RELATION + relation)
          if (fact) led.set(thing, { here: (step.isBack ? fact.to : fact.from).id, fact: fact.id })
        }
      } else {
        const ours = at.filter((id) => !isTheirs(id))
        const before = reached[index]!.filter((id) => !isTheirs(id))
        for (const row of await store.inArea(areaId, async (tx) => { await endAfter(tx, this.left); return stepBack(tx, who, step, ours, before) }, 'facts.step_back')) led.set(row.there, row)
      }
      for (const [id, one] of ways) {
        const row = led.get(one.at)
        if (!row) ways.delete(id)
        else {
          one.way.unshift(row.fact)
          one.at = row.here
        }
      }
    }
    return new Map([...ways].map(([id, { way }]) => [id, way]))
  }
  /** Relations as facts, each with the two that it joins and what an administrator lets people see of them. */
  private async read(id: string, { type, from, to, shows }: TheirLink, relations: readonly string[]): Promise<void> {
    const { place, map } = this.parts
    const [a, b] = [map.theirs.kinds.get(from)!, map.theirs.kinds.get(to)!]
    const found = await this.ask(`MATCH (a:${quoted(a.label)})-[r:${quoted(type)}]->(b:${quoted(b.label)}) WHERE elementId(r) IN $ids
      RETURN elementId(r) AS id, elementId(a) AS a, a.${quoted(a.name)} AS nameA, elementId(b) AS b, b.${quoted(b.name)} AS nameB, ${listed('a', a.shows)} AS showsA, ${listed('b', b.shows)} AS showsB, ${listed('r', shows)} AS shows`, { ids: [...relations] })
    const [ones, others] = [found.map((row) => ({ id: String(row.a), name: written(row.nameA) })), found.map((row) => ({ id: String(row.b), name: written(row.nameB) }))]
    const [idsA, idsB] = [await this.known(from, ones), await this.known(to, others)]
    for (const [at, row] of found.entries()) {
      const thing = (kind: string, name: string, its: string) => ({ id: its, kind, name, main: name })
      const fact: AnyFact = {
        id: RELATION + String(row.id), link: id, from: thing(from, ones[at]!.name, idsA[at]!), to: thing(to, others[at]!.name, idsB[at]!), words: '', part: 0, place: '', state: 'approved', byRule: false, decidedBy: null, decidedAt: null, sure: null, foundAt: null, document: null,
        graph: { title: place.named, from: shown(a.shows, row.showsA), to: shown(b.shows, row.showsB), link: shown(shows, row.shows) },
      }
      this.facts_.set(fact.id, fact)
    }
  }

  async facts(ids: readonly string[], map: Pick<FactMap, 'links'>): ReturnType<Walk['facts']> {
    const { store, areaId, who } = this.parts
    const ours = await store.inArea(areaId, (tx) => factsHere(tx, who, map, ids.filter((id) => !id.startsWith(RELATION))), 'facts.ours')
    const all = new Map([...this.facts_, ...ours.facts.map((fact) => [fact.id, fact] as const)])
    return { ...ours, facts: ids.flatMap((id) => all.get(id) ?? []) }
  }
}
