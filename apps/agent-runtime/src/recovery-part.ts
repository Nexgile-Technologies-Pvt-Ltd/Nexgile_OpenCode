/**
 * After a restore from a backup (docs/agents/restore.md). The part comes before everything that acts: its start compares the database with the
 * mark in the object store, and when the database is an older copy, no action of any area leaves until an operator has opened it again.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock, Json } from '@nexgile/agent-runtime/contracts'
import { BEAT_EVERY_MS, ChangesSince, dropDoneSince, Installation, isNotOurs, type OwnObjects, type Place, readDoneSince, Recoveries, worksHere } from '@nexgile/agent-runtime/recovery'
import { currentSigner, RecordLists, type RuntimeKeys } from '@nexgile/agent-runtime/record'
import { SaidNoDesk } from '@nexgile/agent-runtime/said-no'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import { type ObjectStore, type Store, wentBackTo } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Runtime } from './runtime.ts'

/** A pause after which somebody may have brought back a copy of everything. The Runtime cannot see that by itself. */
const LONG_PAUSE_MS = 15 * 60_000
const DAY_MS = 86_400_000

interface Base {
  /** In development the database and the folder are the developer's own: whoever empties one of them has restored nothing. */
  isDevelopment: boolean
  store: Store
  /** The object store of `store`, which learns here how to know itself again. */
  objects: OwnObjects
  questions: PostgresQuestions
  keys: RuntimeKeys
  copies: ObjectStore | null
  clock: Clock
  log: Log
  /** Where this program works, for a copy of its database that is started somewhere else. */
  place: Place
}

/** What people had taken away since the copy is taken away again by the whole program (`again-after-restore.ts`), which comes together after this part. */
export interface AfterRestore {
  again: ((when: { isStart: boolean }) => Promise<number>) | null
}

export function createRecovery({ isDevelopment, place, store, objects, questions, keys, copies, clock, log }: Base): { installation: Installation; recoveries: Recoveries; doneSince: Runtime['doneSince']; changesSince: ChangesSince; afterRestore: AfterRestore; part: Part } {
  const installation = new Installation({ store, clock })
  const lists = new RecordLists({ store, clock, signer: currentSigner(keys), ...(copies ? { copies } : {}) })
  const recoveries = new Recoveries({ store, questions, clock, lostLists: (areaId) => lists.lost(areaId) })
  const saidNo = new SaidNoDesk({ store, clock, keys })
  const changesSince = new ChangesSince({ store, keys, clock, marksOf: async (tx, number) => (await saidNo.marksOf(tx, number)) as unknown as Json })
  const afterRestore: AfterRestore = { again: null }
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const beat = async (isStart: boolean): Promise<string> => {
    const { began, waits, lastBeatAt, mark, life } = await installation.beat()
    if (mark !== null) objects.isShownBy(mark)
    if (began) log.error('database_came_back', { why: began.why, backTo: began.backTo?.toISOString() ?? null, areas: began.areas.join(', ') })
    else if (isStart && waits) log.warn('actions_wait_after_restore', { hint: 'an operator opens each area in the Console, or on the server: recovery open' })
    else if (isStart && clock.now().getTime() - lastBeatAt.getTime() > LONG_PAUSE_MS) log.info('last_at_work', { at: lastBeatAt.toISOString(), hint: 'if the database and the object store came back from a backup together, say so: recovery restored' })
    return life
  }

  const failed = new Set<string>()
  /** Says the first failure of a kind, and nothing until it has worked again. */
  const attempt = async (kind: string, work: () => Promise<void>, tell: (words: ReturnType<typeof errorWords>) => void): Promise<void> => {
    try {
      await work()
      failed.delete(kind)
    } catch (err) {
      if (!failed.has(kind)) tell(errorWords(err))
      failed.add(kind)
    }
  }
  /** After a restore, what people had taken away since the copy is read beside the database and taken away again. What they change now goes there for the next restore. */
  const changes = async (life: string, isStart: boolean): Promise<void> => {
    await attempt('read', async () => {
      for (const { area, again, look, unreadable } of await changesSince.read()) {
        if (unreadable > 0) log.warn('changes_read_after_restore', { area, again, look, unreadable })
        else if (again + look > 0) log.info('changes_read_after_restore', { area, again, look, unreadable })
      }
      await afterRestore.again?.({ isStart })
    }, (words) => log.warn('changes_not_read', words))
    await attempt('note', () => changesSince.note(life), (words) => log.warn('changes_not_noted', words))
  }

  /** What the database of before said, when somebody asked it: `recovery since`. */
  const doneSince: Runtime['doneSince'] = async (areaId, { id, beganAt }) => {
    const backTo = await store.asAdministrator((tx) => wentBackTo(tx, id), 'recovery.since')
    const all = backTo && (await readDoneSince({ objects, keys }, { backTo, beganAt }).catch((err: unknown) => {
      log.warn('done_since_not_read', errorWords(err))
      return null
    }))
    return all && (all.areas[areaId] ?? { count: 0, actions: [] })
  }
  let droppedAt = -Infinity
  const drop = async (): Promise<void> => {
    const now = clock.now()
    if (now.getTime() - droppedAt < DAY_MS) return
    if (await dropDoneSince(store, now)) log.info('done_since_deleted')
    droppedAt = now.getTime()
  }

  /** What the log has said of a failure: it is said once, and not every ten seconds. */
  let said: string | null = null
  const say = (event: string, tell: () => void): void => {
    if (said !== event) tell()
    said = event
  }
  const round = async (): Promise<void> => {
    try {
      await changes(await beat(false), false)
      await recoveries.round()
      await drop()
      if (said !== null) log.info('installation_compared_again')
      said = null
    } catch (err) {
      if (isNotOurs(err)) say('object_store_is_another', () => log.error('object_store_is_another', { hint: 'whatever needs it waits. Bring back the one of before: a disk that is not mounted looks like this too' }))
      else say('installation_not_compared', () => log.warn('installation_not_compared', errorWords(err)))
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
    doneSince,
    changesSince,
    afterRestore,
    part: {
      name: 'recovery',
      async start() {
        if (isDevelopment) return
        const life = await beat(true)
        // before anything of the program acts or answers
        await changes(life, true)
        // from here on the database knows where it is, and a copy of it notices that it is somewhere else
        const apart = (await worksHere(store, place))?.apart
        if (apart) log.warn('runtime_is_a_copy', { from: apart.from, since: apart.at.toISOString(), hint: 'it was set apart, and writes only to people who have signed in here since' })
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
