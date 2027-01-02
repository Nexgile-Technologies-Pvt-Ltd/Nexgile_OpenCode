/**
 * A sign-out that the platform could not do (#2305). Somebody presses "Sign out" and walks away from a computer that others use. When the
 * platform does not answer in that moment, the session goes on, and only the platform can end it. So this browser remembers which session it
 * was, by its id, and ends it as soon as the platform answers, before a page shows anything of the person (`SessionStore.paysSignOut`).
 */
import { steadyStorage, type WordStorage } from './steady-storage'

export const OWED_SIGN_OUT_KEY = 'nexgile.web.owedSignOut'

export interface OwedSignOut {
  /** The id of the session, or null. */
  read(): string | null
  write(session: string | null): void
}

/** `storage` throws where the browser refuses it. Then a later page shows that the person is still signed in, as before. */
export function owedSignOutIn(storage: () => WordStorage): OwedSignOut {
  return {
    read() {
      try {
        return storage().getItem(OWED_SIGN_OUT_KEY)
      } catch {
        return null
      }
    },
    write(session) {
      try {
        if (session === null) storage().removeItem(OWED_SIGN_OUT_KEY)
        else storage().setItem(OWED_SIGN_OUT_KEY, session)
      } catch {
        // it is not remembered
      }
    },
  }
}

export const owedSignOut = owedSignOutIn(() => steadyStorage('local'))
