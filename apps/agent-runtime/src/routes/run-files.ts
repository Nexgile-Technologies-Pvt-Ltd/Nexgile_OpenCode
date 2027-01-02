/**
 * The list of the runs as a file (SEE-2, #2195): what a filter finds, with the columns that somebody has chosen. It is made in the background, can be
 * opened for a day, and only by whoever asked for it, as long as they still may see what is in it. For an audit, a file can have only some of the rows, drawn by lot.
 */
import { createHash } from 'node:crypto'
import { MOST_DRAWN, MOST_FILE_ROWS, wordForLot } from '@nexgile/agent-runtime/run-files'
import { getArea, MOST_RUN_FILES, ROWS_BY, RUN_FILE_STATES, type RunFileOwner, type RunFileRow, runsOfRows } from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { actorOf, type Caller } from '../http/caller.ts'
import { download, downloadAhead } from '../http/downloads.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { type AskedFile, askedFile } from '../run-files-part.ts'
import { checkColumns, checkSort, type Column, COLUMN_IDS, ORDERS, SORTS } from '../runs/columns.ts'
import { FILE_FORMATS, fileColumns, OF_PEOPLE } from '../runs/file-lines.ts'
import { FINDER, SentFilter } from '../runs/finder.ts'
import { drawnRecords } from '../runs/drawn-records.ts'
import { checkNotOfOne, isCountedByPerson } from '../runs/of-one-person.ts'
import type { Runtime } from '../runtime.ts'
import { asking } from './find-runs.ts'
import { type RowReader, rowReaderOf, rowsOf, RunRow, wordsFor } from './run-rows.ts'
import { fileOfRun, recordOf } from './runs.ts'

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
  /** The filter as it was asked for. Null: nobody knows it any more. */
  filter: z.record(z.string(), z.string()).nullable(),
  /** The days of the filter begin and end in it. */
  timeZone: z.string(),
  /** For programs: the names of its columns. */
  columns: z.array(z.string()),
  /** Null: all rows go into it. Else `count` of them are drawn by lot with `word`, out of `of`. `digest`: SHA-256 of the ids of all of them, in order and each with the end of its line. Both are null until somebody has drawn. */
  lot: z.object({ count: z.int(), word: z.string(), of: z.int().nullable(), digest: z.string().nullable() }).nullable(),
})
const shown = (file: RunFileRow): z.input<typeof RunFile> => {
  const { name, form, rows, filter = null } = askedFile(file.asked)
  return { id: file.id, name, format: form.format, rowsBy: rows.by, state: file.state, askedAt: file.askedAt, rows: file.rows, isCut: file.isCut, written: file.written, bytes: file.bytes, endsAt: file.endsAt, filter, timeZone: form.timeZone, columns: form.language === null ? fileColumns(form.columns) : [], lot: file.lot }
}

const ownerOf = (caller: Caller): RunFileOwner => actorOf(caller)
const noSuchFile = () => new HttpError('not_found', 'There is no such file for you in this area, or its time is over. Make it again.')
/** It is ready, and the caller still sees what is in it. */
async function readyFile(runtime: Runtime, area: string, caller: Caller, file: string): Promise<{ found: RunFileRow; asked: AskedFile }> {
  const found = await runtime.runFiles.get(area, ownerOf(caller), file)
  if (!found) throw noSuchFile()
  if (found.state !== 'done') throw new HttpError('conflict', found.state === 'failed' ? 'This file could not be made. Ask for it again.' : 'This file is not ready yet.', { reason: found.state === 'failed' ? 'failed' : 'not_ready' })
  const asked = askedFile(found.asked)
  // somebody can have switched it off since then
  if (asked.namesPeople && asked.form.columns.some((column) => OF_PEOPLE.includes(column)) && !isCountedByPerson(runtime, area)) throw new HttpError('forbidden', 'This file says who started the runs, and the area does not say any more what one person has used. Make it again: then it names nobody.', { reason: 'people' })
  if (!maySee(rowReaderOf(caller, area), asked.reader)) throw new HttpError('forbidden', 'You see less of this area now than when you asked for this file. Make it again.', { reason: 'rights_changed' })
  return { found, asked }
}
/** The rows that were drawn, each with its lot and with its runs that fit. */
async function drawnRows(runtime: Runtime, area: string, { found, asked: { rows } }: { found: RunFileRow; asked: AskedFile }) {
  if (!found.lot) throw new HttpError('conflict', 'This file has all rows that the filter finds. Only what was drawn by lot is shown here.', { reason: 'not_drawn' })
  const keys = await runtime.runFiles.keysOf(area, found.id)
  const { forPerson } = rows.finder
  // a run that was drawn stays there when its state is another one meanwhile, as in the file
  const finder = rows.by === 'run' ? { ...(forPerson !== undefined && { forPerson }) } : rows.finder
  const runs = await runtime.store.inArea(area, (tx) => runsOfRows(tx, { ...rows, finder }, keys), 'run_files.runs')
  const { word } = found.lot
  return { lot: found.lot, asked: { ...rows, finder }, rows: keys.map((id) => ({ id, number: createHash('sha256').update(`${word}:${id}`).digest('hex'), runs: runs.get(id) ?? [] })) }
}
/** What somebody may see can be less since they asked for the file. */
const maySee = (now: RowReader, then: RowReader): boolean => now.person === then.person && (now.seesAll || !then.seesAll) && (now.seesValues || !then.seesValues)

