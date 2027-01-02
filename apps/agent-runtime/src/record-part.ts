/**
 * The record in the program: once an hour the ends of the runs go on a signed list, the lists are copied, and records whose time is over
 * are deleted, and conversations too. What a deleted record or case left in the object store and in the engine goes within a minute, and so do
 * the answers of a run that is over which the terms of their system do not allow to keep.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Conversations } from '@nexgile/agent-runtime/conversations'
import { cleanUp, currentSigner, type ForgettingEngine, keepRecords, letLeave, type RecordProblem, StoredRunRecord } from '@nexgile/agent-runtime/record'
import { addTrouble, deleteTrouble, listAreas, type ObjectStore, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const TRY_AGAIN_MS = 5 * MINUTE_MS

export function recordPart(base: { settings: Settings; store: Store; engine: ForgettingEngine; conversations: Pick<Conversations, 'deleteOld' | 'deleteOldMessages'>; log: Log; clock: Clock }, copies: ObjectStore | null): Part {
  const { settings, store, engine, conversations, log, clock } = base
  const options = { store, clock, engine, keys: settings.encryptionKeys, signer: currentSigner(settings.encryptionKeys), ...(copies ? { copies } : {}) }
  const leaving = { store, clock, record: new StoredRunRecord({ store, clock, keys: settings.encryptionKeys }) }
  const over = new AbortController()
  let working: Promise<void> = Promise.resolve()
  /** What is wrong stays wrong. It is said once after each start, and not every hour. */
  const told = new Set<string>()
  /** The areas whose record was kept the last time. */
  const well = new Set<string>()

  const trouble = (areaId: string, code: string, about: Record<string, string>, message: string) => store.inArea(areaId, (tx) => addTrouble(tx, { code, about, message, at: clock.now() }), 'record.trouble')

  async function tell({ code, areaId, runId, number, message }: RecordProblem): Promise<void> {
    if (told.has(message)) return
    log.error('record_is_wrong', { area: areaId, run: runId, number, problem: code })
    await trouble(areaId, 'record.wrong', { ...(runId === null ? {} : { run: runId }), problem: code, number: String(number) }, message)
    told.add(message)
  }

  async function keep(areaId: string): Promise<void> {
    await letLeave(leaving, areaId, over.signal)
    const old = await conversations.deleteOldMessages(areaId)
    if (old.messages + old.summaries > 0) log.info('messages_deleted', { area: areaId, ...old })
    const ended = await conversations.deleteOld(areaId)
    if (ended > 0) log.info('conversations_deleted', { area: areaId, conversations: ended })
    const { lists, copied, deletedRuns, problems } = await keepRecords(options, areaId, over.signal)
    if (lists.length > 0 || deletedRuns > 0) log.info('record_kept', { area: areaId, lists: lists.length, copied, deletedRuns })
    // nobody has to do anything about these: they are checked and signed when the newer version runs again
    const newer = problems.filter(({ code }) => code === 'newer')
    if (newer.length > 0) log.warn('record_is_newer', { area: areaId, records: newer.length, run: newer[0]!.runId, number: newer[0]!.number })
    for (const problem of problems) if (problem.code !== 'newer') await tell(problem)
  }

  async function tidy(areaId: string): Promise<void> {
    const { runs, answers } = await letLeave(leaving, areaId, over.signal)
    if (runs > 0) log.info('results_left', { area: areaId, runs, answers })
    // the engine forgets what it keeps of them
    await cleanUp(options, areaId)
  }

  /** False: it did not work in every area. */
  async function inEachArea(work: (areaId: string) => Promise<unknown>): Promise<boolean> {
    let isDone = true
    // a closed area keeps its record, and its records have an end too
    const areas = await store.asAdministrator(listAreas, 'record.areas').catch((err: unknown) => {
      log.error('record_not_kept', errorWords(err))
      isDone = false
      return []
    })
    for (const { id } of areas) {
      if (over.signal.aborted) break
      try {
        await work(id)
        if (work !== keep) continue
        if (!well.has(id)) await store.inArea(id, (tx) => deleteTrouble(tx, { code: 'record.not_kept', about: {} }), 'record.over')
        well.add(id)
      } catch (err) {
        isDone = false
        well.delete(id)
        log.error('record_not_kept', { area: id, ...errorWords(err) })
        // when the database itself is away, the log is all there is
        await trouble(id, 'record.not_kept', {}, 'The record of this area could not be signed, copied or cleaned up. The log of the program says more. It is tried again every five minutes.').catch(() => {})
      }
    }
    return isDone
  }

  async function run(): Promise<void> {
    let last = Number.NEGATIVE_INFINITY
    let waitMs = 0
    while (!over.signal.aborted) {
      const since = clock.now().getTime() - last
      // less than nothing: somebody set the clock back
      if (since >= waitMs || since < 0) {
        last = clock.now().getTime()
        waitMs = (await inEachArea(keep)) ? HOUR_MS : TRY_AGAIN_MS
      } else {
        await inEachArea(tidy)
      }
      await pause(clock, MINUTE_MS, over.signal).catch(() => {})
    }
  }

  return {
    name: 'record',
    async start() {
      if (copies === null) log.warn('no_copies_of_the_record', { why: 'the setting "record.copies" is missing' })
      working = run()
    },
    // Without `check`: when the place for the copies is away, runs go on, and the lists are copied later
    async stop() {
      over.abort()
      await working
    },
  }
}
