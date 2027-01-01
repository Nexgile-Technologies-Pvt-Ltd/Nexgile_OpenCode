/**
 * The change-over (CTL-9): what is left to do when somebody put an organisation under its own key, or brought it back. In the background, in steps that each can be
 * done twice: whoever takes it up again after a stop goes on where it was, and the product is used meanwhile.
 *
 * In: the data keys lie under the customer's key already (service.ts). `values`: a new data key, and everything in the database that is encrypted is encrypted with
 * it, because a copy of the old one may lie in a backup from before, without the customer's key around it. `files`: each file in the object storage is encrypted
 * (storage/sealed.ts). Out: `files` first, and then the data keys, so the customer can still take everything away until the last moment.
 */
import type { KeyMove } from '@nexgile/platform-client'
import { mapLimit } from '../storage/lifecycle.ts'
import { ObjectStoreUnavailableError } from '../storage/object-store.ts'
import type { ObjectsService } from '../storage/objects-service.ts'
import { isOwnKeyAway } from '../keys/provider.ts'
import { rotateOrg } from '../keys/rotation.ts'
import { ORG_KEY_ROTATED } from '../keys/crypto.ts'
import { CustomerKeyError } from './cloud.ts'
import { rewrapDataKeys } from './rewrap.ts'
import type { KeysEnv } from './service.ts'
import type { WatchEnv } from './watch.ts'
import { customerKeyRow, endMove, keyPlaceIn, saveMove } from './store.ts'

/** Files at the same moment, each streamed: a file is never in memory as a whole. */
const FILES_AT_ONCE = 4
const FILES_A_PAGE = 200
/** What the page shows is written at most so often. */
const TELL_MS = 1_000

/** All that this module works with (`deps.customerKeys`). */
export interface MoveEnv extends WatchEnv, KeysEnv {
  objects: Pick<ObjectsService, 'reseal'>
}

/** `later`: files are on their way that were begun before, so it looks again in a while. `more`: its time is over, and it goes on at once. */
export type Moved = 'done' | 'gone' | 'later' | 'more'

/** Another person's decision ends this one's work: what it had not done is the other's. */
class TurnedRound extends Error {}

export async function moveData(env: MoveEnv, orgId: string, startedAt: string, isOver: () => boolean = () => false): Promise<Moved> {
  const row = await env.db.withOrg(orgId, (tx) => customerKeyRow(tx), { name: 'customer_keys.move' })
  if (!row?.move || row.move.startedAt !== startedAt) return 'gone'
  let move: KeyMove = { ...row.move, stuck: null }
  let told = 0
  const tell = async (next: Partial<KeyMove>, isNow = false): Promise<void> => {
    move = { ...move, ...next }
    if (!isNow && env.now() - told < TELL_MS) return
    told = env.now()
    if (!(await env.db.withOrg(orgId, (tx) => saveMove(tx, move), { name: 'customer_keys.move' }))) throw new TurnedRound('somebody decided otherwise')
  }
  try {
    if (move.step === 'values') {
      const { secrets, workspaceKeys, others } = await rotateOrg(env.db, env.keyring, orgId, { audit: env.audit, now: env.now, actorType: 'system', actorId: 'customer_keys.move', logger: env.logger, onBatch: (values) => tell({ values }) })
      await tell({ step: 'files', values: Math.max(move.values, secrets + workspaceKeys + others) }, true)
    }
    const sealed = move.way === 'in'
    const left = await files(env, orgId, sealed, tell, isOver)
    if (left !== 'done') return left
    if (sealed) await env.db.withOrg(orgId, async (tx) => { if (await saveMove(tx, move)) await endMove(tx, 'in_use', new Date(env.now())) }, { name: 'customer_keys.moved' })
    else await backToOurs(env, orgId, row.id, startedAt)
    await env.db.withOrg(orgId, (tx) => env.audit.record({ action: 'customer_key.moved', orgId, actor: { type: 'system', id: 'customer_keys.move' }, target: { type: 'organization', id: orgId }, outcome: 'success', details: { way: move.way, values: move.values, files: move.files } }, tx), { name: 'customer_keys.moved_audit' })
    return 'done'
  } catch (error) {
    if (error instanceof TurnedRound) return 'gone'
    const why = isOwnKeyAway(error) || error instanceof CustomerKeyError ? 'key' : error instanceof ObjectStoreUnavailableError ? 'storage' : 'other'
    const stuck = { since: row.move.stuck?.since ?? new Date(env.now()).toISOString(), why } as const
    await tell({ stuck }, true).catch(() => {})
    throw error
  }
}

