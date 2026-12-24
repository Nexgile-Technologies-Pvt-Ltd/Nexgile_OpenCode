/**
 * The images of a spec's documents in an export and an import (SPC-17 step 8, on SPC-13's repository sync).
 *
 * In the platform a document image is `![alt](/api/v1/orgs/<org>/attachments/<id>)`. A repository cannot read that
 * address, so an export writes each image of a spec's document beside the spec's files and points the Markdown there:
 *
 * - the link becomes `](assets/<id>-<safeAssetName(name)>` (relative to the document, so it shows on GitHub), for
 *   every attachment of this organisation the text names that is a ready image of a document of the same project and
 *   whose file is there (deleted ones too: a restored version may show one);
 * - the file goes to `<specs root>/<slug>/assets/<id>-<name>` with its stored bytes (paths.ts allows exactly that
 *   shape, so a name never reaches outside the spec's folder);
 * - other links (another organisation's, another project's, an attachment that is gone) are written as they are.
 *
 * An import reads the links back: `](assets/<id>-…` becomes the attachment's address again when `<id>` is an image
 * of a document of the project, so a commit an export made imports to byte-identical Markdown. Any other
 * `](assets/<name>` link to a file of the spec's `assets/` folder is a file added in the repository: it goes through
 * the checks of an upload (an image of an allowed type, 10 MB, its size from its header) and becomes a new attachment
 * of the document (import.ts); one that fails is named in the preview with its reason and its link stays as written.
 * A link to a file the folder does not have stays as written too (it shows its alt text). A file whose bytes an image of
 * the spec holds already is that image, not another one: an import adds each file once, however often it is repeated.
 *
 * Product and steering documents keep their attachment addresses as they are (their folder holds no assets).
 */
import type { OrgTx } from '@nexgile/db'
import { ATTACHMENT_LIMITS } from '@nexgile/platform-client'
import { inspectAttachment } from '../attachment-inspect.ts'
import { attachmentIdOfAssetPath, assetPath } from '../attachment-names.ts'

/** The images one export commits and one import reads (docs/cloud/limits.md): bytes, and files. */
export const ASSET_LIMITS = {
  exportBytes: 100 * 1024 * 1024,
  importFiles: 200,
  importBytes: 100 * 1024 * 1024,
} as const

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_ONLY = new RegExp(`^${UUID}$`)

/** An image of a document of the project, as an export writes it. */
export interface AssetAttachment {
  id: string
  name: string
  objectId: string
  sizeBytes: number
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

const attachmentUrl = (orgId: string, id: string) => `/api/v1/orgs/${orgId}/attachments/${id}`

function exportLinks(orgId: string): RegExp {
  return new RegExp(`\\]\\(/api/v1/orgs/${escapeRegex(orgId)}/attachments/(${UUID})(?=[\\s)])`, 'g')
}

/** `](assets/<id>-<safe name>`: the links an export writes. */
const EXPORTED_LINKS = new RegExp(`\\]\\((assets/(${UUID})-[A-Za-z0-9._-]{1,80})(?=[\\s)])`, 'g')

/** `](assets/<one path segment>`: any link into the spec's `assets/` folder. */
const FOLDER_LINKS = /\]\(assets\/([^\s()<>/\\]{1,255})(?=[\s)])/g

/** The attachment ids this organisation's links in `markdown` name, in order, once each. Pure. */
export function attachmentIdsIn(markdown: string, orgId: string): string[] {
  const ids = new Set<string>()
  for (const m of markdown.matchAll(exportLinks(orgId))) ids.add(m[1]!)
  return [...ids]
}

/** `markdown` with each link to a known attachment pointing at its `assets/` file, and the ids it points at. Pure. */
export function toAssetLinks(markdown: string, orgId: string, known: ReadonlyMap<string, Pick<AssetAttachment, 'name'>>): { markdown: string; used: string[] } {
  const used = new Set<string>()
  const out = markdown.replace(exportLinks(orgId), (whole, id: string) => {
    const a = known.get(id)
    if (!a) return whole
    used.add(id)
    return `](${assetPath(id, a.name)}`
  })
  return { markdown: out, used: [...used] }
}

/** `markdown` with each `assets/<id>-…` link of a known attachment pointing at the attachment again. Pure. */
export function fromAssetLinks(markdown: string, orgId: string, known: ReadonlySet<string>): string {
  if (!markdown.includes('](assets/')) return markdown
  return markdown.replace(EXPORTED_LINKS, (whole, path: string, id: string) => (attachmentIdOfAssetPath(path) === id && known.has(id) ? `](${attachmentUrl(orgId, id)}` : whole))
}

/** The attachment ids of `assets/<id>-…` links in `markdown`. Pure. */
export function assetIdsIn(markdown: string): string[] {
  const ids = new Set<string>()
  for (const m of markdown.matchAll(EXPORTED_LINKS)) ids.add(m[2]!)
  return [...ids]
}

