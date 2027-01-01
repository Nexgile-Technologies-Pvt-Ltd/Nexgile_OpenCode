/** Whether a version is inside of what somebody asked for, and inside of what a weakness names (https://ossf.github.io/osv-schema/#evaluation). Null: it cannot be compared. */
import type { PackageEcosystem } from '../lock-packages/types.ts'
import { compareVersionsIn, isVersionIn } from './order.ts'

/** One stretch of versions; without a bound it goes on for ever. */
export interface VersionSpan {
  from?: { version: string; isIn: boolean }
  to?: { version: string; isIn: boolean }
  /** The first numbers of the version, which must be these: `^1.4` ends before 2.0.0-rc.1, which comes before 2.0.0. */
  line?: string[]
}
/** Any of the stretches, and none of the exceptions. No stretch at all: every version. */
export interface VersionRange {
  any: VersionSpan[]
  except: VersionSpan[]
}

/** The first numbers of a version: `v1.10.3-rc.1` has 1, 10, 3. */
export const numbersOf = (version: string): string[] => (/^(?:\d+[!:])?[=v]*(\d+(?:\.\d+)*)/.exec(version.trim())?.[1]?.split('.') ?? []).map((part) => part.replace(/^0+(?=\d)/, ''))

function isInSpan(ecosystem: PackageEcosystem, version: string, span: VersionSpan): boolean | null {
  for (const [bound, sign] of [[span.from, 1], [span.to, -1]] as const) {
    if (!bound) continue
    const order = compareVersionsIn(ecosystem, version, bound.version)
    if (order === null) return null
    if (order === 0 ? !bound.isIn : order * sign < 0) return false
  }
  if (span.line) {
    if (!isVersionIn(ecosystem, version)) return null
    const numbers = numbersOf(version)
    return span.line.every((part, i) => (numbers[i] ?? '0') === part)
  }
  return true
}

/** The same text is the same version, whatever it is: `dev-main`, the address of a repository. */
const isExactly = (version: string, span: VersionSpan): boolean => span.from !== undefined && span.from === span.to && span.from.version === version

export function isInRange(ecosystem: PackageEcosystem, version: string, range: VersionRange): boolean | null {
  const inAny = (spans: readonly VersionSpan[]): boolean | null => {
    let isSure = true
    for (const span of spans) {
      const found = isExactly(version, span) || isInSpan(ecosystem, version, span)
      if (found) return true
      if (found === null) isSure = false
    }
    return isSure ? false : null
  }
  const within = range.any.length === 0 ? true : inAny(range.any)
  if (within !== true) return within
  const isOut = range.except.length === 0 ? false : inAny(range.except)
  return isOut === null ? null : !isOut
}

/** What a weakness says of one package. `events`: of each of its ranges, in the order in which they stand there. */
export interface WeakVersions {
  versions: string[]
  ranges: Array<Array<{ introduced?: string; fixed?: string; last_affected?: string; limit?: string }>>
}

const START = '0'
/** `0` stands before every version. */
function atLeast(ecosystem: PackageEcosystem, version: string, bound: string): number | null {
  return bound === START ? 1 : compareVersionsIn(ecosystem, version, bound)
}

function isInEvents(ecosystem: PackageEcosystem, version: string, events: WeakVersions['ranges'][number]): boolean | null {
  const limits = events.flatMap((event) => (event.limit === undefined || event.limit === '*' ? [] : [event.limit]))
  if (limits.length > 0 && events.every((event) => event.limit !== '*')) {
    const orders = limits.map((limit) => compareVersionsIn(ecosystem, version, limit))
    if (orders.some((order) => order === null)) return null
    if (!orders.some((order) => order! < 0)) return false
  }
  const sorted: Array<{ at: string; kind: 'introduced' | 'fixed' | 'last_affected' }> = []
  for (const event of events) for (const kind of ['introduced', 'fixed', 'last_affected'] as const) if (event[kind] !== undefined) sorted.push({ at: event[kind], kind })
  if (sorted.some(({ at }) => at !== START && !isVersionIn(ecosystem, at)) || !isVersionIn(ecosystem, version)) return null
  // At the same version the end comes first: `fixed 1.2, introduced 1.2` is weak from 1.2 on
  const RANK = { fixed: 0, introduced: 1, last_affected: 2 }
  sorted.sort((a, b) => (a.at === b.at ? 0 : a.at === START ? -1 : b.at === START ? 1 : compareVersionsIn(ecosystem, a.at, b.at)!) || RANK[a.kind] - RANK[b.kind])
  let isWeak = false
  for (const { at, kind } of sorted) {
    const order = atLeast(ecosystem, version, at)!
    if (kind === 'introduced' && order >= 0) isWeak = true
    else if (kind === 'fixed' && order >= 0) isWeak = false
    else if (kind === 'last_affected' && order > 0) isWeak = false
  }
  return isWeak
}

