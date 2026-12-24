/**
 * DBR-8 (#1019): code that is probably never used, as an agent reads it (`get_code_coverage` with `unused`): the files that a run of
 * reverse engineering leaves out, what stays in it although nothing seems to use it, and what a person is asked about.
 *
 * What is known comes from the last look at each repository. Where there is none, or one of more than a day ago, the project's agent
 * machine is asked anew for a person who may edit the documents, as the page in the web app does; it is never woken for it. Names
 * come from the repositories: each stands in a code span.
 */
import type { SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { codeSpan } from '../../mcp/tools/code-span.ts'
import type { ConnectedCode, NotAnswered } from '../code-uses/machine.ts'
import type { LookDeps } from './ask.ts'
import { filesLeftOut, type Classified } from './classify.ts'
import { knownCode, look, type KnownCode } from './service.ts'

export type UnusedForAgent = NonNullable<SpecsMcpToolOutput<'get_code_coverage'>['unused']>
type OfRepository = UnusedForAgent['repositories'][number]

const DAY_MS = 24 * 3_600_000
/** Below this a look is not begun: the machine would be cut off. */
const LOOK_LEAST_MS = 3_000
const LISTED = SPECS_MCP_LIMITS.unusedCode

const nameOf = ({ thing }: Classified) => (thing.in === null ? thing.name : `${thing.in}.${thing.name}`)
const placeOf = (of: Classified) => ({ name: nameOf(of), path: of.thing.file, line: of.thing.line })
const byPath = (a: { path: string; line?: number }, b: { path: string; line?: number }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : (a.line ?? 0) - (b.line ?? 0))

/** The period that says least of them: when that is long enough, so are the others. */
const shortestOf = (list: readonly Classified[]): OfRepository['period'] =>
  list.map((of) => of.notSeen!).sort((a, b) => Date.parse(a.to) - Date.parse(a.from) - (Date.parse(b.to) - Date.parse(b.from)))[0] ?? null

/** What is known of one repository. Pure. */
export function repositoryForAgent(repository: string, { look: { commit, lookedAt }, lists, all }: Pick<KnownCode, 'lists' | 'all'> & { look: Pick<KnownCode['look'], 'commit' | 'lookedAt'> }): OfRepository {
  const files = filesLeftOut(all).map(({ file, lines, names }) => ({ path: file, lines, names })).sort(byPath)
  const unused = all.filter((of) => of.class === 'probably_unused' && !of.isKept)
  const inFilesThatStay = unused.filter((of) => !of.leftOut)
  const parts = inFilesThatStay.map(placeOf).sort(byPath)
  const unconfirmed = all.filter((of) => of.class === 'candidate' && !of.isKept).map(placeOf).sort(byPath)
  return {
    repository,
    state: 'known',
    commit,
    lookedAt: lookedAt.toISOString(),
    lists: lists.length,
    period: shortestOf(all.filter((of) => of.leftOut)),
    files: files.slice(0, LISTED).map((f) => ({ ...f, names: f.names.slice(0, SPECS_MCP_LIMITS.unusedCodeNames) })),
    filesTotal: files.length,
    linesTotal: files.reduce((sum, f) => sum + f.lines, 0),
    parts: parts.slice(0, LISTED),
    partsTotal: parts.length,
    partsPeriod: shortestOf(inFilesThatStay),
    unconfirmed: unconfirmed.slice(0, LISTED),
    unconfirmedTotal: unconfirmed.length,
    kept: all.filter((of) => of.isKept).length,
  }
}

const notKnown = (repository: string, state: Exclude<OfRepository['state'], 'known'>): OfRepository => ({
  repository, state, commit: null, lookedAt: null, lists: 0, period: null, files: [], filesTotal: 0, linesTotal: 0, parts: [], partsTotal: 0, partsPeriod: null, unconfirmed: [], unconfirmedTotal: 0, kept: 0,
})

/** `repositories`: those that the person may read. `until`: when the last look must have answered. */
export async function unusedForAgent(
  deps: LookDeps & { now: () => number },
  of: { orgId: string; projectId: string; userId: string },
  repositories: ReadonlyArray<ConnectedCode & { connectionId: string }>,
  opts: { url: string; mayLook: boolean; until: number },
): Promise<UnusedForAgent> {
  const out: OfRepository[] = []
  for (const repo of repositories) {
    const read = () => deps.db.withOrg(of.orgId, (tx) => knownCode(tx, of.projectId, repo.connectionId), { userId: of.userId, name: 'specs.unused_code.agent' })
    let known = await read()
    let state: Exclude<OfRepository['state'], 'known'> = 'not_looked'
    const timeoutMs = Math.floor(opts.until - performance.now())
    if (opts.mayLook && timeoutMs >= LOOK_LEAST_MS && (!known || deps.now() - known.look.lookedAt.getTime() > DAY_MS)) {
      const looked = await look(deps, of, repo, { timeoutMs })
      if (looked.state === 'answered') known = await read()
      else state = looked.state
    }
    out.push(known ? repositoryForAgent(repo.fullName, known) : notKnown(repo.fullName, state))
  }
  return { url: opts.url, repositories: out }
}

const WHY_NOT: Record<Exclude<OfRepository['state'], 'known'>, string> = {
  not_looked: 'nobody looked for such code yet: a person who may edit the documents does it on the page',
  asleep: "the project's agent machine is not running, so the code was not searched",
  not_fetched: "the project's agent machine does not have this repository yet: ask again in some minutes",
  looking: 'the code is still being looked through: ask again in a minute',
  starting: "the project's agent machine is starting: ask again in a minute",
  building: 'the code graph of this repository is being built: ask again in some minutes',
  no_graph: 'this repository has no code graph, so it is not known',
  unavailable: 'the code graph did not answer: ask once more, and go on without it if it does not answer again',
}

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const places = (list: OfRepository['parts'], total: number) => `${list.map((p) => `${codeSpan(p.name)} (${codeSpan(`${p.path}:${p.line}`)})`).join(', ')}${total > list.length ? `, and ${total - list.length} more on the page` : ''}`

const SHORT = (say: string) => `Those days are less than 13 months: what runs once a year may be missing in them. ${say}`

function repositoryLines(r: OfRepository): string[] {
  if (r.state !== 'known') return [`- ${r.repository}: ${WHY_NOT[r.state]}.`]
  const head = `- ${r.repository}, looked at on ${r.lookedAt!.slice(0, 10)}:`
  const lines: string[] = []
  if (r.filesTotal > 0) {
    lines.push(`  Leave out of the run ${counted(r.filesTotal, 'file')} with ${counted(r.linesTotal, 'line')}: nothing in the code uses what is in them, and production did not see it from ${r.period!.from} to ${r.period!.to}.`)
    lines.push(...r.files.map((f) => `  - ${codeSpan(f.path)} (${counted(f.lines, 'line')}): ${f.names.map(codeSpan).join(', ')}`))
    if (r.filesTotal > r.files.length) lines.push(`  - And ${r.filesTotal - r.files.length} more on the page.`)
  }
  if (r.period?.short) lines.push(`  ${SHORT('Say so with the list.')}`)
  if (r.partsTotal > 0) {
    lines.push(`  Probably never used as well, in files that stay in the run since other code in them is used; write nothing of it: ${places(r.parts, r.partsTotal)}. Production did not see it from ${r.partsPeriod!.from} to ${r.partsPeriod!.to}.`)
    if (r.partsPeriod!.short) lines.push(`  ${SHORT('Say so when you name it.')}`)
  }
  if (r.unconfirmedTotal > 0) lines.push(`  Not confirmed, so it stays in the run: nothing in the code uses it, and ${r.lists === 0 ? 'nobody imported what production called' : 'no list of production says anything of it'}. Mark what you write of it, and ask whether it still runs: ${places(r.unconfirmed, r.unconfirmedTotal)}.`)
  if (r.kept > 0) lines.push(`  A person put ${counted(r.kept, 'piece')} of code back: read ${r.kept === 1 ? 'it' : 'them'} like any other.`)
  return lines.length === 0 ? [`${head} nothing.`] : [head, ...lines]
}

export const unusedText = ({ url, repositories }: UnusedForAgent): string => [`Code that is probably never used (a person puts code back, and imports what production called, on this page: ${url}):`, ...repositories.flatMap(repositoryLines)].join('\n')
