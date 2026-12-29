/**
 * SHL-6: after a release the app is loaded again by itself when somebody opens a page (`shell/new-build.ts`). What stands in the agent's
 * box then, and nobody has sent, is there again after the load, and after the next sign-in when a session ended by itself
 * (`shell/kept-typing.ts`). It is kept in this tab only, for the same person, and taken once.
 */
import { KEPT_CHAT_KEY as KEY } from '../../../security/clear-browser-data'
import { sessionStore } from '../../../shell/session'
import type { ChatState, DraftFile } from './store'

/** Of a file in these states a part is only in this tab. */
const ON_ITS_WAY: ReadonlySet<DraftFile['status']> = new Set(['waiting', 'hashing', 'uploading'])
type Words = Pick<ChatState, 'draft' | 'skill' | 'references' | 'summaryDrafts'>
interface Kept {
  userId: string
  stores: Record<string, Words>
}

const personHere = () => sessionStore.snapshot().session?.user.id

/** Keeps what the stores hold for the load that comes; false when something would be lost all the same. */
export function keepWords(stores: Iterable<readonly [string, ChatState]>, userId = personHere()): boolean {
  let isAll = true
  const kept: Record<string, Words> = {}
  for (const [key, { draft, skill, references, summaryDrafts, files }] of stores) {
    // a file that is there already belongs to its chat, and is read again with it
    if (files.some(({ status }) => ON_ITS_WAY.has(status))) isAll = false
    if (draft.trim() !== '' || skill || references.length > 0 || Object.keys(summaryDrafts ?? {}).length > 0) kept[key] = { draft, skill, references, summaryDrafts }
  }
  if (Object.keys(kept).length === 0) return isAll
  if (!userId) return false
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ userId, stores: kept } satisfies Kept))
    return isAll
  } catch {
    return false
  }
}

/** What was kept for the store `key`, which is forgotten here then. */
export function takeWords(key: string, userId = personHere()): Partial<Words> {
  try {
    const text = sessionStorage.getItem(KEY)
    if (!text) return {}
    const kept = JSON.parse(text) as Kept
    const { [key]: own, ...others } = kept.userId === userId ? kept.stores : {}
    if (Object.keys(others).length > 0) sessionStorage.setItem(KEY, JSON.stringify({ ...kept, stores: others }))
    else sessionStorage.removeItem(KEY)
    return own ?? {}
  } catch {
    return {}
  }
}
