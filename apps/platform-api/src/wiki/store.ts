/**
 * The wikis of repositories in the database (WIS-3; migration 0640_repository_wikis.sql says what the rows mean).
 *
 * Rows are locked in one order, so that no two transactions wait for each other: the wiki, its pages, the run.
 */
import { gunzipSync, gzipSync } from 'node:zlib'
import type { OrgTx, Tx } from '@nexgile/db'
import { ORG_WIKI_USD, type WikiFile, type WikiPace, type WikiPageKind, type WikiProblem } from '@nexgile/platform-client'
import { isOpenOrg } from '../authz/halted.ts'
import { textArray } from '../modules/directory/store.ts'
import { shortSha } from './changes.ts'
import type { RepoFile } from './choose.ts'
import type { KeptLines } from './lines.ts'
import type { SectionLines } from './merge.ts'

export interface RepositoryRow {
  id: string
  installationId: string
  provider: 'github' | 'gitlab' | 'generic' | 'azure_devops' | 'bitbucket' | 'import'
  fullName: string
  defaultBranch: string | null
  htmlUrl: string
}

export interface WikiRow {
  repositoryId: string
  isOn: boolean
  isAutomatic: boolean
  pace: WikiPace
  monthlyUsd: number
  audience: string
  language: string
  leftOut: string[]
  model: string | null
  version: number
  file: WikiFile | null
  folder: string | null
  commit: string | null
  checkedAt: Date | null
  /** `printOfReader` of what the pages were written for, when all of them were. */
  writtenFor: string | null
  unread: { files: number; folders: string[] } | null
  nextAt: Date | null
  updatePages: number | null
  updateOf: number | null
  updateAt: Date | null
  prNumber: number | null
  prUrl: string | null
  prBranch: string | null
  prState: 'open' | 'merged' | 'closed' | null
  prCommit: string | null
}

export interface PageRow {
  id: string
  slug: string
  parent: string | null
  kind: WikiPageKind
  title: string
  about: string
  position: number
  files: string[]
  commit: string
  checkedAt: Date
  writtenAt: Date
  writtenFor: string
  version: number
}

export interface SectionRow {
  id: string
  pageId: string
  position: number
  heading: string
  body: string
  lines: SectionLines[]
  byHand: boolean
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
  isRemoved: boolean
  lookCommit: string | null
  lookAt: Date | null
  offer: string | null
  offerLines: KeptLines[] | null
}

export type RunKind = 'first' | 'update' | 'all'
export type RunState = 'waiting' | 'running' | 'done' | 'partly' | 'failed' | 'stopped'

export interface RunRow {
  id: string
  repositoryId: string
  kind: RunKind
  state: RunState
  problem: WikiProblem | null
  commit: string | null
  plan: Record<string, unknown> | null
  pages: number | null
  written: number
  costUsd: number
  reservedUsd: number
  isStopAsked: boolean
  failures: number
  goOnAt: Date
  requestedBy: string | null
  startedAt: Date
  endedAt: Date | null
}

// ── the repository ──────────────────────────────────────────────────────────

export async function repositoryById(tx: OrgTx, id: string): Promise<RepositoryRow | null> {
  const [row] = await tx.named('wiki.repository')<RepositoryRow>`
    select id, installation_id as "installationId", provider, full_name as "fullName", default_branch as "defaultBranch", html_url as "htmlUrl"
    from repositories where org_id = ${tx.orgId} and id = ${id} and removed_at is null and provider <> 'import'`
  return row ? { ...row } : null
}

// ── the wiki ────────────────────────────────────────────────────────────────

type StoredWiki = Omit<WikiRow, 'monthlyUsd'> & { monthlyUsd: string | number }
const wikiOf = (row: StoredWiki): WikiRow => ({ ...row, monthlyUsd: Number(row.monthlyUsd) })

