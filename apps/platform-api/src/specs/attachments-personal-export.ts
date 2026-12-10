/**
 * A person's attachments in their personal export (SPC-17, OPS-07's `registerExportPart`): the part `attachments`
 * writes `attachments.json`, every ready attachment the person uploaded in each organisation they belong to (what it
 * belongs to, its name, type, size and SHA-256), and each one's file as `attachments/<attachmentId>-<safeAssetName>`.
 * A file that cannot be read (deleted meanwhile, storage unavailable) is listed in the manifest's notes by id.
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.spec_attachments` (privacy/export-tables.ts), held equal to the
 * data inventory by privacy/__tests__/export.test.ts.
 */
import { registerExportPart, type ExportPartContext } from '../privacy/index.ts'
import { safeAssetName } from './attachment-names.ts'

export const ATTACHMENTS_EXPORT_PART = 'attachments'

interface AttachmentExportRow {
  id: string
  org_id: string
  project_id: string
  target_type: string
  target_id: string
  document_id: string | null
  name: string
  content_type: string
  size_bytes: number
  sha256: string
  width: number | null
  height: number | null
  created_by: string
  created_at: Date
  deleted_at: Date | null
  object_id: string | null
}

const iso = (v: Date | null): string | null => (v ? new Date(v).toISOString() : null)

/** The part: the person's attachments and their files, organisation by organisation, oldest first. */
export async function attachmentsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.attachments.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'specs.attachments.export_orgs' },
  )
  const rows: AttachmentExportRow[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('specs.attachments.export_mine')<AttachmentExportRow>`
          select id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes::int as size_bytes, sha256,
            width, height, created_by, created_at, deleted_at, object_id
          from spec_attachments where org_id = ${tx.orgId} and created_by = ${ctx.userId} and status = 'ready'
          order by created_at, id`,
        { name: 'specs.attachments.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'attachments.json',
    rows.map((a) => ({
      id: a.id,
      orgId: a.org_id,
      projectId: a.project_id,
      target: { type: a.target_type, id: a.target_id, documentId: a.document_id },
      name: a.name,
      contentType: a.content_type,
      sizeBytes: a.size_bytes,
      sha256: a.sha256,
      width: a.width,
      height: a.height,
      createdBy: a.created_by,
      createdAt: iso(a.created_at),
      deletedAt: iso(a.deleted_at),
      file: a.object_id ? `attachments/${a.id}-${safeAssetName(a.name)}` : null,
    })),
  )
  let files = 0
  for (const a of rows) {
    if (!a.object_id) continue
    try {
      await ctx.archive.addStream(`attachments/${a.id}-${safeAssetName(a.name)}`, await ctx.deps.objects.read(a.org_id, a.object_id), ctx.signal)
      files++
    } catch (err) {
      if (ctx.signal.aborted) throw err
      ctx.note('attachments', `The file of attachment ${a.id} could not be read; it is listed in attachments.json without it.`)
    }
  }
  ctx.count('attachments', rows.length)
  ctx.count('attachmentFiles', files)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerAttachmentsExportPart(): void {
  if (registered) return
  registerExportPart('personal', ATTACHMENTS_EXPORT_PART, attachmentsPart)
  registered = true
}
