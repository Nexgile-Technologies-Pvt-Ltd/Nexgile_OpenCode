/**
 * PAS-1: where a phase of the past work could end: at a release, after a long pause, where the team began to work on something
 * else. An agent joins these sections and names them (`buildPastWorkPhasesPrompt`); without one, the clearest places are taken
 * and the names come from the features. Pure.
 */
import type { PastWorkSection } from '@nexgile/spec-model/past-work'
import { cut } from './sources.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface PhaseItem {
  id: string
  /** The day it began, in milliseconds. */
  at: number
  title: string
  feature: string | null
}
export interface PhaseRelease {
  name: string
  at: number
}
export interface Section {
  items: PhaseItem[]
  from: number
  to: number
  begins: string[]
  /** How clearly something new begins here; 0 of the first one. */
  weight: number
}

const DAY = 86_400_000
export const PHASE_LIMITS = {
  phases: 10,
  sections: 40,
  nameChars: 80,
  /** A shorter pause is none, however busy a team is. */
  pauseDays: 21,
  /** From this weight on a place ends a phase without an agent. */
  clear: 1,
} as const
const L = PHASE_LIMITS

/** `v2.0.0`, `shop-2.0`, `release/2024.1`: how large a release is: 3 a first number, 2 a second, 0.3 a repair or a try; 0.7 one without numbers. */
export function releaseWeight(name: string): number {
  const numbers = /(?:^|[^\d.])(\d{1,8}(?:[._]\d{1,8}){0,4})(?<rest>[-._+ ]?[a-z][\w.-]*)?$/i.exec(name)
  if (!numbers) return 0.7
  if (/(?:alpha|beta|rc|dev|snapshot|preview|nightly|pre|m\d)/i.test(numbers.groups?.rest ?? '')) return 0.3
  const [, second = 0, ...rest] = numbers[1]!.split(/[._]/).map(Number)
  if (rest.some((n) => n > 0)) return 0.3
  return second > 0 ? 2 : 3
}

/** How much of what was worked on is another thing than before: 0 the same, 1 all of it. */
function changes(items: readonly PhaseItem[]): number[] {
  const width = Math.min(40, Math.max(3, Math.round(items.length / 12)))
  const out = Array.from({ length: items.length }, () => 0)
  const count = (from: number, to: number) => {
    const of = new Map<string, number>()
    let all = 0
    for (const { feature } of items.slice(Math.max(0, from), to)) if (feature !== null) of.set(feature, (of.get(feature) ?? 0) + 1), all++
    return { of, all }
  }
  for (let i = 2; i < items.length - 1; i++) {
    const [before, after] = [count(i - width, i), count(i, i + width)]
    if (before.all < 2 || after.all < 2) continue
    let same = 0
    for (const [feature, n] of after.of) same += Math.min(n / after.all, (before.of.get(feature) ?? 0) / before.all)
    out[i] = 1 - same
  }
  // only where the change is greatest: next to it, it is the same one
  return out.map((v, i) => (v >= 0.6 && out.slice(Math.max(0, i - width), i).every((o) => o < v) && out.slice(i + 1, i + 1 + width).every((o) => o <= v) ? v : 0))
}

const median = (numbers: number[]) => numbers.sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0

/** The time line in sections, the oldest first; every item is in one. */
export function sectionsOf(unordered: readonly PhaseItem[], releases: readonly PhaseRelease[], most: number = L.sections): Section[] {
  const items = [...unordered].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  if (items.length === 0) return []
  const gaps = items.slice(1).map((item, i) => (item.at - items[i]!.at) / DAY)
  const usual = median(gaps.filter((g) => g > 0))
  const isPause = (days: number) => days >= Math.max(L.pauseDays, 6 * usual)
  const change = changes(items)
  const byTime = [...releases].sort((a, b) => a.at - b.at)
  let next = 0
  while (byTime[next] && byTime[next]!.at <= items[0]!.at) next++

  const cuts: Array<{ at: number; weight: number; begins: string[] }> = []
  for (let i = 1; i < items.length; i++) {
    const [before, item] = [items[i - 1]!, items[i]!]
    const begins: string[] = []
    let weight = 0
    const between: PhaseRelease[] = []
    while (byTime[next] && byTime[next]!.at <= item.at) between.push(byTime[next++]!)
    if (between.length > 0) {
      const large = between.map((r) => ({ name: r.name, weight: releaseWeight(r.name) })).sort((a, b) => b.weight - a.weight)
      weight += large[0]!.weight
      begins.push(...large.slice(0, 2).map((r) => `after release ${cut(r.name, 40)}`))
    }
    const days = gaps[i - 1]!
    if (isPause(days)) {
      weight += Math.min(3, 1 + days / 90)
      begins.push(`after a pause of ${Math.round(days)} days`)
    }
    if (change[i]! > 0) {
      weight += 2 * change[i]!
      begins.push('other work than before')
    }
    // a long time with nothing of the kind is still cut into pieces that one can look at
    const [a, b] = [new Date(before.at), new Date(item.at)]
    if (a.getUTCFullYear() !== b.getUTCFullYear()) weight += 0.3
    else if (Math.floor(a.getUTCMonth() / 3) !== Math.floor(b.getUTCMonth() / 3)) weight += 0.15
    if (weight > 0) cuts.push({ at: i, weight, begins })
  }

  // the clearest places first; none so close to another that hardly an item is between them
  const least = Math.max(1, Math.floor(items.length / (2 * most)))
  const taken: typeof cuts = []
  const used = new Set<number>()
  for (const c of cuts.sort((a, b) => b.weight - a.weight || a.at - b.at)) {
    if (taken.length >= most - 1) break
    if (c.at < least || items.length - c.at < least) continue
    let near = false
    for (let k = c.at - least + 1; k < c.at + least && !near; k++) near = used.has(k)
    if (near) continue
    taken.push(c)
    used.add(c.at)
  }
  taken.sort((a, b) => a.at - b.at)
  // what is still long is cut at its longest pause, of equal ones at the middle, so that an agent can begin a phase nearly
  // anywhere; one day is never cut
  const longestPause = (from: number, to: number): number | null => {
    const middle = (from + to) / 2
    let at: number | null = null
    for (let i = from + least; i <= to - least; i++) {
      const more = gaps[i - 1]! - (at === null ? 0 : gaps[at - 1]!)
      if (more > 0 || (more === 0 && at !== null && Math.abs(i - middle) < Math.abs(at - middle))) at = i
    }
    return at
  }
  const parts = [0, ...taken.map((c) => c.at)].map((from, i) => ({ from, to: taken[i]?.at ?? items.length }))
  while (taken.length < most - 1 && parts.length > 0) {
    const long = parts.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a))
    parts.splice(parts.indexOf(long), 1)
    const at = longestPause(long.from, long.to)
    if (at === null) continue
    taken.push({ at, weight: 0, begins: [] })
    parts.push({ from: long.from, to: at }, { from: at, to: long.to })
  }
  taken.sort((a, b) => a.at - b.at)
  return [{ at: 0, weight: 0, begins: [] as string[] }, ...taken].map((c, i, all) => {
    const own = items.slice(c.at, all[i + 1]?.at ?? items.length)
    return { items: own, from: own[0]!.at, to: Math.max(...lastOf(own)), begins: c.begins, weight: c.weight }
  })
}
const lastOf = (items: readonly PhaseItem[]) => items.slice(-1).map((i) => i.at)

