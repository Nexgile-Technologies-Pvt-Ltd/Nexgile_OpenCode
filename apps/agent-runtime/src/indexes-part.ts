/**
 * The indexes for the search by meaning that take long (#2103): `migrate --indexes` builds them beside the work of the programs, and a Runtime
 * that has the login of the owner does it itself. An update never waits for one.
 */
import { pause, systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { type BuildOptions, buildSearchIndexes, type IndexBuild, type IndexesMade, type IndexProgress, isDown } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'

type Build = (ownerUrl: string, options: BuildOptions) => Promise<IndexesMade>

/** One can be missing at any time: somebody installs pgvector, or a backup comes back without it. */
const LOOK_AGAIN_MS = 10 * 60_000
/** After a failure, sooner. */
const TRY_AGAIN_MS = 60_000
const SAY_EVERY_MS = 60_000
/** What does not pass by itself. */
const REFUSED: ReadonlySet<string> = new Set(['login_refused', 'certificate_refused'])

const gigabytes = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`
const minutes = (ms: number): string => (ms < 90_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`)

/** What helps, when the build has less memory than it wants. The server knows no size of its machine, so somebody has to say that it may be more. */
export const moreMemory = ({ memory, wants }: Pick<IndexBuild, 'memory' | 'wants'>): string | null =>
  memory >= wants ? null : `All of it would take ${gigabytes(wants)} of memory, and with less it is many times slower. When the machine of the database has that, give it to the owner of the tables: alter role <owner> set maintenance_work_mem = '${Math.ceil(wants / 1024 ** 2)}MB'. It holds from the next start of the build on.`

export const sayBegin = (build: IndexBuild): string =>
  `${build.index}: over about ${build.vectors.toLocaleString('en-US')} vectors, with ${gigabytes(build.memory)} of memory and ${build.helpers === 0 ? 'no helper' : build.helpers === 1 ? 'one helper' : `${build.helpers} helpers`}. The programs work meanwhile.${build.memory < build.wants ? ` ${moreMemory(build)}` : ''}`

export const sayProgress = ({ index, percent, waits, byAnother, ms }: IndexProgress): string => {
  const who = byAnother ? 'Another program is at it. ' : ''
  if (index === null) return `${who}Nothing is being built at this moment, for ${minutes(ms)}.`
  if (waits) return `${who}${index}: it waits until work in the database has ended that began before it, such as a backup.`
  return `${who}${index}: ${percent === null ? 'nearly done or just begun' : `${percent} %`}, for ${minutes(ms)}.`
}

interface CommandOptions {
  build?: Build
  clock?: Clock
  everyMs?: number
  /** How long it waits for a database that is away, such as one that is being started again. */
  awayMs?: number
}

/** `migrate --indexes`: ends when every index is there. Answers whether that is so. */
export async function buildIndexes(ownerUrl: string, output: { out(text: string): void; err(text: string): void }, signal: AbortSignal, { build = buildSearchIndexes, clock = systemClock, everyMs = 10_000, awayMs = 10 * 60_000 }: CommandOptions = {}): Promise<boolean> {
  const options: BuildOptions = { signal, everyMs, onBegin: (one) => output.out(sayBegin(one)), onProgress: (one) => output.out(sayProgress(one)), onMade: (index, ms) => output.out(`${index} is ready, after ${minutes(ms)}.`) }
  let away: number | null = null
  let done: IndexesMade | null = null
  while (!done) {
    try {
      done = await build(ownerUrl, { ...options, onProgress: (one) => ((away = null), options.onProgress!(one)) })
    } catch (err) {
      const now = clock.now().getTime()
      away ??= now
      if (!isDown(err) || REFUSED.has(err.code) || signal.aborted || now - away >= awayMs) throw err
      output.err(`${err.message} It is tried again, and what is not finished begins anew.`)
      await pause(clock, 5000, signal).catch(() => {})
      if (signal.aborted) throw err
    }
  }
  const { support, made, left, problem } = done
  if (problem !== null) output.err(`Still missing: ${left.join(', ')}. ${problem.startsWith('SQLSTATE') ? `The database refused it (${problem})` : `It was ended, because ${problem}`}. Run it again.`)
  else if (left.length > 0) output.err(`Still missing: ${left.join(', ')}. The database goes on with the one that it is at. Run it again for the others.`)
  else if (support.state !== 'ready') output.out('The database has no pgvector 0.8 or later, so there is no index to build: docs/agents/search.md.')
  else output.out(made.length === 0 ? 'Every index for the search by meaning is there.' : 'Now every index for the search by meaning is there.')
  return problem === null && left.length === 0
}

/** The same beside the work of a Runtime that has the login of the owner. */
export function indexesPart({ ownerUrl, log, clock, build = buildSearchIndexes }: { ownerUrl: string; log: Log; clock: Clock; build?: Build }): Part {
  const over = new AbortController()
  let working: Promise<void> = Promise.resolve()
  const run = async (): Promise<void> => {
    while (!over.signal.aborted) {
      let said = 0
      let isFine = false
      try {
        const { left, problem } = await build(ownerUrl, {
          signal: over.signal,
          onBegin: (one) => log.info('search_index_begun', { index: one.index, vectors: one.vectors, memory: gigabytes(one.memory), helpers: one.helpers, ...(moreMemory(one) !== null && { slow_because: moreMemory(one)! }) }),
          onProgress({ ms, ...one }) {
            if (ms - said < SAY_EVERY_MS && ms >= said) return
            said = ms
            log.info('search_index_goes_on', { index: one.index ?? 'none', percent: one.percent ?? 'unknown', waits: one.waits, by_another: one.byAnother, seconds: Math.round(ms / 1000) })
          },
          onMade: (index, ms) => log.info('search_index_made', { index, seconds: Math.round(ms / 1000) }),
        })
        if (problem !== null) log.warn('search_index_not_made', { indexes: left.join(', '), why: problem, again_in_ms: TRY_AGAIN_MS })
        isFine = problem === null
      } catch (err) {
        log.warn('search_index_not_made', { ...(isDown(err) ? { why: err.code } : errorWords(err)), again_in_ms: TRY_AGAIN_MS })
      }
      await pause(clock, isFine ? LOOK_AGAIN_MS : TRY_AGAIN_MS, over.signal).catch(() => {})
    }
  }
  return {
    name: 'search_indexes',
    async start() {
      working = run()
    },
    async stop() {
      over.abort()
      await working
    },
  }
}
