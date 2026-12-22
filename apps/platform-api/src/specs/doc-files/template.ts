/**
 * An organisation's Word template (SGN-3, `org_word_templates`): owners and admins upload a Word file, every member
 * sees which one is used, and each Word file made from then on takes its styles, lists, page, header and footer over.
 *
 * The upload is somebody else's file: the file maker's process reads it (`word-template.ts`) and makes the copy that is
 * stored, without the file's own text, its macros and its links to the outside. An upload that is refused (422
 * `word_template_refused`, `details.reason`) changes nothing.
 */
import { join } from 'node:path'
import type { Db, OrgTx } from '@nexgile/db'
import { DOCX_CONTENT_TYPE, type WordTemplate, type WordTemplateFound, type WordTemplateRefusal } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { SpecsChangeActor } from '../store.ts'
import { inMakerFolder, MakerFailed, runMaker, type RunMakerOptions } from '../../doc-files/run-maker.ts'

export interface TemplateEnv {
  db: Db
  objects: Pick<ObjectsService, 'putFromServer' | 'delete'>
  audit: AuditSink
  now: () => number
  /** Tests only. */
  maker?: RunMakerOptions
}

/** The organisation's template, or null for the built-in look. */
export async function readWordTemplate(tx: OrgTx): Promise<WordTemplate | null> {
  const [row] = await tx.named('specs.word_template.get')<Omit<WordTemplate, 'updatedAt'> & { updatedAt: Date }>`
    select t.name, t.found, t.updated_at as "updatedAt", t.updated_by as "updatedBy", u.display_name as "updatedByName"
    from org_word_templates t left join users u on u.id = t.updated_by where t.org_id = ${tx.orgId}`
  return row ? { ...row, updatedAt: row.updatedAt.toISOString() } : null
}

/** The object of the cleaned template, for the file maker; null for the built-in look. */
export async function templateObject(tx: OrgTx): Promise<string | null> {
  const [row] = await tx.named('specs.word_template.object')<{ objectId: string }>`select object_id as "objectId" from org_word_templates where org_id = ${tx.orgId}`
  return row?.objectId ?? null
}

async function lockedObject(tx: OrgTx): Promise<string | null> {
  await tx.named('specs.word_template.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.word_template:${tx.orgId}`}, 0))`
  return templateObject(tx)
}

const refused = (reason: WordTemplateRefusal) => new ApiError('word_template_refused', undefined, { details: { reason } })

/** Reads the upload in the maker's process, stores the clean copy and uses it from now on. Runs outside a transaction. */
export async function putWordTemplate(env: TemplateEnv, orgId: string, actor: SpecsChangeActor & { userId: string }, name: string, file: Uint8Array): Promise<WordTemplate> {
  return inMakerFolder(async (folder) => {
    await Bun.write(join(folder, 'in'), file)
    const answer = await runMaker<WordTemplateFound>(folder, 'template', env.maker).catch((err: unknown) => {
      // a file that ends the process is not one to use
      if (err instanceof MakerFailed) throw refused(err.reason === 'failed' ? 'unreadable' : 'too_large')
      throw err
    })
    if ('refused' in answer) throw refused(answer.refused as WordTemplateRefusal)
    const found = answer.ok
    const object = await env.objects.putFromServer({
      orgId,
      class: 'word_template',
      fileName: 'template.docx',
      contentType: DOCX_CONTENT_TYPE,
      body: Bun.file(join(folder, 'out')).stream(),
      createdBy: actor.userId,
      ownerRef: `word_template:${orgId}`,
    })
    try {
      return await env.db.withOrg(
        orgId,
        async (tx) => {
          const before = await lockedObject(tx)
          await tx.named('specs.word_template.put')`
            insert into org_word_templates (org_id, object_id, name, found, updated_by, updated_at)
            values (${orgId}, ${object.id}, ${name}, ${found as unknown as Record<string, unknown>}::jsonb, ${actor.userId}, ${new Date(env.now())})
            on conflict (org_id) do update set object_id = excluded.object_id, name = excluded.name, found = excluded.found, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
          if (before) await env.objects.delete(tx, orgId, before)
          await env.audit.record({ ...entry(tx, actor), action: 'specs.word_template.changed', details: { bytes: file.byteLength, styles: found.styles, missing_styles: found.missingStyles.length, header: found.header, footer: found.footer } }, tx)
          return (await readWordTemplate(tx))!
        },
        { userId: actor.userId, name: 'specs.word_template.put' },
      )
    } catch (err) {
      await env.db.withOrg(orgId, (tx) => env.objects.delete(tx, orgId, object.id), { name: 'specs.word_template.undo' })
      throw err
    }
  })
}

/** Goes back to the built-in look; without a template there is nothing to do. */
export async function removeWordTemplate(tx: OrgTx, env: Pick<TemplateEnv, 'objects' | 'audit'>, actor: SpecsChangeActor & { userId: string }): Promise<void> {
  const before = await lockedObject(tx)
  if (!before) return
  await tx.named('specs.word_template.delete')`delete from org_word_templates where org_id = ${tx.orgId}`
  await env.objects.delete(tx, tx.orgId, before)
  await env.audit.record({ ...entry(tx, actor), action: 'specs.word_template.removed', details: {} }, tx)
}

/** The rest of an audit entry on the organisation's template by `actor`. */
const entry = (tx: OrgTx, actor: SpecsChangeActor & { userId: string }) => ({
  orgId: tx.orgId,
  actor: { type: 'user' as const, id: actor.userId },
  target: { type: 'organization' as const, id: tx.orgId },
  outcome: 'success' as const,
  requestId: actor.meta?.requestId ?? null,
  ip: actor.meta?.ip ?? null,
  userAgent: actor.meta?.userAgent ?? null,
})
