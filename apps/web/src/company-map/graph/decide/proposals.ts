/**
 * What waits for a decision in the graph (GRF-3): in which order somebody comes to it, what belongs together, what may be approved with one press, and how long the rest takes.
 * Nothing is decided here. What may go together is said by the server with each entry (`keeps`), and it looks again when somebody decides.
 */
import { ANSWERED_BY_A_LOOK, type Keeps } from '@nexgile/agent-ontology/entry'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_LIMITS } from '@nexgile/platform-client'

/** So many go with one press. */
export const TOGETHER: number = COMPANY_MAP_LIMITS.together

/** What the picture draws with a broken line. What is outdated, or is to leave the map, waits too: it stands in the list of entries. */
export const isProposal = ({ state, leaving }: Pick<GraphEntry, 'state' | 'leaving'>): boolean => (state === 'draft' || state === 'tested') && !leaving
/** Everything about which somebody decides here. A change beside an entry that counts (`proposed`) is decided on the page of the entry. */
export const waits = ({ state, leaving }: Pick<GraphEntry, 'state' | 'leaving'>): boolean => state !== 'approved' || leaving === true

/** What waits too and is no proposal: something approved that is to change or to go, or that is outdated. The list beside the picture says how many, and the tab Entries has them. */
export const waitsInEntries = (entry: Pick<GraphEntry, 'state' | 'leaving' | 'proposed'>): boolean => !isProposal(entry) && (waits(entry) || entry.proposed === true)

const KINDS: readonly GraphEntry['kind'][] = ['thing', 'object', 'link', 'word', 'number', 'rule', 'read', 'action', 'example']
const byTitle = (a: GraphEntry, b: GraphEntry): number => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.title.localeCompare(b.title) || (graphKey(a) < graphKey(b) ? -1 : 1)

/** A thing with the objects in which it lies, by their keys. */
const familyOf = (entry: GraphEntry): string[] => [graphKey(entry), ...(entry.kind === 'thing' ? (entry.parts ?? []) : [])]

/**
 * A thing first, then the objects in which it lies and the links to what was there before, and then the next thing: whoever decides in this order has seen what an entry names before they
 * come to the entry itself. What speaks about them comes last.
 */
export function inOrder(proposals: readonly GraphEntry[], all: readonly GraphEntry[]): GraphEntry[] {
  const open = new Map(proposals.map((entry) => [graphKey(entry), entry]))
  // who looks at a link to one table of a thing that waits has to have seen the thing
  const ofWaiting = new Set(proposals.flatMap((entry) => (entry.kind === 'thing' ? familyOf(entry) : [])))
  const placed = new Set(all.map(graphKey).filter((key) => !open.has(key) && !ofWaiting.has(key)))
  const order: GraphEntry[] = []
  const take = (key: string): void => {
    placed.add(key)
    const entry = open.get(key)
    if (!entry) return
    open.delete(key)
    order.push(entry)
  }
  const links = proposals.filter(({ kind }) => kind === 'link').toSorted(byTitle)
  /** The links whose two ends have been seen. */
  const join = (): void => { for (const link of links) if (open.has(graphKey(link)) && [link.from, link.to].every((end) => end === undefined || placed.has(end))) take(graphKey(link)) }
  join()
  for (const thing of all.filter(({ kind }) => kind === 'thing').toSorted(byTitle)) {
    if (!familyOf(thing).some((key) => open.has(key))) continue
    for (const key of familyOf(thing)) take(key)
    join()
  }
  for (const object of proposals.filter(({ kind }) => kind === 'object').toSorted(byTitle)) { if (open.has(graphKey(object))) { take(graphKey(object)); join() } }
  return [...order, ...[...open.values()].toSorted(byTitle)]
}

/** Those that may be approved with one press: nothing speaks against them, a machine is sure of what it guessed, and this person wrote none of them. */
export const sureOnes = (proposals: readonly GraphEntry[]): GraphEntry[] => proposals.filter(({ keeps }) => keeps === undefined)
/** Of two hundred that are sure the first fifty go first, in the order of the list. */
export const firstTogether = (some: readonly GraphEntry[]): GraphEntry[] => some.slice(0, TOGETHER)

export interface Belonging {
  /** They can go with it. */
  along: GraphEntry[]
  /** They belong to it too, and need a look of their own. */
  apart: GraphEntry[]
}
/** What is decided with a thing: the objects in which it lies, and its links to what counts already. An object that is no part of a thing takes its links along. */
export function belongsTo(entry: GraphEntry, all: readonly GraphEntry[]): Belonging {
  const nothing = { along: [], apart: [] }
  if (entry.kind !== 'thing' && entry.kind !== 'object') return nothing
  // one that cannot go with others takes none along
  if (entry.keeps !== undefined && !isAnswered(entry.keeps)) return nothing
  const family = new Set(familyOf(entry))
  const counts = new Set(all.filter((one) => !isProposal(one)).map(graphKey))
  const isIn = (end: string | undefined): boolean => end !== undefined && family.has(end)
  const own = all.filter((one) => one !== entry && isProposal(one) && (
    (one.kind === 'object' && family.has(graphKey(one))) || (one.kind === 'link' && (isIn(one.from) || isIn(one.to)) && [one.from, one.to].every((end) => end === undefined || family.has(end) || counts.has(end)))
  )).toSorted(byTitle)
  const along = own.filter(({ keeps }) => keeps === undefined).slice(0, TOGETHER - 1)
  return { along, apart: own.filter((one) => !along.includes(one)) }
}
/** A question and a guess are answered by whoever has the entry open and reads it. */
export const isAnswered = (keeps: NonNullable<GraphEntry['keeps']>): boolean => keeps !== 'more' && keeps !== 'yours' && ANSWERED_BY_A_LOOK.has(keeps as Keeps)

/** The one that comes after this one. Those that somebody put off come last, in the order in which they did. Null: nothing else waits. */
export function nextOf(key: string, order: readonly GraphEntry[], later: readonly string[]): string | null {
  const keys = order.map(graphKey)
  const at = keys.indexOf(key)
  const after = [...keys.slice(at + 1), ...keys.slice(0, Math.max(at, 0))]
  return after.find((one) => one !== key && !later.includes(one)) ?? later.find((one) => one !== key && keys.includes(one)) ?? null
}

/** As long as nobody has decided anything here: a look at one, and at a line of those that go together. */
const USUAL_MS = 20_000
const LINE_MS = 4_000
/** Somebody who went for a coffee was not deciding. */
const LONGEST_MS = 180_000
const LAST = 10
/** How long this person takes for one, by the last ones. */
export function paceOf(moments: readonly number[]): number {
  const gaps = moments.slice(-LAST - 1).flatMap((at, index, all) => (index === 0 ? [] : [at - all[index - 1]!])).filter((gap) => gap <= LONGEST_MS)
  // two presses in a row say little, so what is usual counts as long as there are few
  return gaps.length === 0 ? USUAL_MS : (gaps.reduce((sum, gap) => sum + gap, 0) + USUAL_MS) / (gaps.length + 1)
}
/** Minutes for all that this person may decide, and at least one. Null: there is nothing of that. */
export function minutesLeft(proposals: readonly GraphEntry[], pace: number): number | null {
  const theirs = proposals.filter(({ keeps }) => keeps !== 'yours').length
  if (theirs === 0) return null
  const sure = sureOnes(proposals).length
  return Math.max(1, Math.round(((theirs - sure) * pace + sure * Math.min(LINE_MS, pace)) / 60_000))
}
