/**
 * SRC-12 (#915): the shared drives that a service account is a member of, as Drive's `drives.list` and `drives.get` tell
 * them: for the check of a connection, and for a person who chooses one.
 */
import type { StoredPlace } from './kinds.ts'

/** What is asked of a drive: its name, and what the account may do in it. */
export const DRIVE_FIELDS = 'id,name,capabilities(canListChildren,canDownload,canComment,canEdit,canAddChildren,canDeleteChildren,canManageMembers)'
/** What nobody needs who only reads: each belongs to a stronger role than Viewer. */
const WRITES = ['canComment', 'canEdit', 'canAddChildren', 'canDeleteChildren', 'canManageMembers'] as const

export const driveAddress = (id: string): string => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`

/**
 * A shared drive of an answer; null for a line that is none. A drive that lets its viewers download nothing (a setting of
 * the drive) has no file for us: it counts as closed.
 */
export function driveOf(drive: Record<string, unknown>): StoredPlace | null {
  const { id, name, capabilities } = drive
  if (typeof id !== 'string' || id === '') return null
  const may = (capabilities && typeof capabilities === 'object' ? capabilities : {}) as Record<string, unknown>
  const text = typeof name === 'string' ? name.replace(/\p{Cc}/gu, ' ').trim().slice(0, 255) : ''
  return { ref: driveAddress(id), id, name: text || null, access: may.canListChildren === false || may.canDownload === false ? 'none' : 'read', writable: WRITES.some((right) => may[right] === true) }
}