export async function wikiById(tx: OrgTx, repositoryId: string, lock = false): Promise<WikiRow | null> {
  if (lock) await tx.named('wiki.lock')`select 1 from repository_wikis where org_id = ${tx.orgId} and repository_id = ${repositoryId} for update`
  const [row] = await tx.named('wiki.get')<StoredWiki>`
    select repository_id as "repositoryId", is_on as "isOn", is_automatic as "isAutomatic", pace, monthly_usd as "monthlyUsd", audience, language, to_jsonb(left_out) as "leftOut", model, version, file, folder,
      commit_sha as commit, checked_at as "checkedAt", written_for as "writtenFor", unread, next_at as "nextAt", update_pages as "updatePages", update_of as "updateOf", update_at as "updateAt",
      pr_number as "prNumber", pr_url as "prUrl", pr_branch as "prBranch", pr_state as "prState", pr_commit as "prCommit"
    from repository_wikis where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return row ? wikiOf(row) : null
}

/** Makes the wiki when it is not there; false when it is. */
export async function makeWiki(tx: OrgTx, repositoryId: string, by: { userId: string | null; isAutomatic: boolean; language: string }): Promise<boolean> {
  const rows = await tx.named('wiki.make')`
    insert into repository_wikis (org_id, repository_id, is_automatic, language, created_by) values (${tx.orgId}, ${repositoryId}, ${by.isAutomatic}, ${by.language}, ${by.userId})
    on conflict (org_id, repository_id) do nothing returning 1`
  return rows.length > 0
}

export interface SettingsToPut {
  isOn: boolean
  pace: WikiPace
  monthlyUsd: number
  audience: string
  language: string
  leftOut: readonly string[]
  model: string | null
}

/** False when somebody changed them since `version`. */
export async function putSettings(tx: OrgTx, repositoryId: string, version: number, to: SettingsToPut, at: Date): Promise<boolean> {
  const rows = await tx.named('wiki.settings.put')`
    update repository_wikis set is_on = ${to.isOn}, pace = ${to.pace}, monthly_usd = ${to.monthlyUsd}, audience = ${to.audience}, language = ${to.language}, left_out = ${textArray(to.leftOut)}::text[], model = ${to.model},
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and version = ${version} returning 1`
  return rows.length > 0
}

export async function deleteWiki(tx: OrgTx, repositoryId: string): Promise<boolean> {
  return (await tx.named('wiki.delete')`delete from repository_wikis where org_id = ${tx.orgId} and repository_id = ${repositoryId} returning 1`).length > 0
}

export async function lookAgain(tx: OrgTx, repositoryId: string, at: Date | null, isSooner = false): Promise<void> {
  await tx.named('wiki.next')`
    update repository_wikis set next_at = case when ${isSooner} then least(next_at, ${at}::timestamptz) else ${at}::timestamptz end where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

/** The paths of a commit, with the first letters of their blobs. */
export const packFiles = (files: Iterable<Pick<RepoFile, 'path' | 'sha'>>): Buffer => gzipSync([...files].map((file) => `${shortSha(file.sha)} ${file.path}\0`).join(''))
export function unpackFiles(data: Uint8Array | null): Map<string, string> | null {
  if (!data || data.byteLength === 0) return null
  const out = new Map<string, string>()
  for (const line of gunzipSync(data).toString('utf8').split('\0')) {
    const cut = line.indexOf(' ')
    if (cut >= 0) out.set(line.slice(cut + 1), line.slice(0, cut))
  }
  return out
}

export async function filesOf(tx: OrgTx, repositoryId: string): Promise<Map<string, string> | null> {
  const [row] = await tx.named('wiki.files')<{ files: Uint8Array | null }>`select files from repository_wikis where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return unpackFiles(row?.files ?? null)
}

export async function keepChecked(tx: OrgTx, repositoryId: string, to: { commit: string; at: Date; writtenFor: string | null; files: Buffer; unread: WikiRow['unread']; update?: { pages: number; of: number } }): Promise<void> {
  await tx.named('wiki.checked')`
    update repository_wikis set commit_sha = ${to.commit}, checked_at = ${to.at}, written_for = ${to.writtenFor}, files = ${to.files}, unread = ${to.unread ? JSON.stringify(to.unread) : null}::text::jsonb,
      update_pages = coalesce(${to.update?.pages ?? null}::integer, update_pages), update_of = coalesce(${to.update?.of ?? null}::integer, update_of), update_at = coalesce(${to.update ? to.at : null}::timestamptz, update_at)
    where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

export async function keepFile(tx: OrgTx, repositoryId: string, file: WikiFile | null, folder: string | null): Promise<void> {
  await tx.named('wiki.file')`update repository_wikis set file = ${file ? JSON.stringify(file) : null}::text::jsonb, folder = ${folder} where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

/** So long somebody makes the pull request at the most; a program that was stopped while it did holds nobody up longer. */
const PULL_REQUEST_MS = 150_000

/** Only one at a time makes it: null while somebody else does. Else the paths that the last one wrote. */
export async function beginPullRequest(tx: OrgTx, repositoryId: string, at: Date): Promise<string[] | null> {
  const [row] = await tx.named('wiki.pull_request.begin')<{ files: string[] }>`
    update repository_wikis set pr_busy_until = ${new Date(at.getTime() + PULL_REQUEST_MS)} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and (pr_busy_until is null or pr_busy_until <= ${at})
    returning to_jsonb(pr_files) as files`
  return row ? row.files : null
}

export async function endPullRequest(tx: OrgTx, repositoryId: string, pr: { number: number; url: string; branch: string; state: 'open' | 'merged' | 'closed'; commit: string; files: readonly string[] } | null): Promise<void> {
  if (!pr) {
    await tx.named('wiki.pull_request.let_go')`update repository_wikis set pr_busy_until = null where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
    return
  }
  await tx.named('wiki.pull_request')`
    update repository_wikis set pr_number = ${pr.number}, pr_url = ${pr.url}, pr_branch = ${pr.branch}, pr_state = ${pr.state}, pr_commit = ${pr.commit}, pr_files = ${textArray(pr.files)}::text[], pr_busy_until = null
    where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

/** What the host tells of it. */
export async function pullRequestEnded(tx: OrgTx, repositoryId: string, number: number, state: 'open' | 'merged' | 'closed'): Promise<void> {
  await tx.named('wiki.pull_request.ended')`update repository_wikis set pr_state = ${state} where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${number} and pr_state <> ${state}`
}

// ── pages and their parts ───────────────────────────────────────────────────

export async function pagesOf(tx: OrgTx, repositoryId: string): Promise<Array<PageRow & { toLookAt: number }>> {
  const rows = await tx.named('wiki.pages')<PageRow & { toLookAt: number }>`
    select p.id, p.slug, p.parent, p.kind, p.title, p.about, p.position, to_jsonb(p.files) as files, p.commit_sha as commit, p.checked_at as "checkedAt", p.written_at as "writtenAt", p.written_for as "writtenFor", p.version,
      (select count(*)::int from repository_wiki_sections s where s.org_id = p.org_id and s.page_id = p.id and s.look_commit is not null and not s.is_removed) as "toLookAt"
    from repository_wiki_pages p where p.org_id = ${tx.orgId} and p.repository_id = ${repositoryId} order by p.position, p.id`
  return rows.map((row) => ({ ...row }))
}

export async function pageBySlug(tx: OrgTx, repositoryId: string, slug: string, lock = false): Promise<PageRow | null> {
  if (lock) await tx.named('wiki.page.lock')`select 1 from repository_wiki_pages where org_id = ${tx.orgId} and repository_id = ${repositoryId} and slug = ${slug} for update`
  const [row] = await tx.named('wiki.page')<PageRow>`
    select id, slug, parent, kind, title, about, position, to_jsonb(files) as files, commit_sha as commit, checked_at as "checkedAt", written_at as "writtenAt", written_for as "writtenFor", version
    from repository_wiki_pages where org_id = ${tx.orgId} and repository_id = ${repositoryId} and slug = ${slug}`
  return row ? { ...row } : null
}

export async function sectionsOf(tx: OrgTx, pageIds: readonly string[]): Promise<SectionRow[]> {
  if (pageIds.length === 0) return []
  const rows = await tx.named('wiki.sections')<SectionRow>`
    select s.id, s.page_id as "pageId", s.position, s.heading, s.body, s.lines, s.by_hand as "byHand", s.written_by as "writtenBy", u.display_name as "writtenByName", s.written_at as "writtenAt", s.is_removed as "isRemoved",
      s.look_commit as "lookCommit", s.look_at as "lookAt", s.offer, s.offer_lines as "offerLines"
    from repository_wiki_sections s left join users u on u.id = s.written_by
    where s.org_id = ${tx.orgId} and s.page_id = any(${textArray(pageIds)}::text[]::uuid[]) order by s.page_id, s.position, s.id`
  return rows.map((row) => ({ ...row }))
}

export interface PageToPut {
  slug: string
  parent: string | null
  kind: WikiPageKind
  title: string
  about: string
  position: number
  files: readonly string[]
}

/** Makes a page, or gives the one with this address its new title and place. Returns its id. */
export async function putPage(tx: OrgTx, repositoryId: string, page: PageToPut, commit: string, writtenFor: string, at: Date): Promise<string> {
  const [row] = await tx.named('wiki.page.put')<{ id: string }>`
    insert into repository_wiki_pages as p (id, org_id, repository_id, slug, parent, kind, title, about, position, files, commit_sha, checked_at, written_at, written_for)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${repositoryId}, ${page.slug}, ${page.parent}, ${page.kind}, ${page.title}, ${page.about}, ${page.position}, ${textArray(page.files)}::text[], ${commit}, ${at}, ${at}, ${writtenFor})
    on conflict (org_id, repository_id, slug) do update set parent = excluded.parent, kind = excluded.kind, title = excluded.title, about = excluded.about, position = excluded.position, files = excluded.files,
      commit_sha = excluded.commit_sha, checked_at = excluded.checked_at, written_at = excluded.written_at, written_for = excluded.written_for, version = p.version + 1
    returning id`
  return row!.id
}

/** The pages hold for this commit, as they are. */
export async function pagesHold(tx: OrgTx, pageIds: readonly string[], commit: string, at: Date): Promise<void> {
  if (pageIds.length === 0) return
  await tx.named('wiki.pages.hold')`update repository_wiki_pages set commit_sha = ${commit}, checked_at = ${at} where org_id = ${tx.orgId} and id = any(${textArray(pageIds)}::text[]::uuid[])`
}

/** The parts of a page were put anew. `isWritten`: with other words; `hasNewText`: or with other numbers of lines, so that who changes the page now is told. */
export async function pageChanged(tx: OrgTx, pageId: string, to: { commit: string; at: Date; isWritten: boolean; hasNewText: boolean; files?: readonly string[] }): Promise<void> {
  await tx.named('wiki.page.changed')`
    update repository_wiki_pages set commit_sha = ${to.commit}, checked_at = ${to.at}, written_at = case when ${to.isWritten} then ${to.at}::timestamptz else written_at end, version = version + ${to.hasNewText ? 1 : 0},
      files = coalesce(${to.files ? textArray(to.files) : null}::text[], files)
    where org_id = ${tx.orgId} and id = ${pageId}`
}

/** A person changed the page. */
export async function pageEdited(tx: OrgTx, pageId: string, at: Date): Promise<void> {
  await tx.named('wiki.page.edited')`update repository_wiki_pages set written_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and id = ${pageId}`
}

export async function movePage(tx: OrgTx, pageId: string, to: { parent: string | null; position: number }): Promise<void> {
  await tx.named('wiki.page.move')`update repository_wiki_pages set parent = ${to.parent}, position = ${to.position} where org_id = ${tx.orgId} and id = ${pageId} and (parent is distinct from ${to.parent} or position <> ${to.position})`
}

export async function deletePages(tx: OrgTx, pageIds: readonly string[]): Promise<void> {
  if (pageIds.length > 0) await tx.named('wiki.pages.delete')`delete from repository_wiki_pages where org_id = ${tx.orgId} and id = any(${textArray(pageIds)}::text[]::uuid[])`
}

export interface SectionToPut {
  id: string
  position: number
  heading: string
  body: string
  lines: readonly SectionLines[]
  byHand: boolean
  writtenBy: string | null
  writtenAt: Date
  isRemoved: boolean
  look: { commit: string; at: Date; offer: { body: string; lines: readonly KeptLines[] } | null } | null
}

/** All parts of a page, instead of the ones that there were. */
export async function putSections(tx: OrgTx, pageId: string, sections: readonly SectionToPut[]): Promise<void> {
  await tx.named('wiki.sections.clear')`delete from repository_wiki_sections where org_id = ${tx.orgId} and page_id = ${pageId}`
  if (sections.length === 0) return
  const rows = sections.map((s) => ({
    id: s.id, position: s.position, heading: s.heading, body: s.body, lines: s.lines, by_hand: s.byHand, written_by: s.byHand ? s.writtenBy : null, written_at: s.writtenAt.toISOString(), is_removed: s.isRemoved,
    look_commit: s.look?.commit ?? null, look_at: s.look?.at.toISOString() ?? null, offer: s.look?.offer?.body ?? null, offer_lines: s.look?.offer?.lines ?? null,
  }))
  await tx.named('wiki.sections.put')`
    insert into repository_wiki_sections (id, org_id, page_id, position, heading, body, lines, by_hand, written_by, written_at, is_removed, look_commit, look_at, offer, offer_lines)
    select x.id, ${tx.orgId}, ${pageId}, x.position, x.heading, x.body, x.lines, x.by_hand, x.written_by, x.written_at, x.is_removed, x.look_commit, x.look_at, x.offer, case when jsonb_typeof(x.offer_lines) = 'array' then x.offer_lines end
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
      as x(id uuid, position integer, heading text, body text, lines jsonb, by_hand boolean, written_by uuid, written_at timestamptz, is_removed boolean, look_commit text, look_at timestamptz, offer text, offer_lines jsonb)`
}

// ── runs ────────────────────────────────────────────────────────────────────

type StoredRun = Omit<RunRow, 'costUsd' | 'reservedUsd'> & { costUsd: string | number; reservedUsd: string | number }
const runOf = (row: StoredRun): RunRow => ({ ...row, costUsd: Number(row.costUsd), reservedUsd: Number(row.reservedUsd) })

/** Begins a run, unless one is open: then that one. */
export async function openRun(tx: OrgTx, repositoryId: string, kind: RunKind, requestedBy: string | null, at: Date): Promise<{ id: string; isNew: boolean }> {
  for (;;) {
    const id = Bun.randomUUIDv7()
    const made = await tx.named('wiki.run.open')`
      insert into repository_wiki_runs (id, org_id, repository_id, kind, requested_by, started_at, go_on_at) values (${id}, ${tx.orgId}, ${repositoryId}, ${kind}, ${requestedBy}, ${at}, ${at})
      on conflict (org_id, repository_id) where state in ('waiting', 'running') do nothing returning 1`
    if (made.length > 0) return { id, isNew: true }
    const [open] = await tx.named('wiki.run.open_one')<{ id: string }>`select id from repository_wiki_runs where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state in ('waiting', 'running')`
    // it can have ended between the two
    if (open) return { id: open.id, isNew: false }
  }
}

export async function runById(tx: OrgTx, id: string, lock = false): Promise<RunRow | null> {
  if (lock) await tx.named('wiki.run.lock')`select 1 from repository_wiki_runs where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('wiki.run')<StoredRun>`
    select id, repository_id as "repositoryId", kind, state, problem, commit_sha as commit, plan, pages, written, cost_usd as "costUsd", reserved_usd as "reservedUsd", is_stop_asked as "isStopAsked", failures, go_on_at as "goOnAt",
      requested_by as "requestedBy", started_at as "startedAt", ended_at as "endedAt"
    from repository_wiki_runs where org_id = ${tx.orgId} and id = ${id}`
  return row ? runOf(row) : null
}

