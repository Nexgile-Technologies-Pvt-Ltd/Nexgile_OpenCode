/**
 * Every part that somebody turns on, in one place (RDY-1, #2127; docs/agents/new-parts.md): the parts of an area of the Runtime
 * (`areas.<id>.features`) and the groups of Studio (`studio.gaps.<group>`). Each one has its name, one sentence for whoever decides about
 * it, what it needs, which other parts it stands on, what can leave the company's network with it, and how it was tried.
 *
 * The Runtime takes the names of its parts from here. The Console, Studio and the guide show this list and have no second one. So a new
 * part is one entry here, and the compiler and `__tests__/parts.test.ts` say what is missing in it.
 */
import { AREA_PARTS, type AreaPartName } from './area-parts.ts'

export { AREA_PARTS, type AreaPartName } from './area-parts.ts'
export { type Before, GROUP_FROM_START, groupsFromStart, ON_FROM_THE_START, PART_FROM_START, partsFromStart, START_STEPS, type StartStep } from './by-default.ts'
export { allowedCost, COST_LINES, COST_OF_ALL_PARTS, type Cost, type CostLine, TEST_SUITES, type TestCounts, TESTS_IN_BOTH_MODES, type TestSuite } from './measured.ts'
export { STUDIO_GROUPS } from './studio-groups.ts'

/** The Console speaks both. The guide and the messages of the Runtime are in English. */
export interface PartWords {
  en: string
  de: string
}

/**
 * How it was tried before it was given out:
 * - `account`: with the real service of a vendor, over a real account
 * - `program`: with the real program at the other end, on our own machine. Also a part that asks nobody outside: it was tried with the real
 *   Runtime and its database
 * - `made_up`: with a service of ours that answers and refuses as the documents of the vendor say, because nobody had an account yet
 */
export const TRIED_WITH = ['account', 'program', 'made_up'] as const
export type TriedWith = (typeof TRIED_WITH)[number]

export interface Tried {
  with: TriedWith
  /** The last day on which it was tried in this way. */
  on: `${number}-${number}-${number}`
  /** With what, and what was not tried. It names no customer and no account. */
  how: PartWords
}

/**
 * What a part can need beside other parts: a model; the service of the sealed boxes, one that also makes boxes with a browser, or one that also
 * makes computers that stay open, or one that makes workbenches with a shell; the connection of the Runtime with Studio, a server that sends its emails, or the service that opens old Office files. And the closed process that puts parts of several sources together, which comes with the Runtime and cannot start on every machine.
 */
export const NEED_KINDS = ['model', 'box', 'browser_box', 'computer_box', 'workbench_box', 'studio', 'mail', 'office', 'closed_process'] as const
export type NeedKind = (typeof NEED_KINDS)[number]

/** What has to be there beside other parts. */
export type PartNeed = {
  /** Without it the part does nothing, and cannot be turned on. Otherwise some of it is not there. */
  must: boolean
  /** What it is for. */
  why: PartWords
} & (
  | { kind: 'model'; /** The first of these roles that the area has is taken. */ roles: readonly [string, ...string[]] }
  | { kind: Exclude<NeedKind, 'model'> }
)

/** Where a text goes with the part: to the models that the area has chosen, to Studio, or to a place that an administrator names. */
export type LeavesTo = 'models' | 'studio' | 'places'

export interface AreaPart {
  title: PartWords
  does: PartWords
  /** The parts without which it does nothing. They go on together with it, and it stops when one of them goes off. */
  under?: readonly string[]
  /** Parts that are of use beside it, such as `settings`, with which an administrator sets it up on a page and not in the file. */
  beside?: readonly string[]
  needs?: readonly PartNeed[]
  /** What can leave the company's network with it. Without it: nothing. */
  leaves?: { to: LeavesTo; what: PartWords }
  tried: Tried
  /** Its guide, `docs/agents/<guide>.md`. */
  guide: string
}

/** A group of Studio has the same, and its needs are said in words: Studio cannot look into a Runtime. */
export interface StudioGroup {
  title: string
  /** What people get. */
  does: string
  /** What has to be there, or nothing. */
  needs?: string
  /** The parts of an area with which a Runtime does the same for the agents that are released. */
  parts?: readonly AreaPartName[]
  leaves?: string
  tried: { with: TriedWith; on: Tried['on']; how: string }
  /** What is not there in Studio while it is off, for whoever is about to turn it off. That nothing is deleted, the page says itself. */
  off: string
  guide: string
}

/** In the order in which the settings file and the answers of the Runtime name them. */
export const AREA_PART_NAMES = Object.keys(AREA_PARTS).sort() as AreaPartName[]
export const isAreaPart = (name: string): name is AreaPartName => Object.hasOwn(AREA_PARTS, name)

const partOf = (name: AreaPartName): AreaPart => AREA_PARTS[name]

/** The parts that a part stands on, the lowest first, and without itself. */
export function partsUnder(name: AreaPartName): AreaPartName[] {
  const found: AreaPartName[] = []
  for (const one of (partOf(name).under ?? []) as AreaPartName[]) for (const each of [...partsUnder(one), one]) if (!found.includes(each)) found.push(each)
  return found
}

/** The parts that stand on a part, and stop when it goes off. */
export const partsOver = (name: AreaPartName): AreaPartName[] => AREA_PART_NAMES.filter((one) => partsUnder(one).includes(name))

const listed = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

/** For whoever hears that something is off in an area: which button turns it on, and what does the same in the settings file. */
export function howToTurnOn(names: readonly string[]): string {
  const titles = names.map((name) => `"${isAreaPart(name) ? partOf(name).title.en : name}"`)
  return `An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside ${listed(titles)}. Whoever runs the Runtime can do the same with "features: [${names.join(', ')}]" in its settings file.`
}

/** Where the guide of a part is read. */
export { guideAddress as partGuide } from '../guides/index.ts'
