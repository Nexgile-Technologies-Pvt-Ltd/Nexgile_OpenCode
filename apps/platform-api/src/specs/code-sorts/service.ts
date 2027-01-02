/**
 * OLD-2: the sortings of a project's code into business and technical (docs/specs/business-or-technical.md).
 *
 * - `createSort` takes repositories, and their code is cut into pieces (read.ts): that costs nothing. A person then says
 *   what the agents may cost and starts them (`startSort`); the worker does the rest (work.ts). Stopping lets the jobs at
 *   work end; starting again goes on with what waits.
 * - A repository is in one sorting at most (409 `repository_taken`), so a piece of code has one kind.
 * - `sayKind`: what a person says of a piece counts more than any agent, before and after the agents looked at it. The answer
 *   lists the pieces that are called alike or say the same and are of another kind: the person takes them along with a
 *   second call, or leaves them. Nothing follows by itself.
 * - Whoever changes a sorting holds its row. Audit entries and activity hold ids, codes and counts, never a path or a name.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CODE_SORT_LIMITS,
  type CodeSort,
  type CodeSortAmount,
  type CodeSortDecision,
  type CodeSortPiece,
  type CodeSortPieceDetail,
  type CodeSortPieces,
  type CodeSortRefusal,
  type CodeSortRepository,
  type CodeSorts,
  type CreateCodeSortBody,
  type DecideCodeSortBody,
  type ListCodeSortPiecesQuery,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { peopleOf } from '../parity/reads.ts'
import { sortingPrice } from '../recovery/run-estimate.ts'
import { codeRepositories } from '../rule-evidence/check.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import type { CodeSortsEnv } from './env.ts'
import { estimateOf } from './estimate.ts'
import { said } from './events.ts'
import { codeOfPieces } from './kind.ts'
import { whyOf } from './pieces.ts'
import { queueRead } from './read.ts'
import {
  addressesOf,
  alikePieces,
  askAgain,
  countPieces,
  deleteSortRow,
  insertRepositories,
  insertSort,
  jobCosts,
  listSorts,
  looksLeft,
  pagePieces,
  piecesByIds,
  piecesPerRepository,
  readSort,
  repositoriesOf,
  runningJobs,
  sortWithRepository,
  writePieces,
  writeSort,
  type Counted,
  type PlacedPiece,
  type SortRow,
} from './store.ts'
import { queueWork } from './work.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = CODE_SORT_LIMITS
const refused = (reason: CodeSortRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const iso = (at: Date | null) => at?.toISOString() ?? null

export interface CodeSortsViewer {
  userId: string
  enabled: boolean
  mayRun: boolean
}

// ---- changes ----

export async function createSort(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateCodeSortBody): Promise<SortRow> {
  const connected = await projectRepositories(tx, projectId)
  const wanted = body.repositoryIds && [...new Set(body.repositoryIds.map((id) => id.toLowerCase()))]
  if (wanted?.some((id) => !connected.some((r) => r.id === id))) throw invalid('body.repositoryIds', 'holds a repository that is not connected to this project')
  if ((await listSorts(tx, projectId)).length >= L.sorts) throw refused('too_many_sorts', `A project has at most ${L.sorts} of these sortings: delete one first.`, { max: L.sorts })
  let ids = wanted
  if (!ids) {
    const free = await freeRepositories(tx, projectId)
    // a fork is described by the documents of the repository it was made from (RPO-15)
    ids = free.filter((r) => !connected.find((c) => c.id === r.id)?.forkOf).map((r) => r.id).slice(0, L.repositories)
    if (ids.length === 0) throw refused('no_repository', connected.length === 0 ? 'Connect a repository first.' : 'The code of every connected repository is sorted already.')
  }
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  await insertSort(tx, { id, projectId, createdBy: actor.userId, at })
  const rows = await insertRepositories(tx, { id, projectId }, ids, at)
  // one of them is in another sorting, maybe since this moment
  if (rows.length < ids.length) throw refused('repository_taken', 'The code of this repository is sorted already.', { sortId: await sortWithRepository(tx, ids) })
  for (const row of rows) await queueRead(tx, row, 'created')
  const sort = (await readSort(tx, id))!
  await said(tx, ctx, actor, sort, 'created', { repositories: rows.length })
  return sort
}

async function freeRepositories(tx: OrgTx, projectId: string): Promise<CodeSorts['repositories']> {
  return tx.named('specs.code_sorts.free_repositories')<{ id: string; fullName: string }>`
    select c.id, r.full_name as "fullName" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and not exists (select 1 from code_sort_repositories x where x.org_id = c.org_id and x.repository_id = c.id)
    order by ${nameOrder(tx, tx.fragment`r.full_name`)}, c.id`
}

export async function sortOf(tx: OrgTx, projectId: string, id: string, opts: { lock?: boolean } = {}): Promise<SortRow> {
  const sort = await readSort(tx, id, { projectId, ...opts })
  if (!sort) throw new ApiError('not_found')
  return sort
}

/** Pieces that wait for an agent, and those that no agent answered for: they are asked again. */
const forAgents = (counted: readonly Counted[]) => sum(counted, (c) => (c.state === 'waiting' ? c.pieces : c.unanswered))
const mayStart = (sort: SortRow, waiting: number, isBehind: boolean) => sort.state !== 'running' && (sort.state !== 'done' || waiting > 0 || isBehind)

