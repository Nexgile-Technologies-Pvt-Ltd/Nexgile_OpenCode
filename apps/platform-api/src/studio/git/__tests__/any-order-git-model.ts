/**
 * Who wrote what, for the test of a project and its folder in Git in any order (`any-order-git.integration.ts`). It knows nothing of how the
 * two are kept in step: only that a word counts until somebody who has seen it writes another one in its place, or decides against it.
 */
export const FILES = ['agents/a.yaml', 'agents/b.yaml', 'agents/c.yaml']
export const KEYS = ['title', 'model', 'role'] as const
/** What stands at the places of a file; null: there is no such file. */
export type Values = Readonly<Record<(typeof KEYS)[number], string>> | null
/** What the files of the package say on one side. */
export type Side = ReadonlyMap<string, Values>

export const textOf = (values: NonNullable<Values>): string => `# Written by people\n${KEYS.map((key) => `${key}: ${values[key]}\n`).join('')}`
const valuesOf = (text: string | undefined): Values => (text === undefined ? null : (Object.fromEntries(KEYS.map((key) => [key, new RegExp(`^${key}: (.*)$`, 'm').exec(text)?.[1] ?? '?'])) as NonNullable<Values>))
export const sideOf = (files: Readonly<Record<string, string>>): Side => new Map(FILES.map((path) => [path, valuesOf(files[path])]))
export const same = (a: Values, b: Values): boolean => a === b || (a !== null && b !== null && KEYS.every((key) => a[key] === b[key]))

/** What a file says after two changes of it; `conflict` when both changed one place. */
export function join(base: Values, theirs: Values, mine: Values): Values | 'conflict' {
  if (same(mine, base) || same(mine, theirs)) return theirs
  if (same(theirs, base)) return mine
  if (!base || !theirs || !mine) return 'conflict'
  const out: Record<string, string> = {}
  for (const key of KEYS) {
    if (mine[key] !== base[key] && theirs[key] !== base[key] && mine[key] !== theirs[key]) return 'conflict'
    out[key] = mine[key] === base[key] ? theirs[key] : mine[key]
  }
  return out as NonNullable<Values>
}

export const GONE = 'gone'
interface Place {
  path: string
  key: (typeof KEYS)[number]
  place: string
}
export const PLACES: readonly Place[] = FILES.flatMap((path) => KEYS.map((key) => ({ path, key, place: `${path} ${key}` })))
const valueAt = (side: Side, { path, key }: Place): string => side.get(path)?.[key] ?? GONE

/**
 * Somebody wrote a value at a place. It `counts` until somebody who saw it writes over it, or a person decides against it (`over`), and it
 * has to stand there in the end. Two that count and differ: their writers did not know of each other, and a person has to decide. Two kinds
 * may stay or go: `back` says again what both sides had when they were last in step, and the commit of a `dropped` one was thrown away.
 */
interface Written {
  value: string
  state: 'counts' | 'over' | 'back' | 'dropped'
  /** What was written over it, or what a person chose instead of it. */
  heirs: Written[]
}
/** What stands at a place of a version or a commit; two when both sides wrote the same. Shared by all states that nobody changed in between. */
type Spot = Set<Written>
export type Spots = ReadonlyMap<string, Spot>

const valueOf = (spot: Spot): string => [...spot][0]!.value
const isLive = ({ state }: Written): boolean => state === 'counts' || state === 'back'
function heirsOf(one: Written, all = new Set<Written>()): Set<Written> {
  for (const heir of one.heirs) if (!all.has(heir)) heirsOf(heir, all.add(heir))
  return all
}
function writeOver(one: Written, by: Spot): void {
  one.state = 'over'
  one.heirs.push(...by)
}
/** What was written over these is gone, so they count again. */
function revive(spot: Spot): void {
  for (const one of spot) if (one.state === 'over' && [...heirsOf(one)].every((heir) => !isLive(heir))) one.state = 'counts'
}
/** Both sides wrote the same: from now on it is one, and whoever wrote over one of them wrote over both. */
function areOne(a: Spot, b: Spot): void {
  const all = new Set([...a, ...b])
  if (all.size > Math.max(a.size, b.size)) {
    // an heir after which one of the two was written again is none
    const heirs = [...new Set([...all].flatMap((one) => one.heirs))].filter((heir) => !all.has(heir) && ![...heirsOf(heir)].some((next) => all.has(next)))
    if (heirs.some((heir) => isLive(heir) || [...heirsOf(heir)].some(isLive))) for (const one of all) Object.assign(one, { state: 'over', heirs })
  }
  for (const spot of [a, b]) for (const one of all) spot.add(one)
}

/** What a person chose, for each file. `elsewhere`: the head of the other branch, whose words the person did not see. */
export interface Choice {
  studio: Spots
  git: Spots
  elsewhere: Spots | undefined
  bases: readonly Side[]
  /** Null: nobody was asked about this file. */
  take(path: string): 'studio' | 'git' | null
}

export class Words {
  private readonly written = new Map<string, Set<Written>>(PLACES.map(({ place }) => [place, new Set()]))

  private write(place: string, value: string, state: Written['state'] = 'counts'): Spot {
    const one: Written = { value, state, heirs: [] }
    this.written.get(place)!.add(one)
    return new Set([one])
  }

