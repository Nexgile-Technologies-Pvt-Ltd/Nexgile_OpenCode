/**
 * EVR-5: the language of the app for the service worker, which has no `localStorage` and no page to ask when there is no connection. The page writes it down
 * (`languages/app-language.ts`), the worker reads it when it says something by itself. Nothing there: English. A browser without IndexedDB has English.
 */
export const WORKER_LANGUAGE_DATABASE = 'nexgile-worker'
const STORE = 'kept'
const KEY = 'language'
/** A worker that says something does not wait long for it. */
const WAIT_MS = 1_000

function inStore<T>(factory: IDBFactory, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(WORKER_LANGUAGE_DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    opening.onerror = () => reject(opening.error ?? new Error('IndexedDB'))
    opening.onsuccess = () => {
      const database = opening.result
      // another version of this file, or the person, may want to remove it
      database.onversionchange = () => database.close()
      try {
        const asked = work(database.transaction(STORE, mode).objectStore(STORE))
        asked.onsuccess = () => {
          resolve(asked.result)
          database.close()
        }
        asked.onerror = () => {
          reject(asked.error ?? new Error('IndexedDB'))
          database.close()
        }
      } catch (error) {
        reject(error instanceof Error ? error : new Error('IndexedDB'))
        database.close()
      }
    }
  })
}

export const tellWorkerLanguage = (language: string, factory: IDBFactory | undefined = globalThis.indexedDB): Promise<void> =>
  factory ? inStore<unknown>(factory, 'readwrite', (store) => (language === 'en' ? store.delete(KEY) : store.put(language, KEY)) as IDBRequest<unknown>).then(() => undefined, () => undefined) : Promise.resolve()

export async function readWorkerLanguage(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<string> {
  if (!factory) return 'en'
  const read = inStore<unknown>(factory, 'readonly', (store) => store.get(KEY)).catch(() => undefined)
  const kept = await Promise.race([read, new Promise((resolve) => setTimeout(resolve, WAIT_MS))])
  return typeof kept === 'string' ? kept : 'en'
}
