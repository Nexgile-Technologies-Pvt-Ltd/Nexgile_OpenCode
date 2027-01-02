/**
 * RPO-15: the forks of a product, one for each customer, and what each does differently than their base
 * (docs/specs/product-forks.md).
 *
 * - A project names one of its repositories the base and others forks of it (`setForks`). The agent opens a fork only when
 *   it needs it, unless somebody chose otherwise: with ten customers it would read the same product ten times.
 * - A comparison (`compareForks`) costs nothing: the worker looks at one fork after another (look.ts). A person then has read
 *   what is different, fork by fork and with the cost of each before (`startForks`, reading.ts), and may stop that: what is
 *   being read is finished.
 * - The table shows of each fork the last comparison that was finished, also while a new one goes on or after it failed.
 * - Whoever changes something holds the forks of the project (`lockForks`).
 * - Audit entries and activity hold ids, codes and counts, never a path, a name or what is different.
 */
import type { OrgTx } from '@nexgile/db'
import { FORK_LIMITS, type CompareForksBody, type ForkCell, type ForkCellDetail, type ForkPlace, type ForkRefusal, type ForkRow, type ForkSide, type ProductFork, type ProductForks, type SetForksBody, type StartForksBody } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { peopleOf } from '../parity/reads.ts'
import { estimateOf } from '../recovery/estimate.ts'
import { commitPage, filePage, folderPage, type HostedRepository } from '../repo-sync/host-pages.ts'
import { updateRepository, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import type { StoredSide } from './cells.ts'
import { said } from './events.ts'
import { queueNextLook } from './look.ts'
import { queueReading } from './reading.ts'
import { canBeSaid, isWithout, suggestedOf } from './variants.ts'
import { deleteOthers, insertComparison, lockForks, readCell, readCells, readComparison, readComparisons, readForks, readingCost, writeCell, writeComparison, writeForks, type CellRow, type ComparisonRow, type ForkRow as StoredFork } from './store.ts'

const refused = (reason: ForkRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const iso = (at: Date) => at.toISOString()

// ---- the repositories ----

interface ConnectedRow extends HostedRepository {
  id: string
  fullName: string
  provider: string
  agentReadsChosen: boolean
}

const connected = (tx: OrgTx, projectId: string) => tx.named('specs.product_forks.repositories')<ConnectedRow>`
  select c.id, r.full_name as "fullName", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl", c.agent_reads is not null as "agentReadsChosen"
  from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
  where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by (r.provider = 'import'), c.created_at, c.id`

const shown = ({ id, fullName, provider }: ConnectedRow) => ({ id, fullName, provider })

// ---- changes ----

const isActive = (c: ComparisonRow) => c.state === 'waiting' || c.state === 'looking' || c.state === 'reading'

/** Says which repository is the base and which are forks of it. What was compared of a fork that stays is kept. */
export async function setForks(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: SetForksBody): Promise<void> {
  await lockForks(tx, projectId)
  const repositories = new Map((await connected(tx, projectId)).map((r) => [r.id, r]))
  const baseId = body.baseId?.toLowerCase() ?? null
  if (baseId !== null && !repositories.has(baseId)) throw invalid('body.baseId', 'is not a repository of this project')
  const forks = body.forks.map((f) => ({ repositoryId: f.repositoryId.toLowerCase(), name: f.name }))
  const [ids, names] = [new Set<string>(), new Set<string>()]
  forks.forEach(({ repositoryId, name }, i) => {
    if (!repositories.has(repositoryId)) throw invalid(`body.forks.${i}.repositoryId`, 'is not a repository of this project')
    if (repositoryId === baseId) throw invalid(`body.forks.${i}.repositoryId`, 'is the base itself')
    if (ids.has(repositoryId)) throw invalid(`body.forks.${i}.repositoryId`, 'is there twice')
    if (names.has(name.toLowerCase())) throw invalid(`body.forks.${i}.name`, 'is the name of another fork')
    ids.add(repositoryId)
    names.add(name.toLowerCase())
  })
  const before = await readForks(tx, projectId)
  const isSame = before.length === forks.length && before.every((f, i) => f.baseId === baseId && f.repositoryId === forks[i]!.repositoryId && f.name === forks[i]!.name)
  if (isSame) return
  refuseOverwriting<Omit<SetForksBody, 'was'>>({ baseId: before[0]?.baseId ?? null, forks: before.map(({ repositoryId, name }) => ({ repositoryId, name })) }, { baseId, forks }, body.was)
  await writeForks(tx, projectId, baseId, forks, actor.userId, new Date(ctx.now()))
  for (const { repositoryId } of forks) {
    if (!before.some((f) => f.repositoryId === repositoryId) && !repositories.get(repositoryId)!.agentReadsChosen) await updateRepository(tx, ctx, actor, projectId, repositoryId, { agentReads: 'when_needed' })
  }
  // one that was looked at and is no fork any more left its place to the next
  await queueNextLook(tx, projectId, ctx.now())
  await said(tx, ctx, actor, { projectId }, 'named', { forks: forks.length })
}

const forkOf = (forks: readonly StoredFork[], id: string): StoredFork => {
  const fork = forks.find((f) => f.repositoryId === id.toLowerCase())
  if (!fork) throw new ApiError('not_found')
  return fork
}

/** Has forks compared with their base: those that are named, else all that nothing goes on with. */
export async function compareForks(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CompareForksBody): Promise<void> {
  await lockForks(tx, projectId)
  const forks = await readForks(tx, projectId)
  if (forks.length === 0) throw refused('no_forks', 'This project has no forks yet: say first which repository is the base and which are its forks.')
  const active = new Set((await readComparisons(tx, projectId)).filter(isActive).map((c) => c.repositoryId))
  const asked = body.repositoryIds ? [...new Set(body.repositoryIds)].map((id) => forkOf(forks, id)) : forks.filter((f) => !active.has(f.repositoryId))
  if (asked.length === 0 || asked.some((f) => active.has(f.repositoryId))) throw refused('fork_active', 'This fork is being compared already.')
  const at = new Date(ctx.now())
  for (const { repositoryId } of asked) await insertComparison(tx, { projectId, repositoryId, createdBy: actor.userId, at })
  await queueNextLook(tx, projectId, ctx.now())
  await said(tx, ctx, actor, { projectId }, 'asked', { forks: asked.length })
}

const toRead = (cells: readonly CellRow[]) => cells.filter((c) => c.state === 'waiting' || c.state === 'failed')
const mayStart = (compared: ComparisonRow | undefined, newest: ComparisonRow | undefined, cells: readonly CellRow[]) => compared !== undefined && newest !== undefined && !isActive(newest) && toRead(cells).length > 0

/** Has the agent read what is different in these comparisons, and again what it could not read. `ready` refuses while the project's agent has no AI connection. */
export async function startForks(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, body: StartForksBody): Promise<void> {
  await lockForks(tx, projectId)
  const all = await readComparisons(tx, projectId)
  const at = new Date(ctx.now())
  const chosen = [...new Set(body.comparisonIds.map((id) => id.toLowerCase()))].map((id) => {
    const comparison = all.find((c) => c.id === id)
    if (!comparison) throw new ApiError('not_found')
    return comparison
  })
  const cells = Map.groupBy(await readCells(tx, chosen.map((c) => c.id)), (c) => c.comparisonId)
  for (const c of chosen) {
    const of = all.filter((x) => x.repositoryId === c.repositoryId)
    if (of.find((x) => x.lookedAt !== null)?.id !== c.id || !mayStart(c, of[0], cells.get(c.id) ?? [])) throw refused('fork_state', 'Nothing of this fork waits to be read, or it is compared or read at this moment.', { state: c.state })
  }
  await ready()
  for (const c of chosen) {
    const waiting = toRead(cells.get(c.id)!)
    for (const cell of waiting) if (cell.state === 'failed') await writeCell(tx, { ...cell, state: 'waiting', agentJobId: null, error: null }, at)
    // a try after it that failed has nothing to say any more
    await deleteOthers(tx, c, true)
    await writeComparison(tx, { ...c, state: 'reading', error: null, errorSide: null, startedBy: actor.userId, startedAt: at, endedAt: null }, at)
    await said(tx, ctx, actor, c, 'started', { cells: waiting.length })
  }
  await queueReading(tx, projectId)
}

/** Ends a comparison that waits or is at work. One that never came to a table is gone; what is being read is finished. */
export async function stopFork(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  await lockForks(tx, projectId)
  const comparison = await readComparison(tx, id, projectId)
  if (!comparison) throw new ApiError('not_found')
  if (!isActive(comparison)) throw refused('fork_state', 'This fork is not being compared.', { state: comparison.state })
  const at = new Date(ctx.now())
  await writeComparison(tx, { ...comparison, state: 'stopped', error: null, errorSide: null }, at)
  await said(tx, ctx, actor, comparison, 'stopped')
  await queueNextLook(tx, projectId, ctx.now())
}

// ---- answers ----

/** What a person may do with the forks of a project. */
export interface ForkViewer {
  enabled: boolean
  mayManage: boolean
  mayCompare: boolean
  /** Whether an agent may read here at all: where the organisation uses no AI, the differences are shown and people read them. */
  hasAgent: boolean
}

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)
const filesOf = (c: Pick<CellRow, 'files'>) => Math.max(1, c.files.changed + c.files.missing + c.files.only)

export const cellJson = (c: CellRow): ForkCell => ({
  id: c.id,
  verdict: c.verdict,
  cause: c.cause,
  reason: c.reason,
  files: c.files,
  state: c.state,
  rewritten: c.state === 'done' && c.error === null && c.findings.length === 0,
  findings: c.findings.length,
  titles: c.findings.slice(0, FORK_LIMITS.titles).map((f) => f.title),
})

export async function forksJson(tx: OrgTx, projectId: string, viewer: ForkViewer): Promise<ProductForks> {
  const repositories = await connected(tx, projectId)
  const byId = new Map(repositories.map((r) => [r.id, r]))
  const forks = await readForks(tx, projectId)
  const all = Map.groupBy(await readComparisons(tx, projectId), (c) => c.repositoryId)
  const compared = forks.map((f) => all.get(f.repositoryId)?.find((c) => c.lookedAt !== null))
  const cells = Map.groupBy(await readCells(tx, compared.flatMap((c) => c?.id ?? [])), (c) => c.comparisonId)
  const names = await peopleOf(tx, forks.flatMap((f) => (all.get(f.repositoryId) ?? []).flatMap((c) => [c.createdBy, c.startedBy])))
  const person = (id: string | null) => {
    const p = names(id)
    return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
  }
  // what the forks before cost says what the next one will
  const ended = [...cells.values()].flat().filter((c) => c.state === 'done').map((c) => ({ files: filesOf(c), costUsd: readingCost(c) }))
  const may = viewer.enabled && viewer.mayCompare

  const columns = forks.map((f, i): ProductFork => {
    const repository = byId.get(f.repositoryId)!
    const newest = all.get(f.repositoryId)?.[0]
    const last = compared[i]
    const own = last ? (cells.get(last.id) ?? []) : []
    const left = toRead(own)
    const files = sum(left, filesOf)
    const { lowUsd, highUsd } = estimateOf({ spentUsd: 0, ended, left: { areas: left.length, files } })
    return {
      repository: shown(repository),
      name: f.name,
      comparison: newest ? { id: newest.id, state: newest.state, error: newest.error, side: newest.errorSide, askedBy: person(newest.createdBy), startedBy: person(newest.startedBy), createdAt: iso(newest.createdAt) } : null,
      compared: last
        ? {
            id: last.id,
            at: iso(last.lookedAt!),
            base: last.baseCommit!,
            fork: last.forkCommit!,
            history: last.history!,
            ancestor: last.ancestor ? { commit: last.ancestor, at: iso(last.ancestorAt!), url: commitPage(repository, last.ancestor) } : null,
            behind: last.behind,
            ahead: last.ahead,
            files: last.files,
            estimate: left.length > 0 && viewer.hasAgent ? { lowUsd, highUsd, items: left.length, files } : null,
            spentUsd: sum(own, (c) => c.costUsd),
          }
        : null,
      allowed: !may ? [] : newest && isActive(newest) ? ['stop'] : [...(['compare'] as const), ...(viewer.hasAgent && mayStart(last, newest, own) ? (['start'] as const) : [])],
    }
  })

  const cellsOf = (of: (c: CellRow) => boolean) => compared.map((c) => (c ? (cells.get(c.id)?.find(of) ?? null) : null))
  const row = (feature: ForkRow['feature'], area: string | null, own: Array<CellRow | null>): ForkRow => ({ feature, area, cells: own.map((c) => c && cellJson(c)) })
  const flat = [...cells.values()].flat()
  const features = arrangeFeatures(await liveFeatures(tx, projectId)).map((f) => ({ feature: { id: f.id, name: f.name ?? 'feature', title: f.title }, own: flat.some((c) => c.documentId === f.id) ? cellsOf((c) => c.documentId === f.id) : [] }))
  const isOut = (own: ReadonlyArray<CellRow | null>) => own.every((c) => c === null || c.reason === 'no_code')
  const known = features.filter((f) => f.own.length > 0)
  const areas = [...new Set(flat.flatMap((c) => c.area ?? []))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1))
  return {
    enabled: viewer.enabled,
    mayManage: viewer.mayManage,
    mayCompare: viewer.mayCompare,
    base: forks[0] ? shown(byId.get(forks[0].baseId)!) : null,
    forks: columns,
    repositories: viewer.mayManage ? repositories.map(shown) : [],
    rows: [...known.filter((f) => !isOut(f.own)).map((f) => row(f.feature, null, f.own)), ...areas.map((area) => row(null, area, cellsOf((c) => c.area === area)))],
    withoutCode: known.filter((f) => isOut(f.own)).length,
  }
}