const featuresOf = (items: readonly PhaseItem[]) => {
  const of = new Map<string, number>()
  for (const { feature } of items) if (feature !== null) of.set(feature, (of.get(feature) ?? 0) + 1)
  return [...of].map(([name, n]) => ({ name, items: n })).sort((a, b) => b.items - a.items || compareNames(a.name, b.name))
}
const day = (at: number) => new Date(at).toISOString().slice(0, 10)

/** The sections as an agent reads them, with titles from their beginning to their end. */
export function toldSections(sections: readonly Section[], titles = 8): PastWorkSection[] {
  return sections.map((s, i) => {
    const step = Math.max(1, s.items.length / titles)
    const some = Array.from({ length: Math.min(titles, s.items.length) }, (_, k) => s.items[Math.floor(k * step)]!.title)
    return { key: `S${i + 1}`, from: day(s.from), to: day(s.to), items: s.items.length, features: featuresOf(s.items).slice(0, 6), titles: some, begins: s.begins }
  })
}

export interface NamedPhase {
  name: string
  items: string[]
  from: number
  to: number
}

const phaseOf = (name: string, sections: readonly Section[]): NamedPhase => ({ name, items: sections.flatMap((s) => s.items.map((i) => i.id)), from: sections[0]!.from, to: sections.at(-1)!.to })

/** The phases that an agent made of the sections. */
export const phasesFrom = (sections: readonly Section[], phases: ReadonlyArray<{ first: number; last: number; name: string }>): NamedPhase[] => phases.map((p) => phaseOf(p.name, sections.slice(p.first, p.last + 1)))

/** Phases without an agent: the clearest places end one, and it is called by the features that were worked on, else by its years. `taken`: names of the phases before. */
export function plainPhases(sections: readonly Section[], most: number, taken: readonly string[]): NamedPhase[] {
  if (sections.length === 0) return []
  const all = sections.reduce((n, s) => n + s.items.length, 0)
  const groups: Section[][] = []
  const clear = new Set(sections.slice(1).filter((s) => s.weight >= L.clear).sort((a, b) => b.weight - a.weight).slice(0, Math.max(0, most - 1)))
  for (const s of sections) {
    const last = groups.at(-1)
    // a phase of a few items is none
    if (last && !(clear.has(s) && last.reduce((n, x) => n + x.items.length, 0) >= Math.min(3, all / most))) last.push(s)
    else groups.push([s])
  }
  const names = new Set(taken.map((n) => n.toLowerCase()))
  return groups.map((own) => {
    const items = own.flatMap((s) => s.items)
    const [first, second, ...others] = featuresOf(items).map((f) => f.name)
    const years = [...new Set([own[0]!.from, own.at(-1)!.to].map((at) => String(new Date(at).getUTCFullYear())))].join('–')
    const months = `${day(own[0]!.from).slice(0, 7)} – ${day(own.at(-1)!.to).slice(0, 7)}`
    const candidates = [first, first && second && `${first}, ${second}`, second, ...others, first && `${first} (${years})`, first && `${first} (${months})`, years, months, `${day(own[0]!.from)} – ${day(own.at(-1)!.to)}`]
    const name = candidates.flatMap((n) => (n ? [cut(n, L.nameChars)] : [])).find((n) => !names.has(n.toLowerCase())) ?? months
    names.add(name.toLowerCase())
    return phaseOf(name, own)
  })
}
