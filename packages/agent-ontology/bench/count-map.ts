/**
 * Holds a drafted map against the right one, and says how long a person needs for the rest (ONT-8). Code counts, and no model judges.
 *
 * - **found**: it is there and nothing has to be changed.
 * - **incomplete**: it is there, and a person has to add or repair a part: another key, a limit, who decides, the read that shows what happened.
 * - **missing**: nobody drafted it.
 * - **wrong**: it was drafted, and it is not true or of no use. What is right and not needed (`also`) is not wrong.
 *
 * The number of finds alone says little: a way that proposes every pair of columns finds each link. So the ways are ordered by the
 * minutes, and a wrong draft costs some too.
 */
import type { End, RightMap } from './company.ts'

export interface DraftedMap {
  objects: { at: string; key: string[] }[]
  links: { from: End; to: End }[]
  /** `sentences`: the words that it came from. `limits`: every number that it compares with. `people`: who decides. */
  rules: { title: string; sentences: string[]; limits: { is: Is; value: number }[]; people: string[] }[]
  /** `check`: the operation that shows whether an action has happened. */
  operations: { call: string; kind: 'read' | 'action'; check: string | null }[]
}
export type Is = 'more' | 'at_least' | 'less' | 'at_most'
export type Part = keyof DraftedMap
export const PARTS: readonly Part[] = ['objects', 'links', 'rules', 'operations']

export interface PartCount { right: number; found: number; incomplete: string[]; missing: string[]; wrong: string[]; also: number }
export type MapCount = Record<Part, PartCount>

/**
 * Minutes of a person, for one entry. Nobody has measured them with a watch: they are a guess, written down before the first run, and the
 * same for each way. To read an entry and agree is the cheapest. Something that is missing costs most, because somebody has to notice it, look
 * it up and write it. `orderHolds` says whether another guess would give another order.
 */
export const MINUTES: Record<Part, { read: number; repair: number; remove: number; write: number }> = {
  objects: { read: 0.5, repair: 1, remove: 0.5, write: 4 },
  links: { read: 0.25, repair: 0.5, remove: 1, write: 3 },
  rules: { read: 1, repair: 3, remove: 2, write: 6 },
  operations: { read: 0.5, repair: 2, remove: 1, write: 6 },
}

/** `"T_LAGPL"` and `T_LAGPL` are one name, and `returns` is `public.returns`. */
export function placeOf(at: string): string {
  const bare = at.replaceAll('"', '')
  // a thing of a service has the name of the file, `CreditNote`, or an id made of it, `credit-note`
  if (bare.startsWith('finance:')) return letters(bare)
  return (bare.includes('.') ? bare : `public.${bare}`).toLowerCase()
}
const columnOf = (name: string): string => name.replaceAll('"', '').toLowerCase()
const setOf = (columns: readonly string[]): string => columns.map(columnOf).sort().join(',')
/** Both sides with their columns in one order, so that (sku, shelf) → (sku, shelf) is (shelf, sku) → (shelf, sku). */
const linkOf = ({ from, to }: { from: End; to: End }): string => `${placeOf(from.at)} → ${placeOf(to.at)}: ${from.columns.map((name, index) => `${columnOf(name)}=${columnOf(to.columns[index] ?? '')}`).sort().join(', ')}`
const sayLink = ({ from, to }: { from: End; to: End }): string => `${from.at} (${from.columns.join(', ')}) → ${to.at} (${to.columns.join(', ')})`
/** `get /invoices/{invoiceId}` and `GET /invoices/${input.id}` are one operation. */
export const callOf = (call: string): string => call.replace(/^(\S+)\s+/, (_, method: string) => `${method.toUpperCase()} `).replace(/\$?\{[^}]*\}/g, '{}').replace(/\/$/, '')

