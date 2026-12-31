/**
 * The record of a project that was made as a copy of another one (`spec_project_copies`), as it is read. `project-copy.ts` writes it.
 *
 * #2408: a copy writes its record part by part, in the server that makes it. When that is stopped in the middle, or loses its database,
 * the record says `running` for ever. So whoever reads it (`asItStands`) takes a copy that said nothing for `COPY_SILENT_MS` for one that
 * stopped: `failed` at the first part that is not there, with the error `interrupted`. No job is needed for that, and nothing is written.
 * What the project is still without is on its detail for those who may delete it (`unfinishedCopyOf`), and its home says it.
 */
import type { OrgTx, SpecProjectRow } from '@nexgile/db'
import { COPY_INTERRUPTED, PROJECT_COPY_PARTS, type ProjectCopy, type ProjectCopyPart, type UnfinishedProjectCopy } from '@nexgile/platform-client'
import type { z } from 'zod'
import { effectiveAccess, mayCreateProjects } from './authz.ts'
import { getProject } from './store.ts'

/** A copy that said nothing for so long is made by nobody any more. While it is made, it says something well within that (`SAYS_EACH_MS` in `project-copy.ts`). */
export const COPY_SILENT_MS = 3 * 60_000

export interface CopyCount {
  copied: number
  skipped: number
}

export interface ProjectCopyRow {
  id: string
  sourceProjectId: string
  projectId: string
  parts: string[]
  done: string[]
  status: 'running' | 'done' | 'failed'
  failedPart: string | null
  error: string | null
  counts: Record<string, CopyCount>
  /** BIG-1: the features that were asked for; null: all of them. */
  features: string[] | null
  attempt: number
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export const COPY_COLUMNS = (tx: OrgTx) => tx.fragment`
  id, source_project_id as "sourceProjectId", project_id as "projectId", parts, done, status, failed_part as "failedPart",
  error, counts, features, attempt, created_by as "createdBy", created_at as "createdAt", updated_at as "updatedAt"`

const isPart = (part: string): part is ProjectCopyPart => (PROJECT_COPY_PARTS as readonly string[]).includes(part)

/** The parts that were asked for and are not there, in the order in which they are copied. */
export const partsLeft = (row: Pick<ProjectCopyRow, 'parts' | 'done'>): ProjectCopyPart[] => PROJECT_COPY_PARTS.filter((part) => row.parts.includes(part) && !row.done.includes(part))

/** The record as it stands at `now` (see the file comment). Pure. */
export function asItStands(row: ProjectCopyRow, now: number): ProjectCopyRow {
  if (row.status !== 'running' || now - row.updatedAt.getTime() < COPY_SILENT_MS) return row
  const [next] = partsLeft(row)
  // stopped after its last part, before it said so: everything is there
  return next === undefined ? { ...row, status: 'done' } : { ...row, status: 'failed', failedPart: next, error: COPY_INTERRUPTED }
}

/** The record of the copy that made `projectId`, or null (a project made otherwise). */
export async function copyOfProject(tx: OrgTx, projectId: string): Promise<ProjectCopyRow | null> {
  const [row] = await tx.named('specs.project_copy.of_project')<ProjectCopyRow>`
    select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? null
}

/** The record as the API answers it: the counts in the order of the parts. */
export function copyJson(stored: ProjectCopyRow, now: number): z.input<typeof ProjectCopy> {
  const row = asItStands(stored, now)
  return {
    id: row.id,
    sourceProjectId: row.sourceProjectId,
    projectId: row.projectId,
    parts: row.parts.filter(isPart),
    done: row.done.filter(isPart),
    status: row.status,
    failedPart: row.failedPart !== null && isPart(row.failedPart) ? row.failedPart : null,
    error: row.error,
    counts: row.parts.filter(isPart).flatMap((part) => {
      const c = row.counts[part]
      return c ? [{ part, copied: c.copied, skipped: c.skipped }] : []
    }),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The old project, when it is there and the person may open all of it: only then may they copy more of it. */
export async function openSource(tx: OrgTx, userId: string, sourceId: string): Promise<SpecProjectRow | null> {
  const source = await getProject(tx, sourceId)
  if (!source) return null
  const { role, areas, guest } = await effectiveAccess(tx, { userId }, source)
  return role && !areas && !guest ? source : null
}

/** #2408: what the project, made as a copy, is still without; null when everything asked for is there, or it is no copy. For people who may delete the project. */
export async function unfinishedCopyOf(tx: OrgTx, userId: string, project: SpecProjectRow, now: number): Promise<z.input<typeof UnfinishedProjectCopy> | null> {
  const [stored] = await tx.named('specs.project_copy.unfinished')<ProjectCopyRow>`
    select ${COPY_COLUMNS(tx)} from spec_project_copies where org_id = ${tx.orgId} and project_id = ${project.id} and status <> 'done'`
  if (!stored) return null
  const row = asItStands(stored, now)
  const left = partsLeft(row)
  if (row.status === 'done' || left.length === 0) return null
  const source = await openSource(tx, userId, row.sourceProjectId)
  const { who } = await effectiveAccess(tx, { userId }, project)
  return {
    state: row.status,
    done: row.parts.filter((part) => row.done.includes(part)).filter(isPart),
    left,
    failedPart: row.failedPart !== null && isPart(row.failedPart) ? row.failedPart : null,
    error: row.error,
    source: source && { key: source.key, name: source.name },
    rest: !who || !mayCreateProjects(who) ? 'notAllowed' : source ? 'yes' : 'noSource',
  }
}
