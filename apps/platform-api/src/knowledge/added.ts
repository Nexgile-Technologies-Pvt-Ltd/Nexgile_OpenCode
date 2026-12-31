/**
 * EAS-4: what became of the files that a person has just added, for the page that follows a hundred of them: one question about all,
 * where each was asked about by itself before.
 *
 * `extentOf` says how much was read of a file, in the measure that people have for it: pages, slides, sheets, minutes, or words where
 * the file itself knows no pages.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_ADDED_MAX, type KnowledgeAdded, type KnowledgeExtent } from '@nexgile/platform-client'
import { INGEST_JOB } from './queue.ts'
import { addedFiles } from './files.ts'

const SHEET_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.oasis.opendocument.spreadsheet',
])
const TRANSCRIPT_TYPES = new Set(['text/vtt', 'application/x-subrip'])
/** What the converter writes above a sheet, a slide and a block of a transcript (packages/file-readers). */
const SHEET = /^## (?!Named ranges$)/gm
const SLIDE = /^## Slide \d+/gm
const BLOCK = /^## (\d{2,}):(\d{2}):(\d{2})/gm

export function extentOf(read: { markdown: string; contentType: string; pages: number | undefined }): KnowledgeExtent | null {
  const { markdown, contentType, pages } = read
  if (pages) return { unit: 'pages', count: pages }
  if (SHEET_TYPES.has(contentType)) return counted('sheets', markdown.match(SHEET)?.length)
  const slides = markdown.match(SLIDE)?.length
  if (slides && contentType.includes('presentation')) return { unit: 'slides', count: slides }
  const last = TRANSCRIPT_TYPES.has(contentType) || contentType.startsWith('audio/') || contentType.startsWith('video/') ? [...markdown.matchAll(BLOCK)].at(-1) : undefined
  if (last) return { unit: 'minutes', count: Math.max(1, Math.round(Number(last[1]) * 60 + Number(last[2]) + Number(last[3]) / 60)) }
  return counted('words', markdown.match(/[\p{L}\p{N}]\S*/gu)?.length)
}
const counted = (unit: KnowledgeExtent['unit'], count: number | undefined): KnowledgeExtent | null => (count ? { unit, count } : null)

export async function storeExtent(tx: OrgTx, at: { fileId: string; version: number }, extent: KnowledgeExtent | null): Promise<void> {
  await tx.named('knowledge.versions.extent')`
    update knowledge_versions set extent = ${extent}::jsonb where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
}

/** The files of a place whose version of now this person added since `since`, the newest first. */
export async function listAdded(tx: OrgTx, projectId: string | null, userId: string, since: string): Promise<KnowledgeAdded> {
  const { files, hasMore } = await addedFiles(tx, projectId, { by: userId, since, limit: KNOWLEDGE_ADDED_MAX })
  if (files.length === 0) return { files: [], hasMore }
  const ids = `{${files.map((f) => f.id).join(',')}}`
  const extents = await tx.named('knowledge.added.extents')<{ id: string; extent: KnowledgeExtent | null }>`
    select f.id, v.extent from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${ids}::uuid[])`
  const reading = files.some((f) => f.status === 'processing')
    ? await tx.named('knowledge.added.reading')<{ id: string }>`
        select payload ->> 'fileId' as id from jobs where org_id = ${tx.orgId} and kind = ${INGEST_JOB} and status = 'running'`
    : []
  const [extentOfFile, beingRead] = [new Map(extents.map((e) => [e.id, e.extent])), new Set(reading.map((r) => r.id))]
  return { files: files.map((file) => ({ file, extent: file.status === 'ready' ? (extentOfFile.get(file.id) ?? null) : null, isBeingRead: file.status === 'processing' && beingRead.has(file.id) })), hasMore }
}
