/**
 * The documents of a Studio project that agents search (docs/agents/knowledge.md, "Documents of a package"). They are files of the package,
 * `documents/<id>.md`, so they are saved, compared and released like every other file. This is only the way from a PDF, a file of an office,
 * an email or a page to such a text:
 *
 * POST /api/v1/orgs/:orgId/studio/projects/:projectId/documents/read?name=   studio.documents.read
 *
 * Nothing is kept here. The person sees what was read, and saves it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { STUDIO_DOCUMENT_TYPES, StudioDocumentQuery } from './studio-assistant.ts'
import { studioWrite } from './studio-rights.ts'

/** Files of an office, tables and emails. A project takes them as documents too where the flag `studio.gaps.fil` is on (FIL-3). */
export const STUDIO_OFFICE_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
} as const

export const STUDIO_DOCUMENT_LIMITS = {
  fileBytes: 20 * 1024 * 1024,
  /** Characters of the text of one file: three documents of a package, about 650 pages. The converter gives no more. */
  chars: 2_000_000,
} as const

const Count = z.number().int().min(0)

/** The text of a file, as Markdown. */
export const StudioReadDocument = z.strictObject({
  /** The name of the file, on one line. */
  name: z.string(),
  /** Its first heading. Null: it has none, and the name of the file says what it is. */
  title: z.string().nullable(),
  /** With the pages of a PDF in its headings, so that an answer can name them. Signs that nobody sees are not in it. */
  text: z.string(),
  /** Null: this kind of file has no pages. */
  pages: Count.nullable(),
  /** Pages that are pictures: nothing of them was read. */
  scanned: Count,
  /** Signs that nobody sees and that were taken out. */
  unseen: Count,
  /** What the reader has noticed in a file of an office, by the codes of the reading report of Knowledge: hidden sheets, pictures that nobody read. Left out when there is nothing. */
  notes: z.array(z.strictObject({ code: z.string(), count: Count })).min(1).optional(),
})
export type StudioReadDocument = z.infer<typeof StudioReadDocument>

export const STUDIO_DOCUMENT_ROUTES = {
  'studio.documents.read': defineRoute({
    id: 'studio.documents.read', ...studioWrite, method: 'POST', path: '/api/v1/orgs/:orgId/studio/projects/:projectId/documents/read',
    params: z.strictObject({ orgId: Id, projectId: Id }), query: StudioDocumentQuery, response: StudioReadDocument,
    idempotency: { refuse: 'nothing is kept: the same file gives the same text again' }, maxBodyBytes: STUDIO_DOCUMENT_LIMITS.fileBytes,
    rawBody: { contentTypes: [...Object.values(STUDIO_DOCUMENT_TYPES), ...Object.values(STUDIO_OFFICE_TYPES)], timeoutSeconds: 100 },
  }),
} as const