/** Starts the agents, or goes on with them, for at most this much money in all. `ready` refuses while the project's agent has no AI connection. */
export async function startSort(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, id: string, budgetUsd: number): Promise<SortRow> {
  const sort = await sortOf(tx, projectId, id, { lock: true })
  const repositories = await repositoriesOf(tx, [id])
  if (repositories.length === 0) throw refused('no_repository', 'The repositories of this sorting are not connected any more.')
  const waiting = forAgents(await countPieces(tx, [id]))
  if (!mayStart(sort, waiting, repositories.some((r) => r.state !== 'read'))) {
    throw refused('sort_state', sort.state === 'running' ? 'The code is being sorted already.' : 'Every piece of code is sorted, or waits for a person.', { state: sort.state })
  }
  if (budgetUsd <= sort.spentUsd) throw invalid('body.budgetUsd', `must be more than the ${sort.spentUsd.toFixed(2)} US dollars that were spent`)
  await ready()
  const at = new Date(ctx.now())
  const next: SortRow = { ...sort, state: 'running', pause: null, error: null, budgetUsd, failures: 0, startedBy: actor.userId, startedAt: sort.startedAt ?? at, endedAt: null }
  await writeSort(tx, next, at)
  await askAgain(tx, id)
  // also what changed while nobody looked: a repository that could not be read, or a push while the switch was off
  for (const r of repositories) await queueRead(tx, r.id, `start:${Bun.randomUUIDv7()}`)
  await queueWork(tx, id)
  await said(tx, ctx, actor, sort, sort.startedAt === null ? 'started' : 'continued', { pieces: waiting })
  return next
}

/** Starts no more agents; those at work end, and what they say counts. */
export async function stopSort(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<SortRow> {
  const sort = await sortOf(tx, projectId, id, { lock: true })
  if (sort.state !== 'running' && sort.state !== 'paused') throw refused('sort_state', 'No code is being sorted.', { state: sort.state })
  const next: SortRow = { ...sort, state: 'stopped', pause: null, error: null }
  await writeSort(tx, next, new Date(ctx.now()))
  await said(tx, ctx, actor, sort, 'stopped')
  return next
}

/** Takes the sorting away with everything it knows, also what people decided. */
export async function deleteSort(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  const sort = await sortOf(tx, projectId, id, { lock: true })
  if (!mayDelete(sort, (await runningJobs(tx, id)).length)) throw refused('sort_state', 'Stop the sorting first, and let the agents at work end.', { state: sort.state })
  await deleteSortRow(tx, id)
  await said(tx, ctx, actor, sort, 'deleted')
}
const mayDelete = (sort: SortRow, running: number) => sort.state !== 'running' && running === 0

/**
 * A person says what these pieces are. Those that are gone meanwhile are left out; without any left it is 404. What a colleague decided after
 * the person looked (`seen`) stays, and is answered as it is.
 */
export async function sayKind(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string, { kind, pieceIds, seen }: DecideCodeSortBody): Promise<CodeSortDecision> {
  const sort = await sortOf(tx, projectId, id, { lock: true })
  const pieces = await piecesByIds(tx, id, [...new Set(pieceIds.map((p) => p.toLowerCase()))])
  if (pieces.length === 0) throw new ApiError('not_found', 'These pieces of code are not there any more: read the list again.')
  const at = new Date(ctx.now())
  // saying the same again changes nothing, and keeps who said it first
  const since = seen === undefined ? null : seen === null ? 0 : Date.parse(seen)
  const isUnseen = (p: PlacedPiece) => since !== null && p.decidedBy !== actor.userId && (p.decidedAt?.getTime() ?? 0) > since
  const news = pieces.filter((p) => p.settledBy !== 'person' || (p.kind !== kind && !isUnseen(p)))
  const after = new Map(news.map((p): [string, PlacedPiece] => [p.id, { ...p, state: 'settled', kind, settledBy: 'person', decidedBy: actor.userId, decidedAt: at }]))
  await writePieces(tx, { sortId: id, projectId }, [...after.values()], at)
  if (news.length > 0) {
    await said(tx, ctx, actor, sort, 'decided', { pieces: news.length, kind })
    // the last one that an agent was to look at may be decided now
    await queueWork(tx, id)
  }
  const ofKind = pieces.filter((p) => after.has(p.id) || p.kind === kind)
  const alike = ofKind.length > 0 ? await alikePieces(tx, id, ofKind, kind) : { total: 0, pieces: [] }
  const shown = await piecesJson(tx, [...pieces.map((p) => after.get(p.id) ?? p), ...alike.pieces])
  return { decided: shown.slice(0, pieces.length), alike: { total: alike.total, pieces: shown.slice(pieces.length) } }
}

// ---- answers ----

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)
const amount = (rows: readonly Counted[]): CodeSortAmount => ({ pieces: sum(rows, (r) => r.pieces), lines: sum(rows, (r) => r.lines) })
const percent = (n: number, of: number) => (of === 0 ? 0 : Math.round((1_000 * n) / of) / 10)

