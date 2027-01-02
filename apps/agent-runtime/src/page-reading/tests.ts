/** The measurements of how well the pages of an area are read (BLD-4). They go on in the background, those of each area for themselves, also after a restart. */
import { ReadingTests, type ReadingTestsParts } from '@nexgile/agent-runtime/recognition'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { errorWords, type Log } from '../log.ts'
import { lookingPart, type Part } from '../parts.ts'
import type { Settings } from '../settings.ts'
import type { PageReaders } from './readers.ts'

/** Without a bell, so often somebody looks for one that another Runtime has begun, or has left behind. */
const EVERY_MS = 15_000

export interface ReadingTestsBase extends ReadingTestsParts {
  settings: Pick<Settings, 'areas'>
  readers: Pick<PageReaders, 'isOn'>
  log: Log
}

export function createReadingTests({ settings, readers, log, ...parts }: ReadingTestsBase, { everyMs = EVERY_MS }: { everyMs?: number } = {}): { part: Part; tests: ReadingTests; ring(areaId: string): void } {
  const tests = new ReadingTests(parts)
  const stopped = new AbortController()
  const going = new Map<string, Promise<void>>()
  const where = whereWaits(parts, 'reading_tests.where', ['readingTests'])
  const goOn = async (area: string): Promise<void> => {
    try {
      await tests.goOn(area, stopped.signal)
    } catch (error) {
      if (!stopped.signal.aborted) log.warn('reading_test_waits', { area, ...errorWords(error) })
    }
  }
  const begin = (area: string): void => {
    if (!readers.isOn(area) || stopped.signal.aborted) return
    // one that somebody begins while the last one is ending comes behind it
    const next = (going.get(area) ?? Promise.resolve()).then(() => goOn(area)).finally(() => {
      if (going.get(area) === next) going.delete(area)
    })
    going.set(area, next)
  }
  const part = lookingPart('page_reading_tests', async () => {
    for (const id of await where.among(settings.areas.map(({ id }) => id))) if (!going.has(id)) begin(id)
  }, everyMs, () => stopped.abort(new Error('The Runtime stops.')))
  return { part: { ...part, stop: async (deadline) => void (await Promise.all([part.stop(deadline), ...going.values()])) }, tests, ring: begin }
}
