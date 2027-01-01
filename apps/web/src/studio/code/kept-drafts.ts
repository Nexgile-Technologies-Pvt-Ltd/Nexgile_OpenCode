/**
 * What somebody wrote in the code editor and did not save stays in this browser (STU-6), so that a closed tab, a crash or an ended session
 * loses nothing. It is offered again to the same person in the same project, for 30 days. Saving it, throwing it away and signing out
 * delete it (`security/clear-browser-data.ts`).
 *
 * Each tab writes into a draft of its own. A lock says that the tab is still open, so that another tab does not offer what is being
 * written there. The connection to the database stays open while the editor is, so that a tab that closes at this moment still hands its
 * last letters over. It lets go as soon as somebody signs out in any tab and the database is deleted.
 */
import { STUDIO_DRAFTS_DATABASE } from '../../security/clear-browser-data'
import type { TableDraft } from '@nexgile/agent-spec/tables'
import { serverNow } from '../../server-clock'
import type { TableRule } from '../tables/rule-file'
import type { SentSave, ToDecide } from './code-store'

export interface KeptDraft {
  id: string
  userId: string
  orgId: string
  projectId: string
  /** The version that the changes were made on. */
  base: number
  /** Each file with its text, with "\n" as the only line end; null for a file that was deleted. */
  changes: [path: string, text: string | null][]
  /** What was still to decide between this and what somebody else wrote. */
  toDecide?: [path: string, about: ToDecide][]
  /** A save of a part of it, whose answer never came. */
  sent?: Pick<SentSave, 'key' | 'body'> & { changes: [path: string, text: string | null][] }
  /** Instead of `changes`: a decision table that somebody edits as a table (STU-9), with cells that may not be right yet. `text` is the file it was made on. */
  table?: { rule: string; text: string; draft: TableDraft; /** For a table that no version has yet: what its rule says beside it. */ head?: TableRule; /** A save whose answer never came. */ sent?: { text: string; draft: TableDraft } }
  /** When it was last written to, in milliseconds. */
  at: number
}

export type DraftOwner = Pick<KeptDraft, 'userId' | 'orgId' | 'projectId'>

export interface DraftKeeper {
  /** The drafts of this person in this project that no open tab writes into, the newest first. */
  list(): Promise<KeptDraft[]>
  keep(draft: Omit<KeptDraft, keyof DraftOwner>): Promise<void>
  forget(id: string): Promise<void>
  /** Says that this tab writes into the draft, until the answer is called. */
  hold(id: string): () => void
  close(): void
}

export const KEPT_DAYS = 30
const DAY = 24 * 60 * 60 * 1000
const STORE = 'drafts'
const lockOf = (id: string) => `${STUDIO_DRAFTS_DATABASE} ${id}`

const answerOf = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

const doneOf = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve()
  transaction.onabort = transaction.onerror = () => reject(transaction.error)
})

export function draftKeeper(owner: DraftOwner, { databases = globalThis.indexedDB, locks = globalThis.navigator?.locks, now = serverNow }: { databases?: IDBFactory; locks?: LockManager; now?: () => number } = {}): DraftKeeper {
  const isOwn = (draft: KeptDraft) => draft.userId === owner.userId && draft.orgId === owner.orgId && draft.projectId === owner.projectId
  let connection: Promise<IDBDatabase> | null = null
  const connect = (): Promise<IDBDatabase> => {
    if (connection) return connection
    const opened = (async () => {
      const opening = databases.open(STUDIO_DRAFTS_DATABASE, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'id' })
      const database = await answerOf(opening)
      const letGo = () => {
        if (connection === opened) connection = null
        database.close()
      }
      database.onversionchange = letGo
      database.onclose = letGo
      return database
    })()
    connection = opened
    opened.catch(() => { if (connection === opened) connection = null })
    return opened
  }
  const change = async (run: (store: IDBObjectStore) => void): Promise<void> => {
    const transaction = (await connect()).transaction(STORE, 'readwrite')
    run(transaction.objectStore(STORE))
    const done = doneOf(transaction)
    // Handed over at once: the page may be gone before it hears of the answer
    transaction.commit()
    await done
  }
  return {
    async list() {
      const all = await answerOf((await connect()).transaction(STORE).objectStore(STORE).getAll() as IDBRequest<KeptDraft[]>)
      const oldest = now() - KEPT_DAYS * DAY
      const old = all.filter(({ at }) => at < oldest)
      if (old.length > 0) await change((store) => { for (const { id } of old) store.delete(id) })
      const own = all.filter((draft) => draft.at >= oldest && isOwn(draft))
      const held = new Set(((await locks?.query())?.held ?? []).map(({ name }) => name))
      return own.filter(({ id }) => !held.has(lockOf(id))).sort((one, other) => other.at - one.at)
    },
    keep: (draft) => change((store) => { store.put({ ...owner, ...draft }) }),
    forget: (id) => change((store) => { store.delete(id) }),
    hold(id) {
      let release = () => {}
      const until = new Promise<void>((resolve) => { release = resolve })
      void locks?.request(lockOf(id), { ifAvailable: true }, () => until).catch(() => undefined)
      return () => release()
    },
    close() {
      void connection?.then((database) => database.close(), () => undefined)
      connection = null
    },
  }
}
