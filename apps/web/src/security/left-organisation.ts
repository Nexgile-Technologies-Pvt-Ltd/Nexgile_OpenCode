/**
 * What goes from the browser when somebody does not belong to an organisation any longer and stays signed in for the others (END-5): an
 * agency that works for six customers loses one of them, and nothing of that customer stays on its computers. A sign-out takes everything
 * (`clear-browser-data.ts`); this takes what is of one organisation and leaves the rest, with what is not sent yet:
 *
 * - IndexedDB: the offline copies of its documents (they hold the whole text), the chats of Cowork (`CHATS_DATABASE`), what was not
 *   saved in Studio's code editor, and the files that were on their way into a workspace.
 * - `localStorage`: every key that names the organisation. In a value that names it, only that part goes.
 * - `sessionStorage` of this tab: every key that names it.
 *
 * A key that a new feature keeps has the organisation's id in its name, or stands in `__tests__/stored-names.test.ts` with what it holds.
 *
 * A step that the browser refuses does not stop the others: `forgetOrganisation` says at the end that something is left, and
 * `places.ts` tries it again with the next visit.
 */
import { clearOfflineCopiesOf } from '@nexgile/spec-editor/collab/provider'
import { CHATS_DATABASE, STUDIO_DRAFTS_DATABASE, UPLOADS_DATABASE } from './clear-browser-data'

type KeyStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

export interface ForgetDeps {
  local: KeyStorage | null
  session: KeyStorage | null
  databases: Pick<IDBFactory, 'open'> | null
  copies: (userId: string, orgId: string) => Promise<unknown>
}

function page(): ForgetDeps {
  const held = <T>(read: () => T): T | null => {
    try {
      return read() ?? null
    } catch {
      return null
    }
  }
  return {
    // eslint-disable-next-line craft-agent/no-localstorage -- every key that names the organisation goes
    local: held(() => window.localStorage),
    session: held(() => window.sessionStorage),
    databases: held(() => window.indexedDB),
    copies: clearOfflineCopiesOf,
  }
}

/** Resolves to whether all of it is gone. Never throws. */
export async function forgetOrganisation(userId: string, orgId: string, deps: ForgetDeps = page()): Promise<boolean> {
  const { databases } = deps
  const steps: Array<() => unknown> = [
    () => forgetKeys(deps.local, orgId, true),
    () => forgetKeys(deps.session, orgId, false),
    ...(databases
      ? [
          () => deps.copies(userId, orgId),
          () => inDatabase(databases, CHATS_DATABASE, ['threads'], async ([threads]) => {
            const owner = `${userId}/${orgId}`
            threads!.delete(IDBKeyRange.bound([owner, ''], [owner, '\uffff']))
          }),
          () => inDatabase(databases, STUDIO_DRAFTS_DATABASE, ['drafts'], async ([drafts]) => {
            for (const { id } of await ownOf(drafts!, userId, orgId)) drafts!.delete(id)
          }),
          () => inDatabase(databases, UPLOADS_DATABASE, ['uploads', 'files'], async ([uploads, files]) => {
            for (const { id } of await ownOf(uploads!, userId, orgId)) {
              uploads!.delete(id)
              files!.delete(id)
            }
          }),
        ]
      : []),
  ]
  const ends = await Promise.allSettled(steps.map(async (step) => { await step() }))
  return ends.every(({ status }) => status === 'fulfilled')
}

/** `inValues`: a value that names the organisation loses that part too. */
function forgetKeys(storage: KeyStorage | null, orgId: string, inValues: boolean): void {
  if (!storage) return
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => key !== null)
  for (const key of keys) {
    if (key.includes(orgId)) storage.removeItem(key)
    else if (inValues) {
      const value = storage.getItem(key)
      if (!value?.includes(orgId)) continue
      const left = without(value, orgId)
      if (left === null) storage.removeItem(key)
      else storage.setItem(key, left)
    }
  }
}

/** A list or an object without the entries that name the organisation; null for anything else, and when none is left. */
function without(value: string, orgId: string): string | null {
  let kept: unknown
  try {
    kept = JSON.parse(value)
  } catch {
    return null
  }
  if (kept === null || typeof kept !== 'object') return null
  const names = (part: unknown) => JSON.stringify(part ?? null).includes(orgId)
  if (Array.isArray(kept)) {
    const rest = kept.filter((part) => !names(part))
    return rest.length > 0 ? JSON.stringify(rest) : null
  }
  const rest = Object.entries(kept).filter((entry) => !names(entry))
  return rest.length > 0 ? JSON.stringify(Object.fromEntries(rest)) : null
}

interface Owned { id: string; userId: string; orgId: string }
const ownOf = async (store: IDBObjectStore, userId: string, orgId: string): Promise<Owned[]> =>
  (await answerOf(store.getAll() as IDBRequest<Owned[]>)).filter((one) => one.userId === userId && one.orgId === orgId)

const answerOf = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('no answer'))
  })

/** Runs in one transaction of a database that is there. One that is not there is not made: the feature that owns it makes it with its stores. */
async function inDatabase(databases: Pick<IDBFactory, 'open'>, name: string, stores: string[], run: (stores: IDBObjectStore[]) => Promise<void>): Promise<void> {
  const opening = databases.open(name)
  let isNew = false
  opening.onupgradeneeded = () => {
    isNew = true
    opening.transaction?.abort()
  }
  const database = await answerOf(opening).catch((error: unknown) => {
    if (isNew) return null
    throw error
  })
  if (!database) return
  try {
    if (stores.some((store) => !database.objectStoreNames.contains(store))) return
    const transaction = database.transaction(stores, 'readwrite')
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('not written'))
    })
    await Promise.all([run(stores.map((store) => transaction.objectStore(store))), done])
  } finally {
    database.close()
  }
}