export function isWeak(ecosystem: PackageEcosystem, version: string, weak: WeakVersions): boolean | null {
  if (weak.versions.includes(version)) return true
  let isSure = true
  for (const events of weak.ranges) {
    const found = isInEvents(ecosystem, version, events)
    if (found) return true
    if (found === null) isSure = false
  }
  // The same version may be written in another way: `1.0` and `1.0.0`
  if (isVersionIn(ecosystem, version)) return weak.versions.some((one) => compareVersionsIn(ecosystem, version, one) === 0) || (isSure ? false : null)
  return weak.versions.length === 0 && isSure ? false : null
}

/** The versions that end a weakness, lowest first. */
export function fixesOf(ecosystem: PackageEcosystem, weak: WeakVersions): string[] {
  const fixes = [...new Set(weak.ranges.flatMap((events) => events.flatMap((event) => (event.fixed === undefined ? [] : [event.fixed]))))]
  return fixes.filter((one) => isVersionIn(ecosystem, one)).sort((a, b) => compareVersionsIn(ecosystem, a, b)!)
}

/** The lowest version above `version` that is not weak; null when there is none. `weaknesses`: all that are known for the package. */
export function firstGood(ecosystem: PackageEcosystem, version: string, weaknesses: readonly WeakVersions[]): string | null {
  const fixes = [...new Set(weaknesses.flatMap((weak) => fixesOf(ecosystem, weak)))].sort((a, b) => compareVersionsIn(ecosystem, a, b)!)
  return fixes.find((fix) => (compareVersionsIn(ecosystem, fix, version) ?? 0) > 0 && weaknesses.every((weak) => isWeak(ecosystem, fix, weak) === false)) ?? null
}

/** The stretches of versions that a weakness names, without the single versions of its list. */
export function weakSpans(ecosystem: PackageEcosystem, weak: WeakVersions): VersionSpan[] {
  const one = (version: string): VersionSpan => {
    const bound = { version, isIn: true }
    return { from: bound, to: bound }
  }
  return [
    ...weak.ranges.flatMap((events) => {
      const spans: VersionSpan[] = []
      const at = (events as ReadonlyArray<Record<string, string | undefined>>).flatMap((event) => Object.entries(event).flatMap(([kind, version]) => (version === undefined ? [] : [{ kind, version }])))
      at.sort((a, b) => (a.version === START ? -1 : b.version === START ? 1 : (compareVersionsIn(ecosystem, a.version, b.version) ?? 0)))
      for (const { kind, version } of at) {
        const last = spans.at(-1)
        if (kind === 'introduced') {
          if (!last || last.to) spans.push(version === START ? {} : { from: { version, isIn: true } })
        } else if (last && !last.to && version !== '*') last.to = { version, isIn: kind === 'last_affected' }
      }
      return spans
    }),
    ...weak.versions.map(one),
  ]
}

/** Every version of `a` stands before every one of `b`. False also where that is not known. */
function isBelow(ecosystem: PackageEcosystem, a: VersionSpan, b: VersionSpan): boolean {
  const before = (x: readonly string[], y: readonly string[], most: number): boolean => {
    for (let i = 0; i < most; i++) {
      const order = Number(x[i] ?? 0) - Number(y[i] ?? 0)
      if (order !== 0) return order < 0
    }
    return false
  }
  if (a.to && b.from) {
    const order = compareVersionsIn(ecosystem, a.to.version, b.from.version)
    if (order !== null && (order < 0 || (order === 0 && !(a.to.isIn && b.from.isIn)))) return true
  }
  if (a.line && b.from && isVersionIn(ecosystem, b.from.version) && before(a.line, numbersOf(b.from.version), a.line.length)) return true
  if (a.to && b.line && isVersionIn(ecosystem, a.to.version) && before(numbersOf(a.to.version), b.line, b.line.length)) return true
  return a.line !== undefined && b.line !== undefined && before(a.line, b.line, Math.min(a.line.length, b.line.length))
}

/**
 * Whether a version that satisfies what a project asks for (`^2.0.0`) can be one of these. No stretch of `asked`: it asks for any. False only when it is sure:
 * which version is installed stands nowhere.
 */
export const canMeet = (ecosystem: PackageEcosystem, asked: readonly VersionSpan[], spans: readonly VersionSpan[]): boolean =>
  asked.length === 0 || asked.some((a) => spans.some((b) => !isBelow(ecosystem, a, b) && !isBelow(ecosystem, b, a)))
