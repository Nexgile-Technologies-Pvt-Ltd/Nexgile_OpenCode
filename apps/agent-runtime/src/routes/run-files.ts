/**
 * The list of the runs as a file (SEE-2, #2195): what a filter finds, with the columns that somebody has chosen. It is made in the background, can be
 * opened for a day, and only by whoever asked for it, as long as they still may see what is in it.
 */
import { MOST_FILE_ROWS } from '@nexgile/agent-runtime/run-files'
import { MOST_RUN_FILES, ROWS_BY, RUN_FILE_STATES, type RunFileOwner, type RunFileRow } from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { type AskedFile, askedFile } from '../run-files-part.ts'
import { checkColumns, checkSort, type Column, COLUMN_IDS, ORDERS, SORTS } from '../runs/columns.ts'
import { FILE_FORMATS, fileColumns } from '../runs/file-lines.ts'
import { FINDER, SentFilter } from '../runs/finder.ts'
import { asking } from './find-runs.ts'
import { type RowReader, rowReaderOf } from './run-rows.ts'

const PATH = '/api/v1/areas/:area/run-files'
const FilePath = z.object({ area: z.string(), file: z.uuid() })
const TYPES = { csv: 'text/csv; charset=utf-8; header=present', jsonl: 'application/jsonl; charset=utf-8' } as const

const RunFile = z.object({
  id: z.uuid(),
  /** What it is called when somebody saves it. */
  name: z.string(),
  format: z.enum(FILE_FORMATS),
  rowsBy: z.enum(ROWS_BY),
  /** `waiting`: no program has begun. `working`: `written` of `rows` are in it. `failed`: it could not be made. */
  state: z.enum(RUN_FILE_STATES),
  /** It has the runs that were there then. */
  askedAt: Time,
  /** So many rows go into it. Null: nobody knows it yet. */
  rows: z.int().nullable(),
  /** The filter finds more rows than a file can have, so it has the first ones. */
  isCut: z.boolean(),
  written: z.int(),
  bytes: z.int(),
  /** Until then it can be opened. Null: it is not ready. */
  endsAt: Time.nullable(),
  /** For programs: the names of its columns. */
  columns: z.array(z.string()),
})
const shown = (file: RunFileRow): z.input<typeof RunFile> => {
  const { name, form, rows } = askedFile(file.asked)
  return { id: file.id, name, format: form.format, rowsBy: rows.by, state: file.state, askedAt: file.askedAt, rows: file.rows, isCut: file.isCut, written: file.written, bytes: file.bytes, endsAt: file.endsAt, columns: form.language === null ? fileColumns(form.columns) : [] }
}

const ownerOf = (caller: Caller): RunFileOwner => actorOf(caller)
const noSuchFile = () => new HttpError('not_found', 'There is no such file for you in this area, or its time is over. Make it again.')
/** What somebody may see can be less since they asked for the file. */
const maySee = (now: RowReader, then: RowReader): boolean => now.person === then.person && (now.seesAll || !then.seesAll) && (now.seesValues || !then.seesValues)

/** `runs-2026-12-30-1405.csv`, by the clock of the area. */
function nameOf(by: AskedFile['rows']['by'], format: string, at: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  return `${{ run: 'runs', conversation: 'conversations', case: 'cases' }[by]}-${time.replace(' ', '-').replace(':', '')}.${format}`
}

function asBody(bytes: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async pull(stream) {
      const next = await bytes.next()
      if (next.done) stream.close()
      else stream.enqueue(next.value)
    },
    async cancel() {
      await bytes.return(undefined)
    },
  })
}