export async function lastRun(tx: OrgTx, repositoryId: string): Promise<RunRow | null> {
  const [row] = await tx.named('wiki.run.last')<{ id: string }>`select id from repository_wiki_runs where org_id = ${tx.orgId} and repository_id = ${repositoryId} order by started_at desc, id desc limit 1`
  return row ? runById(tx, row.id) : null
}

/** So long a program holds a run without a word: longer than one question takes. */
export const HELD_MS = 360_000

/**
 * This program takes the run, unless another one is at it: then when that one's time is over; null when the run has ended. What a
 * killed program had set aside for a question was perhaps spent, so it counts.
 */
export async function runBegins(tx: OrgTx, id: string, at: Date): Promise<{ isTaken: true } | { isTaken: false; freeAt: Date } | null> {
  const run = await runById(tx, id, true)
  if (!run || run.endedAt) return null
  if (run.state === 'running' && run.goOnAt > at) return { isTaken: false, freeAt: run.goOnAt }
  await tx.named('wiki.run.begins')`
    update repository_wiki_runs set state = 'running', go_on_at = ${new Date(at.getTime() + HELD_MS)}, cost_usd = cost_usd + reserved_usd, reserved_usd = 0 where org_id = ${tx.orgId} and id = ${id}`
  return { isTaken: true }
}