/** A link's file name as the repository's tree holds it (percent-decoded), or null for one that is not a plain name. */
function folderName(raw: string): string | null {
  let name: string
  try {
    name = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (name === '.' || name === '..' || /[/\\\x00-\x1f\x7f]/.test(name)) return null
  return name
}

/** The names of the `assets/` files `markdown` links to, in order, once each. Pure. */
export function assetNamesIn(markdown: string): string[] {
  if (!markdown.includes('](assets/')) return []
  const names = new Set<string>()
  for (const m of markdown.matchAll(FOLDER_LINKS)) {
    const name = folderName(m[1]!)
    if (name !== null) names.add(name)
  }
  return [...names]
}

/** `markdown` with each link to `assets/<name>` of `added` (name → new attachment id) pointing at that attachment. Pure. */
export function toAddedAssets(markdown: string, orgId: string, added: ReadonlyMap<string, string>): string {
  if (added.size === 0 || !markdown.includes('](assets/')) return markdown
  return markdown.replace(FOLDER_LINKS, (whole, raw: string) => {
    const name = folderName(raw)
    const id = name === null ? undefined : added.get(name)
    return id ? `](${attachmentUrl(orgId, id)}` : whole
  })
}

const IMAGE_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** The image type of a repository file by its extension (an image of a document is PNG, JPEG, GIF or WebP), or null. */
export function assetImageType(name: string): string | null {
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1]?.toLowerCase()
  return (ext && IMAGE_TYPES[ext]) ?? null
}

/** Why a repository file cannot become an image of a document. */
export type AssetRefusal = 'asset_too_large' | 'asset_type_not_allowed' | 'image_too_large'

/** The checks of an upload (step 4) on a file of the spec's `assets/` folder. Pure. */
export function checkAssetFile(name: string, bytes: Uint8Array): { ok: true; contentType: string; width: number; height: number } | { ok: false; reason: AssetRefusal } {
  if (bytes.byteLength > ATTACHMENT_LIMITS.maxBytes) return { ok: false, reason: 'asset_too_large' }
  const contentType = assetImageType(name)
  if (!contentType) return { ok: false, reason: 'asset_type_not_allowed' }
  const verdict = inspectAttachment(bytes, contentType)
  if (!verdict.ok) return { ok: false, reason: verdict.reason === 'image_too_large' ? 'image_too_large' : 'asset_type_not_allowed' }
  return { ok: true, contentType, width: verdict.width!, height: verdict.height! }
}

/** The attachment's name of a repository file: control characters dropped, at most 200 characters keeping the extension. */
export function assetAttachmentName(name: string): string {
  const clean = name.replace(/[\x00-\x1f\x7f-\x9f]+/g, '').trim() || 'image'
  if (clean.length <= ATTACHMENT_LIMITS.nameChars) return clean
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(clean)?.[0] ?? ''
  return `${clean.slice(0, ATTACHMENT_LIMITS.nameChars - ext.length)}${ext}`
}

/** Ready images of documents of `projectId` among `ids` whose file is there (deleted ones too). */
export async function documentImages(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, AssetAttachment>> {
  const wanted = [...new Set(ids)].filter((id) => UUID_ONLY.test(id))
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.repo_sync.assets')<AssetAttachment>`
    select a.id, a.name, a.object_id as "objectId", a.size_bytes::int as "sizeBytes"
    from spec_attachments a
    join objects o on o.id = a.object_id and o.org_id = a.org_id and o.state = 'ready'
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.target_type = 'document' and a.status = 'ready'
      and a.id = any(${`{${wanted.join(',')}}`}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/** The ready images of the documents of each spec of `slugs`, by their bytes: slug, then SHA-256 (hex), then id. One that its document shows goes first; a deleted one is there too, because a text may still show it. */
export async function imagesOfSpecs(tx: OrgTx, projectId: string, slugs: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>()
  if (slugs.length === 0) return out
  const rows = await tx.named('specs.repo_sync.images_of_specs')<{ slug: string; sha256: string; id: string }>`
    select s.slug, a.sha256, a.id from spec_attachments a
    join objects o on o.id = a.object_id and o.org_id = a.org_id and o.state = 'ready'
    join spec_documents d on d.id = a.target_id and d.org_id = a.org_id and d.deleted_at is null
    join specs s on s.id = d.spec_id and s.org_id = d.org_id and s.deleted_at is null
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.target_type = 'document' and a.status = 'ready'
      and s.slug in (select jsonb_array_elements_text((${{ v: slugs }}::jsonb) -> 'v'))
    order by position(a.id::text in d.markdown) > 0, (a.deleted_at is null), a.created_at desc, a.id desc`
  // the last row of the same bytes wins: one that its document shows, one that is not deleted, the oldest
  for (const r of rows) out.set(r.slug, (out.get(r.slug) ?? new Map<string, string>()).set(r.sha256, r.id))
  return out
}

/** SHA-256 of a file's bytes, as `spec_attachments.sha256` keeps it. */
export const sha256OfFile = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

/** How many images each of `documentIds` holds now (not deleted, not refused). */
export async function imageCounts(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, number>> {
  const wanted = [...new Set(documentIds)].filter((id) => UUID_ONLY.test(id))
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.repo_sync.image_counts')<{ documentId: string; n: number }>`
    select target_id as "documentId", count(*)::int as n from spec_attachments
    where org_id = ${tx.orgId} and target_type = 'document' and target_id = any(${`{${wanted.join(',')}}`}::uuid[])
      and deleted_at is null and status <> 'refused'
    group by target_id`
  return new Map(rows.map((r) => [r.documentId, r.n]))
}