/** `runs-finance-2026-12-30-1405.csv`, by the clock of the area. */
function nameOf(area: string, by: AskedFile['rows']['by'], format: string, at: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  return `${{ run: 'runs', conversation: 'conversations', case: 'cases' }[by]}-${area}-${time.replace(' ', '-').replace(':', '')}.${format}`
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
      /** For an audit: only so many of the rows, drawn by lot. The same `word` draws the same ones out of the same rows, so let the auditor choose it. Without one, the Runtime makes it. `sort` and `order` do not count then, and the file can be opened for 30 days. */
      lot: z.strictObject({ count: z.int().min(1).max(MOST_DRAWN), word: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/, 'has other signs than letters without an accent, digits, a blank, and . _ -, or more than 60 of them').nullable().default(null) }).nullable().default(null),
    }),
    answer: RunFile,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { filter, rows: by, sort, order, columns, format, language, separator, lot: wanted } }) {
      checkSort(caller, area, sort)
      checkColumns(caller, area, by, columns.map((id) => ({ id })), 'columns')
      const query = z.object(FINDER).parse(filter)
      checkNotOfOne(runtime, area, caller, query, 'file')
      const { finder, timeZone, now } = await runtime.store.inArea(area, (tx) => asking(tx, { runtime, caller, area, query }), 'run_files.asking')
      const asked: AskedFile = {
        rows: { by, sort, isRising: order === 'asc', finder, until: now }, reader: rowReaderOf(caller, area),
        form: { columns: columns as Column[], format, language: format === 'csv' ? language : null, separator: format === 'csv' ? separator : null, timeZone }, name: `${wanted ? 'drawn-' : ''}${nameOf(area, by, format, now, timeZone)}`, filter, namesPeople: isCountedByPerson(runtime, area),
      }
      const lot = wanted ? { count: wanted.count, word: wanted.word ?? wordForLot() } : undefined
      // what somebody has typed into the search can be the name of a person, and nothing goes out of the record again
      const file = await runtime.runFiles.ask(area, { owner: ownerOf(caller), asked: JSON.parse(JSON.stringify(asked)), told: { rows: by, columns, format, filter: Object.keys(filter).sort() }, lot })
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
    answer: { own: 'The file: text with commas, or a JSON object on each line', type: ['text/csv', 'application/jsonl'] },
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { file } }) {
      const { found, asked: { form, name } } = await readyFile(runtime, area, caller, file)
      runtime.log.info('run_file_opened', { area, file, rows: found.written, by: ownerOf(caller).id })
      return new Response(download(runtime.runFiles.bytesOf(area, found)), {
        headers: { 'content-type': TYPES[form.format], 'content-disposition': `attachment; filename="${name}"` },
      })
    },
  }),
  route({
    id: 'run_files.drawn',
    feature: 'runs',
    method: 'GET',
    path: `${PATH}/:file/drawn`,
    who: { kind: 'any_role' },
    summary: 'The rows that were drawn by lot, in the order of their lots, with what the table of the runs shows of each one now.',
    params: FilePath,
    answer: z.object({
      rows: z.array(z.object({
        /** Of the run, or of the case. */
        id: Id,
        /** Its lot: SHA-256 of the word, a colon and the id. */
        number: z.string(),
        /** Its runs that fit the filter, the first one first, and the newest 200 of them at most. */
        runs: z.array(Id),
        /** Null: it does not fit any more, or is gone. */
        row: RunRow.nullable(),
      })),
    }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { file } }) {
      const ready = await readyFile(runtime, area, caller, file)
      const { rows, asked } = await drawnRows(runtime, area, ready)
      const shownRows = await rowsOf(runtime, area, { ...asked, keys: rows.map(({ id }) => id), reader: rowReaderOf(caller, area), words: await wordsFor(runtime, area) })
      const byId = new Map(shownRows.map((row) => [row.id, row]))
      return { rows: rows.map((one) => ({ ...one, row: byId.get(one.id) ?? null })) }
    },
  }),
  route({
    id: 'run_files.records',
    feature: 'runs',
    method: 'GET',
    path: `${PATH}/:file/records`,
    who: { kind: 'any_role' },
    summary: 'The whole records of all runs that were drawn by lot, in one archive: each as `runs.export` gives it, the results of their checks, the list, and how to draw the same again.',
    params: FilePath,
    query: z.object({
      language: z.enum(CSV_LANGUAGES).default('en'),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. */
      separator: z.enum(CSV_SEPARATORS).default('comma'),
    }),
    answer: { own: 'A ZIP archive with README.txt, the list, a file for each run in the folder `runs`, checks.csv and SHA256SUMS', type: 'application/zip' },
    errors: ['conflict'],
    async handle({ runtime, requestId, area, caller, params: { file }, query: { language, separator } }) {
      const { found, asked } = await readyFile(runtime, area, caller, file)
      const { rows, lot } = await drawnRows(runtime, area, { found, asked })
      const { name } = (await runtime.store.inArea(area, getArea, 'run_files.area'))!
      runtime.log.info('run_records_saved', { area, file, runs: rows.reduce((sum, { runs }) => sum + runs.length, 0), by: ownerOf(caller).id })
      const archive = drawnRecords({
        area: { id: area, name }, by: asked.rows.by, filter: asked.filter ?? null, timeZone: asked.form.timeZone, lot, drawn: rows.length, askedAt: found.askedAt, at: runtime.clock.now(), person: caller.kind === 'person' ? caller.name : null, language, separator, rows,
        list: { name: asked.name, texts: () => runtime.runFiles.bytesOf(area, found) }, recordOf: (run) => recordOf({ runtime, requestId, area, caller }, run, 'run_files.records'), nameOf: fileOfRun,
      })
      return new Response(await downloadAhead(archive), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${asked.name.replace(/\.\w+$/, '')}-records.zip"` } })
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