export async function runPlanned(tx: OrgTx, id: string, to: { kind: RunKind; commit: string; plan: object; pages: number }): Promise<void> {
  await tx.named('wiki.run.planned')`
    update repository_wiki_runs set kind = ${to.kind}, commit_sha = ${to.commit}, plan = ${JSON.stringify(to.plan)}::text::jsonb, pages = ${to.pages}, written = 0 where org_id = ${tx.orgId} and id = ${id}`
}

/** What became of the page at `place` in the plan. */
export async function runPageEnds(tx: OrgTx, id: string, place: number, state: string, isWritten: boolean): Promise<void> {
  await tx.named('wiki.run.page_ends')`
    update repository_wiki_runs set plan = jsonb_set(plan, array['pages', ${String(place)}::text, 'state'], to_jsonb(${state}::text)), written = written + ${isWritten ? 1 : 0}, failures = 0, problem = null
    where org_id = ${tx.orgId} and id = ${id} and plan is not null`
}

/** The run lets go and goes on at `until`; `problem`: why, when something does not answer now. Returns how often that was in a row. */
export async function runWaits(tx: OrgTx, id: string, to: { until: (failures: number) => Date; problem: WikiProblem | null }): Promise<number> {
  const run = await runById(tx, id, true)
  if (!run || run.endedAt) return 0
  const failures = to.problem === null ? run.failures : run.failures + 1
  await tx.named('wiki.run.waits')`update repository_wiki_runs set state = 'waiting', failures = ${failures}, problem = ${to.problem}, go_on_at = ${to.until(failures)} where org_id = ${tx.orgId} and id = ${id}`
  return failures
}

