/** The types of files that the readers know, without the parsers that read them. */

/** Office's formats of before 2007, RTF and OpenDocument (DRD-11): LibreOffice makes a file of today's format of each first (`old-office.ts`). */
export const OLD_OFFICE_CONTENT_TYPES = [
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/rtf',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
] as const
export type OldOfficeContentType = (typeof OLD_OFFICE_CONTENT_TYPES)[number]

/** Saved emails (DRD-11, `message.ts`): `.msg` of Outlook and `.eml`. */
export const MESSAGE_CONTENT_TYPES = ['application/vnd.ms-outlook', 'message/rfc822'] as const
export type MessageContentType = (typeof MESSAGE_CONTENT_TYPES)[number]

/** Transcripts of meetings (DRD-14, `transcript.ts`): `.vtt` and `.srt`. */
export const TRANSCRIPT_CONTENT_TYPES = ['text/vtt', 'application/x-subrip'] as const
export type TranscriptContentType = (typeof TRANSCRIPT_CONTENT_TYPES)[number]

/** Every type that has a reader. */
export const READABLE_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-visio.drawing.main+xml',
  'application/vnd.jgraph.mxfile',
  ...OLD_OFFICE_CONTENT_TYPES,
  ...MESSAGE_CONTENT_TYPES,
  ...TRANSCRIPT_CONTENT_TYPES,
  'text/csv',
  'text/markdown',
  'text/plain',
  'text/html',
] as const
export type ReadableContentType = (typeof READABLE_CONTENT_TYPES)[number]

/** Pictures of which the first bytes say what they are (`image-info.ts`). */
export type ImageContentType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** LibreOffice's program, looked for in PATH. */
export const OFFICE_COMMAND = 'soffice'

export const isOldOfficeType = (contentType: string): contentType is OldOfficeContentType => (OLD_OFFICE_CONTENT_TYPES as readonly string[]).includes(contentType)
export const isMessageType = (contentType: string): contentType is MessageContentType => (MESSAGE_CONTENT_TYPES as readonly string[]).includes(contentType)
export const isTranscriptType = (contentType: string): contentType is TranscriptContentType => (TRANSCRIPT_CONTENT_TYPES as readonly string[]).includes(contentType)
