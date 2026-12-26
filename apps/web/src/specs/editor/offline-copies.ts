/**
 * The offline copies of spec documents (SPC-02's IndexedDB databases `nexgile-spec-<userId>-<documentId>`) belong to
 * one person and leave the browser with them (SPC-03, Production readiness, Privacy):
 *
 * - The person signed out, on any page, in this tab or another: the session store removes every copy with the rest of
 *   what the browser holds (`security/clear-browser-data.ts`), so it does not matter whether a spec was open there.
 * - A session the platform ended (a 401: the message carries `ended: true`) keeps them: the status line says "Sign in
 *   again to send your changes", and the same person coming back sends what they typed meanwhile.
 * - A spec page that starts for another person removes the copies of the last one first (`noteSpecsPerson`).
 * - A `4403` close or a 404 ticket deletes that document's copy (SPC-02's provider does it).
 *
 * The person is remembered under `nexgile.specs.offlinePerson` (an id only). Every storage step is on its own: a
 * browser that refuses `localStorage` only loses this bookkeeping.
 */
import { clearOfflineCopies } from '@nexgile/spec-editor'
import { OFFLINE_PERSON_KEY } from '../../security/clear-browser-data'

type KeyStorage = Pick<Storage, 'getItem' | 'setItem'>

function pageStorage(): KeyStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- an id only, kept across sign-outs on purpose (see above)
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function read(storage: KeyStorage | null): string | null {
  try {
    return storage?.getItem(OFFLINE_PERSON_KEY) ?? null
  } catch {
    return null
  }
}

/**
 * A spec page starts for `userId`: the copies of the person who used this browser before are removed first (when it
 * was someone else), then `userId` is remembered. Resolves once the removal is done, so no provider opens a copy of
 * the other person meanwhile.
 */
export async function noteSpecsPerson(userId: string, storage: KeyStorage | null = pageStorage(), clear: (userId: string) => Promise<unknown> = clearOfflineCopies): Promise<void> {
  const before = read(storage)
  if (before && before !== userId) await clear(before).catch(() => undefined)
  try {
    storage?.setItem(OFFLINE_PERSON_KEY, userId)
  } catch {
    // Storage refused: the next start cannot tell, and clears nothing
  }
}
