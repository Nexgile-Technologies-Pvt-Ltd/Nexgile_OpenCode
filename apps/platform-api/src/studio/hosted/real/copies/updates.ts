/**
 * A new version of a hosted Runtime (RDY-7). The settings name the image that everybody is brought to (`STUDIO_HOSTED_IMAGE`), and each Runtime goes there by itself:
 *
 * 1. **Said before.** It comes in the window that the customer chose, at least 72 hours after they heard of it. One that closes a hole comes 4 hours after. An Owner can say "now".
 * 2. **Tried beside it.** A whole copy is made, and a machine beside the Runtime begins the new version with it: the tables come to its version, the record is proved, and a small run works. Says it no, nothing was changed: the version of now
 *    goes on, and the operators hear of it. An image that was refused once is not tried again by itself.
 * 3. **Changed in its place**, as another size is: whoever comes waits, the machine ends with what it does, and the next one gets its volume. It answers nobody before a small run has worked.
 * 4. **Back**, when it does not work there although it worked beside: the version of before begins with the same volume. A Runtime of before works with tables of a newer one.
 *
 * Do the tables take longer than whoever comes can wait, the work is announced once more, as work in which the Runtime is away.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import { dropPlanned, planWork } from '../../watch/planned.ts'
import { askCheck, type HostedMachineAt, type HostedState } from '../call.ts'
import type { HostedEnv } from '../steps.ts'
import type { HostedRow } from '../store.ts'
import { HOSTED_ACTOR } from '../who.ts'
import type { StepOf } from './keep.ts'
import { changeUpdate, insertCopy, insertRestore, insertUpdate, listCopies, openUpdate, readCopy, readRestore, type UpdateRow, wasRefused } from './store.ts'
import { tellOperators, tellPeople } from './tell.ts'
import { beginWith, nextWindow } from './time.ts'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
/** So long the doors hold whoever comes (`HOLD_MS` of ../door.ts); some of it goes to the end of one machine and the beginning of the next. */
const WAITS_MS = 40 * SECOND
/** The new version does not answer: so long after its beginning the one of before takes its place again, and longer when its tables take long. */
export const GIVE_UP_MS = 5 * MINUTE
const MOST_TRIES = 3
const QUARTER = 15 * MINUTE

/** Whether there is another version than the one that runs, and since when people know. Null: nothing is to be done. */
export async function announce({ env, inOrg, orgId }: StepOf, row: HostedRow): Promise<UpdateRow | null> {
  const { image, version, isSecurity } = env.config
  const now = env.now()
  const open = await inOrg('update', (tx) => openUpdate(tx, row.id))
  if (open && open.state !== 'announced') return open
  const isNew = image !== '' && version !== '' && image !== row.image
  if (open && !isNew) {
    // the settings name the version of now again
    await inOrg('update_withdrawn', async (tx) => {
      await changeUpdate(tx, open, 'withdrawn', tx.fragment`state = 'withdrawn', ended_at = ${new Date(now)}`)
      if (open.needsMs !== null) await dropPlanned(tx, row.id, open.beginsAt, now)
    })
    return null
  }
  if (!isNew || open?.toImage === image) return open
  if (await inOrg('was_refused', (tx) => wasRefused(tx, row.id, image))) return null
  const soon = now + C.securityNoticeHours * HOUR
  const usual = nextWindow(row, now + C.noticeHours * HOUR).getTime()
  // a newer one takes the place of one that is announced: people know the time already
  const begins = new Date(isSecurity ? Math.min(soon, open?.beginsAt.getTime() ?? soon, usual) : (open?.beginsAt.getTime() ?? usual))
  const next = await inOrg('update_announced', async (tx) => {
    // whether this one takes long too is not known yet
    if (open && open.needsMs !== null) await dropPlanned(tx, row.id, open.beginsAt, now)
    const made = open
      ? await changeUpdate(tx, open, 'newer', tx.fragment`to_image = ${image}, to_version = ${version}, is_security = is_security or ${isSecurity}, begins_at = ${begins}, needs_ms = null`)
      : await insertUpdate(tx, row.id, { id: Bun.randomUUIDv7(), fromImage: row.image, toImage: image, fromVersion: row.version, toVersion: version, isSecurity, announcedAt: new Date(now), beginsAt: begins })
    await tellPeople(tx, env, null, { type: 'studio.hosted.update', payload: { hostedId: row.id, what: made!.isSecurity ? 'security' : 'planned', version, at: begins.toISOString() } }, `${made!.id}:${version}`)
    return made
  })
  env.logger.info('A hosted Runtime gets another version', { event: 'studio_hosted_update_announced', hosted_id: row.id, org_id: orgId, version, is_security: isSecurity })
  return next
}

