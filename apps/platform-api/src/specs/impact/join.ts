/**
 * The answers of a report's repositories as one (IMP-1 step 2): what each start stands for, the code that is reached with
 * each piece once, and where that code is, for what Nexgile has on it. Pure: the same answers give the same result.
 */
import { createHash } from 'node:crypto'
import { IMPACT_LIMITS, IMPACT_RISKS, IMPACT_WAYS, type ImpactEntry, type ImpactMissingReason, type ImpactStart, type ImpactThing } from '@nexgile/platform-client'
import type { Reach, ReachedCode } from './answer.ts'
import type { PlannedStart } from './starts.ts'

/** An entry as a report keeps it: with whose it is, and a digest of what it was (`print`), so that a mark can tell whether it changed. */
export interface StoredEntry extends Omit<ImpactEntry, 'marks' | 'hold' | 'testsInCode'> {
  /** A report of before IMP-2 does not say. */
  testsInCode?: number | null
  /** The project it is in, when that is another one. */
  projectId: string | null
  gitRepositoryId: string | null
  print: string
}
export interface StoredGroup {
  total: number
  /** All of them by the project they are in, of code by its repository: what a reader may not open is counted by it. */
  by: Record<string, number>
  entries: StoredEntry[]
}
export type StoredStart = ImpactStart & { gitRepositoryId: string | null }

export interface AskedRepository {
  gitRepositoryId: string
  fullName: string
  /** The places in the report's starts of those it was asked for. */
  asked: readonly number[]
  reach: Reach | null
  url: (file: string, line: number | null, commit: string | null) => string | null
}

/** Lines that are touched, `steps` away from what changes. */
export interface Touched {
  start: number
  end: number
  steps: number
}
/** By repository, then by path. */
export type TouchedFiles = Map<string, Map<string, Touched[]>>

export const keyOf = (...identity: ReadonlyArray<string | number | null>): string => createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32)

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
/** Nearest first, then what changes a thing before what reads it, the spec's own project first, then by place and name. */
export const inOrder = (a: StoredEntry, b: StoredEntry): number =>
  a.steps - b.steps ||
  IMPACT_WAYS.indexOf(a.how) - IMPACT_WAYS.indexOf(b.how) ||
  Number(a.projectId !== null) - Number(b.projectId !== null) ||
  compare(a.repository ?? '', b.repository ?? '') ||
  compare(a.file ?? '', b.file ?? '') ||
  (a.line ?? 0) - (b.line ?? 0) ||
  compare(a.name, b.name) ||
  compare(a.key, b.key)

/** `more`: how many there are beside `entries`, by whose they are. */
export function groupOf(entries: readonly StoredEntry[], owner: (e: StoredEntry) => string, more: Readonly<Record<string, number>> = {}): StoredGroup {
  const by = { ...more }
  for (const e of entries) by[owner(e)] = (by[owner(e)] ?? 0) + 1
  return { total: Object.values(by).reduce((a, b) => a + b, 0), by, entries: [...entries].sort(inOrder).slice(0, IMPACT_LIMITS.entries) }
}

function codeEntries(repo: AskedRepository, rows: readonly ReachedCode[]): StoredEntry[] {
  // two of one name in a file (overloads) are told apart by which comes first, not by their lines, which move
  const seen = new Map<string, number>()
  const keys = new Map<ReachedCode, string>()
  for (const r of [...rows].sort((a, b) => a.line - b.line)) {
    const identity = [repo.gitRepositoryId, r.file, r.what, r.in, r.name]
    const nth = (seen.get(JSON.stringify(identity)) ?? 0) + 1
    seen.set(JSON.stringify(identity), nth)
    keys.set(r, keyOf(...identity, nth))
  }
  return rows.map((r) => ({
    key: keys.get(r)!,
    name: r.name,
    what: r.what,
    how: r.how,
    steps: r.steps,
    through: r.through,
    in: r.in,
    repository: repo.fullName,
    file: r.file,
    line: r.line,
    url: repo.url(r.file, r.line, repo.reach!.graph.commit),
    target: null,
    project: null,
    tested: null,
    testsInCode: null,
    from: r.from.flatMap((i) => (repo.asked[i] === undefined ? [] : [repo.asked[i]!])),
    projectId: null,
    gitRepositoryId: repo.gitRepositoryId,
    print: r.print,
  }))
}

const RANK: Readonly<Record<ImpactStart['state'], number>> = { found: 0, choose: 1, not_asked: 2, not_found: 3 }

