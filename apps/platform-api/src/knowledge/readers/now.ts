/**
 * SRC-6.3 (#909): asks sources about a few files for an answer that waits (fresh.ts), for no longer than it can. What was too
 * slow for it is read by the job of the source (daily.ts) within a minute, so that the next question finds it done.
 */
import { ConnectorError } from '../connectors/connector.ts'
import { keepReaders, openReader, sourcesOfFiles, whoReads, type AskedFiles, type ReadersDeps } from './asking.ts'
import { CHECK_MIN_MS, type AskReaders, type HowToAsk } from './fresh.ts'
import { readAgain, readSoon } from './reading.ts'

const STOPPING_MS = 50
/** A source that did not answer in time is not waited for again so soon: the requests of a page share one wait. */
const RESTS_MS = 10_000

/** Asks within the time and stores what came. It throws nothing: what was not checked is found to be so by who asked. */
export function readersAsker(deps: ReadersDeps): AskReaders {
  const rests = new Map<string, number>()

  async function ask(source: AskedFiles, until: number, { alone, countsYet }: HowToAsk): Promise<'read' | 'late' | 'stopped' | 'off'> {
    if (!deps.enabled(source.orgId)) return 'off'
    if (!source.active || (source.waitUntil && source.waitUntil.getTime() > deps.now())) return 'stopped'
    const rest = rests.get(source.id)
    if (rest !== undefined && performance.now() < rest) return 'late'
    rests.delete(source.id)
    const timeout = AbortSignal.timeout(Math.max(1, Math.round(until - performance.now())))
    // a moment more for what was read before the time was over
    const late = new Promise<null>((resolve) => timeout.addEventListener('abort', () => setTimeout(resolve, STOPPING_MS, null), { once: true }))
    const read = (async () => {
      const reader = await openReader(deps, source, timeout)
      return whoReads(deps.db, reader, source, source.files, timeout, { alone })
    })().catch((err: unknown) => {
      if (err instanceof ConnectorError) return { files: new Map(), groups: new Map(), stopped: err }
      throw err
    })
    const found = await Promise.race([read, late])
    if (found) await keepReaders(deps, source, source.files, found, { lockWaitMs: CHECK_MIN_MS + Math.max(0, Math.round(until - performance.now())) })
    else read.catch(() => undefined)
    if (found && !found.stopped) return 'read'
    if (!timeout.aborted) return 'stopped'
    rests.set(source.id, performance.now() + RESTS_MS)
    if (!countsYet) await readLater(source, source.files.filter((file) => !found?.files.has(file.externalId)))
    return 'late'
  }

  const readLater = (source: AskedFiles, files: AskedFiles['files']) =>
    deps.db.withOrg(
      source.orgId,
      async (tx) => {
        for (const file of files) await readAgain(tx, file.fileId)
        await readSoon(tx, { sourceId: source.id })
      },
      { name: 'knowledge.readers.later', files: 'platform' },
    )

  return async (orgId, fileIds, ms, later, how = {}) => {
    const until = performance.now() + ms
    const [now, then] = await deps.db.withOrg(orgId, async (tx) => [await sourcesOfFiles(tx, fileIds), await sourcesOfFiles(tx, later)] as const, { name: 'knowledge.readers.asked_files' })
    await Promise.all([
      ...now.map(async (source) => {
        const result = await ask(source, until, how).catch((err: unknown) => {
          deps.logger.warn('The readers of files could not be checked', { event: 'knowledge.readers_check_failed', org_id: orgId, source_id: source.id, error: err instanceof Error ? err.name : 'error' })
          return 'stopped' as const
        })
        deps.logger.info('Readers of files checked before an answer', { event: 'knowledge.readers_checked', org_id: orgId, source_id: source.id, files: source.files.length, result, ms: Math.round(performance.now() - (until - ms)) })
      }),
      ...(how.countsYet ? [] : then.map((source) => readLater(source, source.files))),
    ])
  }
}