/** The numbers of a sorting from its counted pieces. Pure. */
export function numbersOf(counted: readonly Counted[]): Pick<CodeSort, 'all' | 'kinds' | 'settledBy' | 'waiting' | 'person' | 'businessShare'> {
  const settled = counted.filter((c) => c.state === 'settled')
  const kind = (k: Counted['kind']) => amount(settled.filter((c) => c.kind === k))
  const by = (who: Counted['settledBy']) => amount(settled.filter((c) => c.settledBy === who))
  const all = amount(settled)
  const about = amount(settled.filter((c) => c.kind !== 'technical'))
  return {
    all: amount(counted),
    kinds: { business: kind('business'), technical: kind('technical'), mixed: kind('mixed') },
    settledBy: { two: by('two'), three: by('three'), person: by('person') },
    waiting: amount(counted.filter((c) => c.state === 'waiting')),
    person: amount(counted.filter((c) => c.state === 'person')),
    businessShare: all.pieces === 0 ? null : { lines: percent(about.lines, all.lines), pieces: percent(about.pieces, all.pieces) },
  }
}

async function sortsJson(tx: OrgTx, sorts: readonly SortRow[], viewer: CodeSortsViewer): Promise<CodeSort[]> {
  const ids = sorts.map((s) => s.id)
  const repositories = Map.groupBy(await repositoriesOf(tx, ids), (r) => r.sortId)
  const counted = Map.groupBy(await countPieces(tx, ids), (c) => c.sortId)
  const pieces = await piecesPerRepository(tx, ids)
  const people = await peopleOf(tx, sorts.flatMap((s) => [s.createdBy, s.startedBy]))
  const person = personOf(people)
  const may = viewer.enabled && viewer.mayRun
  const out: CodeSort[] = []
  for (const sort of sorts) {
    const mine = repositories.get(sort.id) ?? []
    const numbers = numbersOf(counted.get(sort.id) ?? [])
    const running = may ? (await runningJobs(tx, sort.id)).length : 0
    out.push({
      id: sort.id,
      state: sort.state,
      pause: sort.pause,
      error: sort.pause === null ? null : sort.error,
      budgetUsd: sort.budgetUsd,
      spentUsd: sort.spentUsd,
      createdAt: sort.createdAt.toISOString(),
      createdBy: person(sort.createdBy),
      startedAt: iso(sort.startedAt),
      startedBy: person(sort.startedBy),
      endedAt: iso(sort.endedAt),
      repositories: mine.map(
        (r): CodeSortRepository => ({ id: r.repositoryId, fullName: r.fullName, state: r.state, error: r.error, commitSha: r.commitSha, files: r.files, unreadable: r.unreadable, truncated: r.truncated, unknown: r.unknown, pieces: pieces.get(r.id) ?? 0, readAt: iso(r.readAt) }),
      ),
      ...numbers,
      estimate: numbers.waiting.pieces === 0 ? null : estimateOf(await looksLeft(tx, sort.id), await jobCosts(tx, sort.id), await sortingPrice(tx, sort.projectId)),
      allowed: !may
        ? []
        : [
            ...(mine.length > 0 && mayStart(sort, forAgents(counted.get(sort.id) ?? []), mine.some((r) => r.state !== 'read')) ? (['start'] as const) : []),
            ...(sort.state === 'running' || sort.state === 'paused' ? (['stop'] as const) : []),
            ...(numbers.all.pieces > 0 ? (['decide'] as const) : []),
            ...(mayDelete(sort, running) ? (['delete'] as const) : []),
          ],
    })
  }
  return out
}

