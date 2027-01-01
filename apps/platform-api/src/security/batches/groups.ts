/**
 * What one pull request can repair together (SCN-3): the packages of a repository that are raised by a small step, one package that needs a large one, or one
 * kind of mistake in many files. Pure: what is open goes in, groups with their pull requests come out, the same ones for the same findings.
 *
 * - A package is raised to the smallest version that repairs all of its findings. For one that says no such version nothing can be raised: it is named apart.
 * - A step that may change how a package is used (`large`) stands alone in its pull request, so that the others do not wait for it.
 * - What the searches for speed, unused code, tests and barriers found (SCN-5) comes in small pull requests: a person reads each of them against its numbers.
 * - The worst come first, and nobody has to take all: from a severity on, and no more pull requests than somebody wants.
 */
import { CODE_FINDING_LIMITS, FINDING_SOURCE_LIMITS, type CodeFindingSeverity, type CodeFindingSourceKind } from '@nexgile/platform-client'
import { isQualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { compareVersions, highest, isRange, stepOf } from '../sources/versions.ts'

export const GROUP_LIMITS = { packagesPerPullRequest: 30, filesPerPullRequest: 30, findingsPerPullRequest: 100, atLeast: 2 } as const
/** The same mistake is repaired in one way in many files. A slow place, a missing test or a barrier is a change of its own. */
export const SMALL_LIMITS = { filesPerPullRequest: FINDING_SOURCE_LIMITS.smallFiles, findingsPerPullRequest: CODE_FINDING_LIMITS.perSmallRepair } as const
export const RANK: Record<CodeFindingSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 }

export interface SeenBy {
  kind: CodeFindingSourceKind
  name: string
  entries: number
}
export interface Groupable {
  id: string
  version: number
  repository: { id: string; fullName: string }
  area: string
  kind: string
  groupKey: string
  /** The rule of a source, for what has no kind that we know. */
  rule: string | null
  severity: CodeFindingSeverity
  path: string | null
  dependency: { ecosystem: string; name: string; version: string } | null
  /** Versions without this weakness, as the sources say them. */
  fixes: readonly string[]
  /** Its numbers: `CVE-2026-1234`, `GHSA-…`. */
  advisories?: readonly string[]
  seenBy: readonly SeenBy[]
}

export interface GroupPackage {
  ecosystem: string
  name: string
  from: string[]
  to: string | null
  step: 'small' | 'medium' | 'large' | 'unknown'
  repository: Groupable['repository']
  files: string[]
  findings: Groupable[]
  worst: CodeFindingSeverity
}
export interface Piece {
  repository: Groupable['repository']
  packages: GroupPackage[]
  findings: Groupable[]
  worst: CodeFindingSeverity
}
export interface Group {
  key: string
  what: 'packages' | 'rule'
  area: string | null
  kind: string | null
  rule: string | null
  pieces: Piece[]
  findings: Groupable[]
  worst: CodeFindingSeverity
}

const worstOf = (findings: ReadonlyArray<Pick<Groupable, 'severity'>>): CodeFindingSeverity => findings.reduce<CodeFindingSeverity>((worst, { severity }) => (RANK[severity] < RANK[worst] ? severity : worst), 'low')
/** The worst first, then whatever repairs more, then by name: the same order each time. */
const byWeight = <T extends { worst: CodeFindingSeverity; findings: readonly unknown[] }>(name: (one: T) => string) => (a: T, b: T) =>
  RANK[a.worst] - RANK[b.worst] || b.findings.length - a.findings.length || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)
const inOrder = (words: Iterable<string>): string[] => [...new Set(words)].sort((a, b) => compareVersions(a, b) ?? (a < b ? -1 : 1))

function packagesOf(rows: readonly Groupable[]): { raised: GroupPackage[]; noFix: GroupPackage[] } {
  const [raised, noFix]: [GroupPackage[], GroupPackage[]] = [[], []]
  for (const of of Map.groupBy(rows, ({ repository, dependency }) => [repository.id, dependency!.ecosystem, dependency!.name].join('\0')).values()) {
    const { repository, dependency } = of[0]!
    const { ecosystem, name } = dependency!
    const whole = (findings: Groupable[], to: string | null): GroupPackage => {
      const said = inOrder(findings.map((one) => one.dependency!.version))
      // a scanner that knows the version says more than one that knows only which ones are weak
      const from = said.some((one) => !isRange(one)) ? said.filter((one) => !isRange(one)) : said
      return { ecosystem, name, from: from.slice(0, 20), to, step: to === null ? 'unknown' : stepOf(from[0] ?? null, to), repository, files: [...new Set(findings.flatMap(({ path }) => (path ? [path] : [])))].sort().slice(0, 20), findings, worst: worstOf(findings) }
    }
    const [can, cannot] = [of.filter(({ fixes }) => fixes.length > 0), of.filter(({ fixes }) => fixes.length === 0)]
    if (can.length > 0) raised.push(whole(can, highest(can.flatMap(({ fixes }) => fixes))))
    if (cannot.length > 0) noFix.push(whole(cannot, null))
  }
  return { raised, noFix }
}

