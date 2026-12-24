/**
 * Reads the icon files of a workspace, once for all who ask.
 *
 * An entity without an icon file of its own is looked for under four names (`todo.svg`, `.png`, `.jpg`, `.jpeg`), and a
 * status stands on every row of a list. Each row asked for itself: a page with eleven chats sent 178 of these reads in
 * two seconds, and the cloud's gateway, which takes 200 messages at once, closed the connection ("Too many messages").
 */

/** How long a file that is not there is taken as missing. An icon the agent adds later shows within this time. */
export const MISSING_KEPT_MS = 30_000

interface IconRead {
  answer: Promise<string | null>
  /** When the answer said that there is no such file; undefined while it is awaited */
  missingSince?: number
}

const reads = new Map<string, IconRead>()

/** The file's content (an SVG as text, another picture as a data URL), or null where there is none. */
export function readIconFile(workspaceId: string, relativePath: string, now: () => number = Date.now): Promise<string | null> {
  const key = `${workspaceId}:${relativePath}`
  const known = reads.get(key)
  if (known && (known.missingSince === undefined || now() - known.missingSince < MISSING_KEPT_MS)) return known.answer
  const read: IconRead = { answer: window.electronAPI.readWorkspaceImage(workspaceId, relativePath) }
  reads.set(key, read)
  const forget = () => {
    if (reads.get(key) === read) reads.delete(key)
  }
  // A file that is there is kept by the icon cache; a read that failed is tried again by the next who asks
  read.answer.then(content => {
    if (content) forget()
    else read.missingSince = now()
  }, forget)
  return read.answer
}

/** The next who asks reads the files again: the workspace's sources, skills or icons changed. */
export function forgetIconReads(): void {
  reads.clear()
}
