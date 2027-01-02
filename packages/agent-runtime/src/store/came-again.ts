/**
 * What came later for a case that has its run already, such as a second letter about the same invoice. It stands in the record of the run (`case.came_again`). The row of the case
 * counts it, and up to where somebody has read it.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { tellOfAsked } from './inbox.ts'
import { isLastWord } from './inbox-for.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { toReadOf } from './only-thanks.ts'

/** So many things are kept for one case while it has its run. A program that sends each change of an order would fill the record of that run otherwise. */
export const MOST_CAME_AGAIN = 100

export interface CameAgain {
  /** How many things came. */
  came: number
  /** Up to this number, somebody has read them. */
  read: number
  /** The last one that somebody has to read: all that came after it says nothing but thanks (`../came-again/only-thanks.ts`). 0: nobody has to read anything. */
  toRead: number
}

/** Counts one more, and gives its number. Null: there are `MOST_CAME_AGAIN` already. `isThanks`: it says nothing but thanks, and nobody has to read it. */
export async function countCameAgain(tx: AreaTx, caseId: string, isThanks = false): Promise<number | null> {
  return one(await sqlOf(tx)<{ number: number }>`
    update cases set came_again = came_again + 1, thanks_to = case when ${isThanks} then came_again + 1 end, thanks_from = case when ${isThanks} then case when thanks_to = came_again then thanks_from else came_again + 1 end end
    where area_id = ${tx.area} and id = ${caseId} and came_again < ${MOST_CAME_AGAIN} returning came_again as number`)?.number ?? null
}

/** For the case of this run, with the run that has the case now: another one when it was repeated, or when that one has started this one. Null: there is no such run. */
export async function cameAgainOf(tx: AreaTx, runId: string): Promise<(CameAgain & { caseId: string; runId: string }) | null> {
  return one(await sqlOf(tx)<CameAgain & { caseId: string; runId: string }>`
    select c.id as "caseId", c.run_id as "runId", c.came_again as came, c.came_read as read, ${toReadOf(tx)} as "toRead" from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId}`)
}

/** Somebody has read up to this number. False: somebody had read it before. */
export async function readCameAgain(tx: AreaTx, caseId: string, upTo: number): Promise<boolean> {
  return (await sqlOf(tx)`update cases set came_read = ${upTo} where area_id = ${tx.area} and id = ${caseId} and came_read < ${upTo} and came_again >= ${upTo} returning 1`).length > 0
}

/**
 * Where the last `limit` things stand in the record, the newest first, or who has looked at them. The run is another one when it was repeated in between. Ask for no more than `cameAgainOf`
 * counts: what stands before them came for an earlier run of the case. `after`: so many of the newest ones are left out.
 */
export async function listCameAgain(tx: AreaTx, caseId: string, limit: number, type: 'case.came_again' | 'case.looked_at' = 'case.came_again', after = 0): Promise<Array<{ runId: string; number: number; at: Date }>> {
  return all(await sqlOf(tx)<{ runId: string; number: number; at: Date }>`
    select e.run_id as "runId", e.number, e.at from runs r join run_events e on e.area_id = r.area_id and e.run_id = r.id and e.type = ${type}
    where r.area_id = ${tx.area} and r.case_id = ${caseId} and r.parent_run_id is null order by e.at desc, e.run_id desc, e.number desc limit ${limit} offset ${after}`)
}

/**
 * A yes that was said before something else came counts no more, when the action has not gone out: the clockwork looks at it at once, and somebody is asked anew. Called before the run is
 * held, as the rows of the approvals always are.
 */
export async function lookAtYesOfCase(tx: AreaTx, caseId: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    update approvals a set next_at = least(a.next_at, ${at}) from runs r
    where r.area_id = ${tx.area} and r.case_id = ${caseId} and a.area_id = r.area_id and a.run_id = r.id and a.state = 'open'
      and exists (select 1 from decisions d where d.area_id = a.area_id and d.approval_id = a.id and d.answer = 'yes' and ${isLastWord(partOf(tx))})`
}

/** Something came for the case: whoever is asked in one of its runs reads it at once, on the page and on a card in their chat program. */
export async function tellAskedOfCase(tx: AreaTx, caseId: string): Promise<void> {
  const open = await sqlOf(tx)<{ kind: 'approval' | 'question'; id: string }>`
    select 'approval' as kind, a.id from runs r join approvals a on a.area_id = r.area_id and a.run_id = r.id and a.state = 'open' where r.area_id = ${tx.area} and r.case_id = ${caseId}
    union all select 'question', q.id from runs r join questions q on q.area_id = r.area_id and q.run_id = r.id and q.state = 'open' where r.area_id = ${tx.area} and r.case_id = ${caseId}
    order by 2`
  for (const { kind, id } of open) await tellOfAsked(tx, kind, id)
}

/** Whether somebody has said yes to this approval before the last thing came for its case. */
export async function saidBeforeNews(tx: AreaTx, approvalId: string): Promise<boolean> {
  return (await sqlOf(tx)<{ is: boolean }>`
    select exists (
      select 1 from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
      join decisions d on d.area_id = a.area_id and d.approval_id = a.id and d.answer = 'yes' and ${isLastWord(partOf(tx))}
      where a.area_id = ${tx.area} and a.id = ${approvalId} and d.came_again < ${toReadOf(tx)}) as is`)[0]!.is
}

/** This run of the case is over, and the next start of the case begins a new one in it. False: another run has the case. */
export async function endTimeOfCase(tx: AreaTx, { caseId, runId }: { caseId: string; runId: string }, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update cases set key_until = least(key_until, ${at}) where area_id = ${tx.area} and id = ${caseId} and run_id = ${runId} returning 1`).length > 0
}

/** Something came for the case of this run, and nobody has read it. Only the run that has the case now, and none that another run has started. */
export const hasUnread = (tx: AreaTx, runId: SqlFragment): SqlFragment => partOf(tx)`exists (select 1 from cases c where c.area_id = ${tx.area} and c.run_id = ${runId} and c.came_again > c.came_read and ${toReadOf(tx)} > c.came_read)`
