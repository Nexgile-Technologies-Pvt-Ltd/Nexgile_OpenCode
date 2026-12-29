/** Which releases of another package are taken: `^3.2`, `~3.2`, or `3.2.0` alone. The same meaning as in most lists of packages. */
type Numbers = readonly [major: number, minor: number, patch: number]

/** The three numbers of a release, and what makes it a draft. Null: this is no version. */
function readVersion(version: string): { numbers: Numbers; draft: string | null } | null {
  const [, major, minor, patch, draft] = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(version) ?? []
  return patch === undefined ? null : { numbers: [Number(major), Number(minor), Number(patch)], draft: draft ?? null }
}

const compareNumbers = (a: Numbers, b: Numbers): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** The end of a range: the first release that it does not take. */
function endOf(sign: string, [major, minor, patch]: Numbers, count: number): Numbers {
  if (sign === '~') return count === 1 ? [major + 1, 0, 0] : [major, minor + 1, 0]
  // before 1.0 each second number may break what was there, and before 0.1 each third one
  if (major > 0 || count === 1) return [major + 1, 0, 0]
  if (minor > 0 || count === 2) return [0, minor + 1, 0]
  return [0, 0, patch + 1]
}

/** Whether a range takes a release. A draft, such as "3.3.0-draft.1", is only taken when it is named itself. */
export function isInRange(version: string, range: string): boolean {
  const [, sign, rest = ''] = /^([\^~]?)(.+)$/.exec(range) ?? []
  if (!sign) return version === range
  const read = readVersion(version)
  if (!read || read.draft !== null) return false
  const written = rest.split('.').map(Number)
  const begin: Numbers = [written[0]!, written[1] ?? 0, written[2] ?? 0]
  return compareNumbers(read.numbers, begin) >= 0 && compareNumbers(read.numbers, endOf(sign, begin, written.length)) < 0
}

/** The first release that a range takes: `3.2.0` for `^3.2`. */
export function firstOf(range: string): string {
  const [, sign, rest = ''] = /^([\^~]?)(.+)$/.exec(range) ?? []
  return sign ? [...rest.split('.'), '0', '0'].slice(0, 3).join('.') : range
}

/** Below 0 when `a` is the older one. A draft comes before its release. */
export function compareReleases(a: string, b: string): number {
  const [one, other] = [readVersion(a), readVersion(b)]
  if (!one || !other) return a < b ? -1 : a > b ? 1 : 0
  const numbers = compareNumbers(one.numbers, other.numbers)
  if (numbers !== 0 || one.draft === other.draft) return numbers
  if (one.draft === null || other.draft === null) return one.draft === null ? 1 : -1
  return IN_NUMBERS.compare(one.draft, other.draft)
}
const IN_NUMBERS = new Intl.Collator('en', { numeric: true })

/** The range that somebody means who chooses this release on a page: it, and every later one that keeps its promises. */
export const rangeFrom = (version: string): string => (readVersion(version)?.draft === null ? `^${version}` : version)