/** The evidence of one cell, with its addresses on both hosts. */
export async function cellDetail(tx: OrgTx, principal: Principal, variantsOn: boolean, projectId: string, id: string): Promise<ForkCellDetail> {
  const cell = await readCell(tx, { id })
  const comparison = cell && (await readComparison(tx, cell.comparisonId, projectId))
  const fork = comparison && (await readForks(tx, projectId)).find((f) => f.repositoryId === comparison.repositoryId)
  if (!cell || !comparison || !fork) throw new ApiError('not_found')
  const repositories = await connected(tx, projectId)
  const sideAt = (repositoryId: string, commit: string) => {
    const repository = repositories.find((r) => r.id === repositoryId)!
    return { repository, commit, json: { fullName: repository.fullName, commit, url: commitPage(repository, commit) } }
  }
  const [base, of] = [sideAt(fork.baseId, comparison.baseCommit!), sideAt(fork.repositoryId, comparison.forkCommit!)]
  const side = ({ repository, commit }: typeof base, s: StoredSide): ForkSide => ('path' in s ? { ...s, url: filePage(repository, { ...s, commit }) } : { ...s, url: folderPage(repository, { path: s.folder, commit }) })
  let feature: ForkCellDetail['feature'] = null
  if (cell.documentId) {
    const [doc] = await tx.named('specs.product_forks.feature')<{ id: string; name: string; title: string }>`
      select id, coalesce(name, 'feature') as name, title from spec_documents where org_id = ${tx.orgId} and id = ${cell.documentId} and deleted_at is null`
    if (!doc) throw new ApiError('not_found')
    feature = doc
  }
  const { suggest, variant, status } = await suggestedOf(tx, principal, projectId, variantsOn, cell, fork.name)
  const suggestionOf = (id: string | null) => (id !== null && status.has(id) ? { id, status: status.get(id)! } : null)
  return {
    cell: cellJson(cell),
    feature,
    area: cell.area,
    name: fork.name,
    base: base.json,
    fork: of.json,
    places: cell.places.map((p): ForkPlace => ({ kind: p.kind, cause: p.cause, base: side(base, p.base), fork: side(of, p.fork) })),
    morePlaces: cell.morePlaces,
    findings: cell.findings.map((f) => ({ kind: f.kind, cause: f.cause, title: f.title, ref: f.ref, base: { text: f.base.says, code: side(base, f.base.code) }, fork: { text: f.fork.says, code: side(of, f.fork.code) }, canSuggest: canBeSaid(f), suggestion: suggestionOf(f.suggestionId) })),
    canSuggest: isWithout(cell),
    suggestion: suggestionOf(cell.suggestionId),
    suggest,
    variant,
    error: cell.error,
    jobId: cell.agentJobId,
    costUsd: cell.costUsd,
  }
}
