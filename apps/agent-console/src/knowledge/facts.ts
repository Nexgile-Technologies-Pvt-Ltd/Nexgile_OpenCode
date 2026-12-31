/** The facts of a knowledge base (KBS-9, docs/agents/knowledge-facts.md): how they read, which source stands behind them, and where each thing stands in the picture. Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type FactsView = Answer<'knowledge_facts.view'>
export type FactKind = FactsView['kinds'][number]
export type FactLink = FactsView['links'][number]
export type FactReading = FactsView['readings'][number]
export type Around = Answer<'knowledge_facts.around'>
export type Fact = Around['facts'][number]
export type Thing = Answer<'knowledge_facts.things'>['things'][number]
export type NamePair = Answer<'knowledge_facts.pairs'>['pairs'][number]
export type FactsAnswer = Answer<'knowledge_facts.ask'>
export type FoundThing = FactsAnswer['answers'][number]
/** On the way to an answer. One that stands in a graph of the company has no document. */
export type FactOfAnswer = FactsAnswer['facts'][number]
/** Which two things a fact links, whoever says it. */
export type Linked = Pick<Fact, 'id' | 'from' | 'link' | 'to'>
type Named = Pick<Thing, 'kind' | 'name'>
/** What the words of the page need to know of the base. */
export type Kinds = Pick<FactsView, 'kinds' | 'links'>

/** The longest question that the Runtime takes, and the most answers that one gets. */
export const LONGEST_ASKED = 500

export const kindName = ({ kinds }: Pick<Kinds, 'kinds'>, id: string): string => visible(kinds.find((kind) => kind.id === id)?.title ?? id)
/** `Unit U-7`. A thing whose name says what it is keeps it: "Pump P-20" is no "Pump Pump P-20". */
export function calledIn(map: Pick<Kinds, 'kinds'>, { kind, name }: Named): string {
  const title = kindName(map, kind)
  return name.toLocaleLowerCase().startsWith(title.toLocaleLowerCase()) ? visible(name) : `${title} ${visible(name)}`
}
/** What stands between two things, read from this side. A link without words for the other way round gets an arrow. */
export function linkWords({ links }: Pick<Kinds, 'links'>, id: string, isBack = false): string {
  const link = links.find((one) => one.id === id)
  if (!link) return visible(id)
  return visible(!isBack ? link.title : link.back === '' ? `← ${link.title}` : link.back)
}

/** The base with what of a graph of the company is asked together with its facts (KNW-4), for the words of an answer. */
export const withTheirs = <T extends Pick<FactsView, 'kinds' | 'links' | 'theirs'>>(view: T): T => (view.theirs === null ? view : { ...view, kinds: [...view.kinds, ...view.theirs.kinds], links: [...view.links, ...view.theirs.links] })
/** A node of such a graph: the base has nothing about it by itself. */
export const isTheirs = (thing: string): boolean => thing.startsWith('n:')
/** `Hall: 3, Since: 2019`: what the graph of the company says about both things and the relation between them, as far as agents may see it. */
export const saidThere = ({ graph }: Partial<Pick<FactOfAnswer, 'graph'>>): string => (graph ? [graph.from, graph.link, graph.to].flatMap((values) => Object.entries(values).map(([name, value]) => `${visible(name)}: ${visible(value)}`)).join(', ') : '')

export interface FactSource {
  /** On the page, from 1. */
  number: number
  fact: FactOfAnswer
}
/** The facts of an answer, each with the number of its source: the ones of the first answer first. A fact that carries several answers has one number. */
export function sourcesOf({ answers, facts }: Pick<FactsAnswer, 'answers' | 'facts'>): Map<string, FactSource> {
  const byId = new Map(facts.map((fact) => [fact.id, fact]))
  const sources = new Map<string, FactSource>()
  for (const { way } of answers) for (const id of way) if (byId.has(id) && !sources.has(id)) sources.set(id, { number: sources.size + 1, fact: byId.get(id)! })
  return sources
}

/** Why a question got no answer. */
export const CANNOT: Record<NonNullable<FactsAnswer['cannot']>, TextKey> = {
  no_facts: 'bases.facts.cannot.noFacts', no_name: 'bases.facts.cannot.noName', cannot: 'bases.facts.cannot.cannot', bad_path: 'bases.facts.cannot.badPath', nothing: 'bases.facts.cannot.nothing',
  too_many: 'bases.facts.cannot.tooMany', too_long: 'bases.facts.cannot.tooLong', not_asked: 'bases.facts.cannot.notAsked', graph_away: 'bases.facts.cannot.graphAway',
}
/** Why the model was not asked, or gave no answer. */
export const NOT_ASKED: Record<NonNullable<FactsAnswer['why']>, TextKey> = {
  no_model: 'bases.facts.why.noModel', no_price: 'bases.facts.why.noPrice', no_money: 'bases.facts.why.noMoney', away: 'bases.facts.why.away', late: 'bases.facts.why.away', kept: 'bases.facts.why.kept', for_decision: 'bases.facts.why.away',
}
/** Why something of the graph of the company can be missing in an answer. */
export const MISSING: Record<NonNullable<FactsAnswer['missing']>, TextKey> = { away: 'bases.facts.missing.away', kept: 'bases.facts.missing.kept' }
/** Why a reading waits. */
export const WAITS: Record<NonNullable<FactReading['why']>, TextKey> = {
  person: 'bases.facts.waits.person', no_money: 'bases.facts.waits.noMoney', no_model: 'bases.facts.why.noModel', no_price: 'bases.facts.why.noPrice', away: 'bases.facts.waits.away', full: 'bases.facts.waits.full',
}

