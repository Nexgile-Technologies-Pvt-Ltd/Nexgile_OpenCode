/** What people and programs do with the searches of a repository (SCN-2): start, stop, go on, and say when it is searched by itself. */
import type { OrgTx } from '@nexgile/db'
import { CODE_SEARCH_LIMITS, CODE_SEARCHES, type CodeAmount, type CodeSearchKind, type CodeSearchScope, type CodeSearchSettings, type CodeSearchTrigger, type RepositoryCodeSearches, type SetCodeSearchSettingsBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { nextNight } from '../../environments/times.ts'
import { defaultConnectionFacts, readAiPolicy } from '../../modules/ai-settings/service.ts'
import { runnerProviderNotConfigured } from '../../modules/runners/errors.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'
import { decideReadiness } from '../../specs/agent-jobs/readiness.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import { byWhom } from '../findings/take.ts'
import type { FindingActor } from '../findings/types.ts'
import type { SearchEnv } from './env.ts'
import { SEARCH_ACTOR, standStill } from './finish.ts'
import { profileOf, readsParts } from './profiles.ts'
import { enqueueRun, insertSearch, lastCompleted, lockRepositorySearches, newestSearch, openSearch, readSearch, repositoryRow, type SearchRow, settingsOf, type SettingsRow } from './store.ts'
import { canGoOn, coverageOf, type Looker, numbersOf, searchJson } from './view.ts'

/** Who asks. For what begins by itself: nobody, as the platform. */
export const BY_ITSELF: FindingActor = { userId: null, audit: SEARCH_ACTOR }

export interface StartInput {
  repositoryId: string
  search: CodeSearchKind
  scope: CodeSearchScope
  /** Null: the default branch. */
  branch: string | null
  limitUsd: number
  trigger: CodeSearchTrigger
  estimateUsd: number | null
}

/** The repository, connected and with a branch to read. */
export async function searchedRepository(tx: OrgTx, repositoryId: string): Promise<RepositoryRow> {
  const repository = await repositoryRow(tx, repositoryId)
  if (!repository || repository.isRemoved) throw new ApiError('not_found', 'The repository was not found.')
  return repository
}

/** Why no search can begin, or null. */
export async function notReady(env: Pick<SearchEnv, 'hasRunners'>, tx: OrgTx, repository: Pick<RepositoryRow, 'defaultBranch'>): Promise<RepositoryCodeSearches['notReady']> {
  if (!env.hasRunners(tx.orgId)) return 'no_runners'
  const { usesAi } = await readAiPolicy(tx)
  // the workspace is not there before the first search, so a connection that is shared with some workspaces only does not reach it
  const connection = usesAi ? await defaultConnectionFacts(tx, null) : null
  if (!decideReadiness({ flagOn: true, connection }, false).ready) return 'no_ai_connection'
  return repository.defaultBranch === null ? 'no_branch' : null
}

/** Starts a search, or gives the open one when it is the same: a button that is pressed twice, and two people at the same moment, start one. */
export async function startSearch(env: SearchEnv, tx: OrgTx, actor: FindingActor, input: StartInput): Promise<{ id: string; isNew: boolean }> {
  const at = new Date(env.now())
  await lockRepositorySearches(tx, input.repositoryId)
  const repository = await searchedRepository(tx, input.repositoryId)
  const branch = input.branch ?? repository.defaultBranch
  const why = await notReady(env, tx, { defaultBranch: branch })
  if (why === 'no_runners') throw runnerProviderNotConfigured()
  if (why === 'no_ai_connection') throw new ApiError('conflict', 'The organization has no shared AI connection that works. An Owner or Admin sets it up under Settings, AI.', { details: { reason: why } })
  if (why || branch === null) throw new ApiError('conflict', 'The repository has no branch to search yet.', { details: { reason: 'no_branch' } })
  if (input.search === 'unused_code') {
    if (!env.hasCodeGraph(tx.orgId)) throw new ApiError('conflict', 'Code that nobody uses is found with the code graph, which is switched off for this organization.', { details: { reason: 'no_code_graph' } })
    // the graph is made of the default branch
    if (branch !== repository.defaultBranch) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.branch', message: 'must be the default branch for this search' }] })
  }
  await requireBudget(tx, { userId: actor.userId, work: 'scan' })
  // that search always knows all of the code
  const asked = readsParts(profileOf(input.search)) ? input.scope : 'all'
  const open = await openSearch(tx, input.repositoryId, input.search)
  if (open) {
    if (open.branch === branch && open.scope === asked && open.status !== 'stopping') return { id: open.id, isNew: false }
    throw new ApiError('conflict', 'This repository is being searched now. Stop that search first, or wait until it is over.', { details: { reason: 'search_open', searchId: open.id } })
  }
  const base = asked === 'changed' ? await lastCompleted(tx, input.repositoryId, input.search, [branch, repository.defaultBranch ?? branch]) : null
  const settings = await settingsOf(tx, input.repositoryId, input.search)
  const scope = base ? 'changed' : 'all'
  const id = await insertSearch(tx, {
    repositoryId: input.repositoryId, search: input.search, scope, trigger: input.trigger, requestedBy: actor.userId, branch, since: base?.commitSha ?? null, limitUsd: input.limitUsd, estimateUsd: input.estimateUsd, pageNotes: settings?.notes ?? null,
  }, at)
  await enqueueRun(tx, id, 'start')
  await env.audit.record(
    { action: 'code_search.started', orgId: tx.orgId, ...byWhom(actor), target: { type: 'code_search', id }, outcome: 'success', details: { repository_id: input.repositoryId, search: input.search, scope, trigger: input.trigger, branch: branch.slice(0, 200).toWellFormed(), limit_usd: input.limitUsd } },
    tx,
  )
  return { id, isNew: true }
}

/** The parts at work come to their end, so that nothing is paid for twice, and then it stands still. One that nobody works on stands still at once. */
export async function stopSearch(env: SearchEnv, tx: OrgTx, actor: FindingActor, row: SearchRow): Promise<void> {
  if (row.status !== 'queued' && row.status !== 'running') return
  await env.audit.record({ action: 'code_search.stopped', orgId: tx.orgId, ...byWhom(actor), target: { type: 'code_search', id: row.id }, outcome: 'success', details: { repository_id: row.repositoryId, search: row.search } }, tx)
  if (row.holder === null || row.heldUntil!.getTime() <= env.now()) return standStill(env, tx, row, 'person_stopped')
  await tx.named('code_search.stop')`update code_searches set status = 'stopping', updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${row.id}`
}

/**
 * Lets one go on that stands still, or one that is over and left parts out: at the same commit, with what was read. A new limit counts for all of it, with what it cost so far.
 */
export async function continueSearch(env: SearchEnv, tx: OrgTx, actor: FindingActor, row: SearchRow, limit: number | null): Promise<void> {
  if (row.status === 'queued' || row.status === 'running') return
  await searchedRepository(tx, row.repositoryId)
  const numbers = (await numbersOf(tx, [row.id])).get(row.id)!
  if (row.status === 'stopping' || !canGoOn(row, numbers)) throw new ApiError('conflict', 'This search cannot go on. Start a new one.', { details: { reason: 'search_over' } })
  if (!env.hasRunners(tx.orgId)) throw runnerProviderNotConfigured()
  await requireBudget(tx, { userId: actor.userId, work: 'scan' })
  const limitUsd = limit ?? row.limitUsd
  if (limitUsd <= row.costUsd || (row.reason === 'limit_reached' && limitUsd <= row.limitUsd)) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.limitUsd', message: `must be more than the ${(row.reason === 'limit_reached' ? row.limitUsd : row.costUsd).toFixed(2)} US dollars that it had` }] })
  }
  const at = new Date(env.now())
  // a program that lets the search of a person go on does it in the name of the organisation
  const trigger = actor.userId === null && row.trigger === 'person' ? 'token' : row.trigger
  await tx.named('code_search.waits_again')`update code_search_parts set status = 'waits', reason = null, ended_at = null, tries = 0 where org_id = ${tx.orgId} and search_id = ${row.id} and status = 'not_read'`
  await tx.named('code_search.go_on')`
    update code_searches set status = 'queued', reason = null, finished_at = null, waits_until = null, tries = 0, taken_over = 0, limit_usd = ${limitUsd}, requested_by = ${actor.userId}, trigger = ${trigger}, updated_at = ${at},
      step = case when step in ('survey', 'targets') then step else ${readsParts(profileOf(row.search)) ? 'follow' : 'disprove'} end, not_read = coalesce((select jsonb_agg(e) from jsonb_array_elements(not_read) e where e->>'why' in ('too_much', 'too_many_files')), '[]')
    where org_id = ${tx.orgId} and id = ${row.id}`
  await enqueueRun(tx, row.id, `go:${Bun.randomUUIDv7()}`)
  await env.audit.record(
    { action: 'code_search.continued', orgId: tx.orgId, ...byWhom(actor), target: { type: 'code_search', id: row.id }, outcome: 'success', details: { repository_id: row.repositoryId, search: row.search, limit_usd: limitUsd, before_limit_usd: row.limitUsd } },
    tx,
  )
}