/** False when it had ended already. */
export async function runEnds(tx: OrgTx, id: string, to: { state: Exclude<RunState, 'waiting' | 'running'>; problem: WikiProblem | null; at: Date }): Promise<boolean> {
  const rows = await tx.named('wiki.run.ends')`
    update repository_wiki_runs set state = ${to.state}, problem = ${to.problem}, ended_at = ${to.at}, cost_usd = cost_usd + reserved_usd, reserved_usd = 0, plan = null
    where org_id = ${tx.orgId} and id = ${id} and state in ('waiting', 'running') returning 1`
  return rows.length > 0
}

/** A run that waits ends at once; one that a program is at ends when that one hears of it, a few seconds later. */
export async function askToStop(tx: OrgTx, repositoryId: string, at: Date): Promise<RunRow | null> {
  const [row] = await tx.named('wiki.run.stop')<{ id: string; state: RunState }>`
    update repository_wiki_runs set is_stop_asked = true where org_id = ${tx.orgId} and repository_id = ${repositoryId} and state in ('waiting', 'running') returning id, state`
  if (!row) return null
  if (row.state === 'waiting') await runEnds(tx, row.id, { state: 'stopped', problem: 'stopped', at })
  return runById(tx, row.id)
}

export async function isStopAsked(tx: OrgTx, id: string): Promise<boolean> {
  const [row] = await tx.named('wiki.run.is_stopped')<{ goesOn: boolean }>`select not is_stop_asked and state in ('waiting', 'running') as "goesOn" from repository_wiki_runs where org_id = ${tx.orgId} and id = ${id}`
  return row?.goesOn !== true
}