/** What is done while the version of now works on. `change`: it is the turn of the new one, in its place. */
export async function prepare(of: StepOf, row: HostedRow, one: UpdateRow, said: HostedState): Promise<'wait' | 'change'> {
  const { env, inOrg, place } = of
  const now = env.now()
  switch (one.state) {
    case 'announced': {
      if (now < one.beginsAt.getTime()) return 'wait'
      // without a second place, or with a version of before that makes no copies, there is nothing to try it with
      if (!place.copies || !said.copies) return begin(of, one)
      await inOrg('update_copies', async (tx) => {
        const making = (await listCopies(tx, row.id)).find(({ state }) => state === 'making')
        if (making) return
        const id = (await insertCopy(tx, row.id, 'update', new Date(now)))!
        await changeUpdate(tx, one, 'copying', tx.fragment`state = 'copying', copy_id = ${id}, begun_at = coalesce(begun_at, ${new Date(now)}), problem = null`)
      })
      return 'wait'
    }
    case 'copying': {
      const copy = await inOrg('update_copy', (tx) => readCopy(tx, one.copyId!))
      if (copy?.state === 'making') return 'wait'
      if (copy?.state !== 'made') {
        if (one.tries + 1 >= MOST_TRIES) await stopIt(of, row, one, 'copy')
        // once more in a while: the second place can be away
        else await inOrg('update_again', (tx) => changeUpdate(tx, one, 'again', tx.fragment`state = 'announced', tries = tries + 1, begins_at = ${new Date(now + QUARTER)}`))
        return 'wait'
      }
      await inOrg('update_checks', async (tx) => {
        const id = Bun.randomUUIDv7()
        await insertRestore(tx, { id, hostedId: row.id, kind: 'update', state: 'making', begin: beginWith(id, copy), image: one.toImage }, new Date(now))
        await changeUpdate(tx, one, 'checking', tx.fragment`state = 'checking', check_id = ${id}`)
      })
      return 'wait'
    }
    case 'checking': {
      const check = await inOrg('update_check', (tx) => readRestore(tx, one.checkId!))
      if (check && !check.endedAt) return 'wait'
      if (check?.state !== 'done') {
        // no room beside it says nothing about the version, nor that the Runtime stood still meanwhile
        if ((check?.state === 'failed' && check.problem !== 'no_room') || one.tries + 1 >= MOST_TRIES) await stopIt(of, row, one, 'check')
        else await inOrg('update_again', (tx) => changeUpdate(tx, one, 'again', tx.fragment`state = 'announced', tries = tries + 1, begins_at = ${new Date(now + HOUR)}`))
        return 'wait'
      }
      const needs = (check.result?.tablesMs ?? 0) + (check.result?.startMs ?? 0)
      // somebody who said "now", and a hole, wait for no announcement
      if (needs <= WAITS_MS || one.needsMs !== null || one.askedBy !== null || one.isSecurity) return begin(of, one)
      const begins = nextWindow(row, now + C.noticeHours * HOUR)
      const ends = new Date(Math.ceil((begins.getTime() + needs * 1.5 + 5 * MINUTE) / QUARTER) * QUARTER)
      await inOrg('update_takes_long', async (tx) => {
        await changeUpdate(tx, one, 'takes_long', tx.fragment`state = 'announced', needs_ms = ${Math.round(needs)}, begins_at = ${begins}`)
        await planWork(tx, { config: env.config, notifier: env.notifier, now: env.now, hurryMessages: async () => {} }, row.id, { begins, ends, note: `Version ${one.toVersion} of the Runtime: its tables are changed.`, madeBy: null })
      })
      return 'wait'
    }
    default:
      return one.state === 'changing' ? 'change' : 'wait'
  }
}

async function begin({ inOrg }: StepOf, one: UpdateRow): Promise<'change'> {
  await inOrg('update_changes', (tx) => changeUpdate(tx, one, 'changing', tx.fragment`state = 'changing', begun_at = coalesce(begun_at, now()), tries = 0`))
  return 'change'
}

/** Nothing was changed: the version of now goes on. */
async function stopIt({ env, inOrg, orgId }: StepOf, row: HostedRow, one: UpdateRow, problem: 'copy' | 'check'): Promise<void> {
  await inOrg('update_failed', async (tx) => {
    await changeUpdate(tx, one, 'failed', tx.fragment`state = 'failed', ended_at = ${new Date(env.now())}, problem = ${problem}`)
    await say(tx, 'kept')
  })
  env.logger.error('A new version of a hosted Runtime failed its check', { event: 'studio_hosted_update_failed', hosted_id: row.id, org_id: orgId, version: one.toVersion, reason: problem })

  async function say(tx: OrgTx, what: 'kept'): Promise<void> {
    await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.updated', target: { type: 'studio_hosted', id: row.id }, outcome: 'failure', details: { version: one.toVersion, problem } }, tx)
    await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.update', payload: { hostedId: row.id, what, version: one.toVersion, at: new Date(env.now()).toISOString() } }, `${one.id}:failed`)
    await tellOperators(tx, env, row, { what: 'not_updated', problem, version: one.toVersion }, one.id)
  }
}

