/**
 * Flows and agents of other projects (FLW-5, docs/agents/other-packages.md), without a page: what a step or a helper says after somebody chose a
 * project, a flow or a release, and whether what it says is what the chosen release offers.
 */
import { type CalledKind, isInRange, misfitOfOffer, type OtherPackage, rangeFrom } from '@nexgile/agent-spec/others'
import { ExpectsSchema, type Json } from '@nexgile/agent-spec/schema'

type Release = OtherPackage['releases'][number]
type Offer = Release['offers'][number]
export type Fields = Readonly<Record<string, Json | undefined>>

const isFields = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The releases of a package that offer this flow or agent, the newest first. */
export const releasesWith = (other: OtherPackage | undefined, kind: CalledKind, id: string): Release[] => (other?.releases ?? []).filter(({ offers }) => offers.some((one) => one.kind === kind && one.id === id))
const offerIn = (release: Release | undefined, kind: CalledKind, id: string): Offer | undefined => release?.offers.find((one) => one.kind === kind && one.id === id)
/** The newest release that a range takes. */
export const newestIn = (releases: readonly Release[], range: string): Release | undefined => releases.find(({ version }) => isInRange(version, range))

export interface Choice {
  /** What stands in the file then: a range, or one release. */
  value: string
  /** The release that is taken with it today. */
  version: string
  /** `newest`: the newest of all, and later ones that keep their promises. `range`: the newest of an older range. `exact`: this one alone. */
  is: 'newest' | 'range' | 'exact'
}

/** What somebody can choose as releases: the newest one, the range that stands there now, and each release alone. */
export function choicesOf(releases: readonly Release[], range: string): Choice[] {
  const [newest] = releases
  if (!newest) return []
  const now = newestIn(releases, range)
  const isRange = now !== undefined && now.version !== range
  const takesNewest = isRange && now === newest
  return [
    { value: takesNewest ? range : rangeFrom(newest.version), version: newest.version, is: 'newest' },
    ...(isRange && !takesNewest ? [{ value: range, version: now.version, is: 'range' as const }] : []),
    // the range of a draft is the draft alone
    ...releases.filter(({ version }) => version !== rangeFrom(newest.version)).map(({ version }) => ({ value: version, version, is: 'exact' as const })),
  ]
}

/** The flows or agents that a package offers, each once, as its newest release says it. */
export function offersOf(other: OtherPackage | undefined, kind: CalledKind): Offer[] {
  const found = new Map<string, Offer>()
  for (const { offers } of other?.releases ?? []) for (const offer of offers) if (offer.kind === kind && !found.has(offer.id)) found.set(offer.id, offer)
  return [...found.values()]
}

/**
 * The fields of a step (`workflow`) or of a helper (`agent`) that name something of another package, after a choice. What it gets keeps the values
 * whose names the other one knows. A field that is `undefined` goes.
 */
export function choose(kind: CalledKind, now: Fields, other: OtherPackage | undefined, { id, release }: { id?: string; release?: string } = {}): Fields {
  if (!other) return { package: undefined, release: undefined, [kind]: undefined, expects: undefined, ...(isFields(now.with) && { with: undefined }) }
  const offers = offersOf(other, kind)
  const wanted = id ?? textOf(now[kind])
  const chosen = offers.find((one) => one.id === wanted) ?? (id === undefined && offers.length === 1 ? offers[0] : undefined)
  if (!chosen) return { package: other.name, release: release ?? rangeFrom(other.releases[0]?.version ?? '0.0.0'), [kind]: id === undefined ? undefined : id, expects: undefined }
  const releases = releasesWith(other, kind, chosen.id)
  const range = release ?? rangeFrom(releases[0]!.version)
  const offer = offerIn(newestIn(releases, range), kind, chosen.id) ?? chosen
  const { properties } = offer.expects.input
  const gets = isFields(now.with) ? Object.fromEntries(Object.entries(now.with).filter(([name]) => Object.hasOwn(properties, name))) : null
  return {
    package: other.name, release: range, [kind]: chosen.id, expects: offer.expects as unknown as Json,
    // an agent of another package has rights of its own
    ...(now.hands_over !== undefined && { hands_over: undefined }),
    ...(kind === 'workflow' && gets && { with: Object.keys(gets).length > 0 || Object.keys(properties).length > 0 ? gets : undefined }),
  }
}

/** Two values of a file that say the same, in whatever order their fields stand. */
const isSame = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((one, index) => isSame(one, b[index]))
  if (!isFields(a) || !isFields(b)) return a === b
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => Object.hasOwn(b, name) && isSame(a[name], b[name]))
}

export type Fit =
  /** `differs`: it can be called as it is, and the release says something else than the step, such as one more field. */
  | { state: 'fits' | 'differs'; version: string }
  /** The Runtime would refuse it. `message` says why. */
  | { state: 'misfit'; version: string; message: string }
  /** `version` offers it, and the newer release `shut`, which the range takes too, does not any more. */
  | { state: 'shut_later'; version: string; shut: string }
  /** `not_open`: no release of it lets this project use what it names. `no_release`: none that the range takes. `no_project`: there is none, or none that the person may see. */
  | { state: 'not_open' | 'no_release' | 'no_project' }

/** Whether what a step or a helper says is what the other project offers now. */
export function fitOf(kind: CalledKind, now: Fields, caller: string, other: OtherPackage | undefined): Fit {
  if (!other || other.releases.length === 0) return { state: 'no_project' }
  const [id, range] = [textOf(now[kind]), textOf(now.release)]
  const releases = releasesWith(other, kind, id)
  if (releases.length === 0) return { state: 'not_open' }
  const release = newestIn(releases, range)
  if (!release) return { state: newestIn(other.releases, range) ? 'not_open' : 'no_release' }
  const { version } = release
  const newest = newestIn(other.releases, range)!
  if (newest !== release) return { state: 'shut_later', version, shut: newest.version }
  const offered = offerIn(release, kind, id)!.expects
  const expects = ExpectsSchema.safeParse(now.expects)
  // What is half written has its findings at its fields
  if (!expects.success) return { state: 'differs', version }
  const misfit = misfitOfOffer({ kind, id, expects: expects.data }, caller, { name: other.name, version }, offered)
  return misfit ? { state: 'misfit', version, message: misfit.message } : { state: isSame(now.expects, offered) ? 'fits' : 'differs', version }
}
