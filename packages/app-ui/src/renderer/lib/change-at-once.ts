import type { SessionCommand } from '../../shared/types'

/** The commands of a chat whose change is shown at once. */
export type ShownSessionCommand = Extract<
  SessionCommand,
  { type: 'flag' | 'unflag' | 'archive' | 'unarchive' | 'markUnread' | 'rename' | 'setSessionStatus' | 'setKanbanColumn' }
>

/**
 * A change the screen shows before the server has it: a card moved on the board, a chat flagged, archived or renamed.
 * When the server refuses it (a viewer's in a cloud workspace, which the web host has already told the person, or a
 * connection that dropped), what the screen shows is taken back. It used to stay until the page was reloaded, so a
 * viewer saw a card in a column where nobody else had it.
 */
export async function changeAtOnce<T extends object>(
  /** What the screen shows now; undefined when the thing is gone. */
  read: () => T | null | undefined,
  /** Shows other values of some of its fields. */
  show: (values: Partial<T>) => void,
  change: Partial<T>,
  send: () => Promise<unknown>,
): Promise<boolean> {
  const before = read()
  const keys = Object.keys(change) as (keyof T)[]
  show(change)
  try {
    await send()
    return true
  } catch {
    const now = read()
    if (!before || !now) return false
    const back: Partial<T> = {}
    // A field somebody else changed meanwhile keeps their value
    for (const key of keys) if (Object.is(now[key], change[key])) back[key] = before[key]
    if (Object.keys(back).length > 0) show(back)
    return false
  }
}
