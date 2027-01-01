/**
 * The ways in that an administrator closed for their organisation (the epic DOR, #2295, docs/cloud/threads-from-outside.md): the API, other AI tools
 * and the terminal program. Chat programs, tickets and comments have pages of their own, with switches of their own.
 *
 * Through a closed door comes nothing new: no thread, no message, no answer. Reading and stopping go on, and so do the threads that work. It
 * is asked in the transaction of the change, so a call that comes a moment after the press is refused.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOSABLE_THREAD_DOORS, type ClosableThreadDoor, type CoworkThreadDoor, type ThreadDoor } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

const SAYS: Readonly<Record<ClosableThreadDoor, string>> = {
  api: 'through the API',
  mcp: 'from other AI tools',
  cli: 'from the terminal program',
}
export const DOOR_CLOSED = 'door_closed'

const isClosable = (door: CoworkThreadDoor): door is ClosableThreadDoor => (CLOSABLE_THREAD_DOORS as readonly string[]).includes(door)

export async function listThreadDoors(tx: OrgTx): Promise<ThreadDoor[]> {
  const rows = await tx.named('cowork.closed_doors')<{ door: ClosableThreadDoor; userId: string | null; name: string | null; at: Date }>`
    select d.door, d.closed_by as "userId", u.display_name as name, d.closed_at as at from cowork_closed_doors d left join users u on u.id = d.closed_by where d.org_id = ${tx.orgId}`
  return CLOSABLE_THREAD_DOORS.map((door) => {
    const row = rows.find((one) => one.door === door)
    return { door, isOpen: !row, closedBy: row?.userId ? { userId: row.userId, name: row.name } : null, closedAt: row ? new Date(row.at).toISOString() : null }
  })
}

/** Whether the press changed something: who closed a door first stays the one who did. */
export async function setThreadDoor(tx: OrgTx, door: ClosableThreadDoor, isOpen: boolean, userId: string, at: Date): Promise<boolean> {
  const rows = isOpen
    ? await tx.named('cowork.open_door')<{ door: string }>`delete from cowork_closed_doors where org_id = ${tx.orgId} and door = ${door} returning door`
    : await tx.named('cowork.close_door')<{ door: string }>`
        insert into cowork_closed_doors (org_id, door, closed_by, closed_at) values (${tx.orgId}, ${door}, ${userId}, ${at}) on conflict (org_id, door) do nothing returning door`
  return rows.length > 0
}

export async function isDoorClosed(tx: OrgTx, door: CoworkThreadDoor): Promise<boolean> {
  if (!isClosable(door)) return false
  return (await tx.named('cowork.door_closed')<{ door: string }>`select door from cowork_closed_doors where org_id = ${tx.orgId} and door = ${door}`).length > 0
}

export async function requireOpenDoor(tx: OrgTx, door: CoworkThreadDoor): Promise<void> {
  if (!isClosable(door) || !(await isDoorClosed(tx, door))) return
  throw new ApiError('forbidden', `An administrator of this organisation has closed this way in: threads are not started, written to or answered ${SAYS[door]}. Those that work go on, and can be read and stopped.`, { details: { reason: DOOR_CLOSED, door } })
}
