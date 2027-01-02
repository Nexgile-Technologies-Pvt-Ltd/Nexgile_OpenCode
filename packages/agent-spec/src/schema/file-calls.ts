/**
 * Calls about files in a system that keeps them in folders (`sharepoint`, `sftp`) or beside its records (`servicenow`): look what is there, fetch
 * one, put one there, make a folder, take one away (docs/agents/file-places.md).
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { text } from './text.ts'
import { TemplateSchema } from './values.ts'

/** What happens when a file with this name is there already. Which of them a system can do says `WAYS_OF_KIND`. */
export const WHEN_THERE = ['refuse', 'rename', 'replace', 'both'] as const
export type WhenThere = (typeof WHEN_THERE)[number]

/** The name of a table or of a column, as the system has it. */
export const ColumnNameSchema = text({ max: 200, lines: 'one' })

/** A record that has files, as in ServiceNow. */
export const RecordPlaceSchema = z.strictObject({
  table: ColumnNameSchema.describe('The table of the record: "incident".'),
  record: TemplateSchema.describe('The id of the record: "${input.ticketId}".'),
})
const place = z.union([TemplateSchema, RecordPlaceSchema], { error: 'Write a folder, such as "Claims/2026", or for ServiceNow a record: { table: incident, record: "${input.ticketId}" }.' })
const FOLDER = 'A folder below the one that the settings of the connection name: "Claims/${input.year}". "/" is that folder itself. For ServiceNow a record: { table: incident, record: "${input.ticketId}" }.'
const ONE = 'its "id", as a list or an action gives it, or for a folder its path: "Claims/2026/Contract.pdf". For a record its name, and then the newest with that name'
const FROM = 'Only for ServiceNow, and needed there: the record that the file belongs to. Then nobody gets a file of another record with a number.'

export const FilesReadCallSchema = z.strictObject({
  files_in: place.describe(`Where the files are. ${FOLDER}`),
  named: TemplateSchema.describe('Only files with this name. "*" stands for any signs: "*.pdf". Small and capital letters are the same.').optional(),
  limit: z.int().min(1).max(PACKAGE_LIMITS.filesOfRead).describe('The most files. The newest come first.'),
})
export const FetchFileCallSchema = z.strictObject({
  fetch: TemplateSchema.describe(`One file: ${ONE}.`),
  from: RecordPlaceSchema.describe(FROM).optional(),
})
export const PutFileCallSchema = z.strictObject({
  put: TemplateSchema.describe('The file: a field of the input with "format: file", "${input.letter}".'),
  into: place.describe(`Where it goes. ${FOLDER} A folder that is not there yet is made.`),
  name: TemplateSchema.describe('What it is called there. Without it, as it is called here. A sign that the system does not take becomes "_", and a note says so.').optional(),
  when_there: z
    .enum(WHEN_THERE, { error: 'Write "refuse", "rename", "replace" or "both".' })
    .describe('What happens when a file with this name is there already. "refuse", when nothing is written: nothing is sent, and the step says so. "rename": it is called "Contract (2).pdf". "replace": it takes the place of the other one; SharePoint keeps that as an older version. "both": the two stand side by side with one name, as ServiceNow does it.')
    .optional(),
})
export const MakeFolderCallSchema = z.strictObject({
  make_folder: TemplateSchema.describe('A folder below the one that the settings of the connection name: "Claims/${input.year}". When it is there already, that is fine too.'),
})
export const RemoveFileCallSchema = z.strictObject({
  remove_file: TemplateSchema.describe(`The file that is taken away: ${ONE}. When it is gone already, that is fine too.`),
  from: RecordPlaceSchema.describe(FROM).optional(),
})

export type FilesReadCall = z.infer<typeof FilesReadCallSchema>
export type FetchFileCall = z.infer<typeof FetchFileCallSchema>
export type PutFileCall = z.infer<typeof PutFileCallSchema>
export type MakeFolderCall = z.infer<typeof MakeFolderCallSchema>
export type RemoveFileCall = z.infer<typeof RemoveFileCallSchema>
export type FileCall = FilesReadCall | FetchFileCall | PutFileCall | MakeFolderCall | RemoveFileCall

export const isFileCall = <Call extends object>(call: Call): call is Extract<Call, FileCall> => 'files_in' in call || 'fetch' in call || 'put' in call || 'make_folder' in call || 'remove_file' in call

/** The kinds of connections with files, and what each does when a name is there already. */
export const WAYS_OF_KIND: Readonly<Record<string, readonly WhenThere[]>> = { sharepoint: ['refuse', 'rename', 'replace'], sftp: ['refuse', 'rename', 'replace'], servicenow: ['refuse', 'rename', 'both'] }

/**
 * What is known of a file there, for the output of a read. `file` is the file itself: where the output has this field, its bytes come. The digest is
 * known when they do. `whole` is false while somebody still writes it, and a list with this field shows such a file too.
 */
export const FILE_THERE = { file: 'file', id: 'string', name: 'string', type: 'string', size: 'integer', sha256: 'string', folder: 'string', address: 'string', changed_at: 'time', version: 'string', whole: 'boolean' } as const
/** What an action says of the file or the folder. `is_new`: false when it was there already. */
export const FILE_DONE = { id: 'string', name: 'string', size: 'integer', sha256: 'string', folder: 'string', address: 'string', version: 'string', is_new: 'boolean' } as const
