/**
 * The lists of runs that people save as files (SEE-2, #2195), in the program: what a line looks like, and the work on them beside everything else. It
 * goes on in each area as long as the part `runs` of the area is on. docs/agents/console.md#the-list-as-a-file is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import { RunFileDesk } from '@nexgile/agent-runtime/run-files'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { RowsAsked, RunFinder } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { hasFeature } from './features.ts'
import { errorWords } from './log.ts'
import { type HearsOfParts, workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import { type RowReader, rowsOf, wordsFor } from './routes/run-rows.ts'
import { type FileForm, fileLines, withoutPeople } from './runs/file-lines.ts'
import { isCountedByPerson } from './runs/of-one-person.ts'
import type { Runtime } from './runtime.ts'

/** What somebody has asked for, as it waits in the database. The times of the filter are moments already, and what they may see is as it was then. */
export interface AskedFile {
  rows: Pick<RowsAsked, 'by' | 'sort' | 'isRising' | 'finder' | 'until'>
  reader: RowReader
  form: FileForm
  /** What it is called when somebody saves it. */
  name: string
  /** The filter in the words in which it was asked for. Files from before 2 January 2027 do not have it. */
  filter?: Record<string, string>
  /** The area said what one person has used when it was asked for (`usage.byPerson`). */
  namesPeople?: boolean
}
export const askedFile = (json: Json): AskedFile => {
  const asked = json as unknown as AskedFile
  const { from, to, ...finder } = asked.rows.finder as Omit<RunFinder, 'from' | 'to'> & { from?: string; to?: string }
  return { ...asked, rows: { ...asked.rows, until: new Date(asked.rows.until), finder: { ...finder, ...(from && { from: new Date(from) }), ...(to && { to: new Date(to) }) } } }
}

/** So many files of an area are made at the same time: a small one does not wait for a large one. */
const AT_ONCE = 2
/** Somebody may ask another program of this Runtime for a file, or one was killed. */
const ROUND_MS = 5_000
const CLEAN_MS = 10 * 60_000

type Base = Pick<Runtime, 'store' | 'clock' | 'conversations' | 'releases' | 'log'> & { settings: Pick<Runtime['settings'], 'areas' | 'encryptionKeys'>; areaSettings: Runtime['areaSettings'] & HearsOfParts; programId: string }

export function createRunFiles({ settings, areaSettings, store, clock, conversations, releases, log, programId }: Base, { roundMs = ROUND_MS, ...more }: { roundMs?: number; takenMs?: number; rowsOfPart?: number; most?: number } = {}): { runFiles: RunFileDesk; part: Part } {
  const runFiles = new RunFileDesk({
    store, clock, keys: settings.encryptionKeys, program: programId, ...more,
    async makerFor(area, json) {
      const { rows, reader, form } = askedFile(json)
      const words = await wordsFor({ settings, areaSettings, releases, log }, area)
      const { head, line } = fileLines(form)
      const namesPeople = isCountedByPerson({ areaSettings }, area)
      return {
        rows, head,
        async linesOf(keys) {
          // a run of the list stays in it when its state is another one meanwhile. Of a case only those count that still fit
          const { forPerson } = rows.finder
          const finder = rows.by === 'run' ? { ...(forPerson !== undefined && { forPerson }) } : rows.finder
          const shown = await rowsOf({ store, conversations }, area, { ...rows, finder, keys, reader, words })
          return { text: shown.map((row) => line(namesPeople ? row : withoutPeople(row))).join(''), rows: shown.length }
        },
      }
    },
    onError: (error, { areaId, file }) => log.warn('run_file_failed', { area: areaId, file, ...errorWords(error) }),
  })

  const where = whereWaits({ store, clock }, 'run_files.where', ['runFiles'])
  const makeAll = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      const became = (await where.isIn(area)) && await runFiles.work(area, signal).catch((error: unknown) => void (signal.aborted || log.warn('run_files_wait', { area, ...errorWords(error) })))
      if (became !== 'worked') await runFiles.waitFor(area, roundMs, signal)
    }
  }
  const cleanAll = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      await runFiles.clean(area).catch((error: unknown) => log.warn('run_files_not_cleaned', { area, ...errorWords(error) }))
      await pause(clock, CLEAN_MS, signal).catch(() => {})
    }
  }
  const work = workWhereOn({
    areas: settings.areas, isOn: (area) => hasFeature(settings, area, 'runs'), areaSettings,
    work: (area, signal) => Promise.all([...Array.from({ length: AT_ONCE }, () => makeAll(area, signal)), cleanAll(area, signal)]),
  })
  return { runFiles, part: { name: 'run_files', start: async () => work.start(), stop: () => work.stop() } }
}