export const runFileRoutes = [
  route({
    id: 'run_files.list',
    feature: 'runs',
    method: 'GET',
    path: PATH,
    who: { kind: 'any_role' },
    summary: 'The lists of runs that the caller has saved as files, the newest first: those on their way, and those that can still be opened.',
    answer: z.object({ files: z.array(RunFile) }),
    handle: async ({ runtime, area, caller }) => ({ files: (await runtime.runFiles.list(area, ownerOf(caller))).map(shown) }),
  }),
  route({
    id: 'run_files.make',
    feature: 'runs',
    method: 'POST',
    path: PATH,
    who: { kind: 'any_role' },
    summary: `Saves what a filter finds as a file, with the columns that are named, up to ${MOST_FILE_ROWS.toLocaleString('en-US')} rows. It is made in the background: ask \`run_files.get\` until its state is \`done\`, and then open it with \`run_files.content\`. It can be opened for a day, only by whoever asked for it. That somebody has taken a list out stands in the record of the area.`,
    body: z.strictObject({
      /** The fields of the filter, as `runs.list` takes them. */
      filter: SentFilter.default({}),
      rows: z.enum(ROWS_BY).default('run'),
      sort: z.enum(SORTS).default('at'),
      order: z.enum(ORDERS).default('desc'),
      /** From the left to the right. */
      columns: z.array(z.enum(COLUMN_IDS)).min(1).max(COLUMN_IDS.length).refine((columns) => new Set(columns).size === columns.length, 'names one of them twice'),
      /** `csv`: a line with commas for each row. `jsonl`: a JSON object on each line, where several values of a column are a list. */
      format: z.enum(FILE_FORMATS).default('csv'),
      /** Of a file with commas for people: headings and words in this language, times of the area. Without it, the file is for programs: names of columns that never change, a comma, and times in UTC. */
      language: z.enum(CSV_LANGUAGES).nullable().default(null),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).nullable().default(null),
    }),
    answer: RunFile,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { filter, rows: by, sort, order, columns, format, language, separator } }) {
      checkSort(caller, area, sort)
      checkColumns(caller, area, by, columns.map((id) => ({ id })), 'columns')
      const { finder, timeZone, now } = await runtime.store.inArea(area, (tx) => asking(tx, { runtime, caller, area, query: z.object(FINDER).parse(filter) }), 'run_files.asking')
      const asked: AskedFile = {
        rows: { by, sort, isRising: order === 'asc', finder, until: now }, reader: rowReaderOf(caller, area),
        form: { columns: columns as Column[], format, language: format === 'csv' ? language : null, separator: format === 'csv' ? separator : null, timeZone }, name: nameOf(by, format, now, timeZone),
      }
      // what somebody has typed into the search can be the name of a person, and nothing goes out of the record again
      const file = await runtime.runFiles.ask(area, { owner: ownerOf(caller), asked: JSON.parse(JSON.stringify(asked)), told: { rows: by, columns, format, filter: Object.keys(filter).sort() } })
      if (file === 'too_many') throw new HttpError('conflict', `${MOST_RUN_FILES.open} of your files are being made already. Wait until one of them is ready.`, { reason: 'too_many_files' })
      return shown(file)
    },
  }),
  route({
    id: 'run_files.get',
    feature: 'runs',
    method: 'GET',
    path: `${PATH}/:file`,
    who: { kind: 'any_role' },
    summary: 'How far a file with runs is.',
    params: FilePath,
    answer: RunFile,
    async handle({ runtime, area, caller, params: { file } }) {
      const found = await runtime.runFiles.get(area, ownerOf(caller), file)
      if (!found) throw noSuchFile()
      return shown(found)
    },
  }),
  route({
    id: 'run_files.content',
    feature: 'runs',
    method: 'GET',
    path: `${PATH}/:file/content`,
    who: { kind: 'any_role' },
    summary: 'The file itself, when it is ready: for whoever asked for it, and only as long as they still see what is in it.',
    params: FilePath,
    answer: { own: 'The file: text with commas, or a JSON object on each line' },
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { file } }) {
      const found = await runtime.runFiles.get(area, ownerOf(caller), file)
      if (!found) throw noSuchFile()
      if (found.state !== 'done') throw new HttpError('conflict', found.state === 'failed' ? 'This file could not be made. Ask for it again.' : 'This file is not ready yet.', { reason: found.state === 'failed' ? 'failed' : 'not_ready' })
      const { reader, form, name } = askedFile(found.asked)
      if (!maySee(rowReaderOf(caller, area), reader)) throw new HttpError('forbidden', 'You see less of this area now than when you asked for this file. Make it again.', { reason: 'rights_changed' })
      runtime.log.info('run_file_opened', { area, file, rows: found.written, by: ownerOf(caller).id })
      return new Response(asBody(runtime.runFiles.bytesOf(area, found)), {
        headers: { 'content-type': TYPES[form.format], 'content-disposition': `attachment; filename="${name}"` },
      })
    },
  }),
  route({
    id: 'run_files.delete',
    feature: 'runs',
    method: 'DELETE',
    path: `${PATH}/:file`,
    who: { kind: 'any_role' },
    summary: 'Deletes a file with runs, or stops the work on it. The runs stay as they are.',
    params: FilePath,
    answer: null,
    async handle({ runtime, area, caller, params: { file } }) {
      if (!(await runtime.runFiles.delete(area, ownerOf(caller), file))) throw noSuchFile()
    },
  }),
]