// ── money ───────────────────────────────────────────────────────────────────

/** The month (UTC) that a moment is in. */
export function monthOf(at: Date): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)), to: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)) }
}

/** What the wikis of the organisation cost in the month of `at`, and the one of `repositoryId`, with what is set aside for questions that go on now. */
export async function spentIn(tx: OrgTx, repositoryId: string | null, at: Date, runId: string | null = null): Promise<{ wiki: number; all: number }> {
  const { from, to } = monthOf(at)
  const [row] = await tx.named('wiki.spent')<{ wiki: string | null; all: string | null }>`
    select sum(cost_usd + reserved_usd) filter (where repository_id = ${repositoryId}::uuid) as wiki, sum(cost_usd + reserved_usd) as "all"
    from repository_wiki_runs where org_id = ${tx.orgId} and ((started_at >= ${from} and started_at < ${to}) or id = ${runId}::uuid)`
  return { wiki: Number(row?.wiki ?? 0), all: Number(row?.all ?? 0) }
}

/**
 * Sets money aside for one question, when the limits of the month leave room for it. One after the other for the whole organisation:
 * of two questions that would each fit, and not both, only one is asked.
 */
export async function setAside(tx: OrgTx, run: { id: string; repositoryId: string }, usd: number, limits: { wiki: number; all: number }, at: Date): Promise<'limit' | 'org_limit' | null> {
  await tx.named('wiki.money.lock')`select pg_advisory_xact_lock(hashtext(${`wiki-money:${tx.orgId}`}))`
  // one that began last month goes on in this one
  const spent = await spentIn(tx, run.repositoryId, at, run.id)
  if (spent.wiki + usd > limits.wiki) return 'limit'
  if (spent.all + usd > limits.all) return 'org_limit'
  await tx.named('wiki.money.aside')`update repository_wiki_runs set reserved_usd = reserved_usd + ${usd}, go_on_at = greatest(go_on_at, ${new Date(at.getTime() + HELD_MS)}) where org_id = ${tx.orgId} and id = ${run.id}`
  return null
}

export async function paid(tx: OrgTx, runId: string, to: { aside: number; usd: number; tokensIn: number; tokensOut: number; model: string }): Promise<void> {
  await tx.named('wiki.money.paid')`
    update repository_wiki_runs set reserved_usd = greatest(0, reserved_usd - ${to.aside}), cost_usd = cost_usd + ${to.usd}, calls = calls + 1, tokens_in = tokens_in + ${to.tokensIn}, tokens_out = tokens_out + ${to.tokensOut}, model = ${to.model}
    where org_id = ${tx.orgId} and id = ${runId}`
}

// ── the organisation ────────────────────────────────────────────────────────

export interface OrgSettingsRow {
  isAutomatic: boolean
  automaticFrom: Date | null
  monthlyUsd: number
  version: number
}

export const ORG_DEFAULTS: OrgSettingsRow = { isAutomatic: true, automaticFrom: null, monthlyUsd: ORG_WIKI_USD, version: 0 }

export async function orgSettings(tx: OrgTx): Promise<OrgSettingsRow> {
  const [row] = await tx.named('wiki.org')<Omit<OrgSettingsRow, 'monthlyUsd'> & { monthlyUsd: string | number }>`
    select is_automatic as "isAutomatic", automatic_from as "automaticFrom", monthly_usd as "monthlyUsd", version from org_wiki_settings where org_id = ${tx.orgId}`
  return row ? { ...row, monthlyUsd: Number(row.monthlyUsd) } : ORG_DEFAULTS
}

/** False when somebody changed them since `version`. Repositories that are there already get no wiki by themselves when it is turned on. */
export async function putOrgSettings(tx: OrgTx, version: number, to: { isAutomatic: boolean; monthlyUsd: number }, by: string, at: Date): Promise<boolean> {
  const rows = await tx.named('wiki.org.put')`
    insert into org_wiki_settings as o (org_id, is_automatic, automatic_from, monthly_usd, version, updated_by, updated_at) values (${tx.orgId}, ${to.isAutomatic}, ${at}, ${to.monthlyUsd}, 1, ${by}, ${at})
    on conflict (org_id) do update set is_automatic = excluded.is_automatic, automatic_from = case when excluded.is_automatic and not o.is_automatic then excluded.automatic_from else o.automatic_from end,
      monthly_usd = excluded.monthly_usd, version = o.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where o.version = ${version} returning 1`
  return rows.length > 0
}

// ── what is due, for all organisations ──────────────────────────────────────

/** Organisations that have a repository, whether or not they have set anything. */
export async function organisationsWithRepositories(tx: Tx): Promise<string[]> {
  const rows = await tx.named('wiki.organisations')<{ id: string }>`
    select o.id from organizations o where ${isOpenOrg(tx, tx.fragment`o.id`)} and exists (select 1 from repositories r where r.org_id = o.id and r.removed_at is null and r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket'))`
  return rows.map((row) => row.id)
}

