/** Pages that wait to be read with everything on them (BLD-4): the service was away, the money of the day was spent, or the program ended. */
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import { LaterPages, type PagePieces } from '@nexgile/agent-runtime/recognition'
import type { Store } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import type { FileDesk } from '../files-part.ts'
import { errorWords, type Log } from '../log.ts'
import { lookingPart, type Part } from '../parts.ts'
import type { Settings } from '../settings.ts'
import type { PageReaders } from './readers.ts'

/** The first page that waits comes after a minute. */
const EVERY_MS = 15_000
/** Whoever asks for the pages of a long file rings. This finds what another program was reading that has ended. */
const WAITS_EVERY_MS = 5_000

export interface PageReadingBase {
  settings: Pick<Settings, 'areas'>
  store: Store
  readers: Pick<PageReaders, 'isOn'>
  pieces: Pick<PagePieces, 'due' | 'postpone' | 'isStopped'>
  files: Pick<FileDesk, 'pages' | 'papers' | 'waits' | 'openedOf' | 'isOn'>
  stops: Pick<Stops, 'covering'>
  clock: Clock
  log: Log
}

/** A person has asked for pages of this file, and does not wait for those of all other files. */
export type RingPages = (areaId: string, fileId: string) => void

export function createPageReading({ settings, store, readers, pieces, files, stops, clock, log }: PageReadingBase, { everyMs = EVERY_MS, waitsEveryMs = WAITS_EVERY_MS }: { everyMs?: number; waitsEveryMs?: number } = {}): { part: Part; ring: RingPages } {
  const stopped = new AbortController()
  const later = new LaterPages({
    store, pieces, opened: files.openedOf, pages: files.pages, papers: files.papers,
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
  const areas = settings.areas.map(({ id }) => id)
  const [wherePages, whereRuns] = [whereWaits({ store, clock }, 'pages.where', ['pages']), whereWaits({ store, clock }, 'page_waits.where', ['pageWaits'])]
  const look = async (): Promise<void> => {
    for (const id of await wherePages.among(areas)) {
      if (stopped.signal.aborted) return
      await lookIn(id)
    }
  }
  const part = lookingPart('page_reading', look, everyMs, () => stopped.abort(new Error('The Runtime stops.')))
  /** Runs wait for these. One area after the other, so that a long file of the one holds up the other for a turn only. */
  let hasAsked = false
  const readForRuns = async (): Promise<void> => {
    let isMore = true
    while (isMore || hasAsked) {
      isMore = false
      hasAsked = false
      for (const id of await whereRuns.among(areas)) {
        if (stopped.signal.aborted) return
        try {
          if (!files.isOn(id)) await files.waits.letGo(id)
          // a stop of the area holds this too, and what is read goes on when it is over
          else if ((await stops.covering({ areaId: id })) === null) isMore = (await files.waits.round(id, stopped.signal)) || isMore
        } catch (error) {
          if (!stopped.signal.aborted) log.warn('pages_wait', { area: id, ...errorWords(error) })
        }
      }
    }
  }
  let reading: Promise<void> | null = null
  const lookAtWaits = (): Promise<void> => (reading ??= readForRuns().finally(() => (reading = null)))
  const waits = lookingPart('pages_of_runs', lookAtWaits, waitsEveryMs)
  files.waits.onAsk(() => {
    hasAsked = true
    if (!stopped.signal.aborted) void lookAtWaits()
  })
  /** The files that are read now because somebody has asked for them. */
  const rung = new Map<string, Promise<void>>()
  return {
    part: {
      ...part,
      start: async () => {
        await part.start()
        await waits.start()
      },
      stop: async (deadline) => void (await Promise.all([part.stop(deadline), waits.stop(deadline), reading, ...rung.values()])),
    },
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