// ── settings ────────────────────────────────────────────────────────────────

const L = CODE_SEARCH_LIMITS
export const settingsJson = (row: SettingsRow | null): CodeSearchSettings => ({
  atNight: row?.atNight ?? false, eachMonth: row?.eachMonth ?? false, beforeVersion: row?.beforeVersion ?? false, versionBranches: row?.versionBranches ?? 'release/*', timeZone: row?.timeZone ?? 'UTC', limitUsd: row?.limitUsd ?? L.usd,
  nightLimitUsd: row?.nightLimitUsd ?? L.nightUsd, notes: row?.notes ?? '', version: row?.version ?? 0, changedAt: row?.changedAt.toISOString() ?? null, nextAt: row?.nextAt?.toISOString() ?? null,
})

export async function saySettings(env: SearchEnv, tx: OrgTx, actor: FindingActor, repositoryId: string, search: CodeSearchKind, body: SetCodeSearchSettingsBody): Promise<CodeSearchSettings> {
  const at = new Date(env.now())
  if (search === 'unused_code' && body.beforeVersion) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.beforeVersion', message: 'is not possible for this search: it knows the default branch only' }] })
  await lockRepositorySearches(tx, repositoryId)
  await searchedRepository(tx, repositoryId)
  const before = settingsJson(await settingsOf(tx, repositoryId, search, { lock: true }))
  if (before.version !== body.version) throw new ApiError('conflict', 'Somebody changed these settings in the meantime. Look at them again.', { details: { reason: 'changed_meanwhile', version: before.version } })
  const notes = body.notes.trim()
  const { version: _, ...said } = { ...body, notes }
  if ((Object.keys(said) as Array<keyof typeof said>).every((key) => before[key] === said[key])) return before
  const isPlanned = body.atNight || body.eachMonth
  // a night that is planned already stays: one that is due now would be moved to tomorrow otherwise
  const nextAt = !isPlanned ? null : before.nextAt !== null && before.timeZone === body.timeZone ? new Date(before.nextAt) : nextNight(repositoryId, body.timeZone, at)
  await tx.named('code_search.settings_put')`
    insert into code_search_settings (org_id, repository_id, search, at_night, each_month, before_version, version_branches, time_zone, limit_usd, night_limit_usd, notes, next_at, version, changed_by, changed_at)
    values (${tx.orgId}, ${repositoryId}, ${search}, ${body.atNight}, ${body.eachMonth}, ${body.beforeVersion}, ${body.versionBranches}, ${body.timeZone}, ${body.limitUsd}, ${body.nightLimitUsd}, ${notes || null}, ${nextAt}, ${before.version + 1}, ${actor.userId}, ${at})
    on conflict (org_id, repository_id, search) do update set at_night = excluded.at_night, each_month = excluded.each_month, before_version = excluded.before_version, version_branches = excluded.version_branches,
      time_zone = excluded.time_zone, limit_usd = excluded.limit_usd, night_limit_usd = excluded.night_limit_usd, notes = excluded.notes, next_at = excluded.next_at, version = excluded.version, changed_by = excluded.changed_by, changed_at = excluded.changed_at,
      version_due_at = case when excluded.before_version then code_search_settings.version_due_at end, version_due_branch = case when excluded.before_version then code_search_settings.version_due_branch end`
  await env.audit.record(
    {
      action: 'code_search.settings_changed', orgId: tx.orgId, ...byWhom(actor), target: { type: 'repository', id: repositoryId }, outcome: 'success',
      details: { search, at_night: body.atNight, each_month: body.eachMonth, before_version: body.beforeVersion, limit_usd: body.limitUsd, night_limit_usd: body.nightLimitUsd, notes_changed: before.notes !== notes },
    },
    tx,
  )
  return settingsJson(await settingsOf(tx, repositoryId, search))
}