export const sortJson = async (tx: OrgTx, sort: SortRow, viewer: CodeSortsViewer): Promise<CodeSort> => (await sortsJson(tx, [sort], viewer))[0]!

export async function sortsOfProject(tx: OrgTx, projectId: string, viewer: CodeSortsViewer): Promise<CodeSorts> {
  return { sorts: await sortsJson(tx, await listSorts(tx, projectId), viewer), repositories: await freeRepositories(tx, projectId), enabled: viewer.enabled, mayRun: viewer.enabled && viewer.mayRun }
}

type PersonOf = Awaited<ReturnType<typeof peopleOf>>
const personOf = (people: PersonOf) => (id: string | null) => {
  const p = people(id)
  return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
}

async function piecesJson(tx: OrgTx, pieces: readonly PlacedPiece[]): Promise<CodeSortPiece[]> {
  const addresses = await addressesOf(tx, pieces.map((p) => p.repositoryId))
  const person = personOf(await peopleOf(tx, pieces.map((p) => p.decidedBy)))
  return pieces.map((p) => ({
    id: p.id,
    repositoryId: p.repositoryId,
    path: p.path,
    name: p.name,
    what: p.unit,
    part: p.partOf === null ? null : { nth: p.partNth!, of: p.partOf },
    lineFrom: p.lineFrom,
    lineTo: p.lineTo,
    codeLines: p.codeLines,
    commitSha: p.commitSha,
    url: codeLinesUrl(addresses.get(p.repositoryId) ?? { provider: null, htmlUrl: null }, { path: p.path, lineFrom: p.lineFrom, lineTo: p.lineTo, commit: p.commitSha }),
    state: p.state,
    kind: p.kind,
    why: whyOf(p),
    settledBy: p.settledBy,
    decidedBy: person(p.decidedBy),
    decidedAt: iso(p.decidedAt),
    looks: { first: p.first, second: p.second, third: p.third },
  }))
}

/** The place after which a page goes on. */
const cursorOf = (p: PlacedPiece) => Buffer.from(JSON.stringify([p.repositoryId, p.path, p.ordinal])).toString('base64url')
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
function placeOf(cursor: string): { repository: string; path: string; ordinal: number } {
  let place: unknown
  try {
    place = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    place = null
  }
  const [repository, path, ordinal] = Array.isArray(place) ? (place as unknown[]) : []
  if (typeof repository !== 'string' || !UUID.test(repository) || typeof path !== 'string' || path.includes('\0') || !Number.isSafeInteger(ordinal) || Math.abs(ordinal as number) > 2 ** 31 - 1) throw invalid('query.cursor', 'is not one of this list')
  return { repository, path, ordinal: ordinal as number }
}

export async function piecesPage(tx: OrgTx, sort: SortRow, query: ListCodeSortPiecesQuery): Promise<CodeSortPieces> {
  const rows = await pagePieces(tx, sort.id, { ...query, after: query.cursor === undefined ? null : placeOf(query.cursor) })
  const page = rows.slice(0, L.page)
  return { pieces: await piecesJson(tx, page), nextCursor: rows.length > page.length ? cursorOf(page.at(-1)!) : null }
}

/** One piece with its code, read from the host now. The host is asked outside of a transaction. */
export async function pieceWithCode(env: CodeSortsEnv, o: { orgId: string; projectId: string; sortId: string; pieceId: string; userId: string }): Promise<CodeSortPieceDetail> {
  const { orgId, projectId } = o
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const sort = await sortOf(tx, projectId, o.sortId)
      const [piece] = await piecesByIds(tx, sort.id, [o.pieceId])
      if (!piece) throw new ApiError('not_found')
      return { piece, shown: (await piecesJson(tx, [piece]))[0]!, repositories: await codeRepositories(tx, projectId) }
    },
    { userId: o.userId, name: 'specs.code_sorts.piece' },
  )
  const { piece, shown, repositories } = found
  const without = (codeError: 'not_yours' | 'host'): CodeSortPieceDetail => ({ piece: shown, code: null, codeError })
  const git = repositories.find((r) => r.id === piece.repositoryId)?.gitRepositoryId
  if (env.evidence.access && git && (await repositoryNotRead(env.evidence.access, { orgId, userId: o.userId, repositoryId: git }))) return without('not_yours')
  try {
    const code = (await codeOfPieces(env, orgId, repositories, [piece])).get(piece.id)
    return code === undefined ? without('host') : { piece: shown, code, codeError: null }
  } catch (err) {
    env.logger.warn('Code to sort: the code of a piece could not be shown', { event: 'specs.code_sorts.code_failed', piece_id: piece.id, github_status: hostFailureOf(err)?.status ?? null })
    return without('host')
  }
}
