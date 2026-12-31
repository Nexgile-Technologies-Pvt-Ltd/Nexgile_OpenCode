/** Pages that wait to be read with everything on them (BLD-4): the service was away, the money of the day was spent, or the program ended. */
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import { LaterPages, type PagePieces } from '@nexgile/agent-runtime/recognition'
import type { Store } from '@nexgile/agent-runtime/store'
import type { FileDesk } from '../files-part.ts'
import { errorWords, type Log } from '../log.ts'
import { lookingPart, type Part } from '../parts.ts'
import type { Settings } from '../settings.ts'
import type { PageReaders } from './readers.ts'

/** The first page that waits comes after a minute. */
const EVERY_MS = 15_000

export interface PageReadingBase {
  settings: Pick<Settings, 'areas'>
  store: Store
  readers: Pick<PageReaders, 'isOn'>
  pieces: Pick<PagePieces, 'due' | 'postpone'>
  files: Pick<FileDesk, 'pages' | 'papers'>
  /** The whole file, opened. Null: it is lost. */
  bytesOf: ConstructorParameters<typeof LaterPages>[0]['bytesOf']
  stops: Pick<Stops, 'covering'>
  clock: Clock
  log: Log
}

export function createPageReading({ settings, store, readers, pieces, files, bytesOf, stops, log }: PageReadingBase, { everyMs = EVERY_MS }: { everyMs?: number } = {}): { part: Part; round(areaId: string): Promise<number> } {
  const stopped = new AbortController()
  const later = new LaterPages({
    store, pieces, bytesOf, pages: files.pages, papers: files.papers,
    onError: (area, file, error) => log.warn('page_not_read_later', { area, file, ...errorWords(error) }),
  })
  /** What goes wrong in one area holds up no other. */
  const round = async (area: string): Promise<number> => {
    if (!readers.isOn(area) || (await stops.covering({ areaId: area })) !== null) return 0
    const count = await later.round(area, stopped.signal)
    if (count > 0) log.info('pages_read_later', { area, count })
    return count
  }
  const look = async (): Promise<void> => {
    for (const { id } of settings.areas) {
      if (stopped.signal.aborted) return
      await round(id).catch((error: unknown) => {
        if (!stopped.signal.aborted) log.warn('pages_wait', { area: id, ...errorWords(error) })
      })
    }
  }
  return { round, part: lookingPart('page_reading', look, everyMs, () => stopped.abort(new Error('The Runtime stops.'))) }
}