/** The wikis to look at now, of these organisations. */
export async function dueWikis(tx: Tx, organisations: readonly string[], at: Date, max: number): Promise<Array<{ orgId: string; repositoryId: string }>> {
  const rows = await tx.named('wiki.due')<{ orgId: string; repositoryId: string }>`
    select w.org_id as "orgId", w.repository_id as "repositoryId" from repository_wikis w join repositories r on r.org_id = w.org_id and r.id = w.repository_id and r.removed_at is null
    where w.is_on and w.next_at <= ${at} and w.org_id = any(${textArray(organisations)}::text[]::uuid[]) order by w.next_at limit ${max}`
  return rows.map((row) => ({ ...row }))
}

/** Runs whose program is gone, and nobody took them: when they should have gone on. */
export async function forgottenRuns(tx: Tx, organisations: readonly string[], before: Date, max: number): Promise<Array<{ orgId: string; id: string; goOnAt: Date }>> {
  const rows = await tx.named('wiki.runs.forgotten')<{ orgId: string; id: string; goOnAt: Date }>`
    select org_id as "orgId", id, go_on_at as "goOnAt" from repository_wiki_runs
    where state in ('waiting', 'running') and go_on_at < ${before} and org_id = any(${textArray(organisations)}::text[]::uuid[]) order by go_on_at limit ${max}`
  return rows.map((row) => ({ ...row }))
}

/** Since when organisations take part: noted once, the first time that the service sees them with the switch on. */
export async function noteAutomaticFrom(tx: Tx, organisations: readonly string[], at: Date): Promise<void> {
  await tx.named('wiki.org.note')`
    insert into org_wiki_settings (org_id, automatic_from, updated_at) select x.id::uuid, ${at}, ${at} from unnest(${textArray(organisations)}::text[]) as x(id)
    where not exists (select 1 from org_wiki_settings s where s.org_id = x.id::uuid) on conflict (org_id) do nothing`
}

/** Organisations with a repository that was connected after that and has no wiki. */
export async function organisationsWithNew(tx: Tx, organisations: readonly string[]): Promise<string[]> {
  const rows = await tx.named('wiki.organisations.new')<{ id: string }>`
    select s.org_id as id from org_wiki_settings s
    where s.org_id = any(${textArray(organisations)}::text[]::uuid[]) and s.is_automatic and exists (
      select 1 from repositories r
      where r.org_id = s.org_id and r.removed_at is null and not r.archived and r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and r.default_branch is not null
        and r.id >= (regexp_replace(lpad(to_hex((extract(epoch from s.automatic_from) * 1000)::bigint), 12, '0'), '^(.{8})(.{4})$', '\\1-\\2') || '-7000-8000-000000000000')::uuid
        and not exists (select 1 from repository_wikis w where w.org_id = r.org_id and w.repository_id = r.id)
        and not exists (select 1 from repository_wiki_runs x where x.org_id = r.org_id and x.repository_id = r.id)
    )`
  return rows.map((row) => row.id)
}

/** The smallest id that a row made at this moment can have (UUIDv7 begins with the time). */
export const idFrom = (at: Date): string => `${at.getTime().toString(16).padStart(12, '0').replace(/^(.{8})(.{4})$/, '$1-$2')}-7000-8000-000000000000`

/** Repositories that were connected after the organisation took part and have no wiki, the ones that were pushed to last first; not more than are left for this day. */
export async function newRepositories(tx: OrgTx, settings: OrgSettingsRow, aDay: number, at: Date): Promise<string[]> {
  if (!settings.isAutomatic || !settings.automaticFrom) return []
  const [made] = await tx.named('wiki.automatic.today')<{ n: number }>`select count(*)::int as n from repository_wikis where org_id = ${tx.orgId} and is_automatic and created_at > ${new Date(at.getTime() - 86_400_000)}`
  const room = aDay - (made?.n ?? 0)
  if (room <= 0) return []
  const rows = await tx.named('wiki.automatic.new')<{ id: string }>`
    select r.id from repositories r
    where r.org_id = ${tx.orgId} and r.removed_at is null and not r.archived and r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and r.default_branch is not null and r.id >= ${idFrom(settings.automaticFrom)}::uuid
      and not exists (select 1 from repository_wikis w where w.org_id = r.org_id and w.repository_id = r.id)
      and not exists (select 1 from repository_wiki_runs x where x.org_id = r.org_id and x.repository_id = r.id)
    order by coalesce(r.pushed_at, '-infinity'::timestamptz) desc, r.id desc limit ${room}`
  return rows.map((row) => row.id)
}

// ── lists and search ────────────────────────────────────────────────────────

export interface ListedWiki extends RepositoryRow {
  pushedAt: string | null
  hasWiki: boolean
  pages: number
  commit: string | null
  checkedAt: Date | null
  toLookAt: number
  runState: RunState | null
}