const letters = (text: string): string => text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
/** So few letters are in many sentences. */
const SHORTEST = 8
const covers = (one: string, two: string): boolean => { const [a, b] = [letters(one), letters(two)]; return a.length >= SHORTEST && b.length >= SHORTEST && (a.includes(b) || b.includes(a)) }
/** "More than 100" and "at most 100" cut at the same place, and "at least 100" at another one. */
const cutOf = (is: string): string => (is === 'more' || is === 'at_most' ? 'above' : 'below')
const isPerson = (one: string, two: string): boolean => { const [a, b] = [letters(one).replace(/s$/, ''), letters(two).replace(/s$/, '')]; return a !== '' && b !== '' && (a.endsWith(b) || b.endsWith(a)) }

export function countMap(right: RightMap, drafted: DraftedMap): MapCount {
  return { objects: countObjects(right, drafted), links: countLinks(right, drafted), rules: countRules(right, drafted), operations: countOperations(right, drafted) }
}

function countObjects({ objects, also }: RightMap, drafted: DraftedMap): PartCount {
  const count = empty(objects.length)
  const [known, allowed] = [new Set(objects.map(({ at }) => placeOf(at))), new Set(also.objects.map(placeOf))]
  for (const { at, keys } of objects) {
    const own = drafted.objects.filter((one) => placeOf(one.at) === placeOf(at))
    if (own.length === 0) count.missing.push(at)
    else if (keys.length === 0 || own.some(({ key }) => keys.some((one) => setOf(one) === setOf(key)))) count.found++
    else count.incomplete.push(`${at} (key: ${own[0]!.key.join(', ') || 'none'}, right: ${keys[0]!.join(', ')})`)
  }
  const seen = new Set<string>()
  for (const { at } of drafted.objects) {
    const place = placeOf(at)
    // the same thing twice is one too many
    if (seen.has(place) || (!known.has(place) && !allowed.has(place))) count.wrong.push(at)
    else if (allowed.has(place)) count.also++
    seen.add(place)
  }
  return count
}

function countLinks({ links, also }: RightMap, drafted: DraftedMap): PartCount {
  const count = empty(links.length)
  const own = new Set(drafted.links.map(linkOf))
  const waysOf = ({ from, to, or }: RightMap['links'][number]) => [{ from, to }, ...(or ? [{ from, to: or }] : [])].map(linkOf)
  for (const link of links) {
    if (waysOf(link).some((one) => own.has(one))) count.found++
    else count.missing.push(sayLink(link))
  }
  const [right, allowed] = [new Set(links.flatMap(waysOf)), new Set(also.links.map(linkOf))]
  const seen = new Set<string>()
  for (const link of drafted.links) {
    const name = linkOf(link)
    if (seen.has(name) || (!right.has(name) && !allowed.has(name))) count.wrong.push(sayLink(link))
    else if (!right.has(name)) count.also++
    seen.add(name)
  }
  return count
}

function countRules({ rules, also }: RightMap, drafted: DraftedMap): PartCount {
  const count = empty(rules.length)
  for (const { rule, quote, bounds = [], who } of rules) {
    const own = drafted.rules.filter(({ sentences }) => sentences.some((sentence) => covers(sentence, quote)))
    if (own.length === 0) { count.missing.push(rule); continue }
    const limits = own.flatMap((one) => one.limits.map(({ is, value }) => `${cutOf(is)} ${value}`))
    // a rule that a person decides keeps its sentence, and nothing is lost
    const lost = own.every((one) => one.limits.length === 0 && one.people.length > 0) ? [] : bounds.filter((words) => { const [is, value] = words.split(' ') as [string, string]; return !limits.includes(`${cutOf(is)} ${Number(value)}`) })
    if (who !== undefined && !own.some(({ people }) => people.some((one) => isPerson(one, who)))) lost.push(who)
    if (lost.length === 0) count.found++
    else count.incomplete.push(`${rule} (without: ${lost.join(', ')})`)
  }
  for (const { title, sentences } of drafted.rules) {
    if (rules.some(({ quote }) => sentences.some((sentence) => covers(sentence, quote)))) continue
    if (also.sentences.some((quote) => sentences.some((sentence) => covers(sentence, quote)))) count.also++
    else count.wrong.push(title)
  }
  return count
}

