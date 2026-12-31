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
  pieces: Pick<PagePieces, 'due' | 'postpone' | 'isStopped'>
  files: Pick<FileDesk, 'pages' | 'papers'>
  /** The whole file, opened. Null: it is lost. */
  opened: ConstructorParameters<typeof LaterPages>[0]['opened']
  stops: Pick<Stops, 'covering'>
  clock: Clock
  log: Log
}

/** A person has asked for pages of this file, and does not wait for those of all other files. */
export type RingPages = (areaId: string, fileId: string) => void

export function createPageReading({ settings, store, readers, pieces, files, opened, stops, log }: PageReadingBase, { everyMs = EVERY_MS }: { everyMs?: number } = {}): { part: Part; ring: RingPages } {
  const stopped = new AbortController()
  const later = new LaterPages({
    store, pieces, opened, pages: files.pages, papers: files.papers,
    onError: (area, file, error) => log.warn('page_not_read_later', { area, file, ...errorWords(error) }),
  })
  const round = async (area: string, file: string | null): Promise<number> => {
    if (!readers.isOn(area) || (await stops.covering({ areaId: area })) !== null) return 0
    const count = await later.round(area, stopped.signal, file)
    if (count > 0) log.info('pages_read_later', { area, count })
    return count
  }
  const lookIn = async (area: string, file: string | null = null): Promise<void> => {
    try {
      // a long file has more pages than one round takes up
      while (!stopped.signal.aborted && (await round(area, file)) > 0 && file !== null);
    } catch (error) {
      if (!stopped.signal.aborted) log.warn('pages_wait', { area, ...errorWords(error) })
    }
  }
  const look = async (): Promise<void> => {
    for (const { id } of settings.areas) {
      if (stopped.signal.aborted) return
      await lookIn(id)
    }
  }
  const part = lookingPart('page_reading', look, everyMs, () => stopped.abort(new Error('The Runtime stops.')))
  /** The files that are read now because somebody has asked for them. */
  const rung = new Map<string, Promise<void>>()
  return {
    part: { ...part, stop: async (deadline) => void (await Promise.all([part.stop(deadline), ...rung.values()])) },
    ring(area, file) {
      const key = `${area}/${file}`
      // one that was asked for while the others were read comes behind them
      const next = (rung.get(key) ?? Promise.resolve()).then(() => lookIn(area, file)).finally(() => {
        if (rung.get(key) === next) rung.delete(key)
      })
      rung.set(key, next)
    },
  }
}
