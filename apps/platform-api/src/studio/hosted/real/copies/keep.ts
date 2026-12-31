/**
 * What the service does with the copies of a hosted Runtime while it works (RDY-7): it hears how far they are, asks for a whole one each day, deletes what is older than it should be, and keeps the exports.
 * The machine itself copies (apps/agent-runtime/src/hosted/copies/keeper.ts), and cannot delete anything there.
 *
 * Nothing here stops the Runtime: when the second place is away, it works on, the page says since when nothing was copied, and the operators hear of it.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { STUDIO_HOSTED_COPIES as C } from '@nexgile/platform-client'
import type { HostedEnv, HostedPlace } from '../steps.ts'
import { beginCopy, beginExport, type HostedMachineAt, type HostedState } from '../call.ts'
import type { HostedSecrets } from '../keys.ts'
import type { HostedRow } from '../store.ts'
import { HOSTED_ACTOR } from '../who.ts'
import { exportKeyOf, type ListedFile } from '../buckets.ts'
import {
  changeExport, type CopyRow, exportsBefore, exportsToDo, insertCopy, lastCopies, listCopies, setChainEnds, setCopyDeleted, setCopyFailed, setCopyMade,
} from './store.ts'
import { tellOperators, tellPeople } from './tell.ts'
import { madeOf, overIn } from './time.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Whether something is too old is looked at so often. */
const LOOK_THROUGH_MS = 6 * HOUR
/** A whole copy that is not there by then never comes. */
const NEVER_MS = 12 * HOUR
/** After one that was not made, by how many there were. */
const AGAIN_MS = [15 * MINUTE, HOUR, 6 * HOUR]
/** Nothing was copied for so long: the operators hear of it. */
export const SILENT_MS = 30 * MINUTE
/** So many files at once. */
const AT_ONCE = 20
/** In one step: the Runtime is looked at in between. */
const MOST_FILES = 5_000
const MOST_EXPORT_TRIES = 3

/** What a step has in its hands: the Runtime that it holds, and its place. */
export interface StepOf {
  env: HostedEnv
  orgId: string
  place: HostedPlace
  inOrg<T>(name: string, fn: (tx: OrgTx) => Promise<T>): Promise<T>
  secrets(row: HostedRow): Promise<HostedSecrets>
  /** Of the Runtime, as long as this step holds it. */
  change(tx: OrgTx, row: HostedRow, name: string, set: ReturnType<Tx['fragment']>): Promise<HostedRow>
}

/** How far the copies are, as the machine says it. */
export async function hearCopies({ env, orgId, inOrg, change }: StepOf, before: HostedRow, said: HostedState): Promise<HostedRow> {
  const { copies } = said
  if (!copies) return before
  const now = env.now()
  const until = copies.until ? new Date(copies.until) : null
  const isOther = copies.chain !== before.copiesChain
  // a machine that has just begun has copied nothing yet
  const next = isOther ? until : (until ?? before.copiedUntil)
  const row = isOther || next?.getTime() !== before.copiedUntil?.getTime() || copies.problem !== before.copiesProblem
    ? await inOrg('hear_copies', async (tx) => {
        if (isOther && before.copiesChain && before.copiedUntil) await setChainEnds(tx, before.id, before.copiesChain, before.copiedUntil)
        return change(tx, before, 'set_copied', tx.fragment`copies_chain = ${copies.chain}, copied_until = ${next}, copies_problem = ${copies.problem}`)
      })
    : before
  // a full place gets no better by itself
  const isSilent = row.copiedUntil !== null && now - row.copiedUntil.getTime() > SILENT_MS
  if (copies.problem === 'full' || (copies.problem && isSilent)) {
    const day = new Date(now).toISOString().slice(0, 10)
    env.logger.warn('Nothing of a hosted Runtime is copied', { event: 'studio_hosted_not_copied', hosted_id: row.id, org_id: orgId, region: row.region, reason: copies.problem })
    await inOrg('tell_not_copied', (tx) => tellOperators(tx, env, row, { what: 'not_copied', problem: copies.problem! }, `${row.id}:${copies.problem}:${day}`))
  }
  return row
}

/** The whole copy that is being made, and whether another one is due. The copy that is there now, when this step has just heard that it was made. */
export async function keepWhole({ env, orgId, place, inOrg }: StepOf, row: HostedRow, at: HostedMachineAt, said: HostedState, isUpdating: boolean): Promise<void> {
  const { copies } = said
  if (!copies) return
  const now = env.now()
  const all = await inOrg('copies', (tx) => listCopies(tx, row.id))
  const making = all.find(({ state }) => state === 'making')
  if (making) {
    const { base } = copies
    if (base?.id === making.id && base.state === 'made') {
      await inOrg('copy_made', (tx) => setCopyMade(tx, making.id, base, said.version, new Date(now)))
      env.logger.info('A whole copy of a hosted Runtime is made', { event: 'studio_hosted_copied', hosted_id: row.id, org_id: orgId, bytes: base.bytes, duration_ms: now - making.beganAt.getTime() })
    } else if ((base?.id === making.id && base.state === 'failed') || now - making.beganAt.getTime() > NEVER_MS) {
      await inOrg('copy_failed', (tx) => setCopyFailed(tx, making.id))
      env.logger.warn('A whole copy of a hosted Runtime was not made', { event: 'studio_hosted_copy_failed', hosted_id: row.id, org_id: orgId })
    } else if (base?.id !== making.id) await beginCopy(place.calls, at, making.id)
    return
  }
  // an update makes one itself, just before it begins
  if (isUpdating || !(await isDue(all, copies.chain))) return
  const id = await inOrg('copy_begins', (tx) => insertCopy(tx, row.id, 'daily', new Date(now)))
  if (id) await beginCopy(place.calls, at, id)

  async function isDue(copiesNow: readonly CopyRow[], chain: string): Promise<boolean> {
    const newest = madeOf(copiesNow).find((one) => one.chain === chain)
    if (newest && now - newest.beganAt.getTime() < DAY) return false
    const { failed, failedAt } = await inOrg('copies_failed', (tx) => lastCopies(tx, row.id))
    if (failed >= 3 && failedAt) {
      const day = failedAt.toISOString().slice(0, 10)
      await inOrg('tell_no_copy', (tx) => tellOperators(tx, env, row, { what: 'no_whole_copy' }, `${row.id}:no_whole_copy:${day}`))
    }
    return failedAt === null || now - failedAt.getTime() >= AGAIN_MS[Math.min(failed, AGAIN_MS.length) - 1]!
  }
}

