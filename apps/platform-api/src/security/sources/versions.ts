/**
 * Versions of packages (SCN-3): which is the smallest one that repairs, and how large the step to it is. Every ecosystem writes them a little differently
 * (semver.org, PEP 440, Maven, Debian), so they are compared by their numbers and, after those, by their words: a version with a word behind the numbers
 * (`2.0.0-rc.1`, `4.0b2`) comes before the one without. Pure.
 */
interface Read {
  /** Of Python and Debian: `1:2.0` comes after every version without it. */
  epoch: number
  numbers: number[]
  /** Before the version itself: `rc`, `beta`. */
  before: Array<number | string> | null
  after: Array<number | string>
}

const BEFORE = /^(?:a|alpha|b|beta|c|rc|cr|m|milestone|pre|preview|dev|snapshot|next|canary|nightly)$/
/** Words that say "this is the version", nothing more. */
const PLAIN = /^(?:final|ga|release|v|jre\d*|android)$/
/** Go, for a commit without a version: `v0.17.1-0.20231208183426-59e1219f5d8e` comes before v0.17.1 (go.dev/ref/mod#pseudo-versions). */
const OF_COMMIT = /-(?:.*\.)?\d{14}-[0-9a-f]{12}$/

function read(version: string): Read | null {
  // no version is that long, and what a scanner says is not ours
  if (version.length > 200) return null
  const [, epoch, rest] = /^\s*[=v]*\s*(?:(\d+)[:!])?(.+?)\s*$/i.exec(version) ?? []
  // what stands after a plus says how it was built
  const core = rest?.split('+')[0]?.toLowerCase()
  const first = core && /^\d+(?:\.\d+)*/.exec(core)?.[0]
  if (!core || !first) return null
  const parts = (core.slice(first.length).match(/\d+|[a-z]+/g) ?? []).map((part) => (/^\d/.test(part) ? Number(part) : part)).filter((part) => typeof part === 'number' || !PLAIN.test(part))
  const isBefore = OF_COMMIT.test(core) || parts.some((part) => typeof part === 'string' && BEFORE.test(part))
  return { epoch: Number(epoch ?? 0), numbers: first.split('.').map(Number), before: isBefore ? parts : null, after: isBefore ? [] : parts }
}

function inOrder(a: ReadonlyArray<number | string>, b: ReadonlyArray<number | string>, none: number | string): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i] ?? none, b[i] ?? none]
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    // semver: a number comes before a word
    if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/** Below 0: `a` is before `b`. Null: one of them is no version. */
export function compareVersions(a: string, b: string): number | null {
  const [x, y] = [read(a), read(b)]
  if (!x || !y) return null
  const byNumbers = x.epoch - y.epoch || inOrder(x.numbers, y.numbers, 0)
  if (byNumbers !== 0) return byNumbers
  if (x.before && y.before) return inOrder(x.before, y.before, 0)
  if (x.before || y.before) return x.before ? -1 : 1
  return inOrder(x.after, y.after, 0)
}

/** A range such as `>= 4.0.0, < 4.17.21`, as GitHub names what is weak when it does not say which version is there. */
export const isRange = (version: string): boolean => /[<>^~*,|\s]/.test(version.trim())

/**
 * The smallest of `fixes` that is above `version`, within the same first number when there is one: whoever has 4.17 is helped by 4.17.21 and not by 5.0.0.
 * Without a version that can be read, the smallest of all.
 */
export function smallestFix(version: string | null, fixes: readonly string[]): string | null {
  const known = fixes.filter((fix) => compareVersions(fix, fix) !== null).sort((a, b) => compareVersions(a, b)!)
  if (known.length === 0) return fixes[0] ?? null
  if (!version || isRange(version) || compareVersions(version, version) === null) return known[0]!
  return known.find((fix) => compareVersions(fix, version)! > 0) ?? null
}

/** The highest of these: one version that repairs all of them. */
export const highest = (versions: readonly string[]): string | null => versions.reduce<string | null>((top, one) => (top === null || (compareVersions(one, top) ?? 0) > 0 ? one : top), null)

/** How large the step is: `large` may change how the package is used (semver: the first number, or the second one while the first is 0). `unknown`: from nowhere. */
export function stepOf(from: string | null, to: string): 'small' | 'medium' | 'large' | 'unknown' {
  const [x, y] = [from === null || isRange(from) ? null : read(from), read(to)]
  if (!x || !y) return 'unknown'
  const [a, b] = [x.numbers, y.numbers]
  if (x.epoch !== y.epoch || a[0] !== b[0] || ((a[0] ?? 0) === 0 && (a[1] ?? 0) !== (b[1] ?? 0))) return 'large'
  return (a[1] ?? 0) !== (b[1] ?? 0) ? 'medium' : 'small'
}