/** Brings every file where it belongs. One that is being sent now is not ready yet: it is looked at again, until none is left. */
async function files(env: MoveEnv, orgId: string, sealed: boolean, tell: (next: Partial<KeyMove>, isNow?: boolean) => Promise<void>, isOver: () => boolean): Promise<'done' | 'later' | 'more'> {
  const count = () => env.db.withOrg(orgId, async (tx) => {
    const [row] = await tx.named('customer_keys.files_count')<{ all: number; ready: number; coming: number }>`
      select count(*)::int as all, count(*) filter (where wrong and o.state = 'ready')::int as ready, count(*) filter (where wrong and o.state <> 'ready')::int as coming
      from (select state, (exists (select 1 from object_seals s where s.org_id = objects.org_id and s.object_id = objects.id)) is distinct from ${sealed}::boolean as wrong
        from objects where org_id = ${orgId} and state in ('pending', 'verifying', 'ready')) o`
    return row!
  }, { name: 'customer_keys.files_count' })
  let { all, ready, coming } = await count()
  let done = all - ready - coming
  await tell({ files: done, filesOfAll: all }, true)
  let lost = 0
  let after = '00000000-0000-0000-0000-000000000000'
  while (ready > 0) {
    const ids = (await env.db.withOrg(orgId, (tx) => tx.named('customer_keys.files')<{ id: string }>`
      select o.id::text as id from objects o where o.org_id = ${orgId} and o.state = 'ready' and o.id > ${after}::uuid
        and (exists (select 1 from object_seals s where s.org_id = o.org_id and s.object_id = o.id)) is distinct from ${sealed}::boolean
      order by o.id limit ${FILES_A_PAGE}`, { name: 'customer_keys.files' })).map((one) => one.id)
    if (ids.length === 0) break
    // when one fails, no other begins, and what the others finish meanwhile is counted
    const failed: unknown[] = []
    await mapLimit(ids, FILES_AT_ONCE, async (id) => {
      if (isOver() || failed.length > 0) return
      const now = await env.objects.reseal(orgId, id, sealed).catch((error: unknown) => void failed.push(error))
      if (now === 'done') done += 1
      if (now === 'lost') {
        lost += 1
        env.logger.warn('A file is missing in the storage, or is not what it was, so it stays as it is', { event: 'customer_key_file_lost', org_id: orgId, object_id: id, way: sealed ? 'in' : 'out' })
      }
      await tell({ files: Math.min(done, all) })
    })
    if (isOver() || failed.length > 0) {
      await tell({ files: Math.min(done, all) }, true)
      if (failed.length > 0) throw failed[0]
      return 'more'
    }
    after = ids.at(-1)!
  }
  ;({ all, ready, coming } = await count())
  await tell({ files: all - ready - coming, filesOfAll: all }, true)
  // what nobody can read any more keeps nobody waiting
  return coming === 0 && ready <= lost ? 'done' : 'later'
}

async function backToOurs(env: MoveEnv, orgId: string, keyId: string, startedAt: string): Promise<void> {
  const place = await env.db.withOrg(orgId, (tx) => keyPlaceIn(tx, keyId), { name: 'customer_keys.move' })
  if (!place) throw new TurnedRound('another key')
  await rewrapDataKeys(env.db, env.keyring, orgId, {
    from: env.held.fresh(orgId, place.organization, place.settings), to: null,
    settle: async (tx) => {
      const row = await customerKeyRow(tx, true)
      if (row?.id !== keyId || row.move?.startedAt !== startedAt) throw new TurnedRound('somebody decided otherwise')
      await endMove(tx, 'named', new Date(env.now()))
      await tx.named('customer_keys.tell_keyring')`select pg_notify(${ORG_KEY_ROTATED}, ${orgId})`
      return null
    },
  })
}