/** Deletes what is older than it should be. A copy counts as deleted when the place says that nothing of it is there. */
export async function dropOld({ env, orgId, place, inOrg, change }: StepOf, row: HostedRow): Promise<void> {
  const now = env.now()
  if (!place.copies || (row.copiesLookedAt && now - row.copiesLookedAt.getTime() < LOOK_THROUGH_MS)) return
  const { copies: store } = place
  const all = await inOrg('copies', (tx) => listCopies(tx, row.id))
  const found: ListedFile[] = []
  for (const prefix of ['base/', 'log/', 'files/', 'gone/', 'since/']) for await (const file of store.list(row.id, prefix)) found.push(file)
  const over = overIn(found, all, now)
  const drop = async (names: readonly string[]): Promise<void> => {
    for (let i = 0; i < names.length; i += AT_ONCE) await Promise.all(names.slice(i, i + AT_ONCE).map((name) => store.drop(row.id, name)))
  }
  for (const id of over.copies) {
    await drop([`base/${id}/about`])
    await drop([`base/${id}/data`])
    let left = 0
    for await (const _ of store.list(row.id, `base/${id}/`)) left++
    if (left > 0) throw new Error('A copy whose time is over is still in its place')
    await inOrg('copy_deleted', (tx) => setCopyDeleted(tx, id, new Date(env.now())))
  }
  await drop(over.files.slice(0, MOST_FILES))
  if (over.copies.length + over.files.length > 0) env.logger.info('Copies of a hosted Runtime whose time was over are deleted', { event: 'studio_hosted_copies_over', hosted_id: row.id, org_id: orgId, copies: over.copies.length, files: over.files.length })
  // the rest with the next look
  if (over.files.length <= MOST_FILES) await inOrg('copies_looked', (tx) => change(tx, row, 'set_copies_looked', tx.fragment`copies_looked_at = ${new Date(now)}`))
}

/** What people take along while the Runtime goes on. True: one is being made. */
export async function keepExports({ env, orgId, place, inOrg }: StepOf, row: HostedRow, at: HostedMachineAt, said: HostedState): Promise<boolean> {
  const now = new Date(env.now())
  let isMaking = false
  const drop = async (id: string): Promise<void> => {
    await place.buckets?.removeFile(row.id, exportKeyOf(id))
    await inOrg('export_deleted', (tx) => changeExport(tx, { id, state: 'made' }, 'deleted', tx.fragment`state = 'deleted', deleted_at = ${now}`))
  }
  for (const one of await inOrg('exports', (tx) => exportsToDo(tx, row.id, now))) {
    if (one.state !== 'making') {
      await drop(one.id)
      continue
    }
    const { exported } = said
    const isMine = exported?.id === one.id
    if (isMine && exported.state === 'made' && exported.sha256) {
      await inOrg('export_made', async (tx) => {
        const deletes = new Date(now.getTime() + C.exportDays * DAY)
        await changeExport(tx, one, 'made', tx.fragment`state = 'made', made_at = ${now}, bytes = ${exported.bytes}, files = ${exported.files}, sha256 = ${exported.sha256}, delete_at = ${deletes}`)
        await env.audit.record({ orgId, actor: HOSTED_ACTOR, action: 'studio.hosted.exported', target: { type: 'studio_hosted', id: row.id }, outcome: 'success', details: { bytes: exported.bytes, files: exported.files } }, tx)
        await tellPeople(tx, env, one.askedBy, { type: 'studio.hosted.takeaway', payload: { hostedId: row.id, deletesAt: deletes.toISOString() } }, one.id)
      })
      for (const before of await inOrg('exports_before', (tx) => exportsBefore(tx, row.id, one.id))) await drop(before.id)
    } else if (isMine && exported.state === 'failed') {
      const isLast = one.tries + 1 >= MOST_EXPORT_TRIES
      await inOrg('export_failed', (tx) => changeExport(tx, one, 'failed', tx.fragment`tries = tries + 1, state = ${isLast ? 'failed' : 'making'}`))
      if (!isLast) await beginExport(place.calls, at, one.id)
      isMaking = !isLast
    } else {
      isMaking = true
      if (!isMine) await beginExport(place.calls, at, one.id)
    }
  }
  return isMaking
}
