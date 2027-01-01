/**
 * SHL-6: after a release the app is loaded again by itself when somebody opens a page (`shell/new-build.ts`). What stands in the agent's
 * box then, and nobody has sent, is there again after the load, and after the next sign-in when a session ended by itself
 * (`shell/kept-typing.ts`). So it is when the person loads the page again. It is kept in this tab only, for the same person, and taken once.
 */
import { KEPT_CHAT_KEY as KEY } from '../../../security/clear-browser-data'
import { sessionStore } from '../../../shell/session'
import { lastFilled, type Filled } from './last-filled'
import type { ChatState, DraftFile } from './store'

/** Of a file in these states a part is only in this tab. */
const ON_ITS_WAY: ReadonlySet<DraftFile['status']> = new Set(['waiting', 'hashing', 'uploading'])
type Words = Pick<ChatState, 'draft' | 'skill' | 'references' | 'summaryDrafts'>
interface Kept {
  userId: string
  /** `filled`: what a button put into the box, while it still begins with it. */
  stores: Record<string, Words & { filled?: Filled }>
}

const personHere = () => sessionStore.snapshot().session?.user.id

/** What is kept for the person; nothing where somebody else was here, or something else wrote it. */
function keptFor(userId: string): Kept['stores'] {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null
    return (kept?.userId === userId && kept.stores) || {}
  } catch {
    return {}
  }
}

/**
 * Keeps what the stores hold for the load that comes; false when something would be lost all the same. Words that were kept for a box which
 * nobody has opened since stay kept. Those of a box that is empty by now go: they were sent, or taken out.
 */
export function keepWords(stores: Iterable<readonly [string, ChatState]>, userId = personHere()): boolean {
  let isAll = true
  const kept = userId ? keptFor(userId) : {}
  for (const [key, { draft, skill, references, summaryDrafts, files }] of stores) {
    // a file that is there already belongs to its chat, and is read again with it
    if (files.some(({ status }) => ON_ITS_WAY.has(status))) isAll = false
    if (draft.trim() !== '' || skill || references.length > 0 || Object.keys(summaryDrafts ?? {}).length > 0) {
      const filled = lastFilled.get(key)
      kept[key] = { draft, skill, references, summaryDrafts, ...(filled && draft.startsWith(filled.request) ? { filled } : {}) }
    } else delete kept[key]
  }
  const isEmpty = Object.keys(kept).length === 0
  if (!userId) return isAll && isEmpty
  try {
    if (isEmpty) sessionStorage.removeItem(KEY)
    else sessionStorage.setItem(KEY, JSON.stringify({ userId, stores: kept } satisfies Kept))
    return isAll
  } catch {
    return isAll && isEmpty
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
    if (!own) return {}
    const { filled, ...words } = own
    if (filled) lastFilled.set(key, filled)
    return words
  } catch {
    return {}
  }
}