// --- The picture ------------------------------------------------------------------------------------------------------------------------------

export interface DrawnThing extends Named {
  id: string
  /** How many links it is away from the one in the middle. Below 0: on the other side, from where facts lead to it. */
  level: number
  /** Which one of its level it is, from 0, and how many there are. */
  at: number
  of: number
  isOnWay: boolean
}
export interface DrawnLink {
  /** The nearer one and the farther one. */
  from: string
  to: string
  /** What the facts between them say. `isOnward`: they are read from the nearer one to the farther one. */
  words: Array<{ text: string; isOnward: boolean }>
  isOnWay: boolean
}
export interface Drawn {
  things: DrawnThing[]
  links: DrawnLink[]
  first: number
  last: number
  /** The most that stand beside each other on one level. */
  most: number
  /** Facts for which there was no room. */
  left: number
}

/**
 * Where each thing stands: the one that somebody looks at in the middle, what its facts lead to on one side and what leads to it on the other. The way of an answer goes on from
 * there, link after link. `most`: so many fit beside each other on a level. The things of the way come first.
 */
export function drawnOf(map: Kinds, centre: Named & { id: string }, around: readonly Linked[], way: readonly Linked[], most: number): Drawn {
  const onWay = new Set([centre.id])
  const named = new Map<string, Named>([[centre.id, centre]])
  for (const { from, to } of [...way, ...around]) for (const side of [from, to]) if (!named.has(side.id)) named.set(side.id, side)
  const level = new Map([[centre.id, 0]])
  // the way of an answer begins at the thing in the middle, or it is not the way of what is shown
  for (let isMore = true; isMore; ) {
    isMore = false
    for (const { from, to } of way) {
      for (const [near, far] of [[from.id, to.id], [to.id, from.id]] as const) {
        if (!level.has(near) || level.has(far)) continue
        level.set(far, level.get(near)! + 1)
        onWay.add(far)
        isMore = true
      }
    }
  }
  const levels = new Map<number, string[]>([[0, [centre.id]]])
  const put = (id: string, on: number): void => {
    const there = levels.get(on) ?? []
    if (there.length >= most) level.delete(id)
    else levels.set(on, [...there, id])
  }
  for (const [id, on] of level) if (on !== 0) put(id, on)
  const beside = new Set<string>()
  for (const { from, to } of around) {
    const [other, on] = from.id === centre.id ? [to.id, 1] : [from.id, -1]
    if (level.has(other) || beside.has(other)) continue
    beside.add(other)
    level.set(other, on)
    put(other, on)
  }
  const links = new Map<string, DrawnLink>()
  const isOfWay = new Set(way.map(({ id }) => id))
  const all = new Map([...way, ...around].map((fact) => [fact.id, fact]))
  let left = 0
  for (const { id, from, to, link } of all.values()) {
    if (!level.has(from.id) || !level.has(to.id)) left++
    if (!level.has(from.id) || !level.has(to.id) || from.id === to.id) continue
    const isTurned = Math.abs(level.get(to.id)!) < Math.abs(level.get(from.id)!)
    const [near, far] = isTurned ? [to.id, from.id] : [from.id, to.id]
    const key = [near, far].toSorted().join(' ')
    const known = links.get(key) ?? { from: near, to: far, words: [], isOnWay: false }
    const words = { text: linkWords(map, link), isOnward: from.id === known.from }
    if (!known.words.some((one) => one.text === words.text && one.isOnward === words.isOnward)) known.words.push(words)
    known.isOnWay ||= isOfWay.has(id)
    links.set(key, known)
  }
  // what belongs together stands near each other: each level in the order of the one before it
  const order = [...levels.keys()].toSorted((a, b) => Math.abs(a) - Math.abs(b))
  const placeOf = new Map<string, number>([[centre.id, 0.5]])
  const things: DrawnThing[] = []
  for (const on of order) {
    const nearer = (id: string): number => {
      const places = [...links.values()].flatMap((link) => (link.to === id && placeOf.has(link.from) ? [placeOf.get(link.from)!] : []))
      return places.length === 0 ? 0.5 : places.reduce((sum, place) => sum + place, 0) / places.length
    }
    const ids = levels.get(on)!.map((id) => ({ id, near: nearer(id) })).toSorted((a, b) => a.near - b.near)
    ids.forEach(({ id }, at) => {
      placeOf.set(id, (at + 0.5) / ids.length)
      things.push({ id, ...named.get(id)!, level: on, at, of: ids.length, isOnWay: onWay.has(id) && way.length > 0 })
    })
  }
  return { things, links: [...links.values()], first: Math.min(...levels.keys()), last: Math.max(...levels.keys()), most: Math.max(...things.map(({ of }) => of)), left }
}