function parts<T>(all: readonly T[], isFull: (part: readonly T[], next: T) => boolean): T[][] {
  const found: T[][] = []
  for (const one of all) {
    const last = found.at(-1)
    if (last && !isFull(last, one)) last.push(one)
    else found.push([one])
  }
  return found
}
const count = (packages: readonly GroupPackage[]): number => packages.reduce((n, one) => n + one.findings.length, 0)

function raises(raised: readonly GroupPackage[]): Piece[] {
  const pieceOf = (packages: GroupPackage[]): Piece => ({ repository: packages[0]!.repository, packages, findings: packages.flatMap((one) => one.findings), worst: worstOf(packages.flatMap((one) => one.findings)) })
  const pieces: Piece[] = []
  for (const of of Map.groupBy(raised, ({ repository }) => repository.id).values()) {
    const sorted = of.toSorted(byWeight((one) => `${one.ecosystem}:${one.name}`))
    pieces.push(
      ...parts(sorted.filter(({ step }) => step !== 'large'), (part, next) => part.length >= GROUP_LIMITS.packagesPerPullRequest || count(part) + next.findings.length > GROUP_LIMITS.findingsPerPullRequest).map(pieceOf),
      ...sorted.filter(({ step }) => step === 'large').map((one) => pieceOf([one])),
    )
  }
  return pieces
}

/** One kind of mistake in a repository: file by file, so that two pull requests do not change the same one. */
function repairsOf(rows: readonly Groupable[]): Piece[] {
  const most = isQualityArea(rows[0]!.area) ? SMALL_LIMITS : GROUP_LIMITS
  return [...Map.groupBy(rows, ({ repository }) => repository.id).values()].flatMap((of) => {
    const files = [...Map.groupBy(of, ({ path }) => path ?? '').entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, findings]) => findings)
    return parts(files, (part, next) => part.length >= most.filesPerPullRequest || part.flat().length + next.length > most.findingsPerPullRequest).map((part) => ({ repository: of[0]!.repository, packages: [], findings: part.flat(), worst: worstOf(part.flat()) }))
  })
}

export interface Chosen {
  from: CodeFindingSeverity
  /** Pull requests of one group. */
  most: number
}

export function groupsOf(open: readonly Groupable[], { from, most }: Chosen): { groups: Group[]; noFix: GroupPackage[] } {
  const wanted = open.filter(({ severity }) => RANK[severity] <= RANK[from])
  const { raised, noFix } = packagesOf(wanted.filter(({ dependency }) => dependency !== null))
  const groupOf = (about: Pick<Group, 'key' | 'what' | 'area' | 'kind' | 'rule'>, all: readonly Piece[]): Group => {
    const pieces = all.toSorted(byWeight((one) => `${one.repository.fullName}:${one.packages[0]?.name ?? one.findings[0]?.path ?? ''}`)).slice(0, most)
    const findings = pieces.flatMap((one) => one.findings)
    return { ...about, pieces, findings, worst: worstOf(findings) }
  }
  const groups: Group[] = raised.length > 0 ? [groupOf({ key: 'packages', what: 'packages', area: null, kind: null, rule: null }, raises(raised))] : []
  const rules: Group[] = []
  for (const [key, of] of Map.groupBy(wanted.filter(({ dependency }) => dependency === null), ({ groupKey }) => groupKey)) {
    if (of.length < GROUP_LIMITS.atLeast) continue
    rules.push(groupOf({ key, what: 'rule', area: of[0]!.area, kind: of[0]!.kind, rule: of[0]!.kind === 'other' ? of[0]!.rule : null }, repairsOf(of)))
  }
  return { groups: [...groups, ...rules.sort(byWeight((one) => one.key))], noFix: noFix.sort(byWeight((one) => `${one.repository.fullName}:${one.name}`)) }
}

/**
 * One package of many repositories (SCN-4): a pull request for each of them, whatever step it is, and also where nobody knows a version without the weakness. The
 * worst come first, then by name.
 */
export function groupOfPackage(key: string, rows: readonly Groupable[]): Group {
  const { raised, noFix } = packagesOf(rows)
  const pieces = [...Map.groupBy([...raised, ...noFix], ({ repository }) => repository.id).values()].map((packages): Piece => {
    const findings = packages.flatMap((one) => one.findings).slice(0, MOST_FINDINGS)
    return { repository: packages[0]!.repository, packages, findings, worst: worstOf(findings) }
  }).sort(byWeight((one) => one.repository.fullName)).slice(0, FINDING_SOURCE_LIMITS.repositoriesAtOnce)
  const findings = pieces.flatMap((one) => one.findings)
  return { key, what: 'packages', area: null, kind: null, rule: null, pieces, findings, worst: worstOf(findings) }
}
/** What the table of pull requests takes for one. */
const MOST_FINDINGS = 500

/** What is closed, by the name of whoever found it, the most first. */
export function closesOf(findings: readonly Groupable[]): SeenBy[] {
  const by = new Map<string, SeenBy>()
  for (const { kind, name, entries } of findings.flatMap(({ seenBy }) => seenBy)) {
    const key = `${kind}:${name}`
    by.set(key, { kind, name, entries: (by.get(key)?.entries ?? 0) + entries })
  }
  return [...by.values()].sort((a, b) => b.entries - a.entries || (a.name < b.name ? -1 : 1))
}
