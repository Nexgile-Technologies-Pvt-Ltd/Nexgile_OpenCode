/**
 * MCH-13: what a chat, a thread or a person's editor works at, for its sign-in to the organisation's cloud accounts: the token says it, and the platform decides
 * by it. Whatever is not known makes the work one that gets less, never more.
 */
import type { SignInWork } from './index.ts'

export interface WorkSource {
  /** `SessionManager.signInWork`; null for a session that is not here. */
  session(id: string): { chat: string; folder: string | undefined; from: string[] } | null
  /** `beginningOfChat`: the thread whose chat it is, and the branch from which it began. */
  thread(chat: string): { threadId: string; branch?: string } | undefined
  /** The person whose editor in the browser it is; null: it is none. */
  editorOf(id: string): string | null
  /** The connected repository in whose checkout or worktree the folder is. */
  repositoryAt(folder: string): Promise<{ id: string } | null>
  repositories(): ReadonlyArray<{ id: string }>
  now?: () => number
}

/** A folder stays in its repository; one that was cloned or made a repository meanwhile is seen after so long. */
const KNOWN_MS = 30_000

export function createWorkOf(source: WorkSource): (sessionId: string) => Promise<SignInWork | null> {
  const now = source.now ?? Date.now
  const known = new Map<string, { id: string | null; until: number }>()
  const repositoryAt = async (folder: string): Promise<string | null> => {
    const before = known.get(folder)
    if (before && before.until > now()) return before.id
    const id = (await source.repositoryAt(folder).catch(() => null))?.id ?? null
    if (known.size > 500) known.clear()
    known.set(folder, { id, until: now() + KNOWN_MS })
    return id
  }
  return async (sessionId) => {
    const person = source.editorOf(sessionId)
    if (person !== null) {
      // all repositories are open in it: with several, nobody can say in which one its work is
      const [only, ...more] = source.repositories()
      return { thread: null, from: [`person:${person}`], repository: only && more.length === 0 ? { id: only.id, branch: null } : null }
    }
    const session = source.session(sessionId)
    if (!session) return null
    const thread = source.thread(session.chat)
    const id = session.folder === undefined ? null : await repositoryAt(session.folder)
    return { thread: (thread?.threadId ?? session.chat).slice(0, 200), from: session.from.slice(0, 400), repository: id === null ? null : { id, branch: thread?.branch?.slice(0, 255) ?? null } }
  }
}
