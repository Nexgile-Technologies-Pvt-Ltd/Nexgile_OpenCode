/**
 * PLT-17's `skill_bundle` object class (SAG-03 step 1): the tar of each Skills Library version, in the `objects`
 * bucket, written by the server (`finishServerUpload`), kept until its version is deleted and counted toward the
 * storage quota. Each object's `owner_ref` is `library_skill:<skillId>:<version>`.
 *
 * `canRead` (PLT-17's object routes): any member of the organisation for an approved version; the person who
 * published it and Admins for a pending or rejected one; a token only with `skills:read`. Anyone else gets PLT-17's
 * 404. Runners never get a signed URL: they read bundles through the internal runner route (M3).
 *
 * The size limit is 10 MB of files plus the tar's own headers (at most 200 files, each with a header, a long-name
 * record and padding), so a bundle that passed the 10 MB rule is never refused here.
 */
import { LIBRARY_BUNDLE_CONTENT_TYPE, LIBRARY_BUNDLE_MAX_BYTES, LIBRARY_BUNDLE_MAX_FILES } from '@nexgile/platform-client'
import { memberIdOf, scopesOf } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { RequestContext } from '../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../modules/storage/classes.ts'

export const SKILL_BUNDLE_CLASS = 'skill_bundle'

/** 10 MB of files, 2 KiB of headers and padding per file, and the tar's closing blocks. */
export const SKILL_BUNDLE_OBJECT_MAX_BYTES = LIBRARY_BUNDLE_MAX_BYTES + LIBRARY_BUNDLE_MAX_FILES * 2048 + 1024

const OWNER_REF = /^library_skill:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([1-9][0-9]{0,6})$/

export const skillBundleOwnerRef = (skillId: string, version: number): string => `library_skill:${skillId}:${version}`

/** The skill and version of a `library_skill:<id>:<version>` owner reference, or null. */
export function versionOfOwnerRef(ownerRef: string | null | undefined): { skillId: string; version: number } | null {
  const m = OWNER_REF.exec(ownerRef ?? '')
  return m ? { skillId: m[1]!, version: Number(m[2]) } : null
}

/** The class's read rule, on the route's own transaction. */
export async function canReadSkillBundle(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<boolean> {
  const ref = versionOfOwnerRef(object.ownerRef)
  const tx = ctx.org?.tx
  const userId = memberIdOf(ctx.principal)
  if (!ref || !tx || !ctx.org || !userId || !object.orgId || object.orgId !== tx.orgId) return false
  const scopes = scopesOf(ctx.principal)
  if (scopes && !scopesCover(scopes, 'skills.read')) return false
  const rows = await tx.named('skills_library.object_version')<{ review: string; published_by: string | null }>`
    select review, published_by from library_skill_versions
    where org_id = ${tx.orgId} and object_id = ${object.id} and skill_id = ${ref.skillId} and version = ${ref.version}`
  const v = rows[0]
  if (!v) return false
  return v.review === 'approved' || v.published_by === userId || memberAllows(ctx.org.standing, 'skills.review')
}

/** The class as PLT-17's registry holds it (modules/storage/classes.ts). */
export const SKILL_BUNDLE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SAG-03',
  maxBytes: SKILL_BUNDLE_OBJECT_MAX_BYTES,
  contentTypes: [LIBRARY_BUNDLE_CONTENT_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: canReadSkillBundle,
}