/** The new version is in its place. Whether it works: null while nobody knows it yet. */
export async function worksNow({ place }: StepOf, at: HostedMachineAt, said: HostedState): Promise<boolean | null> {
  if (said.answers) {
    const check = await askCheck(place.calls, at)
    // `none`: somebody stopped everything, or the Runtime is full. That is no fault of the version
    if (check === 'passed' || check === 'none') return true
    if (check === 'failed') return false
  }
  return null
}
/** So long it had to begin. `since`: when the Runtime began to change; it can have stood still in between. */
export const isOver = (now: number, { changedAt, needsMs }: UpdateRow, since: Date): boolean => changedAt !== null && now - Math.max(changedAt.getTime(), since.getTime()) > GIVE_UP_MS + 3 * (needsMs ?? 0)

/** In the transaction in which the Runtime is ready again. `since`: from when on whoever came had to wait. */
export async function setDone(tx: OrgTx, { env, orgId }: Pick<StepOf, 'env' | 'orgId'>, row: HostedRow, one: UpdateRow, said: HostedState, since: Date): Promise<void> {
  const at = new Date(env.now())
  const { takenOver } = said
  const result = takenOver ? JSON.stringify({ runs: takenOver.runs, conversations: takenOver.conversations, lost: takenOver.lost }) : null
  await changeUpdate(tx, one, 'done', tx.fragment`state = 'done', ended_at = ${at}, held_ms = ${at.getTime() - since.getTime()}, result = ${result}::text::jsonb`)
  await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.updated', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { version: one.toVersion } }, tx)
  await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.update', payload: { hostedId: row.id, what: 'done', version: one.toVersion, at: at.toISOString() } }, `${one.id}:done`)
  if (takenOver && takenOver.lost > 0) await tellOperators(tx, env, row, { what: 'work_lost', version: one.toVersion }, one.id)
}

/** The version of before takes its place again. */
export async function setBack(tx: OrgTx, { env, orgId }: Pick<StepOf, 'env' | 'orgId'>, row: HostedRow, one: UpdateRow): Promise<void> {
  const at = new Date(env.now())
  await changeUpdate(tx, one, 'back', tx.fragment`state = 'back', ended_at = ${at}, problem = 'start'`)
  await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.updated', target: { type: 'studio_hosted', id: row.id }, outcome: 'failure', details: { version: one.toVersion, problem: 'start' } }, tx)
  await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.update', payload: { hostedId: row.id, what: 'kept', version: one.toVersion, at: at.toISOString() } }, `${one.id}:back`)
  await tellOperators(tx, env, row, { what: 'not_updated', problem: 'start', version: one.toVersion }, one.id)
}

// ── what people say about it ─────────────────────────────────────────────────

/** The hours of the week are others now. What is announced comes in them, still 72 hours after people heard of it; what closes a hole, was asked for, or has begun already does not wait for them. */
export async function moveToWindow(tx: OrgTx, env: Pick<HostedEnv, 'notifier'>, row: HostedRow, now: number): Promise<void> {
  const one = await openUpdate(tx, row.id)
  if (!one || one.state !== 'announced' || one.isSecurity || one.askedBy !== null || one.begunAt !== null) return
  const begins = nextWindow(row, Math.max(now, one.announcedAt.getTime() + C.noticeHours * HOUR))
  if (begins.getTime() === one.beginsAt.getTime()) return
  await changeUpdate(tx, one, 'moves', tx.fragment`begins_at = ${begins}`)
  await tellPeople(tx, env, null, { type: 'studio.hosted.update', payload: { hostedId: row.id, what: 'planned', version: one.toVersion, at: begins.toISOString() } }, `${one.id}:${one.toVersion}:${begins.toISOString()}`)
}

/** An Owner said "now". */
export async function comeNow(tx: OrgTx, row: HostedRow, one: UpdateRow, userId: string, now: number): Promise<void> {
  if (one.needsMs !== null) await dropPlanned(tx, row.id, one.beginsAt, now)
  await changeUpdate(tx, one, 'now', tx.fragment`begins_at = ${new Date(now)}, asked_by = ${userId}, asked_at = ${new Date(now)}`)
}
