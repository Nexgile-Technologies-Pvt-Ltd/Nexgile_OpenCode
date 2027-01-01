/**
 * The text of a file with scanned pages (DRD-5), put together from its pages as they are now, for the two that change
 * them after the file was converted: the job that reads them (recognise-job.ts) and a person who corrects one
 * (page-corrections.ts). All in the caller's transaction, which has locked the file.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeReadingNote } from '@nexgile/platform-client'
import { hiddenOfPages, reportOfPages, textOfPages, textsOfPages, type KnowledgePage } from './file-pages.ts'
import type { HiddenLines } from './hidden-lines.ts'
import { imageText, storeText, type CheckedImage } from './ingest.ts'
import { isKnowledgeImageType } from './limits.ts'
import { droppedCorrections, pagesOf, type VersionRef } from './page-store.ts'
import { confirmedDescriptions, parseStoredPictures } from './pictures/store.ts'
import { describePages } from './pictures/text.ts'
import { parseReadingReport } from './reading-report.ts'
import { replaceReadingReport } from './report-store.ts'

export interface FileNow {
  projectId: string | null
  name: string
  description: string | null
  /** Null: its bytes are at its source (SRC-11). */
  objectId: string | null
  contentType: string
  uploadedAt: Date
  /** The version's pictures (DRD-8). */
  pictures: unknown
  report: unknown
  personalData: string | null
  personalDataDecision: unknown
  personalDataAsk: boolean
}

/** The file while the version is its text: `ready`, the current one, and no note of the editor. `lock`: until the transaction ends. */
export async function fileNow(tx: OrgTx, at: VersionRef, opts: { lock: boolean }): Promise<FileNow | null> {
  if (opts.lock) await tx.named('knowledge.pages.lock')`select 1 from knowledge_files where id = ${at.fileId} and org_id = ${tx.orgId} for no key update`
  const [row] = await tx.named('knowledge.pages.file')<FileNow>`
    select f.project_id as "projectId", f.name, f.description, v.object_id as "objectId", v.content_type as "contentType", v.uploaded_at as "uploadedAt", v.pictures,
      v.reading_report as report, v.personal_data as "personalData", v.personal_data_decision as "personalDataDecision", v.personal_data_ask as "personalDataAsk"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${at.fileId} and f.org_id = ${tx.orgId} and f.status = 'ready' and f.current_version = ${at.version} and f.document_id is null and (v.object_id is not null or v.original_ref is not null)`
  return row ?? null
}

export interface PagesNow {
  pages: KnowledgePage[]
  /** What each page gives to the text; none for an image. */
  texts: string[]
  /** Null for an image whose bytes were not looked at: its text begins with its size. */
  text: string | null
  report: KnowledgeReadingNote[]
  /** DRD-9: the hidden lines in the text. */
  hidden: HiddenLines[]
}

/** The version's pages with the text and the reading notes that come of them. */
export async function pagesNow(tx: OrgTx, at: VersionRef, file: FileNow, image: CheckedImage | null): Promise<PagesNow> {
  const pages = await pagesOf(tx, at)
  const isImage = isKnowledgeImageType(file.contentType)
  const shown = isImage ? pages : describePages(pages, parseStoredPictures(file.pictures), await confirmedDescriptions(tx, at.fileId))
  const own = isImage ? (image ? imageText(image, file.name, file.description) : null) : shown.map((p) => p.text).join('')
  return {
    pages,
    texts: isImage ? [] : textsOfPages(shown),
    text: own === null ? null : textOfPages(own, file.contentType, shown),
    hidden: hiddenOfPages(pages),
    report: reportOfPages(parseReadingReport(file.report), file.contentType, shown, await droppedCorrections(tx, at)),
  }
}

/** Makes it what the file says: its chunks and its reading notes. */
export async function storePages(tx: OrgTx, at: VersionRef, file: FileNow, { text, texts, report }: PagesNow): Promise<void> {
  const left = text === null ? null : await storeText(tx, { ...at, projectId: file.projectId }, text, texts)
  await replaceReadingReport(tx, { ...at, report: left ? [...report.filter((note) => note.code !== 'addresses_ai'), ...left.notes] : report })
}
