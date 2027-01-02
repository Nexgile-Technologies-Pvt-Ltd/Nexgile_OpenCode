/**
 * SRC-12 (#915): the shared drives that a service account is a member of, as Drive's `drives.list` and `drives.get` tell
 * them: for the check of a connection, and for a person who chooses one. And where Google tells who may open a file.
 */
import { GOOGLE_ADMIN_HOST } from './hosts.ts'
import type { SystemAnswer, SystemPlace } from './session.ts'

/** What is asked of a drive: its name, and what the account may do in it. */
export const DRIVE_FIELDS = 'id,name,capabilities(canListChildren,canDownload,canComment,canEdit,canAddChildren,canDeleteChildren,canManageMembers)'
/** What nobody needs who only reads: each belongs to a stronger role than Viewer. The last two: than Contributor, who is told who may open a file. */
const WRITES = ['canComment', 'canEdit', 'canAddChildren', 'canDeleteChildren', 'canManageMembers'] as const

export const driveAddress = (id: string): string => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`

/** A drive with what the account may do there beyond reading: `writable`, and `tooStrong` when it is more than anybody needs who reads. */
export type FoundDrive = SystemPlace & { writable: boolean; tooStrong?: true }

/**
 * A shared drive of an answer; null for a line that is none. A drive that lets its viewers download nothing (a setting of
 * the drive) has no file for us: it counts as closed.
 */
export function driveOf(drive: Record<string, unknown>): FoundDrive | null {
  const { id, name, capabilities } = drive
  if (typeof id !== 'string' || id === '') return null
  const may = (capabilities && typeof capabilities === 'object' ? capabilities : {}) as Record<string, unknown>
  const text = typeof name === 'string' ? name.replace(/\p{Cc}/gu, ' ').trim().slice(0, 255).replace(/[\ud800-\udbff]$/, '') : ''
  return { ref: driveAddress(id), id, name: text || null, access: may.canListChildren === false || may.canDownload === false ? 'none' : 'read', writable: WRITES.some((right) => may[right] === true), ...(WRITES.slice(-2).some((right) => may[right] === true) ? { tooStrong: true } : {}) }
}

/** Google's most is 100 in one answer. A shared drive's own id is asked like a file's. */
export const permissionsAddress = (fileId: string, fields: string): string =>
  `/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&pageSize=100&fields=${encodeURIComponent(`nextPageToken,permissions(${fields})`)}`

/** Google Workspace's Directory API, whose calls are signed for `members` or `users`. */
export const DIRECTORY = `https://${GOOGLE_ADMIN_HOST}/admin/directory/v1`
export const membersAddress = (group: string, most: number): string => `${DIRECTORY}/groups/${encodeURIComponent(group)}/members?maxResults=${most}`

/** The one word Google's answers say an error with: `error.errors[].reason`, or in newer ones `error.details[].reason`. */
export function googleReasonOf(res: Pick<SystemAnswer, 'json'>): string | null {
  let error: { errors?: unknown; details?: unknown } | null | undefined
  try {
    error = (res.json() as { error?: typeof error } | null)?.error
  } catch {
    return null
  }
  for (const list of [error?.errors, error?.details]) {
    for (const entry of Array.isArray(list) ? (list as Array<{ reason?: unknown } | null>) : []) if (typeof entry?.reason === 'string' && entry.reason !== '') return entry.reason.slice(0, 100).replace(/[\ud800-\udbff]$/, '')
  }
  return null
}
