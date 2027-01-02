/**
 * RPO-8: the rows of new code without a document (`uncovered_code`, migration 0215), what the last look at a connection
 * was at, and a project's notices. Folders, paths and reasons are the organisation's data: never logged, audited or put
 * into a metric.
 */
import type { OrgTx } from '@nexgile/db'
import type { NewCodeSettings } from '@nexgile/platform-client'
import { isCovered } from '../../drift/uncovered.ts'
import type { ProjectLinks } from '../design-docs/coverage.ts'
import type { NewFolder } from './folders.ts'

export const NEW_CODE_FLAG = 'specs.new_code'

export interface StoredFolder extends NewFolder {
  id: string
  /** The project's connection (`spec_project_repositories.id`). */
  repositoryId: string
  leftOutAt: Date | null
  leftOutBy: string | null
  leftOutReason: string | null
  alertedAt: Date | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`u.id, u.repository_id as "repositoryId", u.folder, u.files, u.more_files as more, u.first_commit as "firstCommit",
  u.first_seen_at as "firstSeenAt", u.last_added_at as "lastAddedAt", u.left_out_at is not null as "leftOut", u.left_out_at as "leftOutAt",
  u.left_out_by as "leftOutBy", u.left_out_reason as "leftOutReason", u.alerted_at as "alertedAt"`

/** Every row of a project, whatever documents link meanwhile (`uncoveredNow`). */
export async function foldersOfProject(tx: OrgTx, projectId: string): Promise<StoredFolder[]> {
  return tx.named('specs.new_code.folders')<StoredFolder>`
    select ${COLUMNS(tx)} from uncovered_code u where u.org_id = ${tx.orgId} and u.project_id = ${projectId} order by u.first_seen_at, u.folder, u.id`
}

/** One row of a project, locked; null when it is not there (any more). */
export async function lockFolder(tx: OrgTx, projectId: string, id: string): Promise<StoredFolder | null> {
  const rows = await tx.named('specs.new_code.lock')<StoredFolder>`
    select ${COLUMNS(tx)} from uncovered_code u where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.id = ${id} for update`
  return rows[0] ?? null
}

export async function leaveOut(tx: OrgTx, id: string, by: { userId: string; reason: string; at: Date }): Promise<void> {
  await tx.named('specs.new_code.leave_out')`
    update uncovered_code set left_out_at = ${by.at}, left_out_by = ${by.userId}, left_out_reason = ${by.reason} where org_id = ${tx.orgId} and id = ${id}`
}

export async function putBack(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.new_code.put_back')`
    update uncovered_code set left_out_at = null, left_out_by = null, left_out_reason = null where org_id = ${tx.orgId} and id = ${id}`
}

// ── a look at a connection ──────────────────────────────────────────────────

/** The commit the last look at the connection was at; undefined when the connection is gone. `lock`: until the look's changes are in. */
export async function lookedAt(tx: OrgTx, repositoryId: string, lock = false): Promise<string | null | undefined> {
  const rows = await tx.named('specs.new_code.looked_at')<{ commit: string | null }>`
    select new_code_commit as commit from spec_project_repositories where org_id = ${tx.orgId} and id = ${repositoryId} ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  return rows[0]?.commit
}

export async function setLookedAt(tx: OrgTx, repositoryId: string, commit: string | null): Promise<void> {
  await tx.named('specs.new_code.set_looked_at')`update spec_project_repositories set new_code_commit = ${commit} where org_id = ${tx.orgId} and id = ${repositoryId}`
}

export async function foldersOfConnection(tx: OrgTx, repositoryId: string): Promise<StoredFolder[]> {
  return tx.named('specs.new_code.connection_folders')<StoredFolder>`
    select ${COLUMNS(tx)} from uncovered_code u where u.org_id = ${tx.orgId} and u.repository_id = ${repositoryId} order by u.folder, u.id for update`
}

const textArray = (tx: OrgTx, list: readonly string[]) => tx.fragment`(select coalesce(array_agg(f.path order by f.n), '{}') from jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb) with ordinality f(path, n))`

/** Writes the rows a look left (`foldersAfter`): new ones in, changed ones changed, the others away. */
export async function saveFolders(tx: OrgTx, at: { projectId: string; repositoryId: string }, before: readonly StoredFolder[], after: readonly NewFolder[]): Promise<void> {
  const kept = new Map(after.flatMap((r) => (r.id ? [[r.id, r] as const] : [])))
  for (const old of before) {
    const row = kept.get(old.id)
    if (!row) await tx.named('specs.new_code.forget')`delete from uncovered_code where org_id = ${tx.orgId} and id = ${old.id}`
    else if (row.files.length !== old.files.length || row.more !== old.more || row.firstSeenAt.getTime() !== old.firstSeenAt.getTime() || row.lastAddedAt.getTime() !== old.lastAddedAt.getTime() || row.files.some((f, i) => f !== old.files[i])) {
      await tx.named('specs.new_code.change')`
        update uncovered_code set files = ${textArray(tx, row.files)}, more_files = ${row.more}, first_commit = ${row.firstCommit}, first_seen_at = ${row.firstSeenAt}, last_added_at = ${row.lastAddedAt}
        where org_id = ${tx.orgId} and id = ${old.id}`
    }
  }
  for (const row of after) {
    if (row.id) continue
    await tx.named('specs.new_code.add')`
      insert into uncovered_code (id, org_id, project_id, repository_id, folder, files, more_files, first_commit, first_seen_at, last_added_at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${at.projectId}, ${at.repositoryId}, ${row.folder}, ${textArray(tx, row.files)}, ${row.more}, ${row.firstCommit}, ${row.firstSeenAt}, ${row.lastAddedAt})`
  }
}

// ── what no document covers now ─────────────────────────────────────────────

const tidy = (p: string): string => p.replace(/^\.?\/+/, '').replace(/\/+$/, '')

/** The paths the links of the project's live documents name in one connection. */
export function targetsIn(project: Pick<ProjectLinks, 'links'>, repositoryId: string): Set<string> {
  return new Set(project.links.filter((l) => l.repositoryId === repositoryId).map((l) => tidy(l.targetPath)).filter((p) => p.length > 0))
}

/**
 * The rows with what the documents link by now taken away: a folder a document describes leaves the list as soon as the
 * document has the link. An open row without files is dropped, a left-out one stays.
 */
export function uncoveredNow(rows: readonly StoredFolder[], project: Pick<ProjectLinks, 'links'>): StoredFolder[] {
  const targets = new Map<string, Set<string>>()
  return rows.flatMap((row) => {
    let of = targets.get(row.repositoryId)
    if (!of) targets.set(row.repositoryId, (of = targetsIn(project, row.repositoryId)))
    const files = row.files.filter((f) => !isCovered(f, of))
    const more = row.more > 0 && ((row.folder !== '' && isCovered(row.folder, of)) || (row.files.length > 0 && files.length === 0)) ? 0 : row.more
    return row.leftOut || files.length + more > 0 ? [{ ...row, files, more }] : []
  })
}

// ── the project's notices ───────────────────────────────────────────────────

export async function noticesOf(tx: OrgTx, projectId: string, lock = false): Promise<NewCodeSettings | null> {
  const rows = await tx.named('specs.new_code.settings')<{ weekly: boolean; files: number | null; days: number | null }>`
    select new_code_weekly as weekly, new_code_alert_files as files, new_code_alert_days as days from spec_projects
    where org_id = ${tx.orgId} and id = ${projectId} ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  const row = rows[0]
  return row ? { weekly: row.weekly, alert: row.files === null || row.days === null ? null : { files: row.files, days: row.days } } : null
}

/**
 * Saves the notices. A weekly summary that is turned on starts now (what came before is on the list), and another number
 * of files or days makes the folders that were told about eligible again.
 */
export async function saveNotices(tx: OrgTx, projectId: string, next: NewCodeSettings, at: Date): Promise<void> {
  const files = next.alert?.files ?? null
  const days = next.alert?.days ?? null
  await tx.named('specs.new_code.tell_again')`
    update uncovered_code u set alerted_at = null from spec_projects p
    where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.alerted_at is not null and p.org_id = u.org_id and p.id = u.project_id
      and (p.new_code_alert_files is distinct from ${files}::int or p.new_code_alert_days is distinct from ${days}::int)`
  await tx.named('specs.new_code.save_settings')`
    update spec_projects set new_code_summary_at = case when ${next.weekly}::boolean and not new_code_weekly then ${at} else new_code_summary_at end,
      new_code_weekly = ${next.weekly}, new_code_alert_files = ${files}, new_code_alert_days = ${days}
    where org_id = ${tx.orgId} and id = ${projectId}`
}