/** What our own searches found of one area of a repository, and what is open of it now. */
async function openNow(tx: OrgTx, repositoryId: string, area: string): Promise<Omit<NonNullable<RepositoryCodeSearches['searches'][number]['open']>, 'coverage'>> {
  const [row] = await tx.named('code_search.open_now')<{ findings: number; files: number; worst: CodeAmount | null; lines: number | null }>`
    select count(*)::int as findings, count(distinct path)::int as files,
      (array_agg(amount order by severity_rank, (amount->>'value')::numeric desc) filter (where amount->>'unit' <> 'percent'))[1] as worst, (sum((amount->>'value')::numeric) filter (where amount->>'unit' = 'lines'))::float8 as lines
    from security_findings f where org_id = ${tx.orgId} and repository_id = ${repositoryId} and area = ${area} and state in ('new', 'confirmed', 'in_repair')
      and exists (select 1 from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.source_kind = 'own_scan')`
  return row ?? { findings: 0, files: 0, worst: null, lines: null }
}

/** What the page shows of one repository. */
export async function searchesOf(env: SearchEnv, tx: OrgTx, repositoryId: string, looker: Looker & { mayManage: boolean }): Promise<RepositoryCodeSearches> {
  const repository = await searchedRepository(tx, repositoryId)
  const searches: RepositoryCodeSearches['searches'] = []
  for (const search of CODE_SEARCHES) {
    const latest = await newestSearch(tx, repositoryId, search)
    const last = await lastCompleted(tx, repositoryId, search, repository.defaultBranch ? [repository.defaultBranch] : [])
    searches.push({
      search, settings: settingsJson(await settingsOf(tx, repositoryId, search)), latest: latest && (await searchJson(tx, latest, looker)), lastAt: last?.finishedAt?.toISOString() ?? null,
      open: last && { ...(await openNow(tx, repositoryId, profileOf(search).area)), coverage: coverageOf(last) }, notReady: search === 'unused_code' && !env.hasCodeGraph(tx.orgId) ? 'no_code_graph' : null,
    })
  }
  return {
    repository: { id: repository.id, fullName: repository.fullName, defaultBranch: repository.defaultBranch }, searches, notReady: await notReady(env, tx, repository), mayStart: looker.mayWrite, mayManage: looker.mayManage,
  }
}

/** The search, held for a change; 404 for one that is not there. */
export async function searchHeld(tx: OrgTx, id: string): Promise<SearchRow> {
  const row = await readSearch(tx, id)
  if (!row) throw new ApiError('not_found', 'The search was not found.')
  // first the repository, then the search: as whoever starts one
  await lockRepositorySearches(tx, row.repositoryId)
  return (await readSearch(tx, id, { lock: true }))!
}
