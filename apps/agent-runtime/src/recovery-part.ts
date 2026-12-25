/**
 * After a restore from a backup (docs/agents/restore.md). The part comes before everything that acts: its start compares the database with the
 * mark in the object store, and when the database is an older copy, no action of any area leaves until an operator has opened it again.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { BEAT_EVERY_MS, Installation, Recoveries } from '@nexgile/agent-runtime/recovery'
import { RecordLists, type RecordSigner } from '@nexgile/agent-runtime/record'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import type { ObjectStore, Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'

/** A pause after which somebody may have brought back a copy of everything. The Runtime cannot see that by itself. */
const LONG_PAUSE_MS = 15 * 60_000

interface Base {
  /** In development the database and the folder are the developer's own: whoever empties one of them has restored nothing. */
  isDevelopment: boolean
  store: Store
  questions: PostgresQuestions
  signer: RecordSigner
  copies: ObjectStore | null
  clock: Clock
  log: Log
}

export function createRecovery({ isDevelopment, store, questions, signer, copies, clock, log }: Base): { installation: Installation; recoveries: Recoveries; part: Part } {
  const installation = new Installation({ store, clock })
  const lists = new RecordLists({ store, clock, signer, ...(copies ? { copies } : {}) })
  const recoveries = new Recoveries({ store, questions, clock, lostLists: (areaId) => lists.lost(areaId) })
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const beat = async (isStart: boolean): Promise<void> => {
    const { began, waits, lastBeatAt } = await installation.beat()
    if (began) log.error('database_came_back', { why: began.why, backTo: began.backTo?.toISOString() ?? null, areas: began.areas.join(', ') })
    else if (isStart && waits) log.warn('actions_wait_after_restore', { hint: 'an operator opens each area in the Console, or on the server: recovery open' })
    else if (isStart && clock.now().getTime() - lastBeatAt.getTime() > LONG_PAUSE_MS) log.info('last_at_work', { at: lastBeatAt.toISOString(), hint: 'if the database and the object store came back from a backup together, say so: recovery restored' })
  }

  /** A failure is said once, and not every ten seconds. */
  let isFailing = false
  const round = async (): Promise<void> => {
    try {
      await beat(false)
      await recoveries.round()
      if (isFailing) log.info('installation_compared_again')
      isFailing = false
    } catch (err) {
      if (!isFailing) log.warn('installation_not_compared', errorWords(err))
      isFailing = true
    }
  }

  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      await pause(clock, BEAT_EVERY_MS, stopped.signal).catch(() => {})
      if (!stopped.signal.aborted) await round()
    }
  }

  return {
    installation,
    recoveries,
    part: {
      name: 'recovery',
      async start() {
        if (isDevelopment) return
        await beat(true)
        await recoveries.round().catch((err: unknown) => log.warn('operators_not_told', errorWords(err)))
        loop = run()
      },
      async stop() {
        stopped.abort()
        await loop
      },
    },
  }
}
