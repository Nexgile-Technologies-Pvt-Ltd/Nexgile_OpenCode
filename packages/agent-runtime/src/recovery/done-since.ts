/**
 * What the Runtime did outside after the moment to which its database came back (END-4, #2214). The database of that moment does not know it. The one of before
 * does, as long as it is there: so it is asked once, and what it says lies sealed in the object store until nobody compares any more (docs/agents/restore.md).
 */
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { sentKey } from '../ledger/key.ts'
import { decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import { allOpenSince, type ObjectStore, readInstallation, type Store, waitsSince } from '../store/index.ts'
import { SILENT_AFTER_MS } from './installation.ts'

export interface Done {
  at: string
  action: string
  /** The key fields of the action, such as the number of an invoice: what a person looks for. */
  about: string[]
  /** What the business system got as the key of the call. Null: it takes none. */
  key: string | null
  runId: string
  /** False: it left, and nobody knows whether it happened. */
  isSure: boolean
}
export interface DoneSince {
  /** The moment that the database has now. */
  after: string
  areas: Record<string, { count: number; actions: Done[] }>
}

/** Of one area, the oldest first. Whoever has more compares with the lists of the business systems. */
const MOST = 1_000

/** Of the database of before, whose Runtime has stopped. `without`: areas that nobody asks for. */
export async function findDoneSince(sql: SQL, after: Date, without: readonly string[] = []): Promise<DoneSince> {
  // one that failed did nothing. Of one without an answer nobody knows it
  const found = await sql<Array<Row & { count: number }>>`
    select * from (
      select area_id as area, coalesce(ended_at, sent_at) as at, action, key, key_fields as about, is_repeatable as "keyIsSent", run_id as "runId", state, count(*) over (partition by area_id)::int as count, row_number() over (partition by area_id order by sent_at, id) as n
      from action_attempts where sent_at is not null and state in ('sent', 'done', 'unknown') and coalesce(ended_at, now()) > ${after} and area_id <> all(array(select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb)))) as one
    where n <= ${MOST} order by area, n`
  const areas: DoneSince['areas'] = {}
  for (const { count, ...row } of found) (areas[row.area] ??= { count, actions: [] }).actions.push(doneOf(row))
  return { after: after.toISOString(), areas }
}

interface Row {
  area: string
  at: Date
  action: string
  key: string
  about: string[]
  keyIsSent: boolean
  runId: string
  state: string
}
const doneOf = ({ at, action, about, key, keyIsSent, runId, state }: Row): Done => ({ at: at.toISOString(), action, about, key: keyIsSent ? sentKey(key) : null, runId, isSure: state === 'done' })

const AT_ONCE = 5_000
/** All of it, in the same order: for a list outside of the Runtime. In a transaction. */
async function eachDoneSince(tx: SQL, after: Date, tell: (area: string, done: Done) => void): Promise<void> {
  await tx.unsafe(`declare done_since no scroll cursor for
    select area_id as area, coalesce(ended_at, sent_at) as at, action, key, key_fields as about, is_repeatable as "keyIsSent", run_id as "runId", state from action_attempts
    where sent_at is not null and state in ('sent', 'done', 'unknown') and coalesce(ended_at, now()) > '${after.toISOString()}'::timestamptz order by area_id, sent_at, id`)
  for (;;) {
    const rows = (await tx.unsafe(`fetch ${AT_ONCE} from done_since`)) as Row[]
    for (const row of rows) tell(row.area, doneOf(row))
    if (rows.length < AT_ONCE) return
  }
}

/** Beside the mark of the installation. It is that of the last restore, or of one before it. */
const NAME = 'installation/since.json'
interface Kept {
  after: string
  /** Since then an area is open again: for the next restore it says too little, also when that one goes back to the same moment. */
  overAt: string | null
  keyId: string
  key: string
  done: string
}
type Deps = { objects: ObjectStore; keys: RuntimeKeys }
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const sealedFor = (after: string) => ['done_since', '', after] as const

async function keep({ objects, keys }: Deps, done: DoneSince): Promise<void> {
  const key = randomBytes(32)
  const { ciphertext, keyId } = sealSecret(keys, sealedFor(done.after), base64(key))
  const words = encrypt(key, NAME, new TextEncoder().encode(JSON.stringify(done)))
  await put(objects, { after: done.after, overAt: null, keyId, key: base64(ciphertext), done: base64(words) })
}
const put = (objects: ObjectStore, kept: Kept): Promise<void> => objects.put(NAME, new TextEncoder().encode(JSON.stringify(kept)))
async function lies(objects: ObjectStore): Promise<Kept | null> {
  const bytes = await objects.get(NAME)
  return bytes && (JSON.parse(new TextDecoder().decode(bytes)) as Kept)
}

/** What the database of before said about this restore. Null: nobody asked it. Throws when nobody can open it: its key is gone from the settings, or its bytes were changed. */
export async function readDoneSince({ objects, keys }: Deps, { backTo, beganAt }: { backTo: Date; beganAt: Date }): Promise<DoneSince | null> {
  const kept = await lies(objects)
  if (kept === null || kept.after !== backTo.toISOString() || (kept.overAt !== null && new Date(kept.overAt) < beganAt)) return null
  const key = Buffer.from(openSecret(keys, sealedFor(kept.after), { ciphertext: Buffer.from(kept.key, 'base64'), keyId: kept.keyId }), 'base64')
  return JSON.parse(new TextDecoder().decode(decrypt(key, NAME, Buffer.from(kept.done, 'base64')))) as DoneSince
}

/** An area is open again. */
export async function endDoneSince(objects: ObjectStore, now: Date): Promise<void> {
  const kept = await lies(objects)
  if (kept?.overAt === null) await put(objects, { ...kept, overAt: now.toISOString() })
}

const KEPT_MS = 7 * 86_400_000
/** The keys of actions may name people. So what nobody compares with any more goes, a week after the last area was opened. */
export async function dropDoneSince(store: Store, now: Date): Promise<boolean> {
  if ((await lies(store.objects)) === null) return false
  const openSince = await store.asAdministrator(allOpenSince, 'recovery.since')
  if (openSince === null || now.getTime() - openSince.getTime() < KEPT_MS) return false
  await store.objects.delete(NAME)
  return true
}

export type AskedBefore =
  | { kind: 'kept'; done: DoneSince }
  /** The address leads to no database of a Runtime. */
  | { kind: 'no_runtime' }
  /** It belongs to another installation. */
  | { kind: 'another' }
  /** It knows nothing that this one does not know: it is this database, or an older copy. */
  | { kind: 'not_later' }
  /** What it does from now on would be missing. */
  | { kind: 'still_runs' }

/** Asks the database of before, which lies beside this one, and keeps what it says for the operators. `url`: with a login that may read all of it. `tell` hears every action, also those for which the list of the operators is too short. */
export async function askDatabaseBefore({ store, keys, now, url, tell }: { store: Store; keys: RuntimeKeys; now: Date; url: string; tell?: (area: string, done: Done) => void }): Promise<AskedBefore> {
  const { own, backTo } = await store.asAdministrator(async (tx) => ({ own: await readInstallation(tx), backTo: await waitsSince(tx) }), 'recovery.since')
  if (own === null) return { kind: 'no_runtime' }
  const sql = new SQL(url, { max: 1, connectionTimeout: 10 })
  try {
    return await sql.begin('read only', async (tx): Promise<AskedBefore> => {
      const [{ is }] = (await tx<Array<{ is: boolean }>>`select to_regclass('installation') is not null as is, set_config('agent_runtime.area_id', '*', true)`) as unknown as [{ is: boolean }]
      const [before] = is ? await tx<Array<{ life: string; beatAt: Date }>>`select life, beat_at as "beatAt" from installation` : []
      if (!before) return { kind: 'no_runtime' }
      if (![own.life, ...own.known].includes(before.life)) return { kind: 'another' }
      const after = backTo ?? own.beatAt
      if (before.beatAt <= after) return { kind: 'not_later' }
      if (now.getTime() - before.beatAt.getTime() < SILENT_AFTER_MS) return { kind: 'still_runs' }
      const done = await findDoneSince(tx, after)
      await keep({ objects: store.objects, keys }, done)
      if (tell) await eachDoneSince(tx, after, tell)
      return { kind: 'kept', done }
    })
  } finally {
    await sql.close().catch(() => {})
  }
}