function countOperations({ operations, also }: RightMap, drafted: DraftedMap): PartCount {
  const count = empty(operations.length)
  const known = new Set([...operations.map(({ call }) => call), ...also.operations].map(callOf))
  for (const { call, kind, check } of operations) {
    const own = drafted.operations.filter((one) => callOf(one.call) === callOf(call))
    if (own.length === 0) count.missing.push(call)
    else if (!own.some((one) => one.kind === kind)) count.incomplete.push(`${call} (it is ${kind === 'read' ? 'a read' : 'an action'})`)
    else if (kind === 'action' && !own.some((one) => one.check !== null && check.some((read) => callOf(read) === callOf(one.check!)))) count.incomplete.push(`${call} (without the read that shows it)`)
    else count.found++
  }
  const seen = new Set<string>()
  for (const { call } of drafted.operations) {
    const name = callOf(call)
    if (seen.has(name) || !known.has(name)) count.wrong.push(call)
    else if (also.operations.some((one) => callOf(one) === name)) count.also++
    seen.add(name)
  }
  return count
}

const empty = (right: number): PartCount => ({ right, found: 0, incomplete: [], missing: [], wrong: [], also: 0 })

/** What a person needs to get from the draft to the right map, for one part of it. */
export function minutesOfPart(count: MapCount, part: Part, minutes = MINUTES): number {
  const [{ found, incomplete, missing, wrong, also }, { read, repair, remove, write }] = [count[part], minutes[part]]
  return (found + also) * read + incomplete.length * (read + repair) + wrong.length * (read + remove) + missing.length * write
}
export const minutesOf = (count: MapCount, minutes = MINUTES): number => PARTS.reduce((sum, part) => sum + minutesOfPart(count, part, minutes), 0)

/** One way to draft, with its runs. A run that did not finish has no map, so everything is missing. */
export interface Run { seconds: number; /** Null: this way needs none. */ money: { amount: string; currency: string } | null; map: DraftedMap | null; /** Why it did not finish. */ why?: string; /** What the way says about its run. */ says?: string[] }
export interface Way { name: string; runs: Run[] }
export interface Measure { name: string; runs: { count: MapCount; minutes: number; seconds: number; money: Run['money']; why: string | null; says: string[] }[]; /** The middle one. */ minutes: number; unfinished: number }

const NOTHING: DraftedMap = { objects: [], links: [], rules: [], operations: [] }
export function measureWay(right: RightMap, { name, runs }: Way, minutes = MINUTES): Measure {
  if (runs.length === 0) throw new Error(`“${name}” has no run.`)
  const counted = runs.map((run) => { const count = countMap(right, run.map ?? NOTHING); return { count, minutes: minutesOf(count, minutes), seconds: run.seconds, money: run.money, why: run.map ? null : (run.why ?? 'It did not finish.'), says: run.says ?? [] } })
  return { name, runs: counted, minutes: middle(counted.map((run) => run.minutes)), unfinished: counted.filter(({ why }) => why !== null).length }
}
const middle = (all: readonly number[]): number => [...all].sort((a, b) => a - b)[Math.floor((all.length - 1) / 2)]!

/** The best first: the fewest minutes. A way with a run that did not finish comes after all that finished. */
export const inOrder = (all: readonly Measure[]): Measure[] => [...all].sort((a, b) => Number(a.unfinished > 0) - Number(b.unfinished > 0) || a.minutes - b.minutes)

/** Whether the order stays the same when any one of the guessed minutes is twice as long, or half. Otherwise which guess decides. */
export function orderHolds(right: RightMap, ways: readonly Way[]): { holds: boolean; decidedBy: string[] } {
  const orderWith = (minutes: typeof MINUTES) => inOrder(ways.map((way) => measureWay(right, way, minutes))).map(({ name }) => name).join(' < ')
  const usual = orderWith(MINUTES)
  const decidedBy = PARTS.flatMap((part) => (['read', 'repair', 'remove', 'write'] as const).flatMap((work) => [0.5, 2].filter((times) => orderWith({ ...MINUTES, [part]: { ...MINUTES[part], [work]: MINUTES[part][work] * times } }) !== usual).map((times) => `${part}, ${work}: ${MINUTES[part][work] * times} minutes`)))
  return { holds: decidedBy.length === 0, decidedBy }
}
