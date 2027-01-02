/**
 * Somebody has another name from today (END-5, docs/agents/another-name.md). Nearly everywhere the app keeps the id of a person and reads the name
 * when somebody looks. A few texts hold the name itself: the notices of others, the emails that wait, a mention in a comment, who answered what in
 * the note of a point. After a sign-in that brought another name, or a new one in the person's own settings, the job `identity.renamed` writes the
 * new name there. Its steps are those of the deletion of an account with another word (./person-name.ts), and each is registered beside its own.
 *
 * It keeps to the organisations that the person is in today: one that they left has the name of that time and does not get to know the new one.
 * What somebody signed keeps the name that they signed with, and so does what is not in this database: a commit, an email that was sent, a file
 * that somebody downloaded.
 *
 * The payload has the old name, because nothing else knows it any more; a finished job goes after 7 days.
 */
import { createJobQueue, type Db, type Tx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Renamed } from './person-name.ts'

export const RENAMED_JOB = 'identity.renamed'
const NAME_CHARS = 200
/** A transaction that read the old name before the change can still write it for a moment. */
const LOOK_AGAIN_MS = 60_000

/** Writes `renamed.now` where the old names stand. Idempotent. Answers how many texts it changed. */
export type RenameStep = (db: Db, userId: string, renamed: Renamed) => Promise<number>
const steps = new Map<string, RenameStep>()

/** `name`: as the step of the deletion that finds the same texts. */
export function registerRenameStep(name: string, run: RenameStep): void {
  steps.set(name, run)
}

/** As the app writes a name into a text. */
const called = (name: string | null): string => (name?.trim() ? name.slice(0, NAME_CHARS) : '')

/** After a change of the name, in its transaction where that may queue jobs: once now, and once more a minute later. Nothing where the name is the same. */
export async function queueRenamed(db: Db, tx: Tx, change: { userId: string; was: string | null; now: string | null }, at: Date): Promise<void> {
  const [was, now] = [called(change.was), called(change.now)]
  if (now === '' || was === now) return
  for (const wait of [0, LOOK_AGAIN_MS]) {
    await createJobQueue(db).enqueue({ kind: RENAMED_JOB, payload: { user_id: change.userId, was }, runAt: new Date(at.getTime() + wait) }, tx)
  }
}

/** Every step, with the name that the person has now: it can be another one than when the job was queued. Null when they have none, or no account any more. */
export async function writeNewName(db: Db, userId: string, was: string): Promise<Record<string, number> | null> {
  const [person] = await db.system(
    'identity.lookup',
    (tx) => tx.named('privacy.renamed_person')<{ name: string | null }>`select display_name as name from users where id = ${userId} and deleted_at is null`,
    { name: 'privacy.renamed_person' },
  )
  const now = called(person?.name ?? null)
  if (now === '') return null
  const renamed: Renamed = { was: was === '' || was === now ? [] : [was], now }
  const changed: Record<string, number> = {}
  for (const [name, run] of steps) changed[name] = await run(db, userId, renamed)
  return changed
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The worker role (main.ts). */
export function registerRenamedJob(registry: JobRegistry, db: () => Db): void {
  if (registry.has(RENAMED_JOB)) return
  registry.register(RENAMED_JOB, {
    samplePayload: { user_id: '00000000-0000-7000-8000-000000000000', was: 'Kim Example' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const { user_id: userId, was } = payload as { user_id?: unknown; was?: unknown }
      if (typeof userId !== 'string' || !ID.test(userId) || typeof was !== 'string') throw new TypeError(`${RENAMED_JOB}: a payload without a person`)
      const changed = await writeNewName(db(), userId, was)
      if (changed && Object.values(changed).some((n) => n > 0)) ctx.log.info('The new name of a person was written where the old one stood', { event: 'person_renamed', user_id: userId, ...changed })
    },
  })
}
