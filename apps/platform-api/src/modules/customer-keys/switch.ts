/** The operator's switch of CTL-9, and who uses a key of their own whatever it says: switching it off must not lock anybody out of their data. */
import type { FlagKey } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { orgsUnderOwnKey } from './store.ts'

export const CUSTOMER_KEYS_FLAG = 'cloud.customer_keys' satisfies FlagKey
const KNOWN_MS = 60_000

/** Whether any organisation has its data under its own key: asked of the database once a minute at most. */
export function anyKeyInUse({ db, now }: Pick<AppDeps, 'db' | 'now'>): () => Promise<boolean> {
  let known: { at: number; is: Promise<boolean> } | null = null
  return () => {
    if (!known || now() - known.at > KNOWN_MS) {
      const is = db.system('customer_keys.watch', orgsUnderOwnKey, { name: 'customer_keys.any' }).then((all) => all.length > 0)
      known = { at: now(), is }
      is.catch(() => { known = null })
    }
    return known.is
  }
}
