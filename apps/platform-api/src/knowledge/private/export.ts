/**
 * KNW-3: what a person keeps for themselves, in their personal export (OPS-07's `registerExportPart`). The part `private_area` writes
 * `private-area.json`, each page and file of their private areas in every organisation they belong to, with its folder and the project it
 * belongs to, and the text of each page and the current version of each file under `private-area/<organisation>/<project key>/`, in its folders
 * as it stands in the tree: a page with others below it is the `index.md` of its folder (KNW-2, tree/export-paths.ts).
 *
 * It holds what its person can open now: an area in a project where they have no role any more is closed to them, and only counted in the
 * manifest's notes. An organisation's export has none of it, whoever asks (privacy/export-job.ts).
 *
 * The columns are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'
import { registerExportPart, safeSegment, type ExportPartContext } from '../../privacy/index.ts'
import { findLiveProject, privateAreaIn } from '../../specs/authz.ts'
import { requireFile, versionObject } from '../files.ts'
import { byEitherId, exportPaths, linksInExport } from '../tree/export-paths.ts'
import { placeTree } from '../tree/store.ts'
import { liveText } from './text.ts'

export const PRIVATE_AREA_EXPORT_PART = 'private_area'

interface AreaRow {
  id: string
  orgSlug: string
  projectId: string
  projectKey: string
}

/** One of the area's files: its row, and its text or the object with its bytes; neither while nobody can read it. */
async function fileOf(tx: OrgTx, fileId: string) {
  const file = await requireFile(tx, fileId)
  if (file.documentId) return { file, text: await liveText(tx, file.documentId, false), objectId: null }
  try {
    const { objectId } = await versionObject(tx, fileId, file.currentVersion)
    return { file, text: null, objectId }
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'not_found' || err.code === 'conflict')) return { file, text: null, objectId: null }
    throw err
  }
}

export async function privateAreaPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('knowledge.private.export_orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'knowledge.private.export_orgs' },
  )
  const list: unknown[] = []
  let [files, closed, unread] = [0, 0, 0]
  for (const { orgId } of orgs) {
    const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>): Promise<T> => ctx.db.withOrg(orgId, fn, { name: 'knowledge.private.export', userId, areas: true })
    const areas = await inOrg((tx) => tx.named('knowledge.private.export_areas')<AreaRow>`
      select a.id, o.slug as "orgSlug", a.private_of as "projectId", p.key as "projectKey"
      from spec_projects a join spec_projects p on p.org_id = a.org_id and p.id = a.private_of join organizations o on o.id = a.org_id
      where a.org_id = ${tx.orgId} and a.kind = 'private' and a.private_to = ${userId} order by p.key`)
    for (const area of areas) {
      const inside = await inOrg(async (tx) => {
        const project = await findLiveProject(tx, area.projectId)
        if (!project || !(await privateAreaIn(tx, userId, project))) return null
        const files = await tx.named('knowledge.private.export_files')<{ id: string; name: string; folderId: string | null; documentId: string | null; isPage: boolean }>`
          select id, name, folder_id as "folderId", document_id as "documentId", kind = 'note' as "isPage" from knowledge_files
          where org_id = ${tx.orgId} and project_id = ${area.id} and status <> 'deleted' order by created_at, id`
        const tree = await placeTree(tx, area.id, { leaves: false })
        return { files, tree, pathOf: byEitherId(files, exportPaths(tree.all(), files, safeSegment)) }
      })
      if (!inside) {
        closed++
        continue
      }
      const root = `private-area/${safeSegment(area.orgSlug)}/${safeSegment(area.projectKey)}`
      for (const { id } of inside.files) {
        if (ctx.signal.aborted) throw new Error('the job was taken over')
        const { file, text, objectId } = await inOrg((tx) => fileOf(tx, id))
        const place = inside.pathOf.get(id)!
        const path = text === null && objectId === null ? null : `${root}/${place}`
        if (path && text !== null) ctx.archive.addText(path, redactSecretsInText(linksInExport(text, place, inside.pathOf)))
        if (path && objectId !== null) await ctx.archive.addStream(path, await ctx.deps.objects.read(orgId, objectId), ctx.signal)
        if (path) files++
        else unread++
        list.push({
          id,
          orgId,
          project: { id: area.projectId, key: area.projectKey },
          name: file.name,
          folder: file.folderId ? inside.tree.path(file.folderId).map((f) => f.name) : [],
          kind: file.kind,
          description: file.description,
          contentType: file.contentType,
          sizeBytes: Number(file.sizeBytes),
          status: file.status,
          createdAt: new Date(file.createdAt).toISOString(),
          updatedAt: new Date(file.updatedAt).toISOString(),
          file: path,
        })
      }
    }
  }
  ctx.archive.addJson('private-area.json', list)
  const notes = [
    ...(unread > 0 ? [`${unread} are listed in private-area.json without their contents: they are not read yet, or wait for a decision.`] : []),
    ...(closed > 0 ? [`What you keep for yourself in ${closed === 1 ? 'a project' : `${closed} projects`} where you have no role any more is not included.`] : []),
  ]
  if (notes.length > 0) ctx.note(PRIVATE_AREA_EXPORT_PART, notes.join(' '))
  ctx.count('privateFiles', list.length)
  ctx.count('privateFilesWithContents', files)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerPrivateAreaExportPart(): void {
  if (registered) return
  registerExportPart('personal', PRIVATE_AREA_EXPORT_PART, privateAreaPart)
  registered = true
}