const like = (words: string): string => `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** Repositories whose files a wiki can read, those with a wiki first; one more than `limit`. */
export async function listWikis(tx: OrgTx, opts: { query?: string; limit: number; after?: { rank: number; pushedAt: string | null; id: string } }): Promise<Array<ListedWiki & { rank: number }>> {
  const pattern = opts.query ? like(opts.query) : null
  const rows = await tx.named('wiki.list')<ListedWiki & { rank: number }>`
    select x.* from (
      select r.id, r.installation_id as "installationId", r.provider, r.full_name as "fullName", r.default_branch as "defaultBranch", r.html_url as "htmlUrl", to_jsonb(r.pushed_at) #>> '{}' as "pushedAt", coalesce(r.pushed_at, '-infinity'::timestamptz) as pushed,
        case when w.repository_id is null then 1 else 0 end as rank, w.repository_id is not null as "hasWiki", w.commit_sha as commit, w.checked_at as "checkedAt"
      from repositories r left join repository_wikis w on w.org_id = r.org_id and w.repository_id = r.id
      where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and (${pattern}::text is null or r.full_name ilike ${pattern}::text)
    ) x
    where ${opts.after?.rank ?? null}::integer is null or x.rank > ${opts.after?.rank ?? null}::integer
      or (x.rank = ${opts.after?.rank ?? null}::integer and (x.pushed, x.id) < (coalesce(${opts.after?.pushedAt ?? null}::timestamptz, '-infinity'::timestamptz), ${opts.after?.id ?? null}::uuid))
    order by x.rank, x.pushed desc, x.id desc limit ${opts.limit + 1}`
  const page = rows.map((row) => ({ ...row }))
  const ids = page.filter((row) => row.hasWiki).map((row) => row.id)
  if (ids.length === 0) return page.map((row) => ({ ...row, pages: 0, toLookAt: 0, runState: null }))
  const more = await tx.named('wiki.list.more')<{ id: string; pages: number; toLookAt: number; runState: RunState | null }>`
    select x.id::uuid as id, (select count(*)::int from repository_wiki_pages p where p.org_id = ${tx.orgId} and p.repository_id = x.id::uuid) as pages,
      (select count(*)::int from repository_wiki_sections s join repository_wiki_pages p on p.org_id = s.org_id and p.id = s.page_id where s.org_id = ${tx.orgId} and p.repository_id = x.id::uuid and s.look_commit is not null and not s.is_removed) as "toLookAt",
      (select state from repository_wiki_runs u where u.org_id = ${tx.orgId} and u.repository_id = x.id::uuid order by u.started_at desc, u.id desc limit 1) as "runState"
    from unnest(${textArray(ids)}::text[]) as x(id)`
  const byId = new Map(more.map((row) => [row.id, row]))
  return page.map((row) => ({ ...row, pages: byId.get(row.id)?.pages ?? 0, toLookAt: byId.get(row.id)?.toLookAt ?? 0, runState: byId.get(row.id)?.runState ?? null }))
}

/** The headings of pages, in their order. */
export async function headingsOf(tx: OrgTx, repositoryId: string, slugs: readonly string[]): Promise<Array<{ slug: string; id: string; heading: string }>> {
  if (slugs.length === 0) return []
  const rows = await tx.named('wiki.headings')<{ slug: string; id: string; heading: string }>`
    select p.slug, s.id, s.heading from repository_wiki_sections s join repository_wiki_pages p on p.org_id = s.org_id and p.id = s.page_id
    where s.org_id = ${tx.orgId} and p.repository_id = ${repositoryId} and p.slug = any(${textArray(slugs)}::text[]) and not s.is_removed order by p.slug, s.position, s.id`
  return rows.map((row) => ({ ...row }))
}

export interface FoundSection {
  id: string
  slug: string
  title: string
  heading: string
  body: string
}

/** The parts of the pages that have all of the words, in the title, the heading or the text; the ones with a word in the title first. */
export async function searchSections(tx: OrgTx, repositoryId: string, words: readonly string[], max: number): Promise<FoundSection[]> {
  if (words.length === 0) return []
  const patterns = words.map(like)
  const rows = await tx.named('wiki.search')<FoundSection>`
    select s.id, p.slug, p.title, s.heading, s.body
    from repository_wiki_sections s join repository_wiki_pages p on p.org_id = s.org_id and p.id = s.page_id
    where s.org_id = ${tx.orgId} and p.repository_id = ${repositoryId} and not s.is_removed and (p.title || ' ' || s.heading || ' ' || s.body) ilike all (${textArray(patterns)}::text[])
    order by (select count(*) from unnest(${textArray(patterns)}::text[]) as w(p1) where p.title ilike w.p1) desc, (select count(*) from unnest(${textArray(patterns)}::text[]) as w(p1) where s.heading ilike w.p1) desc, p.position, s.position
    limit ${max}`
  return rows.map((row) => ({ ...row }))
}