function startOf(planned: PlannedStart, index: number, repositories: readonly AskedRepository[]): StoredStart {
  const { ask: _, rule, ...plan } = planned
  const named = repositories.filter((r) => r.asked.includes(index))
  const answers = named.map((repo): { repo: AskedRepository; got: Reach['starts'][number] | null; state: ImpactStart['state'] } => {
    const got = repo.reach?.starts[repo.asked.indexOf(index)]
    return got && got.state !== 'late' ? { repo, got, state: got.state } : { repo, got: null, state: 'not_asked' }
  })
  const state = answers.map((a) => a.state).sort((a, b) => RANK[a] - RANK[b])[0] ?? 'not_asked'
  const those = answers.flatMap((a) => (a.got && a.state === state ? [{ repo: a.repo, got: a.got }] : []))
  const things = those.flatMap(({ repo, got }) => (state === 'choose' ? got.matches : got.things).map((t): ImpactThing => ({ match: t.match, name: t.name, what: t.what, file: t.file, line: t.line, in: t.in, url: t.file === null ? null : repo.url(t.file, t.line, repo.reach!.graph.commit) })))
  const only = those.length === 1 ? those[0]!.repo : null
  const sum = (of: 'direct' | 'total') => those.reduce((n, { got }) => n + got[of], 0)
  return {
    ...plan,
    rule: rule && { ref: rule.ref, text: rule.text, feature: rule.feature, changed: rule.changed },
    repository: plan.repository ?? only?.fullName ?? null,
    gitRepositoryId: plan.gitRepositoryId ?? only?.gitRepositoryId ?? null,
    state,
    things: things.slice(0, IMPACT_LIMITS.things),
    column: those.find(({ got }) => got.column)?.got.column ?? null,
    direct: sum('direct'),
    total: sum('total'),
    risk: those.map(({ got }) => got.risk).sort((a, b) => IMPACT_RISKS.indexOf(b) - IMPACT_RISKS.indexOf(a))[0] ?? 'unknown',
  }
}

export interface JoinedCode {
  starts: StoredStart[]
  groups: Record<'routes' | 'jobs' | 'code' | 'tests', StoredGroup>
  touched: TouchedFiles
  missing: Array<{ reason: ImpactMissingReason; repository: string | null }>
}

const WHOLE = Number.MAX_SAFE_INTEGER

export function joinCode(planned: readonly PlannedStart[], repositories: readonly AskedRepository[]): JoinedCode {
  const starts = planned.map((p, i) => startOf(p, i, repositories))
  const touched: TouchedFiles = new Map()
  const touch = (repositoryId: string, file: string, lines: Touched) => {
    const files = touched.get(repositoryId) ?? new Map<string, Touched[]>()
    touched.set(repositoryId, files)
    const places = files.get(file)
    if (places) places.push(lines)
    else files.set(file, [lines])
  }
  // where the report starts: what the graph found there, and without a graph what is known anyway
  for (const [i, p] of planned.entries()) {
    for (const repo of repositories) {
      const got = repo.asked.includes(i) ? repo.reach?.starts[repo.asked.indexOf(i)] : undefined
      if (got?.state === 'found') for (const t of got.things) if (t.file !== null) touch(repo.gitRepositoryId, t.file, { start: t.line ?? 1, end: t.end ?? t.line ?? 1, steps: 0 })
    }
    if (p.gitRepositoryId && 'file' in p.ask && (p.origin === 'rule' || starts[i]!.state === 'not_asked')) touch(p.gitRepositoryId, p.ask.file, { start: p.lines?.from ?? 1, end: p.lines?.to ?? WHOLE, steps: 0 })
  }
  const missing: JoinedCode['missing'] = []
  for (const { gitRepositoryId, fullName, reach } of repositories) {
    if (!reach) continue
    for (const { file, ...lines } of reach.places) touch(gitRepositoryId, file, lines)
    if (reach.graph.newer) missing.push({ reason: 'newer', repository: fullName })
    if (reach.starts.some((s) => s.state === 'late')) missing.push({ reason: 'late', repository: fullName })
    if (reach.more) missing.push({ reason: 'more', repository: fullName })
  }
  const group = (name: 'routes' | 'jobs' | 'code' | 'tests'): StoredGroup => {
    const answered = repositories.filter((r) => r.reach)
    const more = Object.fromEntries(answered.map((r) => [r.gitRepositoryId, Math.max(0, r.reach!.groups[name].total - r.reach!.groups[name].entries.length)]).filter(([, n]) => n !== 0))
    return groupOf(answered.flatMap((r) => codeEntries(r, r.reach!.groups[name].entries)), (e) => e.gitRepositoryId!, more)
  }
  return { starts, groups: { routes: group('routes'), jobs: group('jobs'), code: group('code'), tests: group('tests') }, touched, missing }
}

/** The files of the report and their folders. */
export function filesTouched(touched: TouchedFiles): { files: number; modules: number } {
  let files = 0
  const folders = new Set<string>()
  for (const [repositoryId, paths] of touched) {
    files += paths.size
    for (const path of paths.keys()) folders.add(`${repositoryId}:${path.slice(0, Math.max(0, path.lastIndexOf('/')))}`)
  }
  return { files, modules: folders.size }
}

/** How near lines of a file are to what changes: `null` when the file is not touched. `inside`: they are in touched code, not only beside it. */
export function nearness(touched: TouchedFiles, repositoryId: string, path: string, lines: { from: number; to: number }): { steps: number; inside: boolean } | null {
  const places = touched.get(repositoryId)?.get(path)
  if (!places) return null
  const inside = places.filter((p) => p.start <= lines.to && p.end >= lines.from)
  const of = inside.length > 0 ? inside : places
  return { steps: of.reduce((least, p) => Math.min(least, p.steps), WHOLE), inside: inside.length > 0 }
}