  /** The first version, and the folder in which it does not stand yet: it is written over that. */
  begin(side: Side): { version: Spots; folder: Spots } {
    const version = new Map(PLACES.map((at) => [at.place, this.write(at.place, valueAt(side, at))]))
    const folder = new Map([...version].map(([place, spot]): [string, Spot] => [place, valueOf(spot) === GONE ? spot : new Set([{ value: GONE, state: 'over', heirs: [...spot] }])]))
    return { version, folder }
  }

  /** Somebody who saw `seen` changed it to `now`. `bases`: what both sides had when they were last in step. */
  change(seen: Spots, now: Side, bases: readonly Side[]): Spots {
    return new Map(PLACES.map((at) => {
      const [spot, value] = [seen.get(at.place)!, valueAt(now, at)]
      if (valueOf(spot) === value) return [at.place, spot]
      const written = this.write(at.place, value, stateOf(value, at, bases))
      for (const one of spot) writeOver(one, written)
      return [at.place, written]
    }))
  }

  /** What stands in something that a program put together from two states. */
  joined(a: Spots, b: Spots, side: Side, what: string): Spots {
    return new Map(PLACES.map((at) => {
      const value = valueAt(side, at)
      const both = [a, b].map((spots) => spots.get(at.place)!)
      const [from, also] = both.filter((spot) => valueOf(spot) === value)
      if (!from) throw new Error(`${what} has "${value}" at ${at.place}, and neither side had it`)
      if (also) areOne(from, also)
      // the change of the other side goes over what is no change
      else for (const one of both.find((spot) => spot !== from)!) if (one.state === 'back') writeOver(one, from)
      return [at.place, from]
    }))
  }

  /** The two were joined, or one was made from the other: what both have now is one. */
  meet(a: Spots, b: Spots): void {
    for (const { place } of PLACES) if (valueOf(a.get(place)!) === valueOf(b.get(place)!)) areOne(a.get(place)!, b.get(place)!)
  }

  /** What only `gone` has was thrown away with its commit. What it was written over counts again in the states that are `left`. */
  drop(gone: Spots, left: readonly Spots[]): void {
    for (const [place, spot] of gone) {
      const there = left.map((spots) => spots.get(place)!)
      for (const one of spot) if (one.state === 'counts' && !there.some((other) => other.has(one))) one.state = 'dropped'
      there.forEach(revive)
    }
  }

  /** A job that had read a commit already takes it over, although somebody throws it away at the same moment: then it counts. */
  takeOver(spots: Spots): void {
    for (const [place, spot] of spots) {
      for (const one of spot) {
        if (one.state !== 'dropped') continue
        one.state = 'counts'
        for (const earlier of this.written.get(place)!) if (earlier.heirs.includes(one)) earlier.state = 'over'
      }
    }
  }

  decide({ studio, git, elsewhere, bases, take }: Choice): void {
    for (const at of PLACES) {
      const side = take(at.path)
      if (!side) continue
      const [loser, winner] = (side === 'studio' ? [git, studio] : [studio, git]).map((spots) => spots.get(at.place)!) as [Spot, Spot]
      for (const one of loser) if (!winner.has(one)) writeOver(one, winner)
      revive(winner)
      // What Studio takes from Git is a change there, also when the other branch has a later one that this person did not see.
      if (side === 'git') for (const one of winner) if (one.state === 'over' && [...heirsOf(one)].some((heir) => elsewhere?.get(at.place)!.has(heir))) one.state = stateOf(one.value, at, bases)
      for (const one of winner) if (isLive(one)) one.heirs = []
    }
  }

  /**
   * Fails when a word is lost, stands again although somebody wrote over it, or is not asked about. Answers the files that people have to be
   * asked about. `isAsked`: they are, so Studio does not have all of it yet.
   */
  check(studio: Spots, git: readonly Spots[], isAsked: boolean): Set<string> {
    const asks = new Set<string>()
    for (const { path, place } of PLACES) {
      const [here, ...there] = [studio, ...git].map((spots) => spots.get(place)!) as [Spot, ...Spot[]]
      const words = (values: Iterable<string>) => [...values].map((value) => `"${value}"`).join(' and ')
      const counts = new Set([...this.written.get(place)!].filter((one) => one.state === 'counts').map(({ value }) => value))
      const stands = new Set([here, ...there].map(valueOf))
      for (const value of counts) if (!stands.has(value)) throw new Error(`${place}: "${value}" is lost. Studio has "${valueOf(here)}", and Git ${words(there.map(valueOf))}`)
      if (new Set([...counts, ...[here, ...there].filter((spot) => [...spot].some((one) => one.state !== 'over')).map(valueOf)]).size > 1) asks.add(path)
      if (isAsked) continue
      if ([...counts].some((value) => value !== valueOf(here))) throw new Error(`${place}: ${words(counts)} have to count, Studio has "${valueOf(here)}", and nobody is asked`)
      if ([...here].every((one) => one.state === 'over')) throw new Error(`${place}: "${valueOf(here)}" stands there again, and somebody wrote over it`)
    }
    return asks
  }
}

const stateOf = (value: string, at: Place, bases: readonly Side[]): Written['state'] => (bases.some((base) => valueAt(base, at) === value) ? 'back' : 'counts')
