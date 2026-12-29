/**
 * Chooses the releases of other packages for a run, when it begins (FLW-5). It goes through everything that the run can come to, also what those
 * packages use of others, so that every step below finds what was chosen here.
 *
 * What is missing does not stop the run: the step that needs it fails when it comes to it, and its `on_failure` can answer. A circle does, and so
 * does a team with too many levels: neither has an end that somebody wanted, and nobody can see them in one package alone.
 */
import { calledName, callsFrom, type CalledKind, isInRange, levelsOf, MISFIT_CODES, misfitOf, otherCalls, type OtherCall } from '@nexgile/agent-spec/others'
import { type AgentPackage, nameOfHelper, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { ReleaseToUse, OtherUse } from '../store/index.ts'

export interface ToChooseFrom {
  /** Of these packages: the active release first, then those that were active before, the last one first. */
  releasesOf(packages: readonly string[]): Promise<ReleaseToUse[]>
  /** What the run took that this one repeats on the same release. The same work once more is done with the same releases, as long as they may run. */
  before?: readonly OtherUse[]
  /** Null: it cannot be read any more. */
  open(digest: string): Promise<AgentPackage | null>
}

export interface Chosen {
  uses: OtherUse[]
  /** Why the run cannot begin at all. */
  problem: { code: 'circle' | 'too_many_levels'; message: string } | null
}

/** `not_active`: nobody can use the other package here. `no_release`: none of its releases is in the range. The last two are those of `Chosen`. */
export const WHY_NOT = ['not_active', 'no_release', ...MISFIT_CODES, 'circle', 'too_many_levels'] as const
/** What a package needs of another one and does not get here. */
export interface OtherNeed {
  package: string
  range: string
  /** The flow or agent of the other package. Of `circle` and `too_many_levels`: left out, because no single one is wrong. */
  called?: { kind: CalledKind; id: string }
  why: (typeof WHY_NOT)[number]
  message: string
}

interface Place {
  pkg: AgentPackage
  kind: CalledKind
  id: string
}

interface Looked extends OtherUse {
  /** The release is the active one of its package. Without a release: the package has an active one, and the range does not take it. */
  isActive: boolean
}

/** The active release when the range takes it. Otherwise the one that was active last among those that it takes: a package goes on to a new major release before all that use it do. */
export function pickRelease(there: readonly ReleaseToUse[], name: string, range: string): Pick<Looked, 'release' | 'problem' | 'isActive'> {
  const its = there.filter((one) => one.package === name)
  const found = its.find(({ version }) => isInRange(version, range))
  if (found) return { release: { id: found.id, digest: found.digest, version: found.version }, problem: null, isActive: found.isActive }
  const [active] = its
  return { release: null, isActive: active !== undefined, problem: active ? `This area has no release of "${name}" that "${range}" takes. The active one is ${active.version}.` : `No release of "${name}" is active in this area.` }
}

export const chooseOthers = async (begin: Place, from: ToChooseFrom): Promise<Chosen> => {
  const { uses, problem } = await lookAtOthers([begin], from)
  return { uses: uses.map(({ isActive: _, ...use }) => use), problem }
}

/** Everything that a package as a whole needs of others, whoever starts it: for whoever wants to activate it. */
export async function needsOf(pkg: AgentPackage, from: ToChooseFrom): Promise<{ needs: OtherNeed[]; uses: Looked[] }> {
  const calls = otherCalls(pkg)
  if (calls.length === 0) return { needs: [], uses: [] }
  const { uses, problem, opened } = await lookAtOthers(placesOf(pkg), from)
  const needs = new Map<string, OtherNeed>()
  for (const call of calls) {
    const { package: name, release: range, kind, id } = call
    const use = uses.find((one) => one.package === name && one.range === range)!
    const misfit = use.release && misfitOf(call, pkg.manifest.name, opened.get(use.release.digest)!)
    const why = use.release ? misfit?.code : use.isActive ? 'no_release' : 'not_active'
    const need: OtherNeed | undefined = why && { package: name, range, ...(use.release && { called: { kind, id } }), why, message: misfit?.message ?? use.problem! }
    if (need) needs.set(JSON.stringify([name, range, why, need.message]), need)
  }
  if (problem) {
    const [{ package: name, release: range }] = calls as [OtherCall, ...OtherCall[]]
    needs.set(problem.code, { package: name, range, why: problem.code, message: problem.message })
  }
  return { needs: [...needs.values()], uses: uses.filter((use) => calls.some((call) => call.package === use.package && call.release === use.range)) }
}

/** The same area as if this package were the active one of its name. */
export function asIfActive({ releasesOf, open, ...rest }: ToChooseFrom, pkg: AgentPackage): ToChooseFrom {
  const { name, version } = pkg.manifest
  const own: ReleaseToUse = { package: name, version, id: `${name}@${version}`, digest: `as if active: ${name}@${version}`, isActive: true }
  return {
    ...rest,
    releasesOf: async (packages) => {
      const there = await releasesOf(packages)
      return packages.includes(name) ? [own, ...there.filter((one) => one.package !== name || one.version !== version).map((one) => (one.package === name ? { ...one, isActive: false } : one))] : there
    },
    open: async (digest) => (digest === own.digest ? pkg : open(digest)),
  }
}

/** The same area without this release. Without the active one of a package, nobody can use the package at all. */
export const without = ({ releasesOf, ...rest }: ToChooseFrom, releaseId: string): ToChooseFrom => ({
  ...rest,
  releasesOf: async (packages) => {
    const there = await releasesOf(packages)
    const gone = there.find(({ id }) => id === releaseId)
    return there.filter((one) => one !== gone && !(gone?.isActive && one.package === gone.package))
  },
})

/** What a change of the area would do to those who use other packages. */
export interface Consequences {
  /** Packages that get something now and would not then, each with the reasons in words. */
  breaks: Array<{ package: string; version: string; messages: string[] }>
  /** Packages that would go on with a release that is not the active one of its package. */
  stay: Array<{ package: string; used: string; range: string; version: string }>
}

export async function consequencesFor(users: readonly AgentPackage[], now: ToChooseFrom, then: ToChooseFrom, changed: string): Promise<Consequences> {
  const found: Consequences = { breaks: [], stay: [] }
  for (const pkg of users) {
    const { name, version } = pkg.manifest
    if (name === changed || otherCalls(pkg).length === 0) continue
    const [before, after] = [await needsOf(pkg, now), await needsOf(pkg, then)]
    const known = new Set(before.needs.map(({ package: other, range, called, why }) => JSON.stringify([other, range, called, why])))
    const news = after.needs.filter(({ package: other, range, called, why }) => !known.has(JSON.stringify([other, range, called, why])))
    if (news.length > 0) found.breaks.push({ package: name, version, messages: news.map(({ message }) => message) })
    for (const use of after.uses) if (use.package === changed && use.release && !use.isActive) found.stay.push({ package: name, used: use.package, range: use.range, version: use.release.version })
  }
  return found
}

const placesOf = (pkg: AgentPackage): Place[] => [
  ...Object.keys(pkg.workflows).map((id): Place => ({ pkg, kind: 'workflow', id })),
  ...Object.keys(pkg.agents).map((id): Place => ({ pkg, kind: 'agent', id })),
]

async function lookAtOthers(begin: readonly Place[], { releasesOf, before = [], open }: ToChooseFrom): Promise<Pick<Chosen, 'problem'> & { uses: Looked[]; opened: ReadonlyMap<string, AgentPackage | null> }> {
  const uses = new Map<string, Looked>()
  const opened = new Map<string, AgentPackage | null>()
  const nameOf = ({ package: name, release }: Pick<OtherCall, 'package' | 'release'>): string => JSON.stringify([name, release])
  /** What a call comes to. Null: nothing that can run. */
  const behind = (call: OtherCall, caller: string): AgentPackage | null => {
    const { release } = uses.get(nameOf(call))!
    const pkg = release && opened.get(release.digest)
    return pkg && misfitOf(call, caller, pkg) === null ? pkg : null
  }

  // One level of packages after the other, each of them with one question
  const seen = new Set<string>()
  for (let places = begin; places.length > 0; ) {
    const calls = places.flatMap(({ pkg, ...from }) => callsFrom(pkg, from).map((call) => ({ call, caller: pkg.manifest.name })))
    const news = [...new Map(calls.map(({ call }) => [nameOf(call), call])).values()].filter((call) => !uses.has(nameOf(call)))
    if (news.length > 0) {
      const there = await releasesOf([...new Set(news.map((call) => call.package))])
      for (const { package: name, release: range } of news) {
        const taken = before.find((one) => one.package === name && one.range === range && one.release)
        uses.set(nameOf({ package: name, release: range }), taken ? { ...taken, isActive: false } : { package: name, range, ...pickRelease(there, name, range) })
      }
      const digests = [...new Set([...uses.values()].flatMap(({ release }) => (release && !opened.has(release.digest) ? [release.digest] : [])))]
      for (const [index, pkg] of (await Promise.all(digests.map(open))).entries()) opened.set(digests[index]!, pkg)
      for (const use of uses.values()) {
        if (use.release && opened.get(use.release.digest) === null) Object.assign(use, { release: null, problem: `${use.package} ${use.release.version} cannot be read any more.` })
      }
    }
    places = calls.flatMap(({ call, caller }) => {
      const pkg = behind(call, caller)
      const place = pkg && nameOfPlace({ pkg, kind: call.kind, id: call.id })
      if (!pkg || seen.has(place!)) return []
      seen.add(place!)
      return [{ pkg, kind: call.kind, id: call.id }]
    })
  }

  const circle = circleFrom(begin, behind)
  const levels = circle === null ? tooManyLevels([...new Set([...begin.map(({ pkg }) => pkg), ...[...opened.values()].filter((pkg) => pkg !== null)])], behind) : null
  const problem = circle !== null ? ({ code: 'circle', message: circle } as const) : levels !== null ? ({ code: 'too_many_levels', message: levels } as const) : null
  return { uses: [...uses.values()], problem, opened }
}

type Behind = (call: OtherCall, caller: string) => AgentPackage | null
const nameOfPlace = ({ pkg: { manifest }, kind, id }: Place): string => `${manifest.name}@${manifest.version}/${kind}/${id}`

function circleFrom(begin: readonly Place[], behind: Behind): string | null {
  const done = new Set<string>()
  const look = (place: Place, way: readonly string[]): string | null => {
    const name = nameOfPlace(place)
    // another release of the same package is the same flow once more, and may come back to this one as well
    const inWords = calledName({ package: place.pkg.manifest.name, kind: place.kind, id: place.id })
    if (way.includes(inWords)) return `${[...way.slice(way.indexOf(inWords)), inWords].map((one) => `"${one}"`).join(' → ')}: these packages use each other in a circle, so a run of them would never end.`
    if (done.has(name)) return null
    for (const call of callsFrom(place.pkg, place)) {
      const pkg = behind(call, place.pkg.manifest.name)
      const found = pkg && look({ pkg, kind: call.kind, id: call.id }, [...way, inWords])
      if (found) return found
    }
    done.add(name)
    return null
  }
  for (const place of begin) {
    const found = look(place, [])
    if (found) return found
  }
  return null
}

/** Only when there is no circle. The check of each package has counted its own helpers. */
function tooManyLevels(packages: readonly AgentPackage[], behind: Behind): string | null {
  const known = new Map<string, number>()
  const levels = (pkg: AgentPackage, agent: string): number => {
    const name = nameOfPlace({ pkg, kind: 'agent', id: agent })
    const before = known.get(name)
    if (before !== undefined) return before
    const over = new Map<string, number>()
    for (const { team } of Object.values(pkg.agents)) {
      for (const helper of team?.helpers ?? []) {
        if (helper.package === undefined) continue
        const other = behind({ ...helper, kind: 'agent', id: helper.agent } as unknown as OtherCall, pkg.manifest.name)
        over.set(nameOfHelper(helper), Math.max(over.get(nameOfHelper(helper)) ?? 1, other ? levels(other, helper.agent) : 1))
      }
    }
    const found = levelsOf(pkg.agents, agent, (helper) => over.get(helper) ?? 1)
    known.set(name, found)
    return found
  }
  for (const pkg of packages) {
    for (const { id, team } of Object.values(pkg.agents)) {
      if (!team) continue
      const found = levels(pkg, id)
      if (found > PACKAGE_LIMITS.teamLevels) return `The team of the agent "${id}" of "${pkg.manifest.name}" has ${found} levels with the helpers of other packages, and ${PACKAGE_LIMITS.teamLevels} are the most.`
    }
  }
  return null
}
